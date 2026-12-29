import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

export class GhosttyError extends Error {
  constructor(message, { code = "GHOSTTY_FAILED" } = {}) {
    super(message);
    this.name = "GhosttyError";
    this.code = code;
  }
}

export function ghosttyCliCandidates({ platform = process.platform, home = homedir(), envPath = process.env.PATH } = {}) {
  const fromPath = String(envPath || "").split(":").filter(Boolean).map((directory) => join(directory, "ghostty"));
  const extras = [
    "/opt/homebrew/bin/ghostty",
    "/usr/local/bin/ghostty",
    "/Applications/Ghostty.app/Contents/MacOS/ghostty",
    home ? join(home, "Applications/Ghostty.app/Contents/MacOS/ghostty") : "",
    platform === "linux" ? "/usr/bin/ghostty" : "",
  ].filter(Boolean);
  return [...new Set([...fromPath, ...extras])];
}

export function ghosttyAppCandidates({ home = homedir() } = {}) {
  return [
    "/Applications/Ghostty.app",
    home ? join(home, "Applications/Ghostty.app") : "",
  ].filter(Boolean);
}

/** The .app bundle a CLI path lives in (`…/Ghostty.app/Contents/MacOS/ghostty`), if any. */
function ghosttyBundleOf(cliPath) {
  const match = /^(.*\/Ghostty\.app)\/Contents\/MacOS\/ghostty$/.exec(String(cliPath || ""));
  return match ? match[1] : "";
}

/**
 * macOS: Ghostty's CLI refuses `+new-window` ("not supported on this
 * platform", exit 1) and cannot start the emulator itself, so always go
 * through LaunchServices with `open -na Ghostty.app --args …`, then fall back
 * to Terminal.app so the action still works without Ghostty.
 * Elsewhere: `+new-window` asks the running instance for a window over IPC.
 */
export function resolveGhosttyLaunch({
  cwd,
  title = "",
  platform = process.platform,
  home = homedir(),
  envPath = process.env.PATH,
  existsSyncImpl = existsSync,
} = {}) {
  const folder = String(cwd || "").trim();
  if (!folder || !isAbsolute(folder)) throw new GhosttyError("Choose a codebase folder first.", { code: "NO_CODEBASE" });
  const name = String(title || "").trim();
  const windowArgs = [`--working-directory=${folder}`, ...(name ? [`--title=${name}`] : [])];
  const cli = ghosttyCliCandidates({ platform, home, envPath }).find((candidate) => existsSyncImpl(candidate));
  if (platform === "darwin") {
    const app = ghosttyAppCandidates({ home }).find((candidate) => existsSyncImpl(candidate)) || ghosttyBundleOf(cli);
    if (app) return { app: "ghostty", command: "open", args: ["-na", app, "--args", ...windowArgs] };
    return { app: "terminal", command: "open", args: ["-a", "Terminal", folder] };
  }
  if (cli) return { app: "ghostty", command: cli, args: ["+new-window", ...windowArgs] };
  throw new GhosttyError("Install Ghostty to open a terminal for this codebase.", { code: "GHOSTTY_MISSING" });
}

export function openGhostty(options = {}, { execFileImpl = execFile } = {}) {
  const launch = resolveGhosttyLaunch(options);
  return new Promise((resolvePromise, reject) => {
    execFileImpl(launch.command, launch.args, { windowsHide: true }, (error) => {
      if (error) return reject(new GhosttyError(error.message || "Could not open Ghostty."));
      resolvePromise({ ok: true, app: launch.app });
    });
  });
}
