import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { createScriptRunner, BROWSER_SCRIPT_CHANNEL } from "../electron/computers/browser-script-runner.mjs";
import { browserScriptSource } from "../electron/computers/browser-script-source.mjs";

const PREFIX = `Error invoking remote method '${BROWSER_SCRIPT_CHANNEL}': `;
const runIdOf = (source) => source.match(/invoke\("([0-9a-f-]{36})"/)[1];

/**
 * Fake Electron. Each window runs the next behavior from `behaviors`; a behavior gets
 * the window and the run ID and returns what executeJavaScript resolves with.
 */
function fakeElectron(behaviors) {
  const windows = [];
  const ipcMain = {
    handler: null,
    registrations: 0,
    handle(channel, handler) {
      assert.equal(channel, BROWSER_SCRIPT_CHANNEL);
      assert.equal(this.handler, null, "a second handler would throw in Electron");
      this.handler = handler;
      this.registrations++;
    },
    removeHandler() {
      this.handler = null;
    },
  };
  class BrowserWindow {
    constructor(options) {
      this.options = options;
      this.destroyed = false;
      const behavior = behaviors.shift() || (() => ({ text: "default" }));
      const contents = new EventEmitter();
      contents.mainFrame = {};
      contents.session = { setPermissionRequestHandler() {}, webRequest: { onBeforeRequest() {} } };
      contents.setWindowOpenHandler = () => {};
      contents.isCrashed = () => false;
      contents.executeJavaScript = async (source) => behavior(this, runIdOf(source));
      this.webContents = contents;
      windows.push(this);
    }
    async loadFile(path) {
      this.loaded = path;
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  /** Calls the registered handler the way a script in this window would. */
  const invoke = (window, runId, operation = "tabs") =>
    ipcMain.handler({ sender: window.webContents, senderFrame: window.webContents.mainFrame }, { runId, operation, input: {} });
  return { electron: { BrowserWindow, ipcMain }, windows, ipcMain, invoke };
}

const assetDirectories = [];
test.after(() => Promise.all(assetDirectories.map((directory) => rm(directory, { recursive: true, force: true }))));

async function setup(behaviors, options = {}) {
  const assetDirectory = await mkdtemp(join(tmpdir(), "orbit-script-runner-test-"));
  const fake = fakeElectron(behaviors);
  const events = [];
  const calls = [];
  const service = { execute: async (operation) => (calls.push(operation), { tabs: [] }) };
  const runner = createScriptRunner(service, fake.electron, {
    assetDirectory,
    log: (event, details) => events.push({ event, ...details }),
    ...options,
  });
  assetDirectories.push(assetDirectory);
  return { ...fake, runner, events, calls, assetDirectory };
}

test("a bridge failure before any operation resets the window, re-registers the handler and retries once", async () => {
  const { runner, windows, ipcMain, events } = await setup([
    () => ({ bridgeError: "Unexpected end of input", text: "Browser runtime bridge failed" }),
    () => ({ text: "tabs ok" }),
  ]);
  const result = await runner.execute("await browser.tabs()", { scope: "chat" });
  assert.deepEqual(result, { text: "tabs ok" });
  assert.equal(windows.length, 2);
  assert.equal(windows[0].isDestroyed(), true, "the broken window is torn down");
  assert.equal(windows[1].isDestroyed(), false);
  assert.ok(ipcMain.registrations >= 2 && ipcMain.handler, "the handler is registered again");
  assert.deepEqual(
    events.filter((entry) => ["bridge-failed", "runtime-reset"].includes(entry.event)).map((entry) => [entry.event, entry.error || entry.reason]),
    [["bridge-failed", "Unexpected end of input"], ["runtime-reset", "Unexpected end of input"]],
  );
  assert.deepEqual(await runner.execute("text(1)", { scope: "chat" }), { text: "tabs ok" }, "the fresh window is reused");
  assert.equal(windows.length, 2, "no extra window for a healthy run");
});

test("a bridge failure after an operation reached the browser is not replayed", async () => {
  const { runner, windows, calls, invoke } = await setup([
    async (window, runId) => {
      await invoke(window, runId, "act");
      return { bridgeError: "Unexpected end of input" };
    },
  ]);
  await assert.rejects(
    runner.execute("await tab.ax.click(3); await browser.tabs()", { scope: "chat" }),
    /browser runtime was reset after its script bridge failed \(Unexpected end of input\)\. 1 browser operation\(s\) had already run and were not repeated/,
  );
  assert.deepEqual(calls, ["act"], "the click ran once");
  assert.equal(windows.length, 1, "no retry window");
  assert.equal(windows[0].isDestroyed(), true);
});

test("a bridge that keeps failing returns a clear reset error instead of the bare message", async () => {
  const { runner, windows } = await setup([
    () => ({ bridgeError: "Unexpected end of input" }),
    () => ({ bridgeError: "Unexpected end of input" }),
  ]);
  await assert.rejects(runner.execute("await browser.tabs()", { scope: "chat" }), /reset twice because its script bridge kept failing \(Unexpected end of input\)/);
  assert.equal(windows.length, 2);
  assert.ok(windows.every((window) => window.isDestroyed()));
});

test("a crashed script renderer fails fast and recovers instead of waiting for the timeout", async () => {
  const { runner, windows, events } = await setup(
    [
      (window) => {
        setTimeout(() => window.webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 11 }), 10);
        return new Promise(() => {});
      },
      () => ({ text: "recovered" }),
    ],
    { timeoutMs: 5000 },
  );
  const started = Date.now();
  assert.deepEqual(await runner.execute("await browser.tabs()", { scope: "chat" }), { text: "recovered" });
  assert.ok(Date.now() - started < 1000);
  assert.equal(windows[0].isDestroyed(), true);
  assert.ok(events.some((entry) => entry.event === "renderer-gone" && entry.reason === "crashed" && entry.exitCode === 11));
});

test("Stop aborts a running script right away and tears down its window", async () => {
  const { runner, windows } = await setup([() => new Promise(() => {})], { timeoutMs: 5000 });
  const controller = new AbortController();
  const running = runner.execute("await tab.ax.click(1)", { scope: "chat", signal: controller.signal });
  await new Promise((resolve) => setTimeout(resolve, 10));
  controller.abort();
  await assert.rejects(running, /Browser script stopped/);
  assert.equal(windows[0].isDestroyed(), true);
  await assert.rejects(runner.execute("text(1)", { scope: "chat", signal: controller.signal }), /aborted/i);
  assert.deepEqual(await runner.execute("text(1)", { scope: "chat" }), { text: "default" }, "the scope is free again");
});

test("script windows load a private copy of the preload and page, so replacing the app bundle cannot change them", async () => {
  const { runner, windows, assetDirectory } = await setup([]);
  await runner.execute("text(1)", { scope: "one" });
  const preload = windows[0].options.webPreferences.preload;
  assert.equal(preload, join(assetDirectory, "browser-script-preload.cjs"));
  assert.equal(windows[0].loaded, join(assetDirectory, "browser-script.html"));
  const original = await readFile(new URL("../electron/computers/browser-script-preload.cjs", import.meta.url));
  assert.deepEqual(await readFile(preload), original);
  await rm(preload);
  await runner.execute("text(1)", { scope: "two" });
  assert.deepEqual(await readFile(preload), original, "a missing copy is restored from memory");
});

test("the operation handler logs entry, exit and errors with their stack", async () => {
  const { runner, invoke, windows, events } = await setup([
    async (window, runId) => {
      await invoke(window, runId, "tabs");
      return { text: "ok" };
    },
  ]);
  await runner.execute("await browser.tabs()", { scope: "chat" });
  assert.deepEqual(events.filter((entry) => entry.event.startsWith("operation-")).map((entry) => entry.event), ["operation-start", "operation-end"]);
  await assert.rejects(invoke(windows[0], "not-a-run"), /Inactive browser script/);
  const failure = events.find((entry) => entry.event === "operation-failed");
  assert.equal(failure.error, "Inactive browser script.");
  assert.match(failure.stack, /browser-script-runner\.mjs/);
});

test("a script syntax error reports the renderer's message instead of resetting the runtime", async () => {
  const { runner, events } = await setup([
    (window) => {
      window.webContents.emit("console-message", { level: "error", message: "Uncaught SyntaxError: Unexpected end of input" });
      throw new Error("Script failed to execute, this normally means an error was thrown. Check the renderer console for the error.");
    },
  ]);
  await assert.rejects(runner.execute("text(", { scope: "chat" }), /Script failed to execute.*Uncaught SyntaxError: Unexpected end of input/);
  assert.ok(events.some((entry) => entry.event === "execute-rejected"));
  assert.ok(!events.some((entry) => entry.event === "runtime-reset"));
});

async function runSource(invoke, code, options) {
  const window = { outpostBrowserScript: { invoke } };
  return vm.runInNewContext(browserScriptSource("00000000-0000-4000-8000-000000000000", code, options), { window, structuredClone });
}

test("the sandbox reports invoke failures that never reached the handler as bridge errors", async () => {
  const options = { handlerErrorPrefix: PREFIX };
  const code = "try { await browser.tabs(); } catch (error) { text('caught ' + error.message); }";
  const bare = await runSource(async () => { throw new Error("Unexpected end of input"); }, code, options);
  assert.equal(bare.bridgeError, "Unexpected end of input", "a script that catches the error still reports it");
  assert.equal(bare.text, "caught Browser runtime bridge failed: Unexpected end of input");

  const handled = await runSource(async () => { throw new Error(`${PREFIX}Error: Inactive browser script.`); }, code, options);
  assert.equal(handled.bridgeError, undefined, "handler errors are ordinary script errors");

  const missing = await vm.runInNewContext(browserScriptSource("00000000-0000-4000-8000-000000000000", code, options), { window: {}, structuredClone });
  assert.equal(missing.bridgeError, "The browser script bridge is missing.");

  const web = await runSource(async () => { throw new Error("Inactive browser script."); }, code);
  assert.equal(web.bridgeError, undefined, "without a prefix (the web build) nothing is classified");
  assert.equal(web.text, "caught Inactive browser script.");
});

test("a script returns every screenshot it shows, up to the latest four", async () => {
  const two = await runSource(async () => ({}), "image('data:image/png;base64,AAA'); image('data:image/png;base64,BBB'); text('done');");
  assert.deepEqual([...two.imageDataUrls], ["data:image/png;base64,AAA", "data:image/png;base64,BBB"], "two image() calls return two images");
  assert.equal(two.imageDataUrl, "data:image/png;base64,BBB", "the single-image field still holds the latest");
  const many = await runSource(async () => ({}), "for (const id of ['A','B','C','D','E','F']) image('data:image/png;base64,' + id);");
  assert.deepEqual([...many.imageDataUrls].map((url) => url.slice(-1)), ["C", "D", "E", "F"]);
});

test("chats sharing a folder's pane get their own script sandbox and run at once", async () => {
  let finishFirst;
  const assetDirectory = await mkdtemp(join(tmpdir(), "orbit-script-runner-test-"));
  assetDirectories.push(assetDirectory);
  const fake = fakeElectron([
    () => new Promise((resolve) => { finishFirst = () => resolve({ text: "chat a" }); }),
    async (window, runId) => { await fake.invoke(window, runId, "tabs"); return { text: "chat b" }; },
  ]);
  const inputs = [];
  const runner = createScriptRunner({ execute: async (operation, input) => (inputs.push(input), { tabs: [] }) }, fake.electron, { assetDirectory, log: () => {} });
  const first = runner.execute("await new Promise(() => {})", { scope: "folder-pane", sandbox: "thread-a" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const second = await runner.execute("await browser.tabs()", { scope: "folder-pane", sandbox: "thread-b" });
  assert.equal(second.text, "chat b", "the second chat is not blocked by the first chat's running script");
  assert.equal(inputs[0].scope, "folder-pane", "its tabs still open in the folder's pane");
  assert.equal(fake.windows.length, 2, "each chat has its own sandbox window, so its globalThis is its own");
  await assert.rejects(runner.execute("1", { scope: "folder-pane", sandbox: "thread-a" }), /already has a running browser script/, "one chat still runs one script at a time");
  finishFirst();
  assert.equal((await first).text, "chat a");
});

test("a helper saved on globalThis in one call prints into the call that runs it later", async () => {
  const window = { outpostBrowserScript: { invoke: async () => ({}) } };
  const context = vm.createContext({ window, structuredClone });
  const run = (code) => vm.runInContext(browserScriptSource("00000000-0000-4000-8000-000000000000", code), context);
  const first = await run("globalThis.step = (label) => { text('check ' + label); image('data:image/png;base64,' + label); }; step('one');");
  assert.equal(first.text, "check one");
  const second = await run("step('two');");
  assert.equal(second.text, "check two", "the reused helper's text() reaches the second call, not the finished first one");
  assert.deepEqual([...second.imageDataUrls], ["data:image/png;base64,two"], "and so does its image()");
  assert.equal(first.text, "check one", "the first call's output is unchanged");
});
