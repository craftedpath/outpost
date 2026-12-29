import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MACHINE_HOURLY_USD } from "./e2b-provider.mjs";

export const DEFAULT_MONTHLY_LIMIT_USD = 25;
/** What one message may spend on the user's own API key. */
export const DEFAULT_KEY_LIMIT_USD = 5;

function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return fallback; }
}

function writeJson(file, value) {
  writeFileSync(`${file}.tmp`, JSON.stringify(value), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

const monthOf = (time) => new Date(time).toISOString().slice(0, 7);

/**
 * What Outpost remembers about cloud threads: which machine belongs to which
 * worktree, the saved images, the month's running time, and the runs to pick
 * up again after a restart. No keys or sign-ins are kept here.
 */
export function createCloudStore({ dir, now = Date.now }) {
  const runsDir = join(dir, "runs");
  mkdirSync(runsDir, { recursive: true, mode: 0o700 });
  const file = join(dir, "state.json");
  const state = {
    installId: randomUUID(), base: null, codexAt: null, piAt: null, piLimitUsd: DEFAULT_KEY_LIMIT_USD, piSecrets: {}, machines: {}, projects: {}, trash: { machines: [], snapshots: [] },
    usage: { month: monthOf(now()), ms: 0 }, limitUsd: DEFAULT_MONTHLY_LIMIT_USD,
    ...readJson(file, {}),
  };
  const save = () => writeJson(file, state);
  save();

  /** Adds running time up to now. A machine stops costing money when it pauses at `until`. */
  function settle() {
    const time = now();
    if (state.usage.month !== monthOf(time)) state.usage = { month: monthOf(time), ms: 0 };
    for (const record of Object.values(state.machines)) {
      if (!record.running) continue;
      const end = Math.min(time, record.running.until);
      state.usage.ms += Math.max(0, end - record.running.from);
      if (end >= record.running.until) delete record.running;
      else record.running.from = end;
    }
  }

  return {
    state,
    save,
    settle,
    machine: (root) => state.machines[root] || null,
    setMachine(root, record) {
      settle();
      if (record) state.machines[root] = record;
      else delete state.machines[root];
      save();
    },
    /** Records that a machine runs until `until` unless it is touched again. */
    runsUntil(root, until) {
      settle();
      const record = state.machines[root];
      if (record) record.running = { from: now(), until };
      save();
    },
    monthUsd() {
      settle();
      return (state.usage.ms / 3_600_000) * MACHINE_HOURLY_USD;
    },
    runs: {
      save: (run) => writeJson(join(runsDir, `${run.runId}.json`), run),
      remove: (runId) => rmSync(join(runsDir, `${runId}.json`), { force: true }),
      list: () => readdirSync(runsDir).filter((name) => name.endsWith(".json")).map((name) => readJson(join(runsDir, name), null)).filter((run) => run?.runId && run.request),
    },
  };
}
