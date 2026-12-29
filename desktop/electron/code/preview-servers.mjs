import { execFile, spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { STORE_NAME } from "../../src/appIdentity.js";
import { sandboxWritableRoots, seatbeltProfile, shellSandboxAvailable } from "../ai/shell-sandbox.mjs";
import { shellSandboxRequested } from "../ai/tool-policy.mjs";
import { isFolderRun } from "./code-mode.mjs";
import { resolveHarnessPath } from "./code-paths.mjs";
import { parseLsofCwd, parseLsofListen } from "./node-processes.mjs";
import { posixShQuote, resolveLoginShell } from "./terminal-session.mjs";

const tool = {
  type: "function", name: "preview_server", title: "Local preview server",
  description: "Find, start or verify a local preview that stays up across turns until Outpost quits. First pass just directory to discover listeners. Pass the exact page URL to check an existing server. Include command to start one only if the port is free. Open the returned URL with browser_open or browser.open, check the content and link it first in your reply. Outpost shows that preview and keeps its tab for revisions.",
  parameters: {
    type: "object", additionalProperties: false,
    properties: {
      directory: { type: "string", description: "Server working directory relative to the open folder, defaults to ." },
      url: { type: "string", description: "Exact HTTP localhost, 127.0.0.1 or [::1] URL including port, path, query and fragment." },
      command: { type: "string", description: "Foreground dev command bound to loopback and this fixed port, e.g. npm run dev -- --host 127.0.0.1 --port 5173 --strictPort. No backgrounding or setup commands." },
    },
  },
  policy: { source: "preview" },
};

const run = promisify(execFile);
async function inspect(file, args) {
  try {
    return (await run(file, args, { timeout: 4000, maxBuffer: 8 * 1024 * 1024 })).stdout;
  } catch (error) {
    if (file === "lsof" && error.code === 1 && !error.stderr) return error.stdout;
    throw new Error("Could not verify preview process ownership with " + file);
  }
}

// Include non-Node servers too. A matching port alone can belong to a different
// checkout, or to an agent command that will disappear during turn cleanup.
async function listeners(port) {
  const sockets = parseLsofListen(await inspect("lsof", ["-nP", port ? "-iTCP:" + port : "-iTCP", "-sTCP:LISTEN", "-Fpn"]));
  if (!sockets.size) return [];
  const [dirs, ps] = await Promise.all([
    inspect("lsof", ["-a", "-d", "cwd", "-Fpn", "-p", [...sockets.keys()].join(",")]),
    inspect("ps", ["-axww", "-o", "pid=,ppid=,pgid=,comm="]),
  ]);
  const cwd = parseLsofCwd(dirs);
  const processes = new Map();
  for (const line of ps.split("\n")) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/);
    if (match) processes.set(+match[1], { parent: +match[2], group: +match[3], name: basename(match[4]) });
  }
  function temporary(pid) {
    const seen = new Set();
    while (pid !== process.pid && processes.has(pid) && !seen.has(pid)) {
      seen.add(pid);
      const row = processes.get(pid);
      if (/^(codex|claude|agy)(-|$)/i.test(row.name)) return true;
      pid = row.parent;
    }
    return false;
  }
  return [...sockets].flatMap(([pid, ports]) => ports.map((socket) => ({
    ...socket, pid, cwd: cwd.get(pid), group: processes.get(pid)?.group, temporary: temporary(pid),
  })));
}

function launch({ root, cwd, command, sandboxed, userDataPath }) {
  const shell = resolveLoginShell();
  // Keep the shell waiting so the Node process menu recognizes user servers.
  const args = ["-lc", "cd -- " + posixShQuote(cwd) + " || exit 1\n" + command + "\nexit $?"];
  if (sandboxed) {
    if (!shellSandboxAvailable()) throw new Error("The shell sandbox is unavailable for this preview.");
    const deniedReads = [join(userDataPath, STORE_NAME + ".json"), join(userDataPath, "pi/auth.json"),
      join(userDataPath, "codex/auth.json"), join(homedir(), ".codex/auth.json"), join(homedir(), ".claude/.credentials.json")];
    args.unshift("-p", seatbeltProfile({ writableRoots: sandboxWritableRoots({ cwd: root }), deniedReads }), shell);
  }
  return spawn(sandboxed ? "/usr/bin/sandbox-exec" : shell, args, {
    cwd, detached: true, stdio: ["ignore", "pipe", "pipe"],
  });
}

function stop(child) {
  if (!child.pid || child.exitCode != null || child.signalCode) return;
  try { process.kill(-child.pid, "SIGTERM"); }
  catch (error) { if (error.code !== "ESRCH") throw error; }
}

