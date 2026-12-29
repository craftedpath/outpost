import { Worker } from "node:worker_threads";

/** Serialize and write chat data in one worker, keeping Electron's main loop free. */
export function createWorkspaceStateClient({ directory, readLegacy = () => null, clearLegacy = () => {} }) {
  const worker = new Worker(new URL("./workspace-state-worker.mjs", import.meta.url), { workerData: { directory } });
  const pending = new Map();
  let nextId = 0;
  let failure = null;
  function fail(error) {
    failure = error;
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }
  worker.on("error", fail);
  worker.on("exit", (code) => { if (code !== 0 || pending.size) fail(new Error(`Workspace writer stopped (${code}).`)); });
  worker.on("message", ({ id, result, error, retiredLegacy }) => {
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    if (error) request.reject(new Error(error));
    else {
      try {
        if (retiredLegacy) clearLegacy();
        request.resolve(result);
      } catch (error) { request.reject(error); }
    }
  });
  function call(method, payload, legacy) {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      try { worker.postMessage({ id, method, payload, legacy }); }
      catch (error) { pending.delete(id); reject(error); }
    });
  }
  async function loadAsync() {
    return call("loadAsync", undefined, readLegacy());
  }
  async function flush() {
    // Requests from a closing renderer may arrive while another write finishes.
    while (pending.size) await call("flush");
    if (failure) throw failure;
  }
  return {
    loadStartup: () => call("loadStartup"),
    loadAsync,
    loadArchive: (payload) => call("loadArchive", payload),
    findArchiveByMessageId: (payload) => call("findArchiveByMessageId", payload),
    updateArchiveImages: (payload) => call("updateArchiveImages", payload),
    loadPreferences: () => call("loadPreferences"),
    loadRoutines: () => call("loadRoutines"),
    save: (payload) => call("save", payload),
    flush,
    async close() { await flush(); await worker.terminate(); },
  };
}
