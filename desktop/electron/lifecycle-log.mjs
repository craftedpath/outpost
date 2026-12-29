import { appendFile, mkdir, rename, stat } from "node:fs/promises";
import { join } from "node:path";

const MAX_LOG_BYTES = 5 * 1024 * 1024;

/**
 * Appends one JSON line per app lifecycle event (window loads, navigations,
 * renderer crashes, run stops, inline browser requests) so unexpected reloads
 * and interrupted runs can be traced after the fact. Lines also go to stderr.
 */
export function createLifecycleLog(directory, { echo = true } = {}) {
  const file = join(directory, "outpost-lifecycle.log");
  let queue = mkdir(directory, { recursive: true }).catch(() => {});
  async function rotate() {
    const size = await stat(file).then((info) => info.size, () => 0);
    if (size > MAX_LOG_BYTES) await rename(file, `${file}.1`).catch(() => {});
  }
  return {
    file,
    write(event, details = {}) {
      const line = JSON.stringify({ at: new Date().toISOString(), event, ...details });
      if (echo) console.warn(`[outpost] ${line}`);
      queue = queue.then(rotate).then(() => appendFile(file, `${line}\n`)).catch(() => {});
      return queue;
    },
  };
}
