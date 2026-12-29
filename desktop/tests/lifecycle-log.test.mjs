import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLifecycleLog } from "../electron/lifecycle-log.mjs";

test("the lifecycle log appends one JSON line per event", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-lifecycle-"));
  try {
    const log = createLifecycleLog(join(directory, "logs"), { echo: false });
    log.write("window.navigating", { url: "http://127.0.0.1:5173/" });
    await log.write("run.stop-requested", { runId: "r1", reason: "stop button" });
    const lines = (await readFile(log.file, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(lines.map((line) => line.event), ["window.navigating", "run.stop-requested"]);
    assert.equal(lines[1].reason, "stop button");
    assert.match(lines[0].at, /^\d{4}-\d{2}-\d{2}T/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the main window logs reloads, crashes and stops, and cannot navigate away from Outpost", async () => {
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  const watch = main.match(/function watchMainWindowLifecycle[\s\S]*?\n\}/)?.[0] || "";
  for (const event of ["did-start-navigation", "will-navigate", "render-process-gone", "did-finish-load", "unresponsive"])
    assert.match(watch, new RegExp(`"${event}"`));
  assert.match(watch, /if \(onApp\(url\)\) return;\s*event\.preventDefault\(\);/);
  assert.match(watch, /recoverWindowRenderer\(win, \{ log, isQuitting: \(\) => appQuitting \}\);/, "a dead main window renderer reloads itself");
  assert.match(main, /watchMainWindowLifecycle\(win, devUrl\);/);
  assert.match(main, /lifecycleLog\.write\("run\.stop-requested", \{ runId, reason/);
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.equal((app.match(/setWorkspaceView\(\{ kind: "today"/g) || []).length, 1, "Today opens from one place");
  assert.match(app, /logLifecycle\?\.\("view\.today", \{ reason: [^\n]*\}\);\s*setWorkspaceView\(\{ kind: "today"/, "and records its reason first");
});
