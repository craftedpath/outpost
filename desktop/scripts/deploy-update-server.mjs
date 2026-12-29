#!/usr/bin/env node
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolveConfiguredUpdateUrl, saveConfiguredUpdateUrl } from "./dist-mac.mjs";
import { KEYCHAIN_ACCOUNT, KEYCHAIN_SERVICE, parseStoredCredentials } from "./r2-upload.mjs";
import { deploymentTargetFromOutput, normalizeDomain, verifyEndpoint } from "./worker-deploy-utils.mjs";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workerDir = join(rootDir, "update-worker");
const wranglerPath = join(workerDir, "node_modules", ".bin", "wrangler");
const configPath = join(workerDir, "wrangler.jsonc");

function help() {
  return `Deploy Outpost's macOS update server.

Usage:
  npm run updates:deploy
  npm run updates:deploy -- --domain updates.example.com
  npm run updates:deploy -- --dry-run

Options:
  --domain <hostname>  Attach a Cloudflare custom domain (or set ORBIT_UPDATE_DOMAIN).
  --dry-run           Validate the Worker without changing Cloudflare.
  --help              Show this help.
`;
}

export function parseOptions(argv = [], env = process.env) {
  const defaultDomain = String(env.ORBIT_UPDATE_DOMAIN || "").trim();
  const options = { domain: defaultDomain ? normalizeDomain(defaultDomain) : "", dryRun: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--dry-run") options.dryRun = true;
    else if (argument === "--help" || argument === "-h") options.help = true;
    else if (argument === "--domain") options.domain = normalizeDomain(argv[++index]);
    else throw new Error(`Unknown option: ${argument}`);
  }
  return options;
}

async function exists(path) {
  try { await access(path); return true; } catch { return false; }
}

async function run(command, args, { cwd = rootDir, env = process.env, inherit = false, allowFailure = false } = {}) {
  const result = await new Promise((resolveResult, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
    });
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

async function readStoredAccountId() {
  if (process.platform !== "darwin") return "";
  const stored = await run("security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w"], { allowFailure: true });
  return stored.code === 0 ? parseStoredCredentials(stored.stdout.trim())?.accountId || "" : "";
}

/**
 * Picks the Cloudflare account to deploy to: CLOUDFLARE_ACCOUNT_ID first, then the account saved with the release
 * upload credentials. Without one, Wrangler cannot choose when a sign-in covers several accounts.
 */
export async function resolveAccountId(env = process.env, readStored = readStoredAccountId) {
  return String(env.CLOUDFLARE_ACCOUNT_ID || "").trim() || String((await readStored()) || "").trim();
}

export async function readWorkerBucket(readFileImpl = readFile) {
  const config = JSON.parse(await readFileImpl(configPath, "utf8"));
  const bucket = String(config.r2_buckets?.find((item) => item.binding === "RELEASES")?.bucket_name || "").trim();
  if (!bucket) throw new Error("wrangler.jsonc is missing the RELEASES R2 bucket binding.");
  return bucket;
}

async function ensureBucket(bucket) {
  const info = await run(wranglerPath, ["r2", "bucket", "info", bucket, "--json", "--config", "wrangler.jsonc"], {
    cwd: workerDir,
    allowFailure: true,
  });
  if (info.code === 0) {
    console.log(`Using R2 bucket ${bucket}.`);
    return;
  }
  console.log(`Creating R2 bucket ${bucket}…`);
  await run(wranglerPath, ["r2", "bucket", "create", bucket, "--config", "wrangler.jsonc"], { cwd: workerDir });
}

async function readOutputRecords(path) {
  try {
    return (await readFile(path, "utf8"))
      .split("\n")
      .filter(Boolean)
      .map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function deployWorker(domain) {
  const tempDir = await mkdtemp(join(tmpdir(), "outpost-update-server-"));
  const outputPath = join(tempDir, "wrangler-output.ndjson");
  try {
    const args = ["deploy", "--config", "wrangler.jsonc"];
    if (domain) args.push("--domain", domain);
    const deployed = await run(wranglerPath, args, {
      cwd: workerDir,
      env: { ...process.env, WRANGLER_OUTPUT_FILE: outputPath },
    });
    const records = await readOutputRecords(outputPath);
    const endpoint = domain ? `https://${domain}` : deploymentTargetFromOutput(records, `${deployed.stdout}\n${deployed.stderr}`);
    if (!endpoint) throw new Error("Wrangler deployed the Worker but did not report its public endpoint.");
    return endpoint;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseOptions(argv);
  if (options.help) {
    process.stdout.write(help());
    return;
  }
  await ensureWrangler();
  const bucket = await readWorkerBucket();
  console.log("Validating the update server…");
  await run(wranglerPath, ["deploy", "--dry-run", "--config", "wrangler.jsonc"], { cwd: workerDir });
  if (options.dryRun) {
    console.log(`Update server validation passed. Configured bucket: ${bucket}`);
    return;
  }
  await ensureAuthentication();
  const accountId = await resolveAccountId();
  if (accountId) process.env.CLOUDFLARE_ACCOUNT_ID = accountId;
  await ensureBucket(bucket);

  let domain = options.domain;
  if (!domain) {
    const saved = await resolveConfiguredUpdateUrl();
    if (saved) {
      const hostname = new URL(saved).hostname;
      if (hostname && !hostname.endsWith(".workers.dev")) domain = normalizeDomain(hostname);
    }
  }
  console.log(domain ? `Deploying the update server to ${domain}…` : "Deploying the update server…");
  const endpoint = await deployWorker(domain);
  console.log("Verifying the public endpoint…");
  await verifyEndpoint(endpoint);
  await saveConfiguredUpdateUrl(endpoint);

  console.log("\nOutpost's macOS update server is ready.");
  console.log(`Endpoint: ${endpoint}`);
  console.log(`R2 bucket: ${bucket}`);
  console.log("Saved in macOS Keychain (`com.orbit.update-url`). Ship a release with `npm run release:mac`.");
}

const isEntryPoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntryPoint) {
  main().catch((error) => {
    console.error(`\nUpdate server setup failed: ${error?.message || error}`);
    process.exitCode = 1;
  });
}
