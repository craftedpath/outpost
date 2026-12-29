import { execFile } from "node:child_process";
import { basename } from "node:path";

const MAX_OUTPUT = 8 * 1024 * 1024;
const NODE_RUNTIMES = new Set(["node", "nodejs", "bun", "deno"]);
const SHELLS = new Set(["zsh", "bash", "sh", "fish", "dash", "login", "-zsh", "-bash", "-sh", "-fish"]);
const QUIT_GRACE_MS = 3000;
/** `lsof` can hang on a dead network mount, and every poll after it would wait too. */
const COMMAND_TIMEOUT_MS = 10_000;
const SHARED_SNAPSHOT_MS = 1500;

class ProcessError extends Error {
  constructor(message, code = "PROCESS_FAILED") {
    super(message);
    this.name = "ProcessError";
    this.code = code;
  }
}

function run(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { maxBuffer: MAX_OUTPUT, timeout: COMMAND_TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
      resolve(error && !stdout ? "" : String(stdout || ""));
    });
  });
}

/** `ps` elapsed time ([[dd-]hh:]mm:ss) as seconds. */
export function parseElapsed(value) {
  const match = String(value || "").trim().match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/);
  if (!match) return 0;
  const [, days = 0, hours = 0, minutes, seconds] = match;
  return Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

/**
 * Parses `ps -axww -o pid=,ppid=,pcpu=,rss=,etime=,args=`. `comms` maps pid to
 * the executable path from a second `ps -o pid=,comm=` pass, because a path
 * with spaces (Herd's `Application Support` node) cannot be split from args.
 */
export function parsePsOutput(text, comms = null) {
  const rows = [];
  for (const line of String(text || "").split("\n")) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(.*)$/);
    if (!match) continue;
    const [, pid, ppid, cpu, rss, elapsed, rest] = match;
    const args = rest.trim();
    rows.push({
      pid: Number(pid),
      ppid: Number(ppid),
      cpu: Number(cpu) || 0,
      memoryBytes: Number(rss) * 1024,
      elapsedSeconds: parseElapsed(elapsed),
      executable: comms?.get(Number(pid)) || args.split(/\s+/)[0] || "",
      rest: args,
    });
  }
  return rows;
}

/** Parses `ps -axww -o pid=,comm=` into pid -> executable path. */
export function parseComms(text) {
  const comms = new Map();
  for (const line of String(text || "").split("\n")) {
    const match = line.match(/^\s*(\d+)\s+(.+)$/);
    if (match) comms.set(Number(match[1]), match[2].trim());
  }
  return comms;
}

/** The runtime name when this row is a Node-family process, else "". */
export function nodeRuntime(row) {
  const name = basename(row.executable || "").toLowerCase();
  if (NODE_RUNTIMES.has(name)) return name;
  return "";
}

/**
 * A short label for a Node command line: drops the runtime and node_modules/.bin
 * prefixes so `node /a/node_modules/.bin/vite --port 5199` reads `vite --port 5199`.
 */
export function describeCommand(args, executable = "") {
  let line = String(args || "").trim();
  if (executable && line.startsWith(executable)) line = line.slice(executable.length);
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (tokens.length && NODE_RUNTIMES.has(basename(tokens[0]).toLowerCase())) tokens.shift();
  while (tokens.length && /^--?[\w-]+(=.*)?$/.test(tokens[0]) && tokens.length > 1) tokens.shift();
  const [script = "", ...rest] = tokens;
  let name = script;
  const bin = script.match(/node_modules\/\.bin\/([^/]+)$/);
  const pkg = script.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\/(?:bin\/)?([^/]+?)(?:\.[cm]?js)?$/);
  if (bin) name = bin[1];
  else if (pkg) name = pkg[2] === "cli" || pkg[2] === "index" ? pkg[1] : pkg[2];
  else if (script.includes("/")) name = basename(script);
  return [name || "node", ...rest].join(" ").slice(0, 240);
}

