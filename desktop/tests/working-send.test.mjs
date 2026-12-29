import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DEFAULT_WORKING_SEND_MODE, WORKING_SEND_MODES, normalizeWorkingSendMode, shouldSteerWorkingRun } from "../src/workingSend.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const working = { status: "working", runId: "run-1" };

test("Enter queues by default and Cmd+Enter steers", () => {
  assert.equal(DEFAULT_WORKING_SEND_MODE, "queue");
  assert.equal(shouldSteerWorkingRun({ conversation: working }), false);
  assert.equal(shouldSteerWorkingRun({ conversation: working, modifier: true }), true);
});

test("with Steer chosen, Enter steers and Cmd+Enter queues", () => {
  assert.equal(shouldSteerWorkingRun({ mode: "steer", conversation: working }), true);
  assert.equal(shouldSteerWorkingRun({ mode: "steer", conversation: working, modifier: true }), false);
});

test("only a working run with a live run id is steered", () => {
  assert.equal(shouldSteerWorkingRun({ mode: "steer", conversation: { status: "needs-input", runId: "run-1" } }), false, "a waiting permission or question keeps new messages queued");
  assert.equal(shouldSteerWorkingRun({ mode: "steer", conversation: { status: "working", runId: null } }), false);
  assert.equal(shouldSteerWorkingRun({ mode: "steer", conversation: { status: "idle", runId: "run-1" } }), false);
  assert.equal(shouldSteerWorkingRun({ mode: "steer" }), false);
});

test("unknown saved values fall back to Queue", () => {
  assert.equal(normalizeWorkingSendMode("auto"), "queue");
  assert.deepEqual(WORKING_SEND_MODES.map((mode) => mode.value), ["queue", "steer"]);
});

test("the composer, preferences, and settings use the working-send setting", async () => {
  const [app, settings] = await Promise.all([read("../src/App.jsx"), read("../src/ModelSettings.jsx")]);
  assert.match(app, /workingSend: DEFAULT_WORKING_SEND_MODE/);
  assert.match(app, /workingSend: normalizeWorkingSendMode\(rest\.workingSend\)/);
  assert.match(app, /submitMessage\(event, \{ modifier: event\.metaKey \|\| event\.ctrlKey \}\)/);
  assert.match(app, /shouldSteerWorkingRun\(\{ mode: preferences\.workingSend, modifier, conversation: liveSelected \}\)/);
  assert.match(settings, /label="Enter while a run works"[\s\S]{0,300}onPreferenceChange\("workingSend", value\)/);
});
