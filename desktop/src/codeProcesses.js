/** Poll intervals for the Code header process widget. */
export const PROCESS_POLL_OPEN_MS = 2000;
export const PROCESS_POLL_CLOSED_MS = 5000;

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(value >= 10 * 1024 ** 3 ? 0 : 1)} GB`;
  if (value >= 1024 ** 2) return `${Math.round(value / 1024 ** 2)} MB`;
  return `${Math.max(0, Math.round(value / 1024))} KB`;
}

export function formatPercent(value) {
  const number = Number(value) || 0;
  if (number <= 0) return "0%";
  if (number < 0.1) return "<0.1%";
  return `${number >= 10 ? Math.round(number) : number.toFixed(1).replace(/\.0$/, "")}%`;
}

export function formatUptime(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  if (value < 60) return `${Math.round(value)}s`;
  if (value < 3600) return `${Math.floor(value / 60)}m`;
  if (value < 86400) return `${Math.floor(value / 3600)}h`;
  return `${Math.floor(value / 86400)}d`;
}

/** The folder a process runs in, relative to the codebase when inside it. */
export function processFolderLabel(cwd, codebase = "") {
  const path = String(cwd || "").replace(/\/+$/, "");
  const root = String(codebase || "").replace(/\/+$/, "");
  if (!path) return "";
  if (root && path === root) return root.split("/").pop() || root;
  if (root && path.startsWith(`${root}/`)) return `${root.split("/").pop()}/${path.slice(root.length + 1)}`;
  return path.split("/").pop() || path;
}

/**
 * Groups the user's processes for the widget: the open codebase's own, named
 * after its folder, then everything else. With no codebase group the rest is
 * just "Running". Outpost's own processes are left out; see `outpostUsage`.
 */
export function groupProcesses(processes = [], codebase = "") {
  const codebaseName = String(codebase || "").replace(/\/+$/, "").split("/").pop() || "This codebase";
  const mine = [];
  const rest = [];
  for (const item of processes) {
    if (item.internal) continue;
    (item.inCodebase ? mine : rest).push(item);
  }
  const groups = [];
  if (mine.length) groups.push({ id: "codebase", label: codebaseName, entries: mine });
  if (rest.length) groups.push({ id: "other", label: mine.length ? "Elsewhere" : "Running", entries: rest });
  return groups;
}

/** CPU, GPU, and memory summed over the user's processes, without Outpost's own. */
export function userTotals(processes = []) {
  return processes.filter((item) => !item.internal).reduce((sum, item) => ({
    count: sum.count + 1,
    cpu: Math.round((sum.cpu + item.cpu) * 10) / 10,
    gpu: Math.round((sum.gpu + item.gpu) * 10) / 10,
    memoryBytes: sum.memoryBytes + item.memoryBytes,
  }), { count: 0, cpu: 0, gpu: 0, memoryBytes: 0 });
}

/** Count, CPU, and memory of the processes Outpost runs itself, or null when none. */
export function outpostUsage(processes = []) {
  const own = processes.filter((item) => item.internal);
  if (!own.length) return null;
  return own.reduce((sum, item) => ({
    count: sum.count + 1,
    cpu: Math.round((sum.cpu + item.cpu) * 10) / 10,
    memoryBytes: sum.memoryBytes + item.memoryBytes,
  }), { count: 0, cpu: 0, memoryBytes: 0 });
}

/** CPU at or above this reads as heavy in the widget. */
export const HEAVY_CPU_PERCENT = 80;

/** Load bucket for row meters: quiet under 5%, busy under 50%, hot above. */
export function processLoad(cpu) {
  const value = Number(cpu) || 0;
  if (value >= 50) return "hot";
  if (value >= 5) return "busy";
  return "quiet";
}

/** Width of a row meter as a percent of the scale: at least 2% so a running process never reads as empty. */
export function meterWidth(value, peak) {
  const scale = Math.max(Number(peak) || 0, 1);
  return Math.min(100, Math.max(2, ((Number(value) || 0) / scale) * 100));
}

/** The CPU that fills a row meter: one full core, or the busiest user process when that is more. */
export function cpuMeterPeak(processes = []) {
  return Math.max(100, ...processes.filter((item) => !item.internal).map((item) => Number(item.cpu) || 0));
}

/** Footer label for Outpost's own processes, with the count kept for the tooltip. */
export function outpostUsageLabel(usage) {
  if (!usage) return { label: "", title: "" };
  return {
    label: `Outpost · ${formatBytes(usage.memoryBytes)}`,
    title: `Outpost's own ${usage.count === 1 ? "process uses" : `${usage.count} processes use`} ${formatPercent(usage.cpu)} CPU and ${formatBytes(usage.memoryBytes)}`,
  };
}

/** Splits a process label into the tool (`vite`) and its arguments (`--port 5199`). */
export function splitProcessName(name) {
  const [tool = "", ...args] = String(name || "").trim().split(/\s+/);
  return { tool: tool || "node", args: args.join(" ") };
}

/** Processes the user can quit in one group action. */
export function quittableProcesses(entries = []) {
  return entries.filter((item) => !item.internal);
}

/** Trigger tooltip: what the user's processes run and cost, in one line. */
export function processSummaryLabel(snapshot) {
  if (!snapshot) return "Node processes";
  const totals = userTotals(snapshot.processes);
  if (!totals.count) return "No Node processes running";
  return `${totals.count} Node process${totals.count === 1 ? "" : "es"} · ${formatPercent(totals.cpu)} CPU · ${formatBytes(totals.memoryBytes)}`;
}

/**
 * Local servers the Browser can open: each listening port of a Node process the
 * user started, this codebase first, then by port. Outpost's own servers are left out.
 */
export function localServers(processes = [], codebase = "") {
  const seen = new Set();
  const servers = [];
  for (const item of processes) {
    if (item.internal) continue;
    for (const server of item.ports || []) {
      if (seen.has(server.port)) continue;
      seen.add(server.port);
      servers.push({
        id: `${item.pid}:${server.port}`,
        url: server.url,
        address: server.url.replace(/^https?:\/\//, ""),
        tool: splitProcessName(item.name).tool,
        folder: processFolderLabel(item.cwd, codebase),
        inCodebase: Boolean(item.inCodebase),
        uptime: formatUptime(item.elapsedSeconds),
        port: server.port,
      });
    }
  }
  return servers.sort((a, b) => Number(b.inCodebase) - Number(a.inCodebase) || a.port - b.port);
}
