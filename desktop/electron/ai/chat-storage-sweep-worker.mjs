import { parentPort, workerData } from "node:worker_threads";
import { sweepChatStorage } from "./chat-storage-sweep.mjs";

sweepChatStorage(workerData || {})
  .then((result) => parentPort?.postMessage({ result }))
  .catch((error) => parentPort?.postMessage({ error: error?.message || String(error) }));
