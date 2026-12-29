#!/usr/bin/env node
import { mkdtemp, readFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { writeDarwinKeychain } from "../electron/settings-migrate.mjs";
import { deploymentTargetFromOutput, normalizeDomain } from "./worker-deploy-utils.mjs";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workerDir = join(rootDir, "relay-worker");
const wranglerPath = join(workerDir, "node_modules", ".bin", "wrangler");
export const RELAY_ENDPOINT_SERVICE = "com.orbit.remote-relay-endpoint";

function help() {
  return `Deploy a self-hosted Outpost Remote relay that connects the iPhone app to this Mac.

Usage:
  npm run relay:deploy
  npm run relay:deploy -- --domain relay.example.com
  npm run relay:deploy -- --dry-run

Options:
  --domain <hostname>  Attach a dedicated Cloudflare custom domain.
  --dry-run           Validate the Worker without changing Cloudflare or Keychain.
  --help              Show this help.
`;
}

export function parseOptions(argv = []) {
  const options = { domain: "", dryRun: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--dry-run") options.dryRun = true;
    else if (argument === "--help" || argument === "-h") options.help = true;
    else if (argument === "--domain") options.domain = normalizeDomain(argv[++index]);
    else throw new Error(`Unknown option: ${argument}`);
  }
  return options;
}

/** The relay is reached over WebSockets, so the saved endpoint uses wss://. */
export function relaySocketEndpoint(httpsEndpoint) {
  return String(httpsEndpoint || "").replace(/^https:\/\//i, "wss://").replace(/\/+$/, "");
}

async function exists(path) {
  try { await access(path); return true; } catch { return false; }
}

async function run(command, args, { cwd = rootDir, env = process.env, inherit = false, allowFailure = false } = {}) {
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

async function readOutputRecords(path) {
  try {
    return (await readFile(path, "utf8")).split("\n").filter(Boolean)
      .map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function verifyHealth(endpoint, { delays = [0, 1_000, 2_000, 4_000, 8_000, 15_000, 30_000] } = {}) {
  let last = "no response";
  for (const delay of delays) {
    if (delay) await new Promise((resolveWait) => setTimeout(resolveWait, delay));
    try {
      const response = await fetch(`${endpoint}/health`, { cache: "no-store" });
      if (response.ok && (await response.text()).trim() === "ok") return;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error?.message || "request failed";
    }
  }
  throw new Error(`The relay did not answer its health check: ${endpoint} (${last})`);
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseOptions(argv);
  if (options.help) {
    process.stdout.write(help());
    return;
  }
  if (!(await exists(wranglerPath))) {
    console.log("Installing the pinned Wrangler dependency…");
    await run("npm", ["install", "--prefix", workerDir], { inherit: true });
  }
  console.log("Validating the relay…");
  await run(wranglerPath, ["deploy", "--dry-run", "--config", "wrangler.jsonc"], { cwd: workerDir });
  if (options.dryRun) {
    console.log("Relay validation passed.");
    return;
  }
  if (process.platform !== "darwin") throw new Error("This command saves the relay endpoint in macOS Keychain and must run on macOS.");
  const whoami = await run(wranglerPath, ["whoami"], { cwd: workerDir, allowFailure: true });
  if (whoami.code !== 0) {
    if (!process.stdin.isTTY) throw new Error("Cloudflare is not authenticated. Run `npm --prefix relay-worker exec wrangler login`, then retry.");
    await run(wranglerPath, ["login"], { cwd: workerDir, inherit: true });
  }
  const tempDir = await mkdtemp(join(tmpdir(), "outpost-relay-"));
  const outputPath = join(tempDir, "wrangler-output.ndjson");
  let endpoint = "";
  try {
    console.log("Deploying the relay…");
    const args = ["deploy", "--config", "wrangler.jsonc"];
    if (options.domain) args.push("--domain", options.domain);
    const deployed = await run(wranglerPath, args, { cwd: workerDir, env: { ...process.env, WRANGLER_OUTPUT_FILE: outputPath } });
    endpoint = options.domain ? `https://${options.domain}` : deploymentTargetFromOutput(await readOutputRecords(outputPath), `${deployed.stdout}\n${deployed.stderr}`);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
  if (!endpoint) throw new Error("Wrangler deployed the relay but did not report its endpoint.");
  console.log("Checking the relay…");
  await verifyHealth(endpoint);
  const socketEndpoint = relaySocketEndpoint(endpoint);
  await writeDarwinKeychain(RELAY_ENDPOINT_SERVICE, socketEndpoint);
  console.log("\nOutpost Remote relay is ready.");
  console.log(`Endpoint: ${socketEndpoint}`);
  console.log(`Saved in macOS Keychain (${RELAY_ENDPOINT_SERVICE}). Restart Outpost, then open Settings > Mobile to pair your iPhone.`);
}

const isEntryPoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntryPoint) {
  main().catch((error) => {
    console.error(`\nRelay setup failed: ${error?.message || error}`);
    process.exitCode = 1;
  });
}
