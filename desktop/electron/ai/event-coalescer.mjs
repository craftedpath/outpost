import { botEventCoalesceKey } from "../../src/streamEvents.js";

export { botEventCoalesceKey };

export const BOT_EVENT_COALESCE_MS = 40;

/**
 * Trailing-throttles snapshot events. A pending snapshot is replaced by a
 * newer one with the same key, and any ordered event flushes what is pending
 * first, so the receiver never sees a snapshot after the event that followed it.
 */
export function createEventCoalescer({ deliver, delayMs = BOT_EVENT_COALESCE_MS, keyOf = botEventCoalesceKey, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const pending = new Map();
  let timer = null;

  function flush() {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
    if (!pending.size) return;
    const payloads = [...pending.values()];
    pending.clear();
    for (const payload of payloads) deliver(payload);
  }

  return {
    emit(payload) {
      const key = delayMs > 0 ? keyOf(payload) : "";
      if (!key) {
        flush();
        deliver(payload);
        return;
      }
      pending.set(key, payload);
      if (timer === null) timer = setTimer(flush, delayMs);
    },
    flush,
    dispose() {
      if (timer !== null) clearTimer(timer);
      timer = null;
      pending.clear();
    },
  };
}
