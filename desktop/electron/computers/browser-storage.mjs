import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

/** Chromium trims the HTTP cache to this size. It does not limit the two folders below. */
export const BROWSER_HTTP_CACHE_BYTES = 300 * 1024 * 1024;
const MAX_CODE_CACHE_BYTES = 256 * 1024 * 1024;
const MAX_SERVICE_WORKER_BYTES = 512 * 1024 * 1024;

async function folderBytes(folder) {
  let entries;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of entries) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) total += await folderBytes(path);
    else if (entry.isFile()) total += await stat(path).then((info) => info.size, () => 0);
  }
  return total;
}

/**
 * Agents visit many sites, and each one leaves compiled scripts and service worker
 * caches in Outpost's browser session. Both rebuild themselves on the next visit.
 * Sign-ins, local storage and IndexedDB are kept.
 *
 * @returns {Promise<string[]>} what was cleared
 */
export async function trimBrowserStorage(browserSession, { measure = folderBytes } = {}) {
  const root = browserSession.storagePath;
  if (!root) return [];
  const trimmed = [];
  if (await measure(join(root, "Code Cache")) > MAX_CODE_CACHE_BYTES) {
    await browserSession.clearCodeCaches({});
    trimmed.push("code-cache");
  }
  if (await measure(join(root, "Service Worker")) > MAX_SERVICE_WORKER_BYTES) {
    await browserSession.clearStorageData({ storages: ["serviceworkers", "cachestorage"] });
    trimmed.push("service-workers");
  }
  return trimmed;
}
