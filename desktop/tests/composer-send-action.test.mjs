import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { composerSendAction } from "../src/composerSendAction.js";

test("working submissions stay queued instead of appending into the active response", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const submitIndex = app.indexOf("async function submitMessage");
  const submitBlock = app.slice(submitIndex, app.indexOf("function startGroupTurn", submitIndex));
  assert.match(submitBlock, /messageQueue: \[\.\.\.\(bot\.messageQueue \|\| \[\]\), message\]/);
  assert.doesNotMatch(submitBlock, /injectLiveRun/);
  assert.match(submitBlock, /liveSelected/);
});

test("Enter or cmd+enter steers the working run, as the working-send setting says", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const keyIndex = app.indexOf("function handleComposerKeyDown");
  const keyBlock = app.slice(keyIndex, app.indexOf("function queueMentionHandoff", keyIndex));
  assert.match(keyBlock, /submitMessage\(event, \{ modifier: event\.metaKey \|\| event\.ctrlKey \}\)/);
  const submitIndex = app.indexOf("async function submitMessage");
  const submitBlock = app.slice(submitIndex, app.indexOf("function startGroupTurn", submitIndex));
  const steerIndex = submitBlock.indexOf("shouldSteerWorkingRun({ mode: preferences.workingSend, modifier, conversation: liveSelected })");
  assert.ok(steerIndex > 0);
  assert.ok(steerIndex < submitBlock.indexOf("messageQueue: [...(bot.messageQueue || []), message]"));
  assert.match(submitBlock, /await steerWorkingRun\(liveSelected, message\)/);
  const queueIndex = app.indexOf("async function sendQueuedMessageNow");
  const queueBlock = app.slice(queueIndex, app.indexOf("async function addComposerFiles", queueIndex));
  assert.match(queueBlock, /await steerWorkingRun\(selected, message\)/);
  assert.match(queueBlock, /injectLiveRun\(message, "steer", conversation\)/);
});

test("steered prompts split the live work transcript at the steer point", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const injectBlock = app.slice(app.indexOf("async function injectLiveRun"), app.indexOf("async function submitMessage"));
  assert.match(injectBlock, /runId: targetRunId, author: "user"/);
  assert.match(injectBlock, /steerWorkTranscript\(bot, targetRunId, userMessage\)/);
  assert.ok(injectBlock.indexOf("steerWorkTranscript") < injectBlock.indexOf("activityStackInsertIndex"));
  assert.match(injectBlock, /activityStackInsertIndex\(bot\.messages, targetRunId, true\)/);
});

test("a steer the provider cannot take live sends next once the response ends", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const steerIndex = app.indexOf("async function steerWorkingRun");
  const steerBlock = app.slice(steerIndex, app.indexOf("async function addComposerFiles", steerIndex));
  assert.match(steerBlock, /messageQueue: \[\{ \.\.\.message, steered: true \}/);
  assert.doesNotMatch(steerBlock, /stopBot|\.stop\(/);
  assert.doesNotMatch(app, /steeredMessageRef|insertBeforeRunId|insertMessageBeforeRun/);
  assert.match(app, /queuePaused: bot\.messageQueue\?\.\[0\]\?\.steered \? false : failureState\.queuePaused/);
  assert.match(app, /event\.type === "steer\.delivered"[\s\S]{0,120}deliverPendingSteer\(bot, event\.runId\)/);
  assert.match(app, /event\.type === "run\.completed" \|\| event\.type === "run\.failed"\) \{\s*updateBot\(botId, \(bot\) => requeueUndeliveredSteers\(bot, event\.runId\)\)/);
  const injectBlock = app.slice(app.indexOf("async function injectLiveRun"), app.indexOf("async function submitMessage"));
  assert.match(injectBlock, /result\.deferred && mode === "steer"/);
  assert.match(injectBlock, /steerPending: true, steerMessage: message/);
});

test("steer endpoints refuse closed streams and report deferred delivery", async () => {
  for (const file of ["../electron/main.mjs", "../scripts/orgo-dev-plugin.mjs"]) {
    const source = await readFile(new URL(file, import.meta.url), "utf8");
    assert.match(source, /handle\.steerDelivery = sessionHandle\.steerDelivery \|\| "immediate"/);
    // Main turns saved image files back into data first (workspaceMedia.resolveImages).
    assert.match(source, /steer\((request|body)\.prompt, (?:workspaceMedia\.resolveImages\()?(request|body)\.images\)?\) === false\) return/);
    assert.match(source, /deferred: active\.steerDelivery === "deferred"/);
  }
});

test("composer send becomes stop only while a run is working and the draft is empty", () => {
  assert.equal(composerSendAction({ status: "working", draft: "", runId: "run-1" }), "stop");
  assert.equal(composerSendAction({ status: "working", draft: "   ", runId: "run-1" }), "stop");
  assert.equal(composerSendAction({ status: "working", draft: "follow up", runId: "run-1" }), "send");
  assert.equal(composerSendAction({ status: "idle", draft: "", runId: "run-1" }), "send");
  assert.equal(composerSendAction({ status: "working", draft: "", runId: null }), "send");
  assert.equal(composerSendAction({ status: "needs-input", draft: "", runId: "run-1" }), "send");
});
