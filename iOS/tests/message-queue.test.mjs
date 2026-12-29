import test from "node:test";
import assert from "node:assert/strict";
import { composerSendActions, queueControlsAvailable, queueCount, queueStatus, sendLandsInQueue } from "../src/lib/queue.ts";

const thread = (overrides = {}) => ({ running: false, status: "idle", queued: [], queue: { count: 0, paused: false, locked: false }, ...overrides });

test("a Mac that predates queue controls leaves the queue read-only and queue-only", () => {
  const older = thread({ running: true, queue: undefined, queued: [{ id: "q1", text: "next" }] });
  assert.equal(queueControlsAvailable(older), false);
  assert.equal(queueCount(older), 1);
  assert.equal(queueStatus(older), "");
  assert.deepEqual(composerSendActions(older, undefined), { primary: "queue", alternate: null });
  assert.deepEqual(composerSendActions(older, "steer"), { primary: "queue", alternate: null });
});

test("Send follows the Mac's setting while a run works, and the other choice stays one tap away", () => {
  assert.deepEqual(composerSendActions(thread({ running: true }), "queue"), { primary: "queue", alternate: "steer" });
  assert.deepEqual(composerSendActions(thread({ running: true }), "steer"), { primary: "steer", alternate: "queue" });
});

test("nothing to steer means a plain send", () => {
  assert.deepEqual(composerSendActions(thread(), "steer"), { primary: "send", alternate: null });
  assert.deepEqual(composerSendActions(null, "steer"), { primary: "send", alternate: null });
});

test("the header counts the whole queue, past the rows the Mac sends", () => {
  assert.equal(queueCount(thread({ queued: [{ id: "q1", text: "a" }], queue: { count: 60, paused: false, locked: false } })), 60);
});

test("the status matches the desktop card and shows only when dispatch is blocked", () => {
  assert.equal(queueStatus(thread({ running: true })), "");
  assert.equal(queueStatus(thread({ queue: { count: 1, paused: true, locked: false } })), "Paused · choose Send now to continue");
  assert.equal(queueStatus(thread({ queue: { count: 1, paused: true, locked: true } })), "Waiting for your response");
});

test("only a message that starts a run needs the pending bubble", () => {
  assert.equal(sendLandsInQueue(thread()), false);
  assert.equal(sendLandsInQueue(null), false);
  assert.equal(sendLandsInQueue(thread({ running: true })), true);
  assert.equal(sendLandsInQueue(thread({ queued: [{ id: "q1", text: "a" }] })), true);
});
