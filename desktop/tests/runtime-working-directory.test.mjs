import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolveRuntimeWorkingDirectory } from "../electron/runtime-working-directory.mjs";

test("teammates use an app-owned workspace when no folder was explicitly chosen", () => {
  const userDataPath = mkdtempSync(join(tmpdir(), "orbit-user-data-"));
  const workingDirectory = resolveRuntimeWorkingDirectory({
    userDataPath,
    ownerId: "agent:orchestrator",
  });

  assert.equal(workingDirectory, join(userDataPath, "workspaces", "agent-orchestrator"));
  assert.equal(existsSync(workingDirectory), true);
});

test("legacy tilde workspace labels do not resolve to a protected home folder", () => {
  const userDataPath = mkdtempSync(join(tmpdir(), "orbit-user-data-"));
  const workingDirectory = resolveRuntimeWorkingDirectory({
    userDataPath,
    requestedPath: "~/Orbit/orchestrator",
    ownerId: "orchestrator",
  });

  assert.equal(workingDirectory, join(userDataPath, "workspaces", "orchestrator"));
});

test("an explicitly selected absolute folder still takes precedence", () => {
  const userDataPath = mkdtempSync(join(tmpdir(), "orbit-user-data-"));
  const selectedPath = join(tmpdir(), "chosen-orbit-workspace");

  assert.equal(resolveRuntimeWorkingDirectory({
    userDataPath,
    requestedPath: selectedPath,
    ownerId: "orchestrator",
  }), selectedPath);
});

test("background metadata work stays in Outpost application data", () => {
  const userDataPath = mkdtempSync(join(tmpdir(), "orbit-user-data-"));
  const workingDirectory = resolveRuntimeWorkingDirectory({
    userDataPath,
    purpose: "system",
  });

  assert.equal(workingDirectory, join(userDataPath, "workspaces", "_system"));
  assert.equal(existsSync(workingDirectory), true);
});
