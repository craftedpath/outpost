import assert from "node:assert/strict";
import test from "node:test";
import { trackSteerDelivery } from "../electron/ai/pi-session.mjs";
import { createPromptStream } from "../electron/ai/claude-code-session.mjs";
import { settleRunState } from "../src/chatArchive.js";

test("Pi reports one delivery for each steer that leaves its steering queue", () => {
  const events = [];
  const steering = trackSteerDelivery({ onEvent: (event) => events.push(event) });
  steering.handle({ type: "queue_update", steering: ["one"], followUp: [] });
  steering.handle({ type: "queue_update", steering: ["one", "two"], followUp: [] });
  assert.equal(events.length, 0);
  steering.handle({ type: "queue_update", steering: ["two"], followUp: [] });
  assert.deepEqual(events, [{ type: "steer.delivered" }]);
  steering.handle({ type: "message_start", message: { role: "user" } });
  steering.handle({ type: "queue_update", steering: [], followUp: [] });
  assert.equal(events.length, 2);
});

test("a steering queue cleared by abort is not a delivery", () => {
  const events = [];
  const steering = trackSteerDelivery({ onEvent: (event) => events.push(event) });
  steering.handle({ type: "queue_update", steering: ["one"], followUp: [] });
  steering.stop();
  steering.handle({ type: "queue_update", steering: [], followUp: [] });
  assert.equal(events.length, 0);
});

test("Claude Code refuses a steer once the prompt stream has closed", () => {
  const stream = createPromptStream({ type: "user" }, { makeId: () => "first" });
  assert.equal(stream.push({ type: "user" }), true);
  stream.close();
  assert.equal(stream.push({ type: "user" }), false);
});

test("settling an interrupted thread requeues steers still waiting for delivery", () => {
  const thread = settleRunState({
    status: "working",
    runId: "run",
    messages: [{ id: "u", runId: "run", author: "user", steerPending: true, steerMessage: { id: "q" } }],
    messageQueue: [],
  });
  assert.equal(thread.status, "idle");
  assert.equal(thread.messages.length, 0);
  assert.deepEqual(thread.messageQueue.map((message) => message.id), ["q"]);
  assert.equal(thread.queuePaused, true);
});
