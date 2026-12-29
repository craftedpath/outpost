#!/usr/bin/env node
import { access, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { contentTypeFor } from "../update-worker/index.js";
import { readWorkerBucket } from "./deploy-update-server.mjs";
import { resolveConfiguredUpdateUrl, updateFeedUrl } from "./dist-mac.mjs";
import { runNotaryTool } from "./notarize-mac.mjs";
import { accountIdFromWhoami, KEYCHAIN_ACCOUNT, KEYCHAIN_SERVICE, parseStoredCredentials, r2Credentials, uploadFileToR2 } from "./r2-upload.mjs";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = join(rootDir, "dist");
const workerDir = join(rootDir, "update-worker");
const wranglerPath = join(workerDir, "node_modules", ".bin", "wrangler");
export const FEED_NAME = "latest-mac.yml";
export const VERSION_FILES = ["package.json", "package-lock.json"];
const BUMP_LEVELS = ["patch", "minor", "major"];

function help() {
  return `Build and publish a macOS release to Outpost's update server.

Usage:
  ORBIT_UPDATE_URL=https://updates.example.com npm run release:mac
  npm run release:mac -- --url https://updates.example.com --bump=minor
  npm run release:mac -- --skip-build
  npm run release:mac -- --dry-run

Options:
  --url <https://...>  Update server URL written to app-update.yml (or set ORBIT_UPDATE_URL / ORBIT_UPDATE_DOMAIN).
  --bump=LEVEL  Version bump before the build: patch (default), minor, or major.
  --no-bump     Build and publish the version already in package.json.
  --skip-build  Upload existing dist/ artifacts matching package.json without rebuilding or bumping.
  --dry-run     Build and show the upload plan without bumping, committing, or touching Cloudflare.
  --help        Show this help.

Every release first runs the desktop tests (npm run check -- desktop --tests)
and stops if one fails. A normal release then bumps the version in package.json
and package-lock.json, builds, verifies, and uploads. After the upload it commits only those two files
as "Release Outpost X.Y.Z" and pushes the current branch. If the build or upload
fails, the version files are restored and nothing is committed.

Release needs a Developer ID Application identity in Keychain and notarization
credentials, such as APPLE_KEYCHAIN_PROFILE. The finished app must pass code
signature and stapled ticket validation before upload.

Uploads use R2's S3 API because Wrangler cannot put files over 300 MiB. The
credentials come from R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY, or from the
"orbit-release-r2" Keychain item (JSON with accountId, accessKeyId, and
secretAccessKey). Use an R2 API token with Object Read & Write on the release
bucket. R2_ACCOUNT_ID is optional when \`wrangler whoami\` lists one account.
`;
}

export function parseOptions(argv = [], env = process.env) {
  const options = { skipBuild: false, dryRun: false, help: false, bump: "patch", updateUrl: updateFeedUrl(env) };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--skip-build") options.skipBuild = true;
    else if (argument === "--dry-run") options.dryRun = true;
    else if (argument === "--no-bump") options.bump = null;
    else if (argument === "--url") options.updateUrl = updateFeedUrl({ ORBIT_UPDATE_URL: argv[++index] });
    else if (argument.startsWith("--url=")) options.updateUrl = updateFeedUrl({ ORBIT_UPDATE_URL: argument.slice("--url=".length) });
    else if (argument.startsWith("--bump=")) {
      const level = argument.slice("--bump=".length);
      if (!BUMP_LEVELS.includes(level)) throw new Error(`--bump must be one of ${BUMP_LEVELS.join(", ")}.`);
      options.bump = level;
    }
    else if (argument === "--help" || argument === "-h") options.help = true;
    else throw new Error(`Unknown option: ${argument}`);
  }
  // Uploading existing artifacts or a dry run must not change the version on disk.
  if (options.skipBuild || options.dryRun) options.bump = null;
  return options;
}

export function nextVersion(version, level = "patch") {
  const match = String(version || "").match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) throw new Error(`Cannot bump "${version}". package.json needs a plain MAJOR.MINOR.PATCH version.`);
  const [major, minor, patch] = match.slice(1).map(Number);
  if (level === "major") return `${major + 1}.0.0`;
  if (level === "minor") return `${major}.${minor + 1}.0`;
  if (level === "patch") return `${major}.${minor}.${patch + 1}`;
  throw new Error(`Unknown bump level: ${level}`);
}

/** Sets the version in package.json and the root entries of package-lock.json, keeping their formatting. */
export function withVersion(fileName, text, version) {
  const data = JSON.parse(text);
  data.version = version;
  if (fileName === "package-lock.json" && data.packages?.[""]) data.packages[""].version = version;
  return `${JSON.stringify(data, null, 2)}\n`;
}

