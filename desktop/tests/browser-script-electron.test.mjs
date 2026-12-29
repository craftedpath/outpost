import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

const fixture = fileURLToPath(new URL("./fixtures/browser-script-asar-swap.mjs", import.meta.url));

test(
  "browser scripts keep working after Outpost.app is replaced under the running process",
  { skip: skipElectron, timeout: 90000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-script-asar-"));
    try {
      const output = await new Promise((resolve, reject) => {
        const { ELECTRON_RUN_AS_NODE: _runAsNode, ...env } = process.env;
        const child = spawn(electronPath, [fixture, directory], { env });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => { stdout += chunk; });
        child.stderr.on("data", (chunk) => { stderr += chunk; });
        const timer = setTimeout(() => child.kill(), 80000);
        child.once("error", reject);
        child.once("close", () => {
          clearTimeout(timer);
          const line = stdout.split("\n").find((entry) => entry.startsWith("RESULT"));
          line ? resolve(JSON.parse(line.slice(6))) : reject(new Error(`No result from Electron.\n${stderr.slice(-2000)}`));
        });
      });
      assert.equal(output.before, "tabs 0");
      assert.ok(output.rawBefore.startsWith(output.prefix), "a healthy bridge reports handler errors with Electron's prefix");
      // The live failure: a preload read from the replaced archive at stale offsets.
      assert.ok(!output.rawAfter.startsWith(output.prefix), `the replaced archive breaks a raw preload (${output.rawAfter})`);
      assert.equal(output.afterNewWindow, "tabs 0", "the runner's private preload copy is unaffected");
      assert.equal(output.afterAnotherWindow, "tabs 0");
      assert.equal(output.resets, 0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
