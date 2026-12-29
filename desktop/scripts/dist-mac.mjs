#!/usr/bin/env node
import { dirname, resolve } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readDarwinKeychain, writeDarwinKeychain } from "../electron/settings-migrate.mjs";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const UPDATE_URL_KEYCHAIN_SERVICE = "com.orbit.update-url";

export function updateFeedUrl(env = process.env) {
  const raw = String(env.ORBIT_UPDATE_URL || "").trim();
  if (raw) {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") throw new Error("ORBIT_UPDATE_URL must use https://.");
    return parsed.toString().replace(/\/+$/, "");
  }
  const domain = String(env.ORBIT_UPDATE_DOMAIN || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return domain ? `https://${domain}` : "";
}

/** Resolves the update server URL from env first, then macOS Keychain (`com.orbit.update-url`). */
export async function resolveConfiguredUpdateUrl(env = process.env, readKeychain = readDarwinKeychain) {
  const fromEnv = updateFeedUrl(env);
  if (fromEnv) return fromEnv;
  if (process.platform !== "darwin") return "";
  const stored = String((await readKeychain(UPDATE_URL_KEYCHAIN_SERVICE)) || "").trim();
  return stored ? updateFeedUrl({ ORBIT_UPDATE_URL: stored }) : "";
}

/** Saves the update server URL in macOS Keychain so future local installs and releases reuse it without committing it to Git. */
export async function saveConfiguredUpdateUrl(url, writeKeychain = writeDarwinKeychain) {
  if (process.platform !== "darwin") return;
  const normalized = updateFeedUrl({ ORBIT_UPDATE_URL: url });
  if (normalized) await writeKeychain(UPDATE_URL_KEYCHAIN_SERVICE, normalized);
}

export function electronBuilderArgs(env = process.env) {
  const args = ["--mac", "--publish", "never"];
  const url = updateFeedUrl(env);
  if (url) args.push("-c.publish.provider=generic", `-c.publish.url=${url}`);
  return args;
}

function run(command, args, env = process.env) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd: rootDir, env, stdio: "inherit" });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolveRun();
      else reject(new Error(`${command} ${args.join(" ")} exited with status ${code ?? 1}.`));
    });
  });
}

async function main() {
  // The saved address too, or a build made without the variable could never update itself.
  const url = await resolveConfiguredUpdateUrl();
  console.log(url ? `This build updates from ${url}.` : "No update server is configured, so this build will not update itself.");
  const env = url ? { ...process.env, ORBIT_UPDATE_URL: url } : process.env;
  await run("npm", ["run", "build"], env);
  await run("npx", ["electron-builder", ...electronBuilderArgs(env)], env);
  await run("node", ["--test", "tests/macos-package.test.mjs"], env);
}

const isEntryPoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntryPoint) {
  main().catch((error) => {
    console.error(`\nBuild failed: ${error?.message || error}`);
    process.exitCode = 1;
  });
}
