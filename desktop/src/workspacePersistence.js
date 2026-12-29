import { createWorkspaceDeltaTracker } from "./workspaceStateChunks.js";

export const WORKSPACE_PERSIST_DELAY_MS = 400;
export const WORKSPACE_STORAGE_KEY = "orbit-workspace";

/**
 * Coalesces workspace saves. Streaming runs update `bots` on every token, and
 * writes are trailing-throttled: the first change arms a timer, later changes
 * only replace the pending snapshot, and the newest snapshot is written when
 * the timer fires or when `flush()` runs (window unload, visibility loss).
 */
export function createWorkspacePersister({ write, delayMs = WORKSPACE_PERSIST_DELAY_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let pending = null;
  let timer = null;

  function flush() {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
    if (pending === null) return false;
    const state = pending;
    pending = null;
    write(state);
    return true;
  }

  return {
    schedule(state) {
      pending = state;
      if (timer !== null) return;
      timer = setTimer(() => {
        timer = null;
        flush();
      }, delayMs);
    },
    flush,
    hasPending: () => pending !== null,
    dispose() {
      if (timer !== null) clearTimer(timer);
      timer = null;
      pending = null;
    },
  };
}

const workspaceDeltas = createWorkspaceDeltaTracker({ incrementalMessages: true });
const workspaceWriters = new WeakMap();

export function createWorkspaceWriter({ api, tracker = createWorkspaceDeltaTracker({ incrementalMessages: true }) }) {
  let pending = null;
  let inFlight = null;
  let latest = null;
  let dirty = false;
  let generation = 0;
  let retryBlocked = false;
  async function drain() {
    while (pending) {
      let state = pending;
      const writeGeneration = generation;
      pending = null;
      let failed = false;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (writeGeneration !== generation) return;
        if (attempt > 0 && pending) { state = pending; pending = null; }
        const { delta, commit } = tracker.next(state);
        try {
          const result = await api.setState(delta);
          if (result?.ok === false) throw new Error("Workspace writer is missing saved history.");
          if (writeGeneration !== generation) return;
          commit();
          if (state === latest) dirty = false;
          failed = false;
          break;
        } catch {
          if (writeGeneration !== generation) return;
          tracker.reset();
          failed = true;
        }
      }
      if (failed) {
        pending ||= state;
        retryBlocked = true;
        return;
      }
    }
  }
  function start() {
    if (!inFlight) {
      retryBlocked = false;
      inFlight = drain().finally(() => {
        inFlight = null;
        if (pending && !retryBlocked) void start();
      });
    }
    return inFlight;
  }
  return {
    write(state) { latest = state; dirty = true; pending = state; return start(); },
    flush: start,
    flushOnUnload() {
      if (!dirty || !api.flushState) return true;
      // Unload cannot wait for renderer promises. The bridge acknowledges this
      // final checkpoint only after the ordered worker has written it.
      generation += 1;
      // A delta keeps the close fast. An unacknowledged write may sit between the baseline
      // and this snapshot, so it carries the full order. A refused delta resends everything.
      for (const complete of [false, true]) {
        if (complete) tracker.reset();
        try {
          const { delta, commit } = tracker.next(latest, { fullOrder: true });
          const result = api.flushState(delta);
          if (result?.ok === false) throw new Error(result.error || "Unable to save workspace.");
          commit();
          dirty = false;
          pending = null;
          return true;
        } catch (error) {
          if (!complete) continue;
          console.error("Unable to save workspace before closing.", error);
        }
      }
      retryBlocked = true;
      pending = latest;
      return false;
    },
  };
}

export function flushWorkspaceState({ api = globalThis.window?.outpost } = {}) {
  return workspaceWriters.get(api)?.get(workspaceDeltas)?.flushOnUnload() ?? true;
}

/**
 * Marks a snapshot just read from disk as saved, so the first write after launch
 * carries what changed instead of every chat. A load migration therefore reaches
 * disk only when that chat next changes; it must keep running on every load.
 */
export function seedWorkspaceState(state, { api = globalThis.window?.outpost, tracker = workspaceDeltas } = {}) {
  if (api?.setState) tracker.seed(state);
}

/**
 * The Electron bridge receives only the core and the chats that changed since
 * the last save. If the main process reports it is missing a chat (or the save
 * fails), the tracker resets and the newest snapshot is resent whole.
 */
export function writeWorkspaceState(state, { api = globalThis.window?.outpost, storage, tracker = workspaceDeltas } = {}) {
  if (api?.setState) {
    let writers = workspaceWriters.get(api);
    if (!writers) { writers = new WeakMap(); workspaceWriters.set(api, writers); }
    let writer = writers.get(tracker);
    if (!writer) { writer = createWorkspaceWriter({ api, tracker }); writers.set(tracker, writer); }
    void writer.write(state);
    return "ipc";
  }
  try {
    (storage ?? globalThis.localStorage)?.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(state));
    return "storage";
  } catch {
    return "failed";
  }
}
