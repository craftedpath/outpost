/**
 * Tiny external store for the composer draft so typing re-renders only the
 * input field and send button instead of the full workspace App tree.
 */
export function createDraftStore(initial = "") {
  let value = String(initial ?? "");
  const listeners = new Set();
  return {
    get: () => value,
    set(next) {
      const resolved = typeof next === "function" ? next(value) : next;
      const text = String(resolved ?? "");
      if (text === value) return;
      value = text;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
