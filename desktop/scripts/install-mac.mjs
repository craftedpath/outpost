#!/usr/bin/env node
import { access, rename, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolveConfiguredUpdateUrl } from "./dist-mac.mjs";
import { builtAppPath, ensureSignedAndNotarized, ensureSigningReady } from "./release-mac.mjs";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const INSTALLED_APP_PATH = "/Applications/Outpost.app";
/** Where the app was installed before it was renamed. A leftover copy would open the same profile. */
export const FORMER_APP_PATH = "/Applications/Orbit.app";
const QUIT_TIMEOUT_MS = 30_000;

function help() {
  return `Build a signed, notarized Outpost and replace ${INSTALLED_APP_PATH}.

Usage:
  npm run install:mac
  npm run install:mac -- --skip-build
  npm run install:mac -- --no-open

Options:
  --skip-build  Install the app already in dist/ without rebuilding.
  --no-open     Do not relaunch Outpost after installing.
  --help        Show this help.

Needs the same Developer ID certificate and notarization credentials as
npm run release:mac. The installed copy is only replaced after the new build
passes signature and stapled ticket checks. Nothing is uploaded.
`;
}

export function parseOptions(argv = []) {
  const options = { skipBuild: false, open: true, help: false };
  for (const argument of argv) {
    if (argument === "--skip-build") options.skipBuild = true;
    else if (argument === "--no-open") options.open = false;
    else if (argument === "--help" || argument === "-h") options.help = true;
    else throw new Error(`Unknown option: ${argument}`);
  }
  return options;
}

async function exists(path) {
  try { await access(path); return true; } catch { return false; }
}

async function run(command, args, { inherit = false, allowFailure = false, env = process.env } = {}) {
  const result = await new Promise((resolveResult, reject) => {
    const child = spawn(command, args, { cwd: rootDir, env, stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    if (!inherit) {
      child.stdout.on("data", (chunk) => { stdout += chunk; });
      child.stderr.on("data", (chunk) => { stderr += chunk; });
    }
    child.once("error", reject);
    child.once("close", (code) => resolveResult({ code: code ?? 1, stdout, stderr }));
  });
  if (result.code !== 0 && !allowFailure) {
    const detail = `${result.stderr}\n${result.stdout}`.trim().split("\n").slice(-8).join("\n");
    throw new Error(detail || `${command} exited with status ${result.code}.`);
  }
  return result;
}

async function isRunning(appPath) {
  const result = await run("pgrep", ["-f", join(appPath, "Contents", "MacOS") + "/"], { allowFailure: true });
  return result.code === 0;
}

async function quitApp(appPath) {
  await run("osascript", ["-e", 'tell application id "com.orbit.desktop" to quit'], { allowFailure: true });
  const deadline = Date.now() + QUIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!(await isRunning(appPath))) return;
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
  throw new Error("Outpost did not quit within 30 seconds. Quit it manually and rerun with --skip-build.");
}

function copyBundle(source, destination) {
  return run("ditto", [source, destination]);
}

/**
 * Copies the new app next to the target first, then swaps it in, so a failed
 * copy never leaves the target missing.
 */
export async function replaceApp(sourceApp, targetApp, copy = copyBundle) {
  if (!(await exists(sourceApp))) throw new Error(`Missing built app at ${sourceApp}.`);
  const staging = join(dirname(targetApp), `.${basename(targetApp)}.installing`);
  const backup = join(dirname(targetApp), `.${basename(targetApp)}.previous`);
  await rm(staging, { recursive: true, force: true });
  await rm(backup, { recursive: true, force: true });
  await copy(sourceApp, staging);
  const hadTarget = await exists(targetApp);
  if (hadTarget) await rename(targetApp, backup);
  try {
    await rename(staging, targetApp);
  } catch (error) {
    if (hadTarget) await rename(backup, targetApp);
    throw error;
  }
  await rm(backup, { recursive: true, force: true });
}

/** Verifies the packaged app includes electron-updater's feed config (omitted by --dir builds). */
export async function ensureUpdateConfig(sourceApp) {
  const configPath = join(sourceApp, "Contents", "Resources", "app-update.yml");
  if (!(await exists(configPath))) {
    throw new Error(`Missing ${configPath}. Rebuild with \`npm run dist:mac\` so auto-updates stay enabled.`);
  }
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseOptions(argv);
  if (options.help) {
    process.stdout.write(help());
    return;
  }
  await ensureSigningReady();
  const updateUrl = await resolveConfiguredUpdateUrl();
  if (!options.skipBuild) {
    console.log("Building the signed macOS app…");
    const env = updateUrl ? { ...process.env, ORBIT_UPDATE_URL: updateUrl } : process.env;
    await run("npm", ["run", "dist:mac"], { inherit: true, env });
  }
  const sourceApp = builtAppPath();
  if (updateUrl) await ensureUpdateConfig(sourceApp);
  await ensureSignedAndNotarized(sourceApp);

  // Quitting Outpost closes its terminal. Keep going if this script runs inside it.
  process.on("SIGHUP", () => {});
  process.stdout.on("error", () => {});
  process.stderr.on("error", () => {});

  for (const path of [INSTALLED_APP_PATH, FORMER_APP_PATH]) {
    if (!(await isRunning(path))) continue;
    console.log("Quitting Outpost…");
    await quitApp(path);
  }
  console.log(`Replacing ${INSTALLED_APP_PATH}…`);
  await replaceApp(sourceApp, INSTALLED_APP_PATH);
  await rm(FORMER_APP_PATH, { recursive: true, force: true });
  console.log(`Installed Outpost from ${sourceApp}.`);
  if (options.open) await run("open", [INSTALLED_APP_PATH]);
}

const isEntryPoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntryPoint) {
  main().catch((error) => {
    console.error(`\nInstall failed: ${error?.message || error}`);
    process.exitCode = 1;
  });
}
