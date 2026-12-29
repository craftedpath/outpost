import { app, ipcMain } from "electron";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { BENCHMARK_BOT_ID, BENCHMARK_RUN_ID, LONG_CHAT_TITLE, runEventsAt } from "./workspace.mjs";

/**
 * Starts the real app on a scratch profile, for `scripts/benchmark-app.mjs`.
 * Paths move before `electron/main.mjs` loads, because it opens its stores and
 * takes the single instance lock while it is being imported.
 */
const root = fileURLToPath(new URL("../../", import.meta.url));
const home = process.env.HOME;
if (!home?.includes("outpost-benchmark-")) throw new Error("Start this through scripts/benchmark-app.mjs.");
app.setAppPath(root);
app.setPath("home", home);
app.setPath("appData", join(home, "Library", "Application Support"));
app.setPath("downloads", join(home, "Downloads"));
// The scratch home has no Keychain, and the user's own must not be asked for.
app.commandLine.appendSwitch("use-mock-keychain");

// A saved working thread stays live only when the main process still journals its run,
// so answer for the scripted run in place of the journal.
if (process.env.OUTPOST_BENCHMARK_RUN === "1") {
  const answers = {
    "outpost:run-journal-ids": () => [BENCHMARK_RUN_ID],
    "outpost:run-journals": () => [{ runId: BENCHMARK_RUN_ID, botId: BENCHMARK_BOT_ID, done: false, events: [] }],
  };
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => handle(channel, answers[channel] || listener);
  const on = ipcMain.on.bind(ipcMain);
  ipcMain.on = (channel, listener) => on(channel, channel === "outpost:run-journal-ids-sync"
    ? (event) => { event.returnValue = [BENCHMARK_RUN_ID]; }
    : listener);
}

setFlagsFromString("--expose-gc");
const collectGarbage = runInNewContext("gc");

// Timed inside the window. Playwright's own answers wait whenever the main process is busy, so it sees the chats late.
const chatsShownAt = new Promise((resolve) => {
  app.once("browser-window-created", (_event, window) => window.webContents.once("dom-ready", () => resolve(window.webContents.executeJavaScript(`new Promise((done) => {
    (function look() {
      if (document.querySelector('[title^="${LONG_CHAT_TITLE}"]')) requestAnimationFrame(() => done(Date.now()));
      else requestAnimationFrame(look);
    })();
  })`))));
});

let timer = null;
globalThis.outpostBenchmark = {
  /** Sends the scripted run to the window at the pace the event coalescer allows. */
  startRun(contents) {
    let step = 0;
    timer = setInterval(() => {
      for (const event of runEventsAt(step)) contents.send("outpost:bot-event", event);
      step += 1;
    }, 50);
  },
  chatsShownAt: () => chatsShownAt,
  stopRun() {
    clearInterval(timer);
  },
  heapBytes() {
    collectGarbage();
    return process.memoryUsage().heapUsed;
  },
};

await import("../../electron/main.mjs");
