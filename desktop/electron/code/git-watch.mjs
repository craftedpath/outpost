import { watch } from "node:fs";
import { gitStatus } from "./git.mjs";

const DEFAULT_DEBOUNCE_MS = 200;
/** One status is three git processes. A log file written every few hundred ms must not run it that often. */
const DEFAULT_MIN_REFRESH_MS = 1000;

/**
 * Skip FSEvents that would retrigger git status in a loop or drown the
 * watcher in dependency trees. `.git/HEAD` and `.git/index` still pass so
 * commits from another process refresh the header.
 */
export function shouldIgnoreWatchPath(filename = "") {
  const value = String(filename).replaceAll("\\", "/");
  if (!value) return false;
  if (/(^|\/)(node_modules|\.next|\.nuxt|\.svelte-kit|\.turbo|\.cache|\.venv|venv|__pycache__|dist|build|coverage|vendor|target)(\/|$)/.test(value)) return true;
  if (/(^|\/)storage\/(logs|framework)(\/|$)/.test(value)) return true;
  if (/(^|\/)\.git\/objects(\/|$)/.test(value)) return true;
  if (/\.lock$/.test(value)) return true;
  return false;
}

/**
 * Rate-limited recursive folder watch that re-runs git status and fans a changed
 * result out to subscribers. watch/status are injectable for tests.
 */
export function createGitWatcher({
  watchFn = watch,
  statusFn = gitStatus,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  minRefreshMs = DEFAULT_MIN_REFRESH_MS,
} = {}) {
  const sessions = new Map();

  function refresh(path) {
    const session = sessions.get(path);
    if (!session) return Promise.resolve();
    if (session.inFlight) {
      session.pending = true;
      return session.inFlight;
    }
    session.inFlight = Promise.resolve().then(async () => {
      do {
        session.pending = false;
        session.refreshedAt = Date.now();
        const generation = session.generation;
        let payload;
        try {
          payload = { ok: true, ...await statusFn(path) };
        } catch (error) {
          payload = {
            ok: false,
            error: error.message || "Could not read git status.",
            code: error.code || "GIT_FAILED",
            path,
          };
        }
        if (sessions.get(path) !== session) return;
        if (session.generation === generation) {
          session.lastStatus = payload;
          const serialized = JSON.stringify(payload);
          if (serialized !== session.lastSerialized) {
            session.lastSerialized = serialized;
            for (const listener of session.listeners) listener(payload);
          }
        }
      } while (session.pending);
    }).finally(() => { session.inFlight = null; });
    return session.inFlight;
  }

  function schedule(path) {
    const session = sessions.get(path);
    if (!session || session.timer) return;
    session.timer = setTimeout(() => {
      session.timer = null;
      session.generation += 1;
      refresh(path);
    }, Math.max(debounceMs, session.refreshedAt + minRefreshMs - Date.now()));
  }

  function closeSession(path) {
    const session = sessions.get(path);
    if (!session) return;
    clearTimeout(session.timer);
    try {
      session.watcher?.close?.();
    } catch {
      // already closed
    }
    sessions.delete(path);
  }

  return {
    subscribe(path, listener) {
      const folder = String(path || "").trim();
      if (!folder) throw new Error("Choose a codebase folder first.");
      let session = sessions.get(folder);
      if (!session) {
        session = { listeners: new Set(), watcher: null, timer: null, lastStatus: null, lastSerialized: "", refreshedAt: 0, generation: 0, inFlight: null, pending: false };
        sessions.set(folder, session);
        try {
          session.watcher = watchFn(folder, { recursive: true }, (_event, filename) => {
            if (filename && shouldIgnoreWatchPath(String(filename))) return;
            schedule(folder);
          });
          session.watcher?.on?.("error", () => schedule(folder));
        } catch {
          session.watcher = null;
        }
        refresh(folder);
      }
      session.listeners.add(listener);
      if (session.lastStatus) listener(session.lastStatus);
      return () => this.unsubscribe(folder, listener);
    },
    unsubscribe(path, listener) {
      const folder = String(path || "").trim();
      const session = sessions.get(folder);
      if (!session) return;
      session.listeners.delete(listener);
      if (!session.listeners.size) closeSession(folder);
    },
    refresh,
  };
}
