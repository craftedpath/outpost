import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { constants, existsSync } from "node:fs";
import { access, readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { listPackage } from "@electron/asar";
import { createHash } from "node:crypto";
import { CUA_VERSION, validManifest } from "../scripts/prepare-cua.mjs";
import { SOUND_FILES, dictationSourceHash, validDictationManifest } from "../scripts/prepare-dictation.mjs";

const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const electronRoot = join(desktopRoot, "electron");
const appPath = process.env.ORBIT_PACKAGED_APP_PATH || join(desktopRoot, "dist", `mac-${process.arch}`, "Outpost.app");

test("packaged Electron can compile and load a report Canvas", async () => {
  const { stdout } = await promisify(execFile)(join(appPath, "Contents", "MacOS", "Outpost"), [
    join(desktopRoot, "tests", "fixtures", "packaged-canvas.cjs"),
    join(appPath, "Contents", "Resources", "app.asar", "electron", "canvases", "canvas-manager.mjs"),
  ], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 60_000 });
  assert.match(stdout, /Packaged Canvas compiled, loaded, and persisted state/);
});

async function sourceFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(path));
    else if (entry.isFile() && /\.(?:cjs|mjs)$/.test(entry.name)) files.push(path);
  }
  return files;
}

async function machOSectionHashes(path) {
  const [{ stdout }, binary] = await Promise.all([
    promisify(execFile)("otool", ["-l", path]),
    readFile(path),
  ]);
  return [...stdout.matchAll(/sectname (\S+)\n\s+segname (\S+)\n\s+addr 0x[0-9a-f]+\n\s+size 0x([0-9a-f]+)\n\s+offset (\d+)/g)]
    .filter((match) => Number(match[4]) > 0)
    .map((match) => ({
      section: `${match[2]},${match[1]}`,
      sha256: createHash("sha256")
        .update(binary.subarray(Number(match[4]), Number(match[4]) + Number.parseInt(match[3], 16)))
        .digest("hex"),
    }));
}

