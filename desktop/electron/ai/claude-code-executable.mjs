import { execFile as execFileCallback } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { createCliUpdater } from "./cli-updater.mjs";

/**
 * Where installers put `claude`. A packaged macOS app starts with a minimal
 * PATH, so the usual install locations are checked after PATH.
 */
export function claudeCodeCandidatePaths({ env = process.env, home = homedir(), platform = process.platform } = {}) {
  const name = platform === "win32" ? "claude.exe" : "claude";
  const fromPath = String(env?.PATH || "").split(delimiter).filter(Boolean).map((dir) => join(dir, name));
  return [...new Set([
    ...fromPath,
    join(home, ".local", "bin", name),
    join(home, ".claude", "local", name),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
    join(home, ".npm-global", "bin", name),
    join(home, ".bun", "bin", name),
  ])];
}

/**
 * Outpost only ever runs the user's own installed Claude Code, unmodified. It
 * never falls back to a copy shipped inside Outpost.
 */
export function resolveClaudeCodeExecutable({ env = process.env, home = homedir(), platform = process.platform, exists = existsSync } = {}) {
  const override = String(env?.ORBIT_CLAUDE_CODE_PATH || "").trim();
  if (override) return exists(override) ? override : "";
  return claudeCodeCandidatePaths({ env, home, platform }).find((path) => exists(path)) || "";
}

function run(execFile, file, args, timeout) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, maxBuffer: 1024 * 1024 }, (error, stdout = "", stderr = "") => {
      resolve({ error, stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

const NO_CLAUDE_CODE = { installed: false, signedIn: false, executable: "", version: "", authMethod: "", modelNames: {}, error: "" };

/**
 * Asks the user's `claude` whether it is signed in. Only the signed-in flag and
 * the auth method are kept; account details the command prints are dropped,
 * and Outpost never reads Claude Code's credential files itself. `readModelNames`
 * asks a signed-in `claude` what each model choice resolves to, such as
 * `{ default: "Fable 5.2", opus: "Opus 5.5" }`.
 */
export async function readClaudeCodeStatus({
  executable = resolveClaudeCodeExecutable(),
  execFile = execFileCallback,
  timeout = 10_000,
  readModelNames = null,
} = {}) {
  if (!executable) return { ...NO_CLAUDE_CODE };
  const [version, auth] = await Promise.all([
    run(execFile, executable, ["--version"], timeout),
    run(execFile, executable, ["auth", "status", "--json"], timeout),
  ]);
  let parsed = null;
  try {
    parsed = JSON.parse(auth.stdout);
  } catch { /* An older `claude` without JSON status reads as signed out. */ }
  const status = {
    installed: !version.error,
    signedIn: Boolean(parsed?.loggedIn),
    executable,
    version: version.stdout.trim().split(/\s+/)[0] || "",
    authMethod: typeof parsed?.authMethod === "string" ? parsed.authMethod : "",
    modelNames: {},
    error: version.error ? String(version.stderr || version.error.message || "").trim().slice(0, 300) : "",
  };
  if (!readModelNames || !status.installed || !status.signedIn) return status;
  return { ...status, modelNames: await Promise.resolve(readModelNames(status)).catch(() => null) || {} };
}

/** Shares one status check across callers and refreshes it at most every `ttlMs`. */
export function createClaudeCodeStatusCache({ read = readClaudeCodeStatus, ttlMs = 30_000, now = Date.now } = {}) {
  let value = { ...NO_CLAUDE_CODE };
  let checkedAt = 0;
  let pending = null;
  return {
    current() {
      return value;
    },
    async refresh({ force = false } = {}) {
      if (!force && checkedAt && now() - checkedAt < ttlMs) return value;
      if (!pending) {
        pending = Promise.resolve(read())
          .then((next) => {
            value = next;
            checkedAt = now();
            return value;
          })
          .catch(() => value)
          .finally(() => { pending = null; });
      }
      return pending;
    },
  };
}

/**
 * Updates the user's Claude Code with its own updater, `claude update`, so the
 * program stays exactly as Anthropic publishes it.
 */
export async function updateClaudeCode({ executable = resolveClaudeCodeExecutable(), execFile = execFileCallback, timeout = 180_000 } = {}) {
  if (!executable) return { ok: false, error: "Claude Code is not installed." };
  const result = await run(execFile, executable, ["update"], timeout);
  const output = `${result.stdout}\n${result.stderr}`.trim();
  const lastLine = output.split("\n").map((line) => line.trim()).filter(Boolean).at(-1) || "";
  return {
    ok: !result.error,
    error: result.error ? (lastLine || result.error.message || "Claude Code could not update.").slice(0, 300) : "",
  };
}

/** Keeps Claude Code current, never while a Claude Code run is working. */
export function createClaudeCodeUpdater(options = {}) {
  return createCliUpdater({ label: "Claude Code", update: updateClaudeCode, ...options });
}
