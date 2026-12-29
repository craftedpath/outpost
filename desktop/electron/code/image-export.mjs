import { copyFile, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { codeImageMimeType, resolveImagePath } from "./code-files.mjs";
import { CodeHarnessError } from "./code-paths.mjs";

/** Resolves a chat image to an existing image file on disk. */
export async function resolveExportImage(root, file) {
  const path = resolveImagePath(root, file);
  if (!codeImageMimeType(path.full)) throw new CodeHarnessError(`${path.relative} is not an image.`, { code: "NOT_AN_IMAGE" });
  const info = await stat(path.full).catch(() => null);
  if (!info?.isFile()) throw new CodeHarnessError(`No image at '${path.relative}'.`, { code: "MISSING_FILE" });
  return path.full;
}

/** `bear.png`, then `bear 2.png`, `bear 3.png`. */
export function numberedImageName(name, count) {
  if (count < 2) return name;
  const extension = extname(name);
  return `${basename(name, extension)} ${count}${extension}`;
}

/**
 * Copies chat images into a folder without overwriting anything already there.
 *
 * @returns {Promise<string[]>} the saved paths, in order
 */
export async function saveImagesToFolder(sources, folder, { exists = pathExists } = {}) {
  const taken = new Set();
  const saved = [];
  for (const source of sources) {
    let destination = "";
    for (let count = 1; !destination; count += 1) {
      const candidate = join(folder, numberedImageName(basename(source), count));
      if (!taken.has(candidate.toLowerCase()) && !(await exists(candidate))) destination = candidate;
    }
    taken.add(destination.toLowerCase());
    await copyFile(source, destination);
    saved.push(destination);
  }
  return saved;
}

/**
 * Puts an image file on the system clipboard as PNG.
 *
 * Electron's clipboard takes W3C-style `ClipboardItem` entries and is asynchronous, so the caller
 * passes Electron's `nativeImage`, `clipboard` and `ClipboardItem`.
 */
export async function copyImageToClipboard(source, { nativeImage, clipboard, ClipboardItem }) {
  const image = nativeImage.createFromPath(source);
  if (image.isEmpty()) throw new Error("Could not read that image.");
  await clipboard.write([new ClipboardItem({ "image/png": new Blob([image.toPNG()], { type: "image/png" }) })]);
}

async function pathExists(path) {
  return stat(path).then(() => true, () => false);
}
