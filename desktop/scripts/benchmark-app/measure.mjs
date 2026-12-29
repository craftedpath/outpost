import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Seconds from a `ps` CPU time such as `1:06.18` or `1-02:03:04`. */
export function cpuSeconds(value) {
  const [clock, days = "0"] = String(value).split("-").reverse();
  return Number(days) * 86_400 + clock.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

function processGroup(pid, rootPid, command) {
  if (pid === rootPid) return "main";
  if (command.includes("--type=gpu-process")) return "graphics";
  if (command.includes("--type=renderer")) return "window";
  return "other";
}

/** Every process under `rootPid`, from `ps -axo pid=,ppid=,time=,command=`. */
export function processTree(output, rootPid) {
  const rows = output.split("\n").map((line) => line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/)).filter(Boolean)
    .map(([, pid, parent, time, command]) => ({ pid: Number(pid), parent: Number(parent), cpu: cpuSeconds(time), command }));
  const known = new Set([rootPid]);
  for (let size = 0; size !== known.size;) {
    size = known.size;
    for (const row of rows) if (known.has(row.parent)) known.add(row.pid);
  }
  return rows.filter((row) => known.has(row.pid)).map((row) => ({ ...row, group: processGroup(row.pid, rootPid, row.command) }));
}

export async function readProcesses(rootPid) {
  const { stdout } = await run("/bin/ps", ["-axo", "pid=,ppid=,time=,command="], { maxBuffer: 32 * 1024 * 1024 });
  // `ps` itself is a child of the benchmark, never of the app.
  return processTree(stdout, rootPid);
}

const UNITS = { B: 1 / 1024 / 1024, KB: 1 / 1024, MB: 1, GB: 1024 };

/** Megabytes from `footprint`, the figure Activity Monitor shows. Resident size counts shared pages in every process. */
export function footprintMegabytes(output) {
  const match = output.match(/Footprint: ([\d.]+) (B|KB|MB|GB)/);
  if (!match) throw new Error("Could not read a process's memory.");
  return Number(match[1]) * UNITS[match[2]];
}

/** Memory by process group, in megabytes, with the total. */
export async function readMemory(rootPid) {
  const memory = { total: 0, main: 0, window: 0, graphics: 0, other: 0 };
  await Promise.all((await readProcesses(rootPid)).map(async ({ pid, group }) => {
    let megabytes;
    try {
      megabytes = footprintMegabytes((await run("/usr/bin/footprint", [String(pid)], { maxBuffer: 32 * 1024 * 1024 })).stdout);
    } catch (error) {
      // A helper that exits between the two commands uses no memory. The app's own processes must be counted.
      if (group === "other") return;
      throw error;
    }
    memory[group] += megabytes;
    memory.total += megabytes;
  }));
  return memory;
}

/** Share of one core each process group used between two `readProcesses` calls, in percent. */
export function cpuBetween(before, after, seconds) {
  const earlier = new Map(before.map((row) => [row.pid, row.cpu]));
  const cpu = { total: 0, main: 0, window: 0, graphics: 0, other: 0 };
  for (const row of after) {
    const percent = (row.cpu - (earlier.get(row.pid) ?? 0)) / seconds * 100;
    cpu[row.group] += percent;
    cpu.total += percent;
  }
  return cpu;
}

export function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** One value per metric: the median over every round that measured it. */
export function summarize(rounds) {
  const values = {};
  for (const round of rounds) for (const [name, samples] of Object.entries(round)) (values[name] ||= []).push(...[samples].flat());
  return Object.fromEntries(Object.entries(values).map(([name, samples]) => [name, Math.round(median(samples) * 10) / 10]));
}

/** Lines of `name  value  baseline  change`, for reading in a terminal. */
export function formatResults(metrics, baseline = null) {
  const rows = [["", "now", ...(baseline ? ["baseline", "change"] : [])]];
  for (const [name, value] of Object.entries(metrics)) {
    const row = [name, String(value)];
    if (baseline) {
      const before = baseline[name];
      const change = before ? (value - before) / before * 100 : null;
      row.push(before === undefined ? "-" : String(before), change === null ? "-" : `${change > 0 ? "+" : ""}${change.toFixed(0)}%`);
    }
    rows.push(row);
  }
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  return rows.map((row) => row.map((cell, column) => column ? cell.padStart(widths[column]) : cell.padEnd(widths[column])).join("  ").trimEnd()).join("\n");
}
