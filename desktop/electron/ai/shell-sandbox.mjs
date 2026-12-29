import { createHash } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/**
 * Package-manager and build caches outside the project. Sandboxed installs and
 * builds write here, so these stay writable; everything else outside the
 * working folder and temp folders is read-only.
 */
export const SANDBOX_CACHE_DIRS = [
  "Library/Caches",
  ".cache",
  ".npm",
  ".pnpm-store",
  "Library/pnpm",
  ".local/share/pnpm",
  ".yarn",
  ".bun",
  ".deno",
  ".cargo/registry",
  ".cargo/git",
  "go/pkg",
  ".gradle",
  ".m2",
  ".composer",
  ".config/composer",
  ".node-gyp",
  ".expo",
  "Library/Developer/Xcode/DerivedData",
];

export const UNSANDBOXED_PARAMETER = "dangerouslyDisableSandbox";
export const UNSANDBOXED_DESCRIPTION = "Run this command outside the shell sandbox. Only use it after the sandboxed command failed with \"Operation not permitted\" because it must write outside the working folder. Outpost asks the user first.";

/** Seatbelt is the macOS sandbox; elsewhere Pi's shell runs unsandboxed. */
export function shellSandboxAvailable(platform = process.platform) {
  return platform === "darwin" && existsSync(SANDBOX_EXEC);
}

function realPath(path) {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** Folders a sandboxed command may write: the working folder, temp folders, and package caches. */
export function sandboxWritableRoots({ cwd, home = homedir(), temp = tmpdir() } = {}) {
  const roots = [cwd, temp, "/tmp", "/private/tmp", "/private/var/folders", ...SANDBOX_CACHE_DIRS.map((dir) => join(home, dir))]
    .filter(Boolean)
    .map((path) => realPath(path));
  return [...new Set(roots)];
}

function seatbeltString(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
}

/**
 * A Seatbelt profile that allows everything except writes outside the given
 * roots, and reads of Outpost's own credentials. The network stays open; Outpost's
 * policy, not the sandbox, decides which commands reach out.
 */
export function seatbeltProfile({ writableRoots = [], deniedReads = [] } = {}) {
  return [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    "(allow file-write*",
    "  (literal \"/dev/null\") (literal \"/dev/zero\") (literal \"/dev/dtracehelper\") (literal \"/dev/stdout\") (literal \"/dev/stderr\")",
    "  (regex #\"^/dev/tty\") (regex #\"^/dev/fd/\") (regex #\"^/dev/ttys\")",
    ...writableRoots.map((root) => `  (subpath ${seatbeltString(root)})`),
    ")",
    ...(deniedReads.length ? [`(deny file-read* ${deniedReads.map((path) => `(literal ${seatbeltString(realPath(path))})`).join(" ")})`] : []),
    "",
  ].join("\n");
}

/** Writes the profile once per distinct content and returns its path. */
export function writeSeatbeltProfile(profile, dir = join(tmpdir(), "outpost-sandbox")) {
  const name = `${createHash("sha256").update(profile).digest("hex").slice(0, 16)}.sb`;
  const path = join(dir, name);
  if (!existsSync(path)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, profile, { mode: 0o600 });
  }
  return path;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

/** The command line that runs `command` under the profile, through a fresh bash. */
export function sandboxedCommandLine(command, profilePath) {
  return `exec ${SANDBOX_EXEC} -f ${shellQuote(profilePath)} /bin/bash -c ${shellQuote(command)}`;
}

/**
 * Pi's bash tool with the sandbox. The model gets one extra argument to ask
 * for an unsandboxed run, which Outpost's permission policy treats as its own
 * effect, so the user approves it first.
 *
 * @param {string} cwd
 * @param {{profilePath: string, createBashToolDefinition: Function}} options
 */
export function sandboxedPiBashTool(cwd, { profilePath, createBashToolDefinition, env = {} }) {
  const withEnv = (context) => (Object.keys(env).length ? { ...context, env: { ...context.env, ...env } } : context);
  const sandboxed = createBashToolDefinition(cwd, {
    spawnHook: (context) => withEnv({ ...context, command: sandboxedCommandLine(context.command, profilePath) }),
  });
  const open = createBashToolDefinition(cwd, Object.keys(env).length ? { spawnHook: withEnv } : undefined);
  return {
    ...sandboxed,
    description: `${sandboxed.description} Commands run in a sandbox that can write only inside the working folder, temporary folders, and package caches.`,
    parameters: {
      ...sandboxed.parameters,
      type: "object",
      properties: {
        ...(sandboxed.parameters?.properties || {}),
        [UNSANDBOXED_PARAMETER]: { type: "boolean", description: UNSANDBOXED_DESCRIPTION },
      },
    },
    execute(toolCallId, params, ...rest) {
      const { [UNSANDBOXED_PARAMETER]: unsandboxed, ...input } = params || {};
      return (unsandboxed === true ? open : sandboxed).execute(toolCallId, input, ...rest);
    },
  };
}

/**
 * Claude Code's own sandbox, set to the same boundary as Pi's: writes limited
 * to the working folder, temp, and package caches; network open; Outpost's
 * credentials unreadable. Retries outside the sandbox stay allowed, and
 * Outpost's PreToolUse hook asks before them.
 */
export function claudeCodeSandboxSettings({ cwd, deniedReads = [], home = homedir() } = {}) {
  return {
    enabled: true,
    autoAllowBashIfSandboxed: false,
    allowUnsandboxedCommands: true,
    filesystem: {
      allowWrite: sandboxWritableRoots({ cwd, home }).filter((root) => root !== realPath(cwd)),
      denyRead: deniedReads,
    },
    network: {
      allowedDomains: ["*"],
      allowLocalBinding: true,
      allowAllUnixSockets: true,
    },
  };
}
