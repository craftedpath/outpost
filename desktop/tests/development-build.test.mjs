import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { holdSavedQueues, isDevelopmentBuild } from "../src/developmentBuild.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

async function preloadBridge(argv, ipcRenderer = new EventEmitter()) {
  const exposed = {};
  const electron = { contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } }, ipcRenderer };
  vm.runInNewContext(await read("../electron/preload.cjs"), { require: () => electron, process: { argv, platform: "darwin" }, window: { addEventListener() {} }, document: { addEventListener() {} }, console });
  assert.deepEqual(Object.keys(exposed), ["outpost"]);
  return exposed.outpost;
}

test("the Outpost bridge routes requests, sync writes and subscriptions over private channels", async () => {
  const calls = [];
  const ipc = new EventEmitter();
  ipc.invoke = async (...args) => calls.push(args);
  ipc.sendSync = (...args) => calls.push(args);
  ipc.send = (...args) => calls.push(args);
  const bridge = await preloadBridge(["Outpost"], ipc);
  await bridge.getStartupState();
  bridge.flushState({ revision: 5 });
  bridge.remoteRendererReady();
  assert.deepEqual(calls, [
    ["outpost:get-startup-state"],
    ["outpost:flush-state", { revision: 5 }],
    ["outpost:remote-renderer-ready"],
  ]);
  const events = [];
  const unsubscribe = bridge.onBotEvent((event) => events.push(event));
  ipc.emit("outpost:bot-event", {}, "first");
  unsubscribe();
  ipc.emit("outpost:bot-event", {}, "second");
  assert.deepEqual(events, ["first"]);
});

test("the preload reports a development build only when main says so", async () => {
  assert.equal((await preloadBridge(["Outpost", "--outpost-home-directory=/Users/me"])).developmentBuild, false);
  const bridge = await preloadBridge(["Outpost", "--outpost-home-directory=/Users/me", "--outpost-development-build"]);
  assert.equal(bridge.developmentBuild, true);
  assert.equal(bridge.homeDirectory, "/Users/me");
  assert.match(await read("../electron/main.mjs"), /app\.isPackaged \? \[\] : \["--outpost-development-build"\]/);
});

test("Electron's answer wins over Vite, which only decides for the web build", () => {
  assert.equal(isDevelopmentBuild({ developmentBuild: true }, false), true, "npm run desktop loads a production build unpackaged");
  assert.equal(isDevelopmentBuild({ developmentBuild: false }, false), false, "the installed app keeps its schedules running");
  assert.equal(isDevelopmentBuild(undefined, true), true);
  assert.equal(isDevelopmentBuild(undefined, false), false);
});

test("messages queued in copied chats wait, and a live run keeps its queue moving", () => {
  const queued = { id: "queued", queuePaused: false, messageQueue: [{ id: "m1" }] };
  const live = { id: "live", runId: "run-1", queuePaused: false, messageQueue: [{ id: "m2" }] };
  const empty = { id: "empty", queuePaused: false, messageQueue: [] };
  const [heldChat, liveChat, emptyChat] = holdSavedQueues([queued, live, empty], new Set(["run-1"]));
  assert.equal(heldChat.queuePaused, true);
  assert.deepEqual(heldChat.messageQueue, queued.messageQueue);
  assert.equal(liveChat, live);
  assert.equal(emptyChat, empty);
});

test("the schedule timer and saved queues both check for a development build", async () => {
  const app = await read("../src/App.jsx");
  assert.match(app, /if \(!hydrated \|\| DEVELOPMENT_BUILD\) return undefined;\s+function tick\(/);
  assert.equal(app.match(/collectDueRoutines\(/g).length, 1, "the guarded timer is the only place that starts due schedules");
  assert.match(app, /if \(DEVELOPMENT_BUILD\) snapshot\.bots = holdSavedQueues\(snapshot\.bots, liveRunIds\);/);
  assert.match(app, /startsByTimer=\{!DEVELOPMENT_BUILD\}/);
});