export function releaseCommitMessage(version) {
  return `Release Outpost ${version}`;
}

async function readVersionFiles() {
  const entries = await Promise.all(VERSION_FILES.map(async (name) => [name, await readFile(join(rootDir, name), "utf8")]));
  return Object.fromEntries(entries);
}

async function writeVersionFiles(files) {
  await Promise.all(Object.entries(files).map(([name, text]) => writeFile(join(rootDir, name), text)));
}

async function ensureVersionFilesClean() {
  const status = await run("git", ["status", "--porcelain", "--", ...VERSION_FILES]);
  if (status.stdout.trim()) {
    throw new Error(`${VERSION_FILES.join(" and ")} have uncommitted changes. Commit or discard them before releasing so the release commit holds only the version bump.`);
  }
}

async function bumpVersion(level) {
  await ensureVersionFilesClean();
  const original = await readVersionFiles();
  const current = JSON.parse(original["package.json"]).version;
  const version = nextVersion(current, level);
  await writeVersionFiles(Object.fromEntries(Object.entries(original).map(([name, text]) => [name, withVersion(name, text, version)])));
  console.log(`Bumped Outpost ${current} → ${version}.`);
  return { version, restore: () => writeVersionFiles(original) };
}

async function commitAndPushVersion(version) {
  await run("git", ["add", "--", ...VERSION_FILES]);
  await run("git", ["commit", "-m", releaseCommitMessage(version), "--", ...VERSION_FILES]);
  console.log(`Committed ${releaseCommitMessage(version)}.`);
  await run("git", ["push", "origin", "HEAD"], { inherit: true });
  console.log("Pushed the version bump.");
}

export function parseUpdateFeed(text, expectedVersion) {
  const version = String(text || "").match(/^version:\s*(\S+)/m)?.[1] || "";
  const files = [...String(text || "").matchAll(/^\s*-\s*url:\s*(\S+)/gm)].map((match) => match[1]);
  if (!version || files.length === 0) throw new Error(`${FEED_NAME} is missing a version or file list. Rebuild with npm run dist:mac.`);
  if (expectedVersion && version !== expectedVersion) {
    throw new Error(`dist/${FEED_NAME} is for ${version}, but package.json specifies ${expectedVersion}. Rebuild with the update URL configured.`);
  }
  return { version, files };
}

export function uploadPlan(feed, availableNames = []) {
  const available = new Set(availableNames);
  const artifacts = [];
  for (const name of feed.files) {
    if (!available.has(name)) throw new Error(`${FEED_NAME} references ${name}, but it is not in dist/.`);
    artifacts.push(name);
    const blockmap = `${name}.blockmap`;
    if (available.has(blockmap)) artifacts.push(blockmap);
  }
  // The feed uploads last so a fresh latest-mac.yml never points at a missing artifact.
  return [...artifacts, FEED_NAME];
}

async function exists(path) {
  try { await access(path); return true; } catch { return false; }
}