/** Sums Metal `accumulatedGPUTime` (ns) per creating pid from `ioreg -l -r -c IOAccelerator`. */
export function parseGpuClients(text) {
  const totals = new Map();
  for (const block of String(text || "").split("+-o ")) {
    const creator = block.match(/"IOUserClientCreator" = "pid (\d+),/);
    if (!creator) continue;
    let sum = 0;
    for (const match of block.matchAll(/"accumulatedGPUTime"=(\d+)/g)) sum += Number(match[1]);
    const pid = Number(creator[1]);
    totals.set(pid, (totals.get(pid) || 0) + sum);
  }
  return totals;
}

/** Whole-GPU "Device Utilization %" from the accelerator's PerformanceStatistics. */
export function parseGpuUtilization(text) {
  const match = String(text || "").match(/"Device Utilization %"=(\d+)/);
  return match ? Number(match[1]) : null;
}

/** Parses `lsof -a -d cwd -Fpn -p ...` into pid -> working directory. */
export function parseLsofCwd(text) {
  const cwd = new Map();
  let pid = 0;
  for (const line of String(text || "").split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n") && pid) cwd.set(pid, line.slice(1));
  }
  return cwd;
}

/**
 * Parses `lsof -nP -iTCP -sTCP:LISTEN -Fpn -p ...` into pid -> listening
 * servers. IPv4 and IPv6 sockets on one port collapse into one entry.
 */
export function parseLsofListen(text) {
  const servers = new Map();
  let pid = 0;
  for (const line of String(text || "").split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    if (!line.startsWith("n") || !pid) continue;
    const match = line.slice(1).match(/^(.*):(\d+)$/);
    if (!match) continue;
    const [, address, portText] = match;
    const port = Number(portText);
    const host = address === "127.0.0.1" ? "127.0.0.1" : "localhost";
    const list = servers.get(pid) || [];
    if (!list.some((server) => server.port === port)) list.push({ port, url: `http://${host}:${port}` });
    servers.set(pid, list.sort((a, b) => a.port - b.port));
  }
  return servers;
}

function ancestorsOf(pid, byPid) {
  const chain = [];
  const seen = new Set();
  let current = byPid.get(pid);
  while (current && current.ppid && !seen.has(current.ppid)) {
    seen.add(current.ppid);
    current = byPid.get(current.ppid);
    if (current) chain.push(current);
  }
  return chain;
}

/** Every descendant pid of `pid`, deepest first, so children stop before parents. */
export function descendantsOf(pid, rows) {
  const children = new Map();
  for (const row of rows) {
    if (!children.has(row.ppid)) children.set(row.ppid, []);
    children.get(row.ppid).push(row.pid);
  }
  const ordered = [];
  const visit = (parent, seen) => {
    for (const child of children.get(parent) || []) {
      if (seen.has(child)) continue;
      seen.add(child);
      visit(child, seen);
      ordered.push(child);
    }
  };
  visit(pid, new Set([pid]));
  return ordered;
}

/**
 * Outpost's own Node processes (MCP servers, agent CLIs, the dev server that
 * launched it) are listed but cannot be quit from the widget. A process Outpost
 * started through a terminal shell is the user's command and can be quit.
 */
export function isOutpostInternal(row, byPid, selfPid) {
  if (row.pid === selfPid) return true;
  if (ancestorsOf(selfPid, byPid).some((ancestor) => ancestor.pid === row.pid)) return true;
  const chain = ancestorsOf(row.pid, byPid);
  const selfIndex = chain.findIndex((ancestor) => ancestor.pid === selfPid);
  if (selfIndex < 0) return false;
  return !chain.slice(0, selfIndex).some((ancestor) => SHELLS.has(basename(ancestor.executable || "").toLowerCase()));
}

function inside(path, root) {
  if (!path || !root) return false;
  const base = root.endsWith("/") ? root : `${root}/`;
  return path === root || path.startsWith(base);
}

let previousGpuSample = null;

/**
 * Builds the widget's snapshot from raw `ps`, `ioreg`, and `lsof` output. The
 * GPU share needs two samples, so the first snapshot after launch reports none.
 */
export function buildSnapshot({ ps, comm = "", ioreg = "", lsof = "", listening = "", codebase = "", selfPid = 0, now = Date.now(), previousGpu = null }) {
  const rows = parsePsOutput(ps, comm ? parseComms(comm) : null);
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const gpuTimes = parseGpuClients(ioreg);
  const cwd = parseLsofCwd(lsof);
  const servers = parseLsofListen(listening);
  const elapsedNs = previousGpu ? Math.max(1, (now - previousGpu.at) * 1e6) : 0;
  const processes = rows.filter((row) => nodeRuntime(row)).map((row) => {
    const directory = cwd.get(row.pid) || "";
    const gpuNow = gpuTimes.get(row.pid);
    const gpuBefore = previousGpu?.times.get(row.pid);
    const gpu = gpuNow != null && gpuBefore != null && elapsedNs ? Math.max(0, Math.min(100, ((gpuNow - gpuBefore) / elapsedNs) * 100)) : 0;
    return {
      pid: row.pid,
      ppid: row.ppid,
      runtime: nodeRuntime(row),
      name: describeCommand(row.rest, row.executable),
      command: row.rest,
      cwd: directory,
      cpu: Math.round(row.cpu * 10) / 10,
      gpu: Math.round(gpu * 10) / 10,
      memoryBytes: row.memoryBytes,
      elapsedSeconds: row.elapsedSeconds,
      ports: servers.get(row.pid) || [],
      internal: isOutpostInternal(row, byPid, selfPid),
      inCodebase: Boolean(codebase) && (inside(directory, codebase) || row.rest.includes(`${codebase}/`)),
    };
  });
  processes.sort((a, b) => Number(b.inCodebase) - Number(a.inCodebase) || Number(a.internal) - Number(b.internal) || b.cpu - a.cpu || b.memoryBytes - a.memoryBytes);
  const totals = processes.reduce((sum, item) => ({
    cpu: sum.cpu + item.cpu,
    gpu: sum.gpu + item.gpu,
    memoryBytes: sum.memoryBytes + item.memoryBytes,
  }), { cpu: 0, gpu: 0, memoryBytes: 0 });
  totals.cpu = Math.round(totals.cpu * 10) / 10;
  totals.gpu = Math.round(totals.gpu * 10) / 10;
  return {
    processes,
    totals,
    gpuUtilization: parseGpuUtilization(ioreg),
    sampledAt: now,
    gpuSample: { at: now, times: gpuTimes },
  };
}

/** Lists running Node, Bun, and Deno processes with CPU, GPU, memory, working directory, and listening ports. `gpu: false` skips the costly GPU read. */
export async function listNodeProcesses({ codebase = "", selfPid = process.pid, gpu = true } = {}) {
  if (process.platform === "win32") throw new ProcessError("Process monitoring needs macOS or Linux.", "UNSUPPORTED");
  const [ps, comm, ioreg] = await Promise.all([
    run("ps", ["-axww", "-o", "pid=,ppid=,pcpu=,rss=,etime=,args="]),
    run("ps", ["-axww", "-o", "pid=,comm="]),
    gpu && process.platform === "darwin" ? run("ioreg", ["-l", "-w0", "-r", "-c", "IOAccelerator"]) : Promise.resolve(""),
  ]);
  const nodePids = parsePsOutput(ps, parseComms(comm)).filter((row) => nodeRuntime(row)).map((row) => row.pid);
  const pidList = nodePids.join(",");
  const [lsof, listening] = nodePids.length ? await Promise.all([
    run("lsof", ["-a", "-d", "cwd", "-Fpn", "-p", pidList]),
    run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-a", "-Fpn", "-p", pidList]),
  ]) : ["", ""];
  const snapshot = buildSnapshot({ ps, comm, ioreg, lsof, listening, codebase: String(codebase || "").replace(/\/+$/, ""), selfPid, previousGpu: previousGpuSample });
  if (gpu) previousGpuSample = snapshot.gpuSample;
  const { gpuSample, ...result } = snapshot;
  return result;
}

const sharedSnapshots = new Map();

/** The sidebar meter and each Browser tab poll on their own timers, and one read spawns up to five processes. */
export function sharedNodeProcesses({ codebase = "", gpu = true } = {}, { read = listNodeProcesses, now = Date.now } = {}) {
  const key = `${gpu}:${codebase}`;
  const held = sharedSnapshots.get(key);
  if (held && now() - held.at < SHARED_SNAPSHOT_MS) return held.snapshot;
  const snapshot = read({ codebase, gpu });
  sharedSnapshots.set(key, { at: now(), snapshot });
  return snapshot;
}

export function clearSharedNodeProcesses() {
  sharedSnapshots.clear();
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function signal(pid, name) {
  try {
    process.kill(pid, name);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

/**
 * Quits one Node process and everything it started. Re-reads the process table
 * first so a stale pid that now belongs to another program is never signalled.
 * SIGTERM gets a short grace period; `force` sends SIGKILL right away.
 */
export async function quitNodeProcess({ pid, force = false, selfPid = process.pid, wait = QUIT_GRACE_MS } = {}) {
  const target = Number(pid);
  if (!Number.isInteger(target) || target <= 1) throw new ProcessError("Choose a process to quit.", "INVALID_PID");
  const [ps, comm] = await Promise.all([
    run("ps", ["-axww", "-o", "pid=,ppid=,pcpu=,rss=,etime=,args="]),
    run("ps", ["-axww", "-o", "pid=,comm="]),
  ]);
  const rows = parsePsOutput(ps, parseComms(comm));
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const row = byPid.get(target);
  if (!row) return { quit: true, pid: target };
  if (isOutpostInternal(row, byPid, selfPid)) throw new ProcessError("Outpost is using that process.", "ORBIT_PROCESS");
  if (!nodeRuntime(row)) throw new ProcessError("That process is no longer a Node process.", "NOT_NODE");
  const pids = [...descendantsOf(target, rows).filter((child) => child !== selfPid), target];
  for (const each of pids) signal(each, force ? "SIGKILL" : "SIGTERM");
  const deadline = Date.now() + (force ? 500 : wait);
  while (Date.now() < deadline && isAlive(target)) await new Promise((resolve) => setTimeout(resolve, 100));
  const alive = isAlive(target);
  return { quit: !alive, pid: target, stopped: pids.length, stillRunning: alive };
}
