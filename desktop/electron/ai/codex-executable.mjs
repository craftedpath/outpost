import { execFile as execFileCallback } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { createCliUpdater } from "./cli-updater.mjs";

/**
 * `npm run` puts every ancestor's `node_modules/.bin` on PATH. A project
 * dependency named `codex` there is not the Codex CLI (one is a 2013 static
 * site generator), so those folders are never searched.
 */
const isPackageBinFolder = (dir) => /(^|[\\/])node_modules[\\/]\.bin[\\/]?$/.test(dir);

/**
 * Where installers put `codex`. A packaged macOS app starts with a minimal
 * PATH, so the usual npm, Homebrew, and Bun locations are checked after PATH.
 */
export function codexCandidatePaths({ env = process.env, home = homedir(), platform = process.platform } = {}) {
  const name = platform === "win32" ? "codex.exe" : "codex";
  const fromPath = String(env?.PATH || "").split(delimiter).filter((dir) => dir && !isPackageBinFolder(dir)).map((dir) => join(dir, name));
  return [...new Set([
    ...fromPath,
    "/opt/homebrew/bin/codex",
    "/usr/local/bin/codex",
    join(home, ".local", "bin", name),
    join(home, ".npm-global", "bin", name),
    join(home, ".bun", "bin", name),
  ])];
}

/**
 * Outpost reads Codex usage from the user's own installed Codex CLI. It no longer
 * ships a copy; codex chat runs over HTTP and does not need the CLI at all.
 */
export function resolveCodexExecutable({ env = process.env, home = homedir(), platform = process.platform, exists = existsSync } = {}) {
  const override = String(env?.ORBIT_CODEX_PATH || "").trim();
  if (override) return exists(override) ? override : "";
  return codexCandidatePaths({ env, home, platform }).find((path) => exists(path)) || "";
}

function run(execFile, file, args, timeout) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, maxBuffer: 1024 * 1024 }, (error, stdout = "", stderr = "") => {
      resolve({ error, stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

/** The version on disk, which can be newer than the Codex process Outpost already has running. */
export async function readCodexVersion({ executable = resolveCodexExecutable(), execFile = execFileCallback, timeout = 10_000 } = {}) {
  if (!executable) return "";
  const result = await run(execFile, executable, ["--version"], timeout);
  return result.stdout.match(/\d+\.\d+\.\d+/)?.[0] || "";
}

/**
 * `codex update` also restarts the user's own background Codex server, which can
 * interrupt their work outside Outpost, so Outpost does not update while it runs.
 */
export async function codexDaemonRunning({ executable = resolveCodexExecutable(), execFile = execFileCallback, timeout = 10_000 } = {}) {
  if (!executable) return false;
  return !(await run(execFile, executable, ["app-server", "daemon", "version"], timeout)).error;
}

/** Updates the user's Codex with its own updater, `codex update`. */
export async function updateCodex({ executable = resolveCodexExecutable(), execFile = execFileCallback, timeout = 180_000 } = {}) {
  if (!executable) return { ok: false, error: "Codex is not installed." };
  const result = await run(execFile, executable, ["update"], timeout);
  const lastLine = `${result.stdout}\n${result.stderr}`.split("\n").map((line) => line.trim()).filter(Boolean).at(-1) || "";
  return {
    ok: !result.error,
    error: result.error ? (lastLine || result.error.message || "Codex could not update.").slice(0, 300) : "",
  };
}

/** Keeps Codex current. OpenAI's newest models can need a newer Codex than the one installed. */
export function createCodexUpdater(options = {}) {
  return createCliUpdater({ label: "Codex", update: updateCodex, ...options });
}
