import { Readable } from "node:stream";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

/** The image folders the Images page manages: chat attachments and `generate_image` output. */
export const IMAGE_LIBRARY_KINDS = ["media", "generated"];

/** The URL scheme the renderer loads library images through, in dev and in the packaged app. */
export const IMAGE_LIBRARY_SCHEME = "orbit-media";

const IMAGE_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml", bmp: "image/bmp", heic: "image/heic", heif: "image/heif" };
/** Recorded proof clips (browser_record_proof) live beside chat images in the media folder. */
const VIDEO_TYPES = { mp4: "video/mp4", webm: "video/webm" };
const IMAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]*\.([A-Za-z0-9]+)$/;

/** A bare proof clip file name, or "" for anything else. Only the media folder holds clips. */
export function mediaVideoName(name) {
  const value = String(name || "");
  const match = IMAGE_NAME.exec(value);
  if (!match || value.includes("..") || !VIDEO_TYPES[match[1].toLowerCase()]) return "";
  return value;
}

export function imageLibraryDirs(userDataPath) {
  const root = String(userDataPath || "").trim();
  return {
    media: join(root, "workspace-state", "media"),
    generated: join(root, "generated-images"),
    trash: join(root, "image-trash"),
  };
}

/** A bare image file name in one of the library folders, or "" for anything else. */
export function imageLibraryName(name) {
  const value = String(name || "");
  const match = IMAGE_NAME.exec(value);
  if (!match || value.includes("..") || !IMAGE_TYPES[match[1].toLowerCase()]) return "";
  return value;
}

export function imageLibraryMimeType(name) {
  const match = IMAGE_NAME.exec(String(name || ""));
  const extension = match?.[1].toLowerCase();
  return extension ? IMAGE_TYPES[extension] || VIDEO_TYPES[extension] || "" : "";
}

async function listFolder(directory) {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function exists(path) {
  return Boolean(await stat(path).catch(() => null));
}

/**
 * Lists, trashes, restores, and resolves the images on the Images page. Every
 * path is rebuilt from a kind and a bare file name, so nothing outside the two
 * library folders and the trash can be read or moved.
 */
export function createImageLibrary({ userDataPath }) {
  const dirs = imageLibraryDirs(userDataPath);

  function libraryPath(kind, name) {
    const file = imageLibraryName(name);
    if (!IMAGE_LIBRARY_KINDS.includes(kind) || !file) throw new Error("That image is not in Outpost's image library.");
    return join(dirs[kind], file);
  }

  function trashPath(kind, name) {
    return join(dirs.trash, kind, imageLibraryName(name));
  }

  /** @returns {Promise<Array<{ kind: string, name: string, path: string, bytes: number, modifiedAt: number }>>} */
  async function list() {
    const images = [];
    for (const kind of IMAGE_LIBRARY_KINDS) {
      for (const entry of await listFolder(dirs[kind])) {
        if (!entry.isFile() || !imageLibraryName(entry.name)) continue;
        const path = join(dirs[kind], entry.name);
        const info = await stat(path).catch(() => null);
        if (!info?.isFile()) continue;
        images.push({ kind, name: entry.name, path, bytes: info.size, modifiedAt: info.mtimeMs });
      }
    }
    return images;
  }

  /** Moves images to the trash so Undo can bring them back. Missing files are skipped. */
  async function trash(items = []) {
    const moved = [];
    for (const { kind, name } of items) {
      const source = libraryPath(kind, name);
      if (!(await exists(source))) continue;
      const target = trashPath(kind, name);
      await mkdir(join(dirs.trash, kind), { recursive: true });
      await rename(source, target);
      moved.push({ kind, name });
    }
    return moved;
  }

  /** Puts trashed images back, without overwriting a file saved there since. */
  async function restore(items = []) {
    const restored = [];
    for (const { kind, name } of items) {
      const target = libraryPath(kind, name);
      const source = trashPath(kind, name);
      if (!(await exists(source))) continue;
      if (await exists(target)) {
        await rm(source, { force: true });
      } else {
        await mkdir(dirs[kind], { recursive: true });
        await rename(source, target);
      }
      restored.push({ kind, name });
    }
    return restored;
  }

  /**
   * The file behind an `orbit-media://image/<kind>/<name>` URL, or "" when it is not a library
   * image or a proof clip in the media folder. Clips stay off the Images page's list.
   */
  function pathForUrl(url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== `${IMAGE_LIBRARY_SCHEME}:` || parsed.hostname !== "image") return "";
      const [kind, name, ...rest] = parsed.pathname.split("/").filter(Boolean).map(decodeURIComponent);
      if (rest.length) return "";
      // Result pictures are read-only here. The Images page cannot trash them.
      if (kind === "log" && /^[a-f0-9]{64}\.(png|jpe?g|webp|gif|avif)$/.test(name)) return join(userDataPath, "work-log-images", name);
      if (kind === "media" && mediaVideoName(name)) return join(dirs.media, mediaVideoName(name));
      return libraryPath(kind, name);
    } catch {
      return "";
    }
  }

  return { dirs, list, trash, restore, libraryPath, pathForUrl };
}

