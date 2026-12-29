import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";

/** Where a project keeps its own icon, best first. */
const PLACES = ["", "public", "static", "app", "src/app", "assets", "build", "resources", "icons", "brand-assets/icons", "assets/images", "Resources", "src-tauri/icons", "Assets.xcassets/AppIcon.appiconset"];
const NAMES = ["apple-touch-icon.png", "icon-192.png", "icon-256.png", "icon-512.png", "icon-128.png", "icon.png", "AppIcon.png", "AppIcon-1024.png", "favicon.svg", "favicon-96x96.png", "favicon.png"];
const SKIP = /^(\.|node_modules$|vendor$|dist$|target$|storage$|tests?$)/;
const MAX_ICON_BYTES = 4 * 1024 * 1024;

async function iconIn(folder) {
  for (const place of PLACES) {
    const files = await readdir(join(folder, place)).catch(() => []);
    const name = NAMES.find((candidate) => files.includes(candidate)) || (place.endsWith(".appiconset") ? files.find((file) => file.endsWith(".png")) : "");
    if (name) return join(folder, place, name);
  }
  return "";
}

/** The icon file of the project in `folder`: at its top, or in one of its direct subfolders (`site/`, `desktop/`, an Xcode target). */
export async function findFolderIcon(folder) {
  if (!folder) return "";
  const own = await iconIn(folder);
  if (own) return own;
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isDirectory() || SKIP.test(entry.name)) continue;
    const found = await iconIn(join(folder, entry.name));
    if (found) return found;
  }
  return "";
}

/** Reads folder icons as data URLs, once per folder. `shrink(bytes)` returns a small PNG buffer, or null to use the file as it is. */
export function createFolderIcons({ shrink = () => null } = {}) {
  const cache = new Map();
  async function read(folder) {
    const path = await findFolderIcon(folder);
    const info = path ? await stat(path).catch(() => null) : null;
    if (!info?.isFile() || info.size > MAX_ICON_BYTES) return "";
    const bytes = await readFile(path).catch(() => null);
    if (!bytes) return "";
    if (path.endsWith(".svg")) return `data:image/svg+xml;base64,${bytes.toString("base64")}`;
    return `data:image/png;base64,${(shrink(bytes) || bytes).toString("base64")}`;
  }
  return (folder) => {
    if (!cache.has(folder)) cache.set(folder, read(folder));
    return cache.get(folder);
  };
}
