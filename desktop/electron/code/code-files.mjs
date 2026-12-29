import { mkdir, open, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, posix, resolve } from "node:path";
import { CodeHarnessError, IGNORE_DIR_NAMES, resolveHarnessPath } from "./code-paths.mjs";

export const MAX_CODE_FILE_CHARS = 200_000;
export const MAX_CODE_WRITE_CHARS = 400_000;
const MAX_DIR_ENTRIES = 400;
const BINARY_SAMPLE = 8_000;

function looksBinary(buffer) {
  return buffer.subarray(0, BINARY_SAMPLE).includes(0);
}

export function joinCodePath(dir, name) {
  const folder = String(dir || "").replace(/\\/g, "/").replace(/\/+$/, "");
  const leaf = String(name || "").replace(/\\/g, "/");
  if (!folder || folder === ".") return leaf;
  return posix.join(folder, leaf);
}

export async function listCodeDirectory(root, dir = ".") {
  const path = resolveHarnessPath(root, dir);
  let entries;
  try {
    entries = await readdir(path.full, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw new CodeHarnessError(path.relative === "." ? "That folder is missing." : `That folder is missing (${path.relative}).`, { code: "MISSING_DIR" });
    }
    if (error?.code === "ENOTDIR") throw new CodeHarnessError(`${path.relative} is a file.`, { code: "NOT_A_DIR" });
    throw new CodeHarnessError(error.message);
  }
  const rows = [];
  for (const entry of entries) {
    if (IGNORE_DIR_NAMES.has(entry.name) || entry.name === ".DS_Store") continue;
    const kind = entry.isDirectory() ? "dir" : entry.isSymbolicLink() ? "link" : "file";
    rows.push({
      name: entry.name,
      kind,
      path: joinCodePath(path.relative === "." ? "" : path.relative, entry.name),
    });
  }
  rows.sort((left, right) => {
    if (left.kind === "dir" && right.kind !== "dir") return -1;
    if (left.kind !== "dir" && right.kind === "dir") return 1;
    return left.name.localeCompare(right.name);
  });
  const truncated = rows.length > MAX_DIR_ENTRIES;
  return {
    path: path.relative,
    entries: truncated ? rows.slice(0, MAX_DIR_ENTRIES) : rows,
    truncated,
  };
}

async function readFileHead(file, bytes) {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** Match the editor's binary check without loading an entire asset or launching executables. */
export async function isBinaryAsset(path) {
  const info = await stat(path);
  return info.isFile() && !(info.mode & 0o111) && looksBinary(await readFileHead(path, BINARY_SAMPLE));
}

export async function readCodeFile(root, file) {
  const path = resolveHarnessPath(root, file);
  let info;
  try {
    info = await stat(path.full);
  } catch (error) {
    if (error?.code === "ENOENT") throw new CodeHarnessError(`No file at '${path.relative}'.`, { code: "MISSING_FILE" });
    throw new CodeHarnessError(error.message);
  }
  if (info.isDirectory()) throw new CodeHarnessError(`${path.relative} is a folder.`, { code: "NOT_A_FILE" });
  // A UTF-8 character is at most four bytes, so this always covers the characters shown.
  const buffer = await readFileHead(path.full, Math.min(info.size, MAX_CODE_FILE_CHARS * 4));
  if (looksBinary(buffer)) {
    return { path: path.relative, binary: true, size: info.size, contents: "", truncated: false };
  }
  const contents = buffer.toString("utf8");
  const truncated = contents.length > MAX_CODE_FILE_CHARS;
  return {
    path: path.relative,
    binary: false,
    size: info.size,
    contents: truncated ? contents.slice(0, MAX_CODE_FILE_CHARS) : contents,
    truncated,
  };
}

export const MAX_CODE_IMAGE_BYTES = 20 * 1024 * 1024;
const IMAGE_MIME_TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
};

export function codeImageMimeType(file) {
  const extension = String(file || "").split(/[?#]/)[0].split(".").at(-1)?.toLowerCase() || "";
  return IMAGE_MIME_TYPES[extension] || "";
}

export function resolveImagePath(root, file) {
  const target = String(file || "").trim();
  if (isAbsolute(target)) {
    const full = resolve(target);
    return { full, relative: full };
  }
  return resolveHarnessPath(root, target);
}

/**
 * Reads an image as a data URL so chat markdown can show it. Relative paths
 * resolve inside the codebase; absolute paths are allowed because agents in
 * chats without a folder save images wherever their tools write.
 */
export async function readCodeImage(root, file) {
  const path = resolveImagePath(root, file);
  const mimeType = codeImageMimeType(path.full);
  if (!mimeType) throw new CodeHarnessError(`${path.relative} is not an image.`, { code: "NOT_AN_IMAGE" });
  let info;
  try {
    info = await stat(path.full);
  } catch (error) {
    if (error?.code === "ENOENT") throw new CodeHarnessError(`No file at '${path.relative}'.`, { code: "MISSING_FILE" });
    throw new CodeHarnessError(error.message);
  }
  if (!info.isFile()) throw new CodeHarnessError(`${path.relative} is not a file.`, { code: "NOT_A_FILE" });
  if (info.size > MAX_CODE_IMAGE_BYTES) throw new CodeHarnessError(`${path.relative} is too large to preview.`, { code: "TOO_LARGE" });
  const buffer = await readFile(path.full);
  return { path: path.relative, mimeType, size: info.size, dataUrl: `data:${mimeType};base64,${buffer.toString("base64")}` };
}

export async function writeCodeFile(root, file, contents) {
  const path = resolveHarnessPath(root, file);
  const body = String(contents ?? "");
  if (body.length > MAX_CODE_WRITE_CHARS) {
    throw new CodeHarnessError(`That file is too large to write (${body.length} characters).`, { code: "TOO_LARGE" });
  }
  await mkdir(dirname(path.full), { recursive: true });
  await writeFile(path.full, body, "utf8");
  return { path: path.relative, bytes: Buffer.byteLength(body, "utf8") };
}
