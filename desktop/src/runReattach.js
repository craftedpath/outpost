/**
 * Runs live in the main process and outlast a renderer reload. The main
 * process numbers each run's events (`seq`) and journals them, and every
 * thread saves the last `seq` it applied as `runEventCursor: {runId, seq}`.
 * After a reload the renderer reattaches to runs still in the journal and
 * replays only the events its saved state never saw.
 */

const TERMINAL_EVENTS = new Set(["run.completed", "run.failed"]);

export function isTerminalRunEvent(event) {
  return TERMINAL_EVENTS.has(event?.type);
}

/**
 * Threads, live or parked, whose run is still in the main-process journal.
 *
 * @param {object[]} bots
 * @param {Set<string>} liveRunIds
 * @returns {{runId: string, botId: string, runEventSeq: number}[]}
 */
export function reattachableRuns(bots, liveRunIds) {
  if (!liveRunIds?.size || !Array.isArray(bots)) return [];
  const runs = [];
  for (const bot of bots) {
    for (const thread of [bot, ...(Array.isArray(bot?.previousChats) ? bot.previousChats : [])]) {
      if (thread?.runId && liveRunIds.has(thread.runId)) {
        runs.push({ runId: thread.runId, botId: bot.id, runEventSeq: appliedRunEventSeq(thread, thread.runId) });
      }
    }
  }
  return runs;
}

/** The last `seq` the thread applied for `runId`; a cursor left by an earlier run counts as none. */
export function appliedRunEventSeq(thread, runId) {
  const cursor = thread?.runEventCursor;
  return runId && cursor?.runId === runId ? Number(cursor.seq) || 0 : 0;
}

/** Advances the thread's cursor when `event` belongs to its current run and is newer. */
export function advanceRunEventCursor(thread, event) {
  const seq = Number(event?.seq) || 0;
  if (!seq || !thread?.runId || thread.runId !== event.runId) return thread;
  if (appliedRunEventSeq(thread, event.runId) >= seq) return thread;
  return { ...thread, runEventCursor: { runId: event.runId, seq } };
}

/**
 * Journal events the thread has not applied, in journal order. A streaming
 * snapshot keeps its original position with a newer `seq`, so the filter is
 * against the saved `seq` rather than a running maximum.
 */
export function journalEventsToReplay(journal, afterSeq = 0) {
  return (Array.isArray(journal?.events) ? journal.events : []).filter((event) => Number(event?.seq) > afterSeq);
}

export function journalLastSeq(journal) {
  return (Array.isArray(journal?.events) ? journal.events : []).reduce((max, event) => Math.max(max, Number(event?.seq) || 0), 0);
}

/**
 * Decides which live run events the renderer applies. Events for a run that is
 * reattaching wait until its journal has been replayed, and an event the
 * renderer already applied (same run, `seq` not newer) is dropped.
 */
export function createRunEventGate() {
  const held = new Map();
  const applied = new Map();

  return {
    /** @param {string[]} runIds */
    hold(runIds) {
      for (const runId of runIds || []) {
        if (runId && !held.has(runId)) held.set(runId, []);
      }
    },

    isHeld(runId) {
      return held.has(runId);
    },

    /** True when the event should be applied now. */
    accept(event) {
      const runId = event?.runId;
      const seq = Number(event?.seq) || 0;
      if (!runId || !seq) return true;
      const buffer = held.get(runId);
      if (buffer) {
        buffer.push(event);
        return false;
      }
      if (seq <= (applied.get(runId) || 0)) return false;
      if (isTerminalRunEvent(event)) applied.delete(runId);
      else applied.set(runId, seq);
      return true;
    },

    /**
     * Ends the hold once the journal up to `appliedSeq` has been replayed and
     * returns the buffered events still to apply, in arrival order.
     */
    release(runId, appliedSeq = 0) {
      const buffer = held.get(runId) || [];
      held.delete(runId);
      applied.set(runId, Math.max(applied.get(runId) || 0, appliedSeq));
      return buffer.filter((event) => this.accept(event));
    },
  };
}
