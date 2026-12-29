import { APP_NAME, APP_SLUG } from "../../src/appIdentity.js";
import { spawn as spawnProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createInterface } from "node:readline";
import { resolveCodexExecutable } from "./codex-executable.mjs";

const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
const STDERR_TAIL = 4_000;

function rpcError(error) {
  const message = typeof error?.message === "string" && error.message ? error.message : "Codex rejected the request.";
  return Object.assign(new Error(message), { code: error?.code, data: error?.data });
}

/**
 * One `codex app-server` process shared by every ChatGPT run, side job, and
 * status read. It speaks JSON-RPC over stdio, one message per line. Codex keeps
 * its own sign-in and sessions in `codexHome` (Outpost's own folder, never the
 * user's `~/.codex`), so the user's personal Codex config, MCP servers, and
 * skills stay out of Outpost runs. Outpost never reads the credentials there.
 *
 * Requests Codex sends back (tool calls, approvals) name their thread, and go
 * to the handler the run registered for that thread. The process starts on the
 * first request and starts again after it exits.
 */
export function createCodexAppServer({
  codexHome = "",
  resolveExecutable = resolveCodexExecutable,
  spawnImpl = spawnProcess,
  env = process.env,
  clientInfo = { name: APP_SLUG, title: APP_NAME, version: "desktop" },
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
} = {}) {
  let child = null;
  let ready = null;
  let nextId = 0;
  let stderr = "";
  const pending = new Map();
  const notificationListeners = new Set();
  const exitListeners = new Set();
  const threadHandlers = new Map();
  let runningVersion = "";
  let restartWanted = false;
  let restartedFor = "";
  let holds = 0;

  /** Anything that would fail if Codex stopped now. Runs, side jobs and sign-in all listen for its exit. */
  const isBusy = () => pending.size > 0 || exitListeners.size > 0 || holds > 0;

  /** Waits a tick, so a job between two requests has registered its listener. */
  function restartIfIdle() {
    if (!restartWanted) return;
    setImmediate(() => {
      if (restartWanted && !isBusy()) close();
    });
  }

  function close() {
    const proc = child;
    if (!proc) return;
    exited("Codex was closed.");
    try { proc.kill(); } catch { /* already gone */ }
  }

  function write(message) {
    if (!child?.stdin?.writable) throw new Error("Codex is not running.");
    child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  function reply(id, result, error) {
    try {
      write(error ? { id, error: { code: error.code ?? -32000, message: error.message || "Request failed" } } : { id, result });
    } catch {
      // The process exited; its runs are already failing.
    }
  }

  async function answerServerRequest(message) {
    const threadId = message.params?.threadId || message.params?.conversationId || "";
    const handler = threadHandlers.get(threadId);
    if (!handler) {
      reply(message.id, null, { code: -32601, message: `Outpost has no handler for ${message.method}.` });
      return;
    }
    try {
      reply(message.id, await handler(message.method, message.params || {}));
    } catch (error) {
      reply(message.id, null, { code: error?.code ?? -32000, message: error?.message || String(error) });
    }
  }

  function handleLine(line) {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.id != null && !message.method) {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      restartIfIdle();
      clearTimeout(entry.timer);
      if (message.error) entry.reject(rpcError(message.error));
      else entry.resolve(message.result);
      return;
    }
    if (message.id != null && message.method) {
      void answerServerRequest(message);
      return;
    }
    if (message.method) {
      for (const listener of [...notificationListeners]) {
        try {
          listener(message.method, message.params || {});
        } catch (error) {
          console.warn("Outpost Codex listener failed:", error.message);
        }
      }
    }
  }

  function exited(reason) {
    const detail = stderr.trim().split("\n").filter(Boolean).at(-1) || "";
    const error = new Error(reason || (detail ? `Codex stopped: ${detail}` : "Codex stopped unexpectedly."));
    child = null;
    ready = null;
    runningVersion = "";
    restartWanted = false;
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    pending.clear();
    for (const listener of [...exitListeners]) listener(error);
  }

  function rawRequest(method, params, { timeoutMs = requestTimeoutMs, signal } = {}) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs > 0
        ? setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Codex did not answer ${method} in time.`));
        }, timeoutMs)
        : null;
      timer?.unref?.();
      pending.set(id, { resolve, reject, timer });
      signal?.addEventListener("abort", () => {
        if (!pending.has(id)) return;
        pending.delete(id);
        clearTimeout(timer);
        reject(Object.assign(new Error("Run stopped"), { name: "AbortError" }));
      }, { once: true });
      try {
        write({ id, method, ...(params === undefined ? {} : { params }) });
      } catch (error) {
        pending.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  function start() {
    if (ready) return ready;
    const executable = resolveExecutable();
    if (!executable) {
      return Promise.reject(Object.assign(new Error("Outpost couldn't find Codex on this Mac. Install the Codex CLI, then try again."), { code: "CODEX_MISSING" }));
    }
    if (codexHome) mkdirSync(codexHome, { recursive: true });
    stderr = "";
    const proc = spawnImpl(executable, ["app-server"], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...env, ...(codexHome ? { CODEX_HOME: codexHome } : {}) },
    });
    child = proc;
    proc.stderr?.on("data", (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-STDERR_TAIL);
    });
    proc.on("error", (error) => {
      if (child === proc) exited(error.code === "ENOENT" ? "Outpost couldn't find Codex on this Mac. Install the Codex CLI, then try again." : error.message);
    });
    proc.on("exit", (code) => {
      if (child === proc) exited(code ? `Codex exited (${code}).` : "");
    });
    createInterface({ input: proc.stdout }).on("line", handleLine);
    ready = rawRequest("initialize", {
      clientInfo,
      capabilities: { experimentalApi: true },
    }).then((result) => {
      runningVersion = String(result?.userAgent || "").match(/\/(\d+\.\d+\.\d+)/)?.[1] || "";
      write({ method: "initialized" });
      return result;
    }).catch((error) => {
      if (child === proc) {
        try { proc.kill(); } catch { /* already gone */ }
        exited(error.message);
      }
      throw error;
    });
    return ready;
  }

  return {
    codexHome,
    /** The `initialize` result: user agent and Codex home. Starts Codex when needed. */
    start,
    async request(method, params, options = {}) {
      await start();
      return rawRequest(method, params, options);
    },
    notify(method, params) {
      write({ method, ...(params === undefined ? {} : { params }) });
    },
    /** `listener(method, params)` for every notification. Returns an unsubscribe. */
    onNotification(listener) {
      notificationListeners.add(listener);
      return () => notificationListeners.delete(listener);
    },
    /** `listener(error)` when the Codex process exits. Returns an unsubscribe. */
    onExit(listener) {
      exitListeners.add(listener);
      return () => {
        exitListeners.delete(listener);
        restartIfIdle();
      };
    },
    /** Answers Codex's requests about one thread: tool calls and approvals. Returns an unsubscribe. */
    handleThread(threadId, handler) {
      threadHandlers.set(threadId, handler);
      return () => {
        if (threadHandlers.get(threadId) === handler) threadHandlers.delete(threadId);
      };
    },
    isRunning() {
      return Boolean(child);
    },
    isBusy,
    /** Keeps Codex running through a job that pauses between requests. Returns a release. */
    hold() {
      let held = true;
      holds += 1;
      return () => {
        if (!held) return;
        held = false;
        holds -= 1;
        restartIfIdle();
      };
    },
    /**
     * Moves to the Codex on disk (`version`) after an update. An idle process
     * closes now and the next request starts the new one; a busy one closes when
     * its work ends. Tried once per version, in case the two never agree.
     */
    useVersion(version) {
      if (!child || !version || !runningVersion || version === runningVersion || version === restartedFor) return;
      restartedFor = version;
      restartWanted = true;
      if (!isBusy()) close();
    },
    close,
  };
}