async function sharedRuntimeImports() {
  const imports = new Set();
  for (const file of await sourceFiles(electronRoot)) {
    const source = await readFile(file, "utf8");
    for (const match of source.matchAll(/(?:from\s+|import\()(["'])([^"']+)\1/g)) {
      if (!match[2].includes("/src/")) continue;
      imports.add(`/${relative(desktopRoot, resolve(dirname(file), match[2]))}`);
    }
  }
  return [...imports].sort();
}

test("the macOS ASAR contains every desktop source module imported by Electron", async () => {
  const packaged = new Set(listPackage(join(appPath, "Contents", "Resources", "app.asar")));
  const required = await sharedRuntimeImports();
  const missing = required.filter((path) => !packaged.has(path));

  assert.ok(packaged.has("/electron/main.mjs"));
  assert.ok(packaged.has("/dist/client/index.html"));
  assert.ok(packaged.has("/relay-worker/index.js"));
  assert.ok(packaged.has("/relay-worker/wrangler.jsonc"));
  assert.ok(required.includes("/src/canvas.js"));
  assert.deepEqual(missing, []);
});

test("the macOS ASAR includes the Pi coding agent", async () => {
  const packaged = new Set(listPackage(join(appPath, "Contents", "Resources", "app.asar")));
  assert.ok([...packaged].some((path) => path.includes("@earendil-works/pi-coding-agent")), "Pi must resolve from asar node_modules");
});

test("the macOS app ships the Claude Agent SDK without a bundled Claude Code binary", async () => {
  const packaged = [...listPackage(join(appPath, "Contents", "Resources", "app.asar"))];
  assert.ok(packaged.some((path) => path.includes("/@anthropic-ai/claude-agent-sdk/sdk.mjs")), "the Agent SDK must resolve from asar node_modules");
  assert.deepEqual(packaged.filter((path) => /@anthropic-ai\/claude-agent-sdk-[^/]+/.test(path)), [], "Outpost runs the user's own claude; it must not ship one");
  assert.equal(existsSync(join(appPath, "Contents", "Resources", "app.asar.unpacked", "node_modules", "@anthropic-ai")), false);
});

test("the macOS app ships no Codex CLI; usage runs the user's own codex", async () => {
  const packaged = [...listPackage(join(appPath, "Contents", "Resources", "app.asar"))];
  assert.deepEqual(packaged.filter((path) => /@openai\/codex/.test(path)), [], "neither the Codex SDK nor its CLI is packaged");
  assert.equal(existsSync(join(appPath, "Contents", "Resources", "app.asar.unpacked", "node_modules", "@openai")), false);
});

test("the macOS app ships no Playwright, Orgo, or noVNC", async () => {
  const packaged = [...listPackage(join(appPath, "Contents", "Resources", "app.asar"))];
  assert.deepEqual(packaged.filter((path) => /node_modules\/(@playwright|playwright|playwright-core|@novnc)\//.test(path)), []);
  assert.deepEqual(packaged.filter((path) => /\/orgo[^/]*\.mjs$|OrgoComputerDisplay/.test(path)), []);
});

test("the macOS app bundles the pinned Cua executable and loads its native SDK", async () => {
  const resources = join(appPath, "Contents", "Resources");
  const driver = join(resources, "cua", "cua-driver");
  const builtDriver = join(desktopRoot, "build", "cua", `darwin-${process.arch}`, "cua-driver");
  await access(driver, constants.X_OK);
  const manifest = JSON.parse(await readFile(join(resources, "cua", "manifest.json"), "utf8"));
  assert.equal(validManifest(manifest, await readFile(builtDriver), process.arch), true);
  assert.deepEqual(await machOSectionHashes(driver), await machOSectionHashes(builtDriver), "code signing must not alter the pinned Cua driver code");
  const { stdout: version } = await promisify(execFile)(driver, ["--version"]);
  assert.ok(version.includes(`cua-driver ${CUA_VERSION}`), version);
  const { stdout } = await promisify(execFile)(join(appPath, "Contents", "MacOS", "Outpost"), [
    join(desktopRoot, "tests", "fixtures", "packaged-cua.cjs"), resources,
  ], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 30_000 });
  assert.match(stdout, /Packaged Cua SDK loaded/);
});

test("the macOS app bundles the dictation helper and may ask for the microphone", async () => {
  const folder = join(appPath, "Contents", "Resources", "dictation");
  const helper = join(folder, "outpost-dictation");
  const built = join(desktopRoot, "build", "dictation", `darwin-${process.arch}`, "outpost-dictation");
  await access(helper, constants.X_OK);
  for (const name of ["TINYASR-LICENSE", ...SOUND_FILES]) await access(join(folder, name));
  const manifest = JSON.parse(await readFile(join(folder, "manifest.json"), "utf8"));
  assert.equal(validDictationManifest(manifest, { binary: await readFile(built), source: await dictationSourceHash(), arch: process.arch }), true);
  assert.deepEqual(await machOSectionHashes(helper), await machOSectionHashes(built), "code signing must not alter the helper's code");
  const run = promisify(execFile);
  const { stdout: usage } = await run("plutil", ["-extract", "NSMicrophoneUsageDescription", "raw", join(appPath, "Contents", "Info.plist")]);
  assert.match(usage, /dictate/);
  for (const path of [appPath, helper]) {
    const { stdout } = await run("codesign", ["-d", "--entitlements", "-", "--xml", path]);
    assert.match(stdout, /com\.apple\.security\.device\.audio-input/);
  }
});

test("the macOS app includes a valid app-update.yml when an update feed is configured", async () => {
  const configPath = join(appPath, "Contents", "Resources", "app-update.yml");
  const expectedUrl = String(process.env.ORBIT_UPDATE_URL || "").trim().replace(/\/+$/, "");
  if (!expectedUrl && !existsSync(configPath)) return;
  const config = await readFile(configPath, "utf8");
  assert.match(config, /^provider:\s*generic$/m);
  if (expectedUrl) assert.match(config, new RegExp(`^url:\\s*${expectedUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
  else assert.match(config, /^url:\s*https:\/\/\S+$/m);
  assert.match(config, /^updaterCacheDirName:\s*outpost-updater$/m);
});

test('packaged Browser Harness imports without system Python or development paths', async () => {
  const root = join(appPath, 'Contents', 'Resources', 'browser-harness');
  const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
  assert.equal(manifest.version, '0.1.13');
  assert.equal(manifest.arch, process.arch);
  const python = join(root, 'python', manifest.installation, 'bin', 'python3');
  await access(python, constants.X_OK);
  const { stdout } = await promisify(execFile)(python, ['-c', "import tempfile,os; d=tempfile.mkdtemp(prefix='orbit-bh-package-'); os.environ['BH_HOME']=d; os.environ['BH_AGENT_WORKSPACE']=d; import mcp_server,browser_harness.helpers,importlib.metadata; print(importlib.metadata.version('browser-harness')); import shutil; shutil.rmtree(d)"], {
    env: {PATH:'/usr/bin:/bin', PYTHONPATH:join(root,'packages'), PYTHONNOUSERSITE:'1', PYTHONDONTWRITEBYTECODE:'1'}, timeout:15000,
  });
  assert.equal(stdout.trim(), '0.1.13');
});
