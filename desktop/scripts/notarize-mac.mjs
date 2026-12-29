import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { spawn } from "node:child_process";

/** Keychain lookups can fail for several minutes at a time, so retries span about five minutes. */
export const KEYCHAIN_LOOKUP_ATTEMPTS = 11;
const KEYCHAIN_RETRY_DELAY_MS = 30_000;

/**
 * Builds notarytool credential arguments from the same env vars electron-builder reads.
 */
export function notaryAuthArgs(env = process.env) {
  if (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER) {
    return ["--key", env.APPLE_API_KEY, "--key-id", env.APPLE_API_KEY_ID, "--issuer", env.APPLE_API_ISSUER];
  }
  if (env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID) {
    return ["--apple-id", env.APPLE_ID, "--password", env.APPLE_APP_SPECIFIC_PASSWORD, "--team-id", env.APPLE_TEAM_ID];
  }
  if (env.APPLE_KEYCHAIN_PROFILE) {
    const keychain = env.APPLE_KEYCHAIN ? ["--keychain", env.APPLE_KEYCHAIN] : [];
    return [...keychain, "--keychain-profile", env.APPLE_KEYCHAIN_PROFILE];
  }
  return null;
}

/**
 * notarytool sometimes reports a stored profile as missing even though the
 * next lookup finds it, so this failure is worth retrying.
 */
export function isKeychainLookupFailure(output) {
  return /No Keychain password item found/i.test(String(output || ""));
}

function runCommand(command, args, { cwd } = {}) {
  return new Promise((resolveResult, reject) => {
    const child = spawn(command, args, { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.once("error", reject);
    child.once("close", (code) => resolveResult({ code: code ?? 1, output }));
  });
}

function wait(ms) {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms));
}

/**
 * Runs a notarytool command, retrying only when the keychain profile lookup flakes.
 */
export async function runNotaryTool(args, { run = runCommand, delayMs = KEYCHAIN_RETRY_DELAY_MS, attempts = KEYCHAIN_LOOKUP_ATTEMPTS, log = console.log } = {}) {
  let result;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    result = await run("xcrun", ["notarytool", ...args]);
    if (result.code === 0 || !isKeychainLookupFailure(result.output)) return result;
    if (attempt < attempts) {
      log(`  notarytool could not read the keychain profile (attempt ${attempt}/${attempts}). Retrying…`);
      await wait(delayMs);
    }
  }
  return result;
}

export async function notarizeApp(appPath, { env = process.env, run = runCommand, delayMs, log = console.log } = {}) {
  const auth = notaryAuthArgs(env);
  if (!auth) {
    log("  Skipping notarization: no notarization credentials are set.");
    return false;
  }
  const workDir = await mkdtemp(join(tmpdir(), "outpost-notarize-"));
  try {
    const zipPath = join(workDir, `${basename(appPath, ".app")}.zip`);
    const zip = await run("ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", basename(appPath), zipPath], { cwd: dirname(appPath) });
    if (zip.code !== 0) throw new Error(`Could not zip ${appPath} for notarization.\n${zip.output}`);

    log(`  Submitting ${basename(appPath)} for notarization…`);
    const submit = await runNotaryTool(["submit", zipPath, ...auth, "--wait", "--output-format", "json"], { run, delayMs, log });
    let parsed = null;
    try { parsed = JSON.parse(submit.output.trim()); } catch {}
    if (submit.code !== 0 || parsed?.status !== "Accepted") {
      let detail = submit.output.trim();
      if (parsed?.id) {
        const notaryLog = await runNotaryTool(["log", parsed.id, ...auth], { run, delayMs, log });
        detail = `${detail}\n\n${notaryLog.output.trim()}`;
      }
      throw new Error(`Notarization failed.\n${detail}`);
    }

    const staple = await run("xcrun", ["stapler", "staple", "-v", appPath]);
    if (staple.code !== 0) throw new Error(`Could not staple the notarization ticket.\n${staple.output}`);
    log("  Notarization accepted and stapled.");
    return true;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/**
 * electron-builder afterSign hook. Notarizes before the dmg and zip targets are
 * built, so every artifact carries the stapled app.
 */
export default async function afterSign(context) {
  if (context.electronPlatformName !== "darwin") return;
  const appPath = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  await notarizeApp(appPath);
}
