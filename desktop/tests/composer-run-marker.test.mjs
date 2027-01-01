import assert from "node:assert/strict";
import test from "node:test";
import { composerRunMarker, markerDuration } from "../src/composerRunMarker.js";
import { createWorkMessage, steerWorkTranscript, updateWorkTranscript } from "../src/workTranscript.js";

test("a slash draft previews the mode without starting the indicator", () => {
  const codex = { providerId: "openai-codex", model: { efforts: ["high", "persistent"] } };
  for (const draft of ["/goal Pass tests", "/persistant Pass tests", "/persistent Pass tests"]) {
    assert.deepEqual(composerRunMarker({ ...codex, draft }), { mode: "Persistent", state: "draft", label: "Ready to send" });
  }
  assert.equal(composerRunMarker({ providerId: "claude-code", draft: "/goal Pass tests" }).mode, "Goal");
  assert.match(composerRunMarker({ providerId: "claude-code", draft: "/persistent Pass tests" }).label, /Unavailable/);
  assert.equal(composerRunMarker({ ...codex, draft: "Explain /goal", working: true }), null);
});

test("a Persistent run keeps its start across steers and ends on completion, stop or fallback", () => {
  const initial = { messages: [createWorkMessage("r", 1000)] };
  const apply = (bot, event) => updateWorkTranscript(bot, { runId: "r", ...event }, 165000);
  const started = apply(initial, { type: "run.persistent", since: 1000 });
  const progress = apply(started, { type: "run.item", item: { id: "p", type: "message", text: "Working" } });
  const steered = steerWorkTranscript(progress, "r", { author: "user", text: "Include docs" });
  const step = apply(steered, { type: "run.phase", phase: "Running checkout tests" });
  const marker = (bot, working = false) => composerRunMarker({ work: bot.messages.at(-1).work, working });
  assert.equal(marker(step, true).label, "Running checkout tests");
  assert.equal(marker(step, true).start, 1000);
  assert.equal(marker(apply(step, { type: "tool.permission" }), true).state, "waiting");
  assert.equal(marker(apply(step, { type: "run.model_fallback" }), true), null);
  assert.equal(marker(apply(step, { type: "run.persistent", since: null }), true), null);
  assert.equal(marker(apply(step, { type: "run.failed", error: "Run stopped" })).label, "Stopped by you");
  assert.equal(marker(apply(step, { type: "run.failed", error: "No connection" })).label, "Run failed");
  const done = marker(apply(step, { type: "run.completed" }));
  assert.equal(done.label, "Finished");
  assert.equal(done.action, "dismiss");
  assert.equal(markerDuration(done.end - done.start), "2m 44s");
  assert.equal(marker({ messages: [{ work: { persistentSince: 1000, status: "stopped" } }] }).label, "Interrupted");
});

test("goals keep controls and check details, and only pulse while the thread works", () => {
  const goal = { status: "active", condition: "Fix tests", setAt: 100, iterations: 2, lastReason: "One failure" };
  const live = composerRunMarker({ goal, working: true });
  assert.equal(live.state, "running");
  assert.equal(live.action, "clear");
  assert.match(live.detail, /Fix tests\n2 checks\nOne failure/);
  assert.equal(composerRunMarker({ goal, waiting: true }).state, "waiting");
  assert.equal(composerRunMarker({ goal }).state, "idle");
  assert.equal(composerRunMarker({ goal: { ...goal, status: "paused" }, working: true }).state, "paused");
  assert.equal(composerRunMarker({ goal: { ...goal, status: "met" } }).action, "dismiss");
});
