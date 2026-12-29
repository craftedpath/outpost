import { botEventCoalesceKey } from "./event-coalescer.mjs";

export const RUN_JOURNAL_RETAIN_MS = 10 * 60 * 1000;
export const RUN_JOURNAL_MAX_EVENTS = 4000;

/**
 * Runs live in the main process and outlast a renderer reload, but the events
 * sent while the page reloads never reach it. The journal numbers every event
 * a run delivers and keeps them until shortly after the run ends, so a
 * reloaded renderer can reattach to the run and replay what it missed.
 *
 * Streaming snapshots carry their full text, so a newer snapshot replaces the
 * older one in place instead of growing the journal.
 */
export function createRunJournal({
  retainMs = RUN_JOURNAL_RETAIN_MS,
  maxEvents = RUN_JOURNAL_MAX_EVENTS,
  keyOf = botEventCoalesceKey,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const runs = new Map();

  function forget(runId) {
    const run = runs.get(runId);
    if (run?.timer) clearTimer(run.timer);
    runs.delete(runId);
  }

  return {
    /** `seq` starts the numbering above events an earlier session already delivered for the same run. */
    start(runId, { botId = "", seq = 0 } = {}) {
      if (!runId) return;
      forget(runId);
      runs.set(runId, { runId, botId: String(botId || ""), seq, events: [], snapshots: new Map(), done: false, timer: null });
    },

    /** Stamps `seq` on events for journaled runs. Other events pass through unchanged. */
    record(payload) {
      const run = payload?.runId ? runs.get(payload.runId) : null;
      if (!run) return payload;
      run.seq += 1;
      const stamped = { ...payload, seq: run.seq };
      const key = keyOf(payload);
      const index = key ? run.events.indexOf(run.snapshots.get(key)) : -1;
      if (index >= 0) {
        run.events[index] = stamped;
      } else {
        run.events.push(stamped);
        if (run.events.length > maxEvents) {
          const dropped = run.events.shift();
          for (const [snapshotKey, event] of run.snapshots) {
            if (event === dropped) run.snapshots.delete(snapshotKey);
          }
        }
      }
      if (key) run.snapshots.set(key, stamped);
      return stamped;
    },

    finish(runId) {
      const run = runs.get(runId);
      if (!run || run.done) return;
      run.done = true;
      run.timer = setTimer(() => forget(runId), retainMs);
      run.timer?.unref?.();
    },

    /** Runs a reloaded renderer may still own: live ones and recently finished ones. */
    runIds() {
      return [...runs.keys()];
    },

    /** @param {string[]} [runIds] */
    snapshot(runIds) {
      const wanted = Array.isArray(runIds) ? new Set(runIds) : null;
      return [...runs.values()]
        .filter((run) => !wanted || wanted.has(run.runId))
        .map((run) => ({ runId: run.runId, botId: run.botId, done: run.done, events: [...run.events] }));
    },
  };
}
