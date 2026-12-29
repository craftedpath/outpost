import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const IMAGE_FILE = /\.(png|jpe?g|webp|gif|avif)$/i;
const MARKDOWN_IMAGE = /!\[([^\]]*)\]\(\s*(?:<([^>\n]+)>|([^)"\n]+?))(?:\s+"[^"\n]*")?\s*\)/g;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_CANDIDATES = 8;

function localPath(source, folder) {
  let path = String(source || "").trim();
  if (/^file:/i.test(path)) {
    try {
      path = fileURLToPath(path);
    } catch {
      return "";
    }
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return "";
  else if (/%[0-9a-f]{2}/i.test(path)) {
    try {
      path = decodeURIComponent(path);
    } catch { /* A plain path with a percent sign in it. */ }
  }
  if (!IMAGE_FILE.test(path)) return "";
  if (isAbsolute(path)) return path;
  return isAbsolute(folder || "") ? resolve(folder, path) : "";
}

/**
 * The pictures the agent showed in its replies, newest reply first: `{ path, caption }`. Only these
 * can reach the Log. Files it merely opened, and images the user attached, are not results.
 */
export function replyPictures(replies = [], folder = "") {
  const found = new Map();
  for (const text of [...replies].reverse()) {
    for (const [, caption, bracketed, plain] of String(text || "").matchAll(MARKDOWN_IMAGE)) {
      const path = localPath(bracketed || plain, folder);
      if (path && !found.has(path)) found.set(path, { path, caption: caption.replace(/\s+/g, " ").trim().slice(0, 200) });
    }
  }
  return [...found.values()].slice(0, MAX_CANDIDATES);
}

/**
 * Copies chosen pictures into the Log's own folder, named by their contents, so an entry keeps its
 * picture after the screenshot, the worktree or the chat is gone. Missing files are left out.
 */
export async function saveLogPictures(pictures = [], directory) {
  const saved = [];
  for (const { path, caption } of pictures) {
    const info = await stat(path).catch(() => null);
    if (!info?.isFile() || info.size > MAX_IMAGE_BYTES) continue;
    const bytes = await readFile(path).catch(() => null);
    if (!bytes) continue;
    const name = `${createHash("sha256").update(bytes).digest("hex")}.${IMAGE_FILE.exec(path)[1].toLowerCase()}`;
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(join(directory, name), bytes, { mode: 0o600 });
    if (!saved.some((item) => item.name === name)) saved.push({ name, caption });
  }
  return saved;
}
