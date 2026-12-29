import { statSync } from "node:fs";

// Conf rereads and parses its entire file for every get(). Keep one parsed
// snapshot, but notice atomic replacements made by another Outpost process.
export function cacheStoreReads(store) {
  let prototype = Object.getPrototypeOf(store);
  while (prototype && !Object.getOwnPropertyDescriptor(prototype, "store")) prototype = Object.getPrototypeOf(prototype);
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "store");
  let cached;
  let fingerprint;
  function revision() {
    try {
      const info = statSync(store.path, { bigint: true });
      return `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
    } catch (error) {
      if (error.code === "ENOENT") return "missing";
      throw error;
    }
  }
  Object.defineProperty(store, "store", {
    configurable: true,
    get() {
      const current = revision();
      if (cached === undefined || current !== fingerprint) {
        cached = descriptor.get.call(store);
        fingerprint = current;
      }
      return cached;
    },
    set(value) {
      // Conf's mutation methods edit the object returned above. Invalidate
      // before persisting so a failed write cannot expose unsaved settings.
      cached = undefined;
      fingerprint = undefined;
      descriptor.set.call(store, value);
    },
  });
  return store;
}
