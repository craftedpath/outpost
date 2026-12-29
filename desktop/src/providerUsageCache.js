import { USAGE_CHECK_TTL_MS } from "./usageCheck.js";

/** One in-flight check and one last successful reading per provider. */
export function createProviderUsageCache(load) {
  const entries = new Map();
  const listeners = new Set();

  function publish(id, entry) {
    entries.set(id, entry);
    for (const listener of listeners) listener();
  }

  function applyData(id, data) {
    publish(id, { data, loading: false, error: "", loadedAt: Date.now() });
  }

  async function refresh(id, { force = false } = {}) {
    const previous = entries.get(id);
    if (previous?.loading) return;
    if (!force && previous && !previous.error && Date.now() - previous.loadedAt < USAGE_CHECK_TTL_MS) return;

    const pending = { ...previous, loading: true, error: "" };
    publish(id, pending);
    try {
      const data = await load(id);
      // A reset can supply a newer reading while a check is in progress.
      if (entries.get(id) === pending) applyData(id, data);
    } catch (error) {
      if (entries.get(id) !== pending) return;
      publish(id, { ...previous, loading: false, error: error?.message || "Usage is unavailable." });
    }
  }

  return {
    get: (id) => entries.get(id),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh,
    applyData,
  };
}
