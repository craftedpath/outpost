#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const testsDir = join(rootDir, "tests");

/** Tests of finished output, run right after the command that makes it. */
const OUTPUT_TESTS = new Set([
  "macos-package.test.mjs", // dist/mac-*/Outpost.app, run by `dist:mac`
  "sites-worker.test.mjs", // dist/client and dist/server, run by `test:sites` after a build
]);

/**
 * Every file in tests/ runs unless it is named above, so a new test never needs
 * adding to a list. Tests that open Electron windows skip themselves here;
 * `--window` turns them on and runs only the files that have some.
 */
export function testFiles({ window = false } = {}) {
  return readdirSync(testsDir)
    .filter((name) => name.endsWith(".test.mjs") && !OUTPUT_TESTS.has(name))
    .filter((name) => !window || /skipElectron|ORBIT_ELECTRON_TESTS/.test(readFileSync(join(testsDir, name), "utf8")))
    .sort()
    .map((name) => join("tests", name));
}

/**
 * npm never runs Electron's install script here (`ignore-scripts`), so a fresh
 * checkout has no binary. Importing `electron` would then download it from
 * several test processes at once, into the same folder.
 */
function ensureElectron() {
  const electronDir = join(rootDir, "node_modules", "electron");
  if (existsSync(join(electronDir, "path.txt"))) return;
  const { status } = spawnSync(process.execPath, [join(electronDir, "install.js")], { cwd: rootDir, stdio: "inherit" });
  if (status !== 0) throw new Error("Could not download Electron, which some tests import.");
}

const isEntryPoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntryPoint) {
  const window = process.argv.includes("--window");
  ensureElectron();
  const env = window ? { ...process.env, ORBIT_ELECTRON_TESTS: "1" } : process.env;
  // Windows share one display and clipboard, so those files run one at a time.
  // A test that times out can leave its Electron open, which would hold up every file after it.
  const args = ["--test", ...(window ? ["--test-concurrency=1", "--test-force-exit"] : []), ...testFiles({ window })];
  spawn(process.execPath, args, { cwd: rootDir, env, stdio: "inherit" })
    .once("close", (code) => { process.exitCode = code ?? 1; });
}
