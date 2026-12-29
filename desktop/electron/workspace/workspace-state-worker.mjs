import { parentPort, workerData } from "node:worker_threads";
import { migrateWorkspaceStateDirectory } from "../canvas-rename-migration.mjs";
import { createWorkspaceStateStore } from "./workspace-state-store.mjs";

let legacy = null;
let retiredLegacy = false;
const store = createWorkspaceStateStore({
  directory: workerData.directory,
  readLegacy: () => legacy,
  clearLegacy: () => { legacy = null; retiredLegacy = true; },
});
// Every read waits for the one-time artifacts-to-canvases rewrite of saved chats.
let queue = migrateWorkspaceStateDirectory(workerData.directory).catch((error) => {
  console.warn("Outpost could not migrate saved chats to canvases:", error.message);
});
parentPort.on("message", ({ id, method, payload, legacy: legacySnapshot }) => {
  queue = queue.then(async () => {
    try {
      legacy = legacySnapshot ?? null;
      retiredLegacy = false;
      const result = method === "flush" ? { ok: true } : await store[method](payload);
      parentPort.postMessage({ id, result, retiredLegacy });
    } catch (error) {
      parentPort.postMessage({ id, error: error.message });
    }
  });
});
