/**
 * Streaming snapshots carry the full text so far, so only the newest one per
 * run and item matters. Every other event type is ordered and never coalesced.
 */
export function botEventCoalesceKey(payload) {
  if (!payload || typeof payload !== "object") return "";
  const run = payload.runId || "";
  if (payload.type === "agent.message" && payload.status === "item.updated") return `${run}:agent.message`;
  if (payload.type === "thinking") return `${run}:thinking`;
  if (payload.type === "run.item" && payload.item?.type === "message" && payload.item.id) return `${run}:run.item:${payload.item.id}`;
  return "";
}

/**
 * Holds streaming snapshots until the next ambient frame, so one frame of a
 * reply is one update of the app, however many events describe it and however
 * many runs are streaming. Anything else is applied at once, after what was
 * waiting. Arrival order is kept, because the app drops an event whose number
 * is lower than one it has already applied.
 *
 * @param {{ applySnapshots: (events: object[]) => void, apply: (event: object) => void, nextFrame: (callback: () => void) => void }} options
 */
export function createStreamEventQueue({ applySnapshots, apply, nextFrame }) {
  const waiting = new Map();
  let scheduled = false;

  function flush() {
    if (!waiting.size) return;
    const events = [...waiting.values()];
    waiting.clear();
    applySnapshots(events);
  }

  return {
    push(event) {
      const key = botEventCoalesceKey(event);
      if (!key) {
        flush();
        apply(event);
        return;
      }
      waiting.delete(key);
      waiting.set(key, event);
      if (scheduled) return;
      scheduled = true;
      nextFrame(() => {
        scheduled = false;
        flush();
      });
    },
    flush,
  };
}