/**
 * Answers an `orbit-media://` request: the library file with its image type,
 * open to any origin so canvases can read its pixels, or a 404. `fetchFile` is
 * Electron's `net.fetch`.
 */
export async function imageLibraryResponse(library, request, fetchFile) {
  const path = library.pathForUrl(request.url);
  if (!path) return new Response("Not found", { status: 404 });
  if (imageLibraryMimeType(basename(path)).startsWith("video/")) return videoResponse(path, request.headers?.get?.("range") || "");
  const file = await fetchFile(pathToFileURL(path).href).catch(() => null);
  if (!file?.ok) return new Response("Not found", { status: 404 });
  return new Response(file.body, {
    headers: { "content-type": imageLibraryMimeType(basename(path)), "access-control-allow-origin": "*", "cache-control": "private, max-age=3600" },
  });
}

/** Stream only the requested range so seeking never buffers a whole movie. */
export async function videoResponse(path, range = "", previewType = "") {
  const headers = previewType
    ? { "content-type": previewType, "accept-ranges": "bytes", "cache-control": "no-store", "x-content-type-options": "nosniff" }
    : { "content-type": imageLibraryMimeType(basename(path)), "accept-ranges": "bytes", "access-control-allow-origin": "*", "cache-control": "private, max-age=3600" };
  let file;
  try {
    file = await open(path, "r");
  } catch {
    return new Response("Not found", { status: 404 });
  }
  try {
    const info = await file.stat();
    if (!info.isFile()) return new Response("Not found", { status: 404 });
    const { size } = info;
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    let start = 0;
    let end = size - 1;
    if (match && (match[1] || match[2])) {
      if (match[1]) {
        start = Number(match[1]);
        if (match[2]) end = Math.min(size - 1, Number(match[2]));
      } else {
        start = Math.max(0, size - Number(match[2]));
      }
      if (start >= size || start > end) return new Response("", { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
    }
    const length = Math.max(0, end - start + 1);
    // Node counts bytes, but a Web stream defaults to counting chunks.
    // Bound the queue even when playback pauses on a multi-gigabyte movie.
    const bytes = length ? Readable.toWeb(file.createReadStream({ start, end }), {
      strategy: { highWaterMark: 256 * 1024, size: (chunk) => chunk.byteLength },
    }) : null;
    if (bytes) file = null; // The stream now owns the handle, including on cancellation.
    const partial = Boolean(match && (match[1] || match[2]));
    return new Response(bytes, {
      status: partial ? 206 : 200,
      headers: { ...headers, "content-length": String(length), ...(partial ? { "content-range": `bytes ${start}-${end}/${size}` } : {}) },
    });
  } finally {
    await file?.close();
  }
}
