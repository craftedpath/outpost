import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createWorkspaceStateStore } from "../electron/workspace/workspace-state-store.mjs";
import { cpuBetween, cpuSeconds, footprintMegabytes, formatResults, processTree, summarize } from "../scripts/benchmark-app/measure.mjs";
import { BENCHMARK_RUN_ID, CHAT_COUNT, benchmarkState, runEventsAt, writeBenchmarkWorkspace } from "../scripts/benchmark-app/workspace.mjs";
import { updateWorkTranscript } from "../src/workTranscript.js";

test("reads CPU time and memory as macOS prints them", () => {
  assert.equal(cpuSeconds("0:12.48"), 12.48);
  assert.equal(cpuSeconds("1:06.18"), 66.18);
  assert.equal(cpuSeconds("1-02:03:04"), 93_784);
  assert.equal(footprintMegabytes("Outpost [1]: 64-bit    Footprint: 283 MB (16384 bytes per page)"), 283);
  assert.equal(footprintMegabytes("Footprint: 2 GB (16384 bytes per page)"), 2048);
  assert.equal(footprintMegabytes("Footprint: 512 KB (16384 bytes per page)"), 0.5);
  assert.throws(() => footprintMegabytes("no such process"));
});

test("counts only the app's own process tree", () => {
  const tree = processTree([
    "   10     1   0:01.00 /Outpost",
    "   13    12   0:00.50 /tool-server",
    "   11    10   0:02.00 /Helper --type=gpu-process",
    "   12    10   0:03.00 /Helper --type=renderer",
    "   99     1   9:00.00 /Another app --type=renderer",
  ].join("\n"), 10);
  assert.deepEqual(tree.map(({ pid, group }) => [pid, group]), [[10, "main"], [13, "other"], [11, "graphics"], [12, "window"]]);
  const later = tree.map((row) => ({ ...row, cpu: row.cpu + (row.group === "window" ? 1 : 0) }));
  const cpu = cpuBetween(tree, later, 5);
  assert.equal(cpu.window, 20);
  assert.equal(cpu.total, 20);
});

test("takes the median across rounds and shows the change from the baseline", () => {
  const metrics = summarize([{ launch: 900, switch: [10, 30] }, { launch: 1000 }, { launch: 5000, switch: [20] }]);
  assert.deepEqual(metrics, { launch: 1000, switch: 20 });
  const text = formatResults({ ...metrics, added: 1 }, { launch: 800, switch: 40 });
  assert.match(text, /launch +1000 +800 +\+25%/);
  assert.match(text, /switch +20 +40 +-50%/);
  assert.match(text, /added +1 +- +-/);
});

test("writes chats the app's own store can load", async () => {
  const home = mkdtempSync(join(tmpdir(), "outpost-benchmark-test-"));
  try {
    writeBenchmarkWorkspace({ profile: home, folder: join(home, "project"), running: true });
    const state = await createWorkspaceStateStore({ directory: join(home, "workspace-state") }).loadAsync();
    assert.equal(state.bots[0].status, "working");
    assert.equal(state.bots[0].previousChats.length, CHAT_COUNT + 1);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the scripted run reaches the transcript the way a real run does", () => {
  let [conversation] = benchmarkState({ folder: "/tmp/project", running: true }).bots;
  for (let step = 0; step <= 30; step += 1) for (const event of runEventsAt(step)) conversation = updateWorkTranscript(conversation, event);
  const { work } = conversation.messages.find((message) => message.runId === BENCHMARK_RUN_ID && message.work);
  assert.deepEqual(work.items.filter((item) => item.type === "tool").map((item) => item.status), ["completed", "completed"]);
  assert.match(work.items.find((item) => item.type === "message").text, /^## What changed/);
});
