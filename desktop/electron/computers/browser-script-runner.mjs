import { browserScriptSource } from "./browser-script-source.mjs";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const directory = dirname(fileURLToPath(import.meta.url));
const OPERATIONS = new Set(["tabs", "open", "group", "query", "inspect", "act", "batch", "focus", "keep_open", "close", "logs", "mobile", "record_proof"]);
export const BROWSER_SCRIPT_CHANNEL = "outpost-browser:script-operation";
/** Electron's sandboxed ipcRenderer.invoke prefixes every error a main-process handler throws with this. */
const HANDLER_ERROR_PREFIX = `Error invoking remote method '${BROWSER_SCRIPT_CHANNEL}': `;
const ASSETS = ["browser-script-preload.cjs", "browser-script.html"];

/**
 * Copies the sandbox preload and page out of the app bundle once, at startup.
 * Electron caches each asar header for the life of the process, so when Outpost.app
 * is replaced while running, later reads from the archive return bytes from the
 * wrong offsets. A script window created after that got a preload whose lazily
 * compiled invoke failed with "Unexpected end of input" or crashed the renderer.
 */
function createScriptAssets(assetDirectory) {
  const sources = Object.fromEntries(ASSETS.map((name) => [name, readFileSync(join(directory, name))]));
  let target = assetDirectory;
  return {
    ensure() {
      target ||= mkdtempSync(join(tmpdir(), "outpost-browser-script-"));
      for (const name of ASSETS) {
        const file = join(target, name);
        if (!existsSync(file) || !readFileSync(file).equals(sources[name])) writeFileSync(file, sources[name]);
      }
      return { preload: join(target, "browser-script-preload.cjs"), page: join(target, "browser-script.html") };
    },
    dispose() {
      if (target && !assetDirectory) rmSync(target, { recursive: true, force: true });
    },
  };
}

function errorDetails(error) {
  return { error: String(error?.message || error), stack: error?.stack ? String(error.stack).slice(0, 4000) : undefined };
}

const IDLE_CLOSE_MS = 30 * 60_000;

/**
 * Persistent JavaScript runs in a sandboxed renderer, never in Electron's main process.
 * Electron's BrowserWindow and ipcMain are passed in so the recovery path can be tested.
 */