async function run(command, args, { cwd = rootDir, inherit = false, allowFailure = false, env = process.env } = {}) {
  const result = await new Promise((resolveResult, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"] });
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

export function hasNotarizationCredentials(env = process.env) {
  return Boolean(
    (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER)
    || (env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID)
    || env.APPLE_KEYCHAIN_PROFILE
  );
}

export function isDeveloperIdSignature(detail) {
  return /^Authority=Developer ID Application: .+$/m.test(detail)
    && /^TeamIdentifier=[A-Z0-9]+$/m.test(detail);
}

export function isStableOutpostRequirement(detail) {
  return /designated => identifier "com\.orbit\.desktop" and anchor apple generic/.test(detail)
    && !/\bcdhash\b/.test(detail);
}

export const DEFAULT_KEYCHAIN_PROFILE = "orbit-release";

async function keychainProfileWorks(profile) {
  const result = await runNotaryTool(["history", "--keychain-profile", profile], {
    attempts: 3,
    delayMs: 5_000,
    run: async (command, args) => {
      const { code, stdout, stderr } = await run(command, args, { allowFailure: true });
      return { code, output: `${stdout}\n${stderr}` };
    },
  });
  return result.code === 0;
}

/**
 * Falls back to the stored notarytool profile when no credentials are set, so
 * electron-builder and the install script find it without extra env setup.
 */
export async function useDefaultKeychainProfile(env = process.env, profileWorks = keychainProfileWorks) {
  if (hasNotarizationCredentials(env)) return true;
  if (!(await profileWorks(DEFAULT_KEYCHAIN_PROFILE))) return false;
  env.APPLE_KEYCHAIN_PROFILE = DEFAULT_KEYCHAIN_PROFILE;
  return true;
}

export async function ensureSigningReady() {
  if (!(await useDefaultKeychainProfile())) {
    throw new Error(`Notarization credentials are missing. Store them with \`xcrun notarytool store-credentials ${DEFAULT_KEYCHAIN_PROFILE}\`, or set APPLE_KEYCHAIN_PROFILE, an App Store Connect API key, or APPLE_ID with APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID before releasing.`);
  }
  await run("xcrun", ["--find", "notarytool"]);
  await run("xcrun", ["--find", "stapler"]);
  if (process.env.CSC_LINK) return;
  const identities = await run("security", ["find-identity", "-v", "-p", "codesigning"]);
  if (!/"Developer ID Application: [^"]+"/.test(identities.stdout)) {
    throw new Error("No Developer ID Application certificate with its private key is available in the macOS keychain.");
  }
}

export function builtAppPath(arch = process.arch) {
  return join(distDir, `mac-${arch}`, "Outpost.app");
}

export async function ensureSignedAndNotarized(appPath = builtAppPath()) {
  if (!(await exists(appPath))) throw new Error(`Missing signed app at ${appPath}.`);
  await run("codesign", ["--verify", "--deep", "--strict", appPath]);
  const signature = await run("codesign", ["-dvv", appPath]);
  const detail = `${signature.stdout}\n${signature.stderr}`;
  if (!isDeveloperIdSignature(detail)) {
    throw new Error("Outpost.app is not signed with a Developer ID Application certificate. Release upload stopped.");
  }
  const requirement = await run("codesign", ["-dr", "-", appPath]);
  if (!isStableOutpostRequirement(`${requirement.stdout}\n${requirement.stderr}`)) {
    throw new Error("Outpost.app lacks a stable Apple-anchored designated requirement. macOS permissions may reset after updates.");
  }
  const driverPath = join(appPath, "Contents", "Resources", "cua", "cua-driver");
  const driver = await run("codesign", ["-dvv", driverPath]);
  const teamId = detail.match(/^TeamIdentifier=([A-Z0-9]+)$/m)?.[1];
  if (!teamId || !`${driver.stdout}\n${driver.stderr}`.includes(`TeamIdentifier=${teamId}`)) {
    throw new Error("The bundled Cua driver is not signed by Outpost's Developer ID team.");
  }
  await run("xcrun", ["stapler", "validate", appPath]);
}

export function updateZipNames(feed) {
  return feed.files.filter((name) => name.endsWith(".zip"));
}

/**
 * Squirrel.Mac installs from the zip, not from dist/mac-*. An archiver that
 * flattens symlinks (electron-builder 26.15.0-26.15.3) corrupts Electron
 * Framework.framework there while the built app still verifies, so each
 * update zip is extracted and checked the way Squirrel will check it.
 */
export async function ensureUpdateZipsValid(feed) {
  for (const name of updateZipNames(feed)) {
    const workDir = await mkdtemp(join(tmpdir(), "outpost-release-zip-"));
    try {
      await run("ditto", ["-x", "-k", join(distDir, name), workDir]);
      const appName = (await readdir(workDir)).find((entry) => entry.endsWith(".app"));
      if (!appName) throw new Error(`${name} does not contain an app bundle.`);
      const verify = await run("codesign", ["--verify", "--deep", "--strict", join(workDir, appName)], { allowFailure: true });
      if (verify.code !== 0) {
        throw new Error(`${name} fails code signature validation after extraction, so auto-update would reject it: ${`${verify.stderr}\n${verify.stdout}`.trim()}`);
      }
      await run("xcrun", ["stapler", "validate", join(workDir, appName)]);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }
}

async function ensureWrangler() {
  if (await exists(wranglerPath)) return;
  console.log("Installing the pinned Wrangler dependency…");
  await run("npm", ["install", "--prefix", workerDir], { inherit: true });
}

async function ensureAuthentication() {
  const current = await run(wranglerPath, ["whoami"], { cwd: workerDir, allowFailure: true });
  if (current.code === 0) return;
  if (!process.stdin.isTTY) throw new Error("Cloudflare is not authenticated. Run `npm --prefix update-worker exec wrangler login`, then retry.");
  console.log("Opening Cloudflare sign-in…");
  await run(wranglerPath, ["login"], { cwd: workerDir, inherit: true });
  await run(wranglerPath, ["whoami"], { cwd: workerDir });
}

async function readKeychainCredentials() {
  const stored = await run("security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w"], { allowFailure: true });
  return stored.code === 0 ? parseStoredCredentials(stored.stdout.trim()) : null;
}

/** Prefers R2 credentials from the environment and falls back to the release Keychain item. */
export async function ensureUploadCredentials(env = process.env, readStored = readKeychainCredentials) {
  const credentials = r2Credentials(env) || await readStored();
  if (!credentials) {
    throw new Error(`R2 upload credentials are missing. Create an R2 API token with Object Read & Write on the release bucket, then set R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY or store them in the "${KEYCHAIN_SERVICE}" Keychain item before releasing.`);
  }
  return credentials;
}

async function resolveAccountId(credentials) {
  if (credentials.accountId) return credentials;
  await ensureWrangler();
  await ensureAuthentication();
  const whoami = await run(wranglerPath, ["whoami"], { cwd: workerDir });
  const accountId = accountIdFromWhoami(`${whoami.stdout}\n${whoami.stderr}`);
  if (!accountId) throw new Error("Could not pick a Cloudflare account from `wrangler whoami`. Set R2_ACCOUNT_ID to the account that owns the release bucket.");
  return { ...credentials, accountId };
}

async function uploadRelease(bucket, names, credentials) {
  for (const name of names) {
    const path = join(distDir, name);
    const size = (await stat(path)).size;
    console.log(`Uploading ${name} (${(size / 1024 / 1024).toFixed(1)} MB)…`);
    await uploadFileToR2({ path, key: name, bucket, contentType: contentTypeFor(name), credentials, log: console.log });
  }
}

/** Tests run before the version bump, so a failure leaves nothing to undo. */
async function ensureTestsPass() {
  console.log("Running the desktop tests…");
  await run("node", [join(rootDir, "..", "scripts", "check.mjs"), "desktop", "--tests"], { inherit: true })
    .catch(() => { throw new Error("The desktop tests failed, so nothing was built or uploaded."); });
}

export async function buildMacRelease(updateUrl, cwd = rootDir) {
  await run("npm", ["run", "dist:mac"], { cwd, inherit: true, env: { ...process.env, ORBIT_UPDATE_URL: updateUrl } });
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseOptions(argv);
  if (options.help) {
    process.stdout.write(help());
    return;
  }
  const updateUrl = options.updateUrl || await resolveConfiguredUpdateUrl();
  if (!options.skipBuild && !updateUrl) {
    throw new Error("Set ORBIT_UPDATE_URL (or pass --url https://updates.example.com, or run `npm run updates:deploy`) so packaged releases include app-update.yml.");
  }
  await ensureSigningReady();
  const uploadCredentials = options.dryRun ? null : await ensureUploadCredentials();
  await ensureTestsPass();
  const bump = options.bump ? await bumpVersion(options.bump) : null;
  let feed;
  try {
    if (!options.skipBuild) {
      console.log("Building the macOS app…");
      await buildMacRelease(updateUrl);
    }
    const feedPath = join(distDir, FEED_NAME);
    if (!(await exists(feedPath))) throw new Error(`dist/${FEED_NAME} is missing. Run npm run dist:mac first.`);
    const expectedVersion = bump?.version ?? JSON.parse(await readFile(join(rootDir, "package.json"), "utf8")).version;
    feed = parseUpdateFeed(await readFile(feedPath, "utf8"), expectedVersion);
    const distNames = await readdir(distDir);
    const plan = uploadPlan(feed, distNames);
    await ensureSignedAndNotarized();
    console.log("Checking the update zip extracts to a valid signed app…");
    await ensureUpdateZipsValid(feed);

    console.log(`Release ${feed.version}: ${plan.length} files.`);
    if (options.dryRun) {
      for (const name of plan) console.log(`  ${name}`);
      console.log("Dry run: nothing uploaded.");
      return;
    }
    const credentials = await resolveAccountId(uploadCredentials);
    const bucket = await readWorkerBucket();
    await uploadRelease(bucket, plan, credentials);
  } catch (error) {
    if (bump) {
      await bump.restore();
      console.error(`Restored ${VERSION_FILES.join(" and ")} to the previous version.`);
    }
    throw error;
  }

  console.log(`\nPublished Outpost ${feed.version} for macOS.`);
  if (bump) {
    try {
      await commitAndPushVersion(bump.version);
    } catch (error) {
      throw new Error(`Outpost ${bump.version} is published, but committing or pushing the version bump failed: ${error?.message || error}. Commit and push ${VERSION_FILES.join(" and ")} by hand.`);
    }
  }
  if (updateUrl) console.log(`Feed: ${updateUrl}/${FEED_NAME}`);
  console.log("Installed apps pick it up on their next update check.");
}

const isEntryPoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntryPoint) {
  main().catch((error) => {
    console.error(`\nRelease failed: ${error?.message || error}`);
    process.exitCode = 1;
  });
}