async function verify(url, signal, deadline = 0) {
  // Some dev servers bind before the first compile finishes.
  for (;;) {
    const probe = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    const response = await fetch(url, { redirect: "manual", signal: probe }).catch((error) => {
      if (signal.aborted || Date.now() >= deadline) throw error;
    });
    await response?.body?.cancel();
    if (response?.ok) return response.status;
    if (response && (response.status !== 503 || Date.now() >= deadline)) {
      throw new Error("Preview returned HTTP " + response.status + ". Check the exact page path and any redirect.");
    }
    await delay(300, undefined, { signal });
  }
}

// The host owns process groups. Run signals only cancel pending starts and probes.
export function createPreviewServers({ startupMs = 30000 } = {}) {
  const owned = new Map();
  const pending = new Map();
  const lifetime = new AbortController();

  async function ensure(options, url, signal) {
    const { cwd, command } = options;
    const port = Number(url.port);
    const existing = await listeners(port);
    signal.throwIfAborted();
    if (existing.length) {
      const managed = owned.get(port);
      const ours = managed && managed.cwd === cwd && existing.every((item) => item.group === managed.child.pid);
      if (!ours && existing.some((item) => item.cwd !== cwd || item.temporary || !item.group)) {
        throw new Error("This port belongs to another folder or a temporary agent process. Choose a free port.");
      }
      return { managed: Boolean(ours), reused: true, status: await verify(url, signal) };
    }
    if (!command) throw new Error("No listener on that port. Supply a foreground command to start the preview.");
    if (owned.has(port)) throw new Error("The managed server is no longer listening. Check its process or choose another port.");
    const child = launch(options);
    const running = new AbortController();
    const startup = AbortSignal.any([signal, running.signal]);
    let output = "";
    const log = (chunk) => { output = (output + chunk).slice(-1500); };
    child.stdout.on("data", log);
    child.stderr.on("data", log);
    owned.set(port, { child, cwd });
    const ended = (reason) => {
      running.abort(new Error(reason));
      if (owned.get(port)?.child === child) owned.delete(port);
    };
    child.once("error", (error) => ended(error.message));
    child.once("exit", (code, reason) => ended("Server exited with " + (reason || code)));
    try {
      const deadline = Date.now() + startupMs;
      while (Date.now() < deadline) {
        await delay(200, undefined, { signal: startup });
        const bound = await listeners(port);
        startup.throwIfAborted();
        if (!bound.length) continue;
        if (bound.some((item) => item.group !== child.pid)) throw new Error("Another process took the preview port.");
        const status = await verify(url, startup, deadline);
        startup.throwIfAborted();
        return { managed: true, reused: false, status };
      }
      throw new Error("Timed out waiting for the requested port.");
    } catch (error) {
      stop(child);
      throw new Error([startup.reason?.message || error.message, output.trim()].filter(Boolean).join("\n"));
    }
  }

  return {
    runtime(request, root, userDataPath, redactor, onVerified) {
      if (!isFolderRun(request) || process.platform === "win32") return null;
      return {
        tools: [tool],
        async executeTool(name, args = {}, meta = {}) {
          const signal = meta.signal ? AbortSignal.any([meta.signal, lifetime.signal]) : lifetime.signal;
          const cwd = await realpath(resolveHarnessPath(root, args.directory).full);
          resolveHarnessPath(await realpath(root), cwd);
          signal.throwIfAborted();
          if (!args.url && !args.command) {
            const servers = (await listeners()).filter((item) => item.cwd === cwd && item.group && !item.temporary)
              .map(({ port, url, group }) => ({ url, managed: owned.get(port)?.child.pid === group }));
            return { text: JSON.stringify({ servers }), activity: { kind: "tool", label: "Found preview servers", detail: cwd, status: "completed" } };
          }
          const url = new URL(args.url);
          if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
            || !Number(url.port) || url.username || url.password) throw new Error("Choose a loopback HTTP URL with a port.");
          if (args.command != null && typeof args.command !== "string") throw new Error("Invalid preview command.");
          const options = { cwd, root, userDataPath, command: args.command?.trim(), sandboxed: shellSandboxRequested(request) };
          // Serialize starts per port, but check each caller's own directory and page.
          const previous = pending.get(url.port);
          const task = Promise.resolve(previous).catch(() => {}).then(() => ensure(options, url, signal));
          pending.set(url.port, task);
          try {
            const result = await task;
            onVerified?.(url.href);
            const label = result.reused ? "Verified preview" : "Started preview";
            return { text: JSON.stringify({ ...result, url: url.href }), activity: { kind: "tool", label, detail: url.href, status: "completed" } };
          } catch (error) {
            throw new Error(redactor ? redactor.text(error.message) : error.message);
          } finally {
            if (pending.get(url.port) === task) pending.delete(url.port);
          }
        },
      };
    },
    dispose() {
      lifetime.abort();
      for (const { child } of owned.values()) stop(child);
    },
  };
}