export function createScriptRunner(service, { BrowserWindow, ipcMain }, { timeoutMs = 25000, idleCloseMs = IDLE_CLOSE_MS, log = () => {}, assetDirectory = "" } = {}) {
  const contexts = new Map();
  const active = new Map();
  const executing = new Set();
  const idleTimers = new Map();
  const consoleErrors = new WeakMap();
  const assets = createScriptAssets(assetDirectory);
  const write = (event, details) => {
    try {
      log(event, details);
    } catch {}
  };
  async function handleOperation(event, request) {
    const run = active.get(request?.runId);
    const operation = request?.operation;
    const started = Date.now();
    write("operation-start", { runId: request?.runId, operation, scope: run?.scope });
    try {
      if (!run || event.sender !== run.window.webContents || event.senderFrame !== event.sender.mainFrame)
        throw new Error("Inactive browser script.");
      if (!OPERATIONS.has(operation)) throw new Error("Unknown browser operation.");
      // Scripts may mark steps in a proof clip; starting and saving one stays with browser_record_proof.
      if (operation === "record_proof" && request.input?.action !== "step") throw new Error("Start and stop proof recordings with browser_record_proof.");
      run.operations++;
      const result = await service.execute(
        operation,
        { ...request.input, scope: run.scope, userChrome: run.userChrome, turn: run.turn },
        { signal: run.controller.signal, sandbox: run.sandbox },
      );
      write("operation-end", { runId: request.runId, operation, ms: Date.now() - started, ...(result?.error ? { error: String(result.error) } : {}) });
      return result;
    } catch (error) {
      write("operation-failed", { runId: request?.runId, operation, ms: Date.now() - started, ...errorDetails(error) });
      throw error;
    }
  }
  /** Replacing the handler is idempotent, so a reset never leaves the channel unhandled. */
  function registerHandler() {
    ipcMain.removeHandler(BROWSER_SCRIPT_CHANNEL);
    ipcMain.handle(BROWSER_SCRIPT_CHANNEL, handleOperation);
  }
  registerHandler();
  function closeContext(scope, window = contexts.get(scope)) {
    if (contexts.get(scope) === window) contexts.delete(scope);
    if (window && !window.isDestroyed()) window.destroy();
  }
  function cancelIdleClose(scope) {
    clearTimeout(idleTimers.get(scope));
    idleTimers.delete(scope);
  }
  /** Each chat holds a hidden renderer. One left idle gives its memory back and restarts on its next script. */
  function closeWhenIdle(scope) {
    cancelIdleClose(scope);
    const timer = setTimeout(() => {
      idleTimers.delete(scope);
      if (!executing.has(scope)) closeContext(scope);
    }, idleCloseMs);
    timer.unref?.();
    idleTimers.set(scope, timer);
  }
  function watch(window, scope) {
    const contents = window.webContents;
    contents.on("render-process-gone", (_event, details = {}) => {
      write("renderer-gone", { scope, reason: details.reason, exitCode: details.exitCode });
      for (const run of active.values()) if (run.window === window) run.fail(`renderer ${details.reason || "exited"}`);
    });
    contents.on("preload-error", (_event, preloadPath, error) => write("preload-error", { scope, preloadPath, ...errorDetails(error) }));
    contents.on("console-message", (details = {}) => {
      if (details.level !== "error") return;
      const message = String(details.message || "").slice(0, 2000);
      consoleErrors.set(window, message);
      write("console-error", { scope, message, line: details.lineNumber, source: details.sourceId });
    });
  }
  async function context(scope) {
    const existing = contexts.get(scope);
    if (existing && !existing.isDestroyed()) return existing;
    if (contexts.size >= 8) {
      const idle = [...contexts].find(([key]) => !executing.has(key));
      if (idle) closeContext(idle[0], idle[1]);
    }
    const files = assets.ensure();
    const window = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: files.preload,
        partition: `outpost-browser-script-${randomUUID()}`,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        backgroundThrottling: false,
      },
    });
    watch(window, scope);
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    window.webContents.session.webRequest.onBeforeRequest(
      { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*", "file://*/*"] },
      (details, callback) => callback({ cancel: details.url !== pathToFileURL(files.page).href }),
    );
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    try {
      await window.loadFile(files.page);
    } catch (error) {
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    contexts.set(scope, window);
    return window;
  }
  /** One run in one window. Resolves with the result or with the reason the bridge failed. */
  async function attempt(code, { scope, sandbox, signal, userChrome, turn }) {
    const window = await context(sandbox);
    const runId = randomUUID();
    const controller = new AbortController();
    let fail;
    const bridgeFailed = new Promise((resolve) => {
      fail = (reason) => resolve({ bridgeError: reason });
    });
    const run = { window, scope, sandbox, controller, userChrome: userChrome === "prefer" ? "prefer" : Boolean(userChrome), turn, operations: 0, fail };
    active.set(runId, run);
    let timer;
    let stopped;
    const stop = () => {
      controller.abort();
      closeContext(sandbox, window);
    };
    const onAbort = () => {
      stop();
      stopped?.(new Error("Browser script stopped. Inspect tabs before continuing; completed actions were not rolled back."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      signal?.throwIfAborted();
      const outcome = await Promise.race([
        window.webContents.executeJavaScript(browserScriptSource(runId, code, { handlerErrorPrefix: HANDLER_ERROR_PREFIX })).then(
          ({ bridgeError, ...result } = {}) => (bridgeError ? { bridgeError } : { result }),
          (error) => {
            const consoleError = consoleErrors.get(window);
            write("execute-rejected", { runId, scope, ...errorDetails(error), consoleError });
            if (window.isDestroyed() || window.webContents.isCrashed?.()) return { bridgeError: error.message };
            // A syntax error in the agent's code rejects the whole script; the renderer console has the real message.
            throw new Error(consoleError ? `${error.message} ${consoleError}` : error.message);
          },
        ),
        bridgeFailed,
        new Promise((_, reject) => {
          stopped = reject;
        }),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            write("timeout", { runId, scope, operations: run.operations });
            reject(
              new Error(
                "Browser script timed out and was stopped. Inspect tabs before continuing; completed actions were not rolled back.",
              ),
            );
            stop();
          }, timeoutMs);
        }),
      ]);
      if (outcome.bridgeError) write("bridge-failed", { runId, scope, error: outcome.bridgeError, operations: run.operations });
      return { ...outcome, operations: run.operations };
    } finally {
      controller.abort();
      clearTimeout(timer);
      active.delete(runId);
      signal?.removeEventListener("abort", onAbort);
    }
  }
  function reset(scope, reason) {
    closeContext(scope);
    registerHandler();
    assets.ensure();
    write("runtime-reset", { scope, reason });
  }
  return {
    /**
     * `scope` is the pane new tabs open in, which every chat in a folder shares.
     * `sandbox` is the chat: its globalThis and its one running script. It
     * defaults to the scope so callers without chats keep one sandbox per pane.
     */
    async execute(code, { scope = "default", sandbox = scope, signal, userChrome = false, turn = "" } = {}) {
      if (typeof code !== "string" || code.length > 24000)
        throw new Error("Browser scripts must be at most 24000 characters.");
      if (executing.has(sandbox)) throw new Error("This conversation already has a running browser script.");
      signal?.throwIfAborted();
      executing.add(sandbox);
      cancelIdleClose(sandbox);
      try {
        const first = await attempt(code, { scope, sandbox, signal, userChrome, turn });
        if (!first.bridgeError) return first.result;
        reset(sandbox, first.bridgeError);
        // Retry only when nothing reached the browser, so no action can be replayed.
        if (first.operations > 0 || signal?.aborted)
          throw new Error(
            `Outpost's browser runtime was reset after its script bridge failed (${first.bridgeError}). ${first.operations} browser operation(s) had already run and were not repeated or rolled back. Inspect tabs, then continue from the last observation.`,
          );
        const second = await attempt(code, { scope, sandbox, signal, userChrome, turn });
        if (!second.bridgeError) return second.result;
        reset(sandbox, second.bridgeError);
        throw new Error(
          `Outpost's browser runtime was reset twice because its script bridge kept failing (${second.bridgeError}). ${second.operations ? `${second.operations} browser operation(s) had already run and were not rolled back. ` : ""}Use browser_inspect and the other browser tools for now; restarting Outpost clears this.`,
        );
      } finally {
        executing.delete(sandbox);
        closeWhenIdle(sandbox);
      }
    },
    dispose() {
      for (const timer of idleTimers.values()) clearTimeout(timer);
      idleTimers.clear();
      for (const run of active.values()) run.controller.abort();
      active.clear();
      for (const window of contexts.values()) if (!window.isDestroyed()) window.destroy();
      contexts.clear();
      ipcMain.removeHandler(BROWSER_SCRIPT_CHANNEL);
      assets.dispose();
    },
  };
}
