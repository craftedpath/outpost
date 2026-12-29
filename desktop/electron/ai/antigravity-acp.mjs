import { APP_NAME, APP_SLUG } from "../../src/appIdentity.js";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

/**
 * The Google link `agy acp --login` prints. It must be Google's OAuth screen
 * with PKCE that returns to Antigravity's own callback page, which shows the
 * code the user pastes back.
 */
export function antigravityLoginUrl(line) {
  const value = String(line || "").trim();
  if (!value.startsWith("https://accounts.google.com/") || value.length > 16_384 || /\s/.test(value)) return "";
  try {
    const url = new URL(value);
    const params = url.searchParams;
    if (!["/o/oauth2/auth", "/o/oauth2/v2/auth"].includes(url.pathname) || url.username || url.password || url.hash
      || ["state", "redirect_uri", "response_type", "code_challenge"].some((key) => params.getAll(key).length !== 1)
      || params.get("response_type") !== "code"
      || !/^https:\/\/antigravity\.google\/[\w/-]*$/.test(params.get("redirect_uri"))) return "";
    return url.href;
  } catch {
    return "";
  }
}

function loginFailure(output) {
  const line = output.split("\n").map((entry) => entry.trim()).filter(Boolean).reverse()
    .find((entry) => /^(couldn't log in|login cancelled|error)/i.test(entry));
  if (/invalid_grant|malformed auth code/i.test(line || "")) return new Error("Google didn't accept that code. Sign in again and paste the new code.");
  return new Error(line ? `Antigravity sign-in failed: ${line}` : "Antigravity sign-in did not finish.");
}

/**
 * Google sign-in through `agy acp --login`. AGY refuses ACP `authenticate` in
 * its SSH mode, which Outpost uses for the file token store, so it signs in the
 * way it does over SSH: it prints a Google link, the user signs in, and pastes
 * the code Google's page shows. `onCodeRequest(submit)` hands Outpost the
 * function that sends that code. Resolves once AGY has saved the sign-in.
 */
export async function runAntigravityLogin(processOptions, {
  signal, onAuthorizationUrl, onCodeRequest, spawnImpl = spawn, timeoutMs = 15 * 60_000,
} = {}) {
  signal?.throwIfAborted();
  const { executable, cwd, env } = processOptions;
  const child = spawnImpl(executable, ["acp", "--login"], {
    cwd, env, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
  });
  let output = "";
  let linkOpened = false;
  let codeSent = false;

  function terminate() {
    try {
      if (!child.pid) return;
      if (process.platform === "win32") child.kill("SIGTERM");
      else process.kill(-child.pid, "SIGTERM");
    } catch {
      // Already exited.
    }
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (error) {
        terminate();
        reject(error);
      } else {
        resolve();
      }
    };
    const timer = setTimeout(() => finish(new Error("Google sign-in timed out. Try signing in again.")), timeoutMs);
    timer.unref?.();
    const abort = () => finish(signal.reason || new Error("Antigravity setup canceled."));
    signal?.addEventListener("abort", abort, { once: true });

    const submit = (code) => {
      const value = String(code || "").trim();
      if (!value || value.length > 8_192 || /[\r\n]/.test(value)) throw new Error("Paste the code Google shows after you sign in.");
      if (settled || codeSent) throw new Error("Antigravity is not waiting for a code.");
      codeSent = true;
      child.stdin.write(`${value}\n`);
    };

    const read = (chunk) => {
      output = `${output}${chunk}`.slice(-16_384);
      if (linkOpened) return;
      // Only whole lines: a link cut between chunks could still parse.
      const url = output.split("\n").slice(0, -1).map(antigravityLoginUrl).find(Boolean);
      if (!url) return;
      linkOpened = true;
      Promise.resolve()
        .then(() => onCodeRequest?.(submit))
        .then(() => onAuthorizationUrl?.(url))
        .catch(() => finish(new Error("Outpost couldn't open Google sign-in.")));
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.stdin.on("error", () => {});
    child.on("error", () => finish(new Error("Outpost couldn't start the Antigravity CLI.")));
    child.on("close", (code) => finish(code === 0 && codeSent ? null : loginFailure(output)));
  });
}

/** One ACP child per operation. Only the run that owns it can send requests. */
export async function withAntigravityAcp(processOptions, operation, {
  signal, onUpdate, onPermission, spawnImpl = spawn,
} = {}) {
  signal?.throwIfAborted();
  const { executable, cwd, env } = processOptions;
  const child = spawnImpl(executable, ["acp", "--include-default-customizations=false", "--process-per-session"], {
    cwd, env, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map();
  let sequence = 0;
  let closed = false;
  let cancellation = null;
  let shutdownError;

  function write(message) {
    if (!closed) child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  function terminate(signalName = "SIGTERM") {
    try {
      if (!child.pid) return;
      if (process.platform === "win32") child.kill(signalName);
      else process.kill(-child.pid, signalName);
    } catch {
      // The process group has already exited.
    }
  }

  function close(error) {
    if (closed) return;
    closed = true;
    shutdownError = error;
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(error);
    }
    pending.clear();
    lines.close();
    child.stdin.destroy();
    terminate();
  }

  const exit = new Promise((resolve) => child.once("close", resolve));
  child.on("error", () => close(new Error("Outpost couldn't start the Antigravity CLI.")));
  child.stdin.on("error", () => close(new Error("Antigravity closed its connection.")));
  child.on("exit", () => close(signal?.reason || new Error("Antigravity stopped before replying.")));

  const client = {
    request(method, params = {}, timeoutMs = 25_000) {
      if (closed) return Promise.reject(shutdownError);
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        const timer = timeoutMs > 0 ? setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Antigravity timed out during ${method}.`));
        }, timeoutMs) : null;
        pending.set(id, { resolve, reject, timer });
        write({ id, method, params });
      });
    },
    notify(method, params) {
      write({ method, params });
    },
    onCancel(callback) {
      cancellation = callback;
    },
  };

  const abort = () => {
    cancellation?.();
    close(signal.reason);
  };
  signal?.addEventListener("abort", abort, { once: true });

  lines.on("line", (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message?.method === "session/update") {
      onUpdate?.(message.params);
    } else if (message?.method && message.id != null) {
      if (message.method !== "session/request_permission") {
        write({ id: message.id, error: { code: -32601, message: "This ACP client request is unavailable." } });
        return;
      }
      Promise.resolve().then(() => onPermission?.(message.params)).catch(() => null).then((optionId) => {
        const outcome = optionId && !signal?.aborted ? { outcome: "selected", optionId } : { outcome: "cancelled" };
        write({ id: message.id, result: { outcome } });
      });
    } else if (pending.has(message?.id)) {
      const { resolve, reject, timer } = pending.get(message.id);
      pending.delete(message.id);
      clearTimeout(timer);
      if (message.error) {
        reject(Object.assign(new Error(message.error.message || "Antigravity rejected the request."), { code: message.error.code }));
      } else {
        resolve(message.result);
      }
    }
  });

  try {
    const initialized = await client.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: { auth: {}, fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: APP_SLUG, title: APP_NAME, version: "desktop" },
    });
    if (initialized?.protocolVersion !== 1) throw new Error("This Antigravity CLI speaks an unsupported ACP version.");
    return await operation(client, initialized);
  } finally {
    signal?.removeEventListener("abort", abort);
    close(new Error("Antigravity connection closed."));
    const force = setTimeout(() => terminate("SIGKILL"), 750);
    await exit;
    clearTimeout(force);
  }
}
