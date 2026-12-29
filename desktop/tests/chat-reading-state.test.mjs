import test from "node:test";
import assert from "node:assert/strict";
import { readChatReadingState, rememberChatReadingState } from "../src/chatReadingState.js";
import { queuedMessageTiming } from "../src/composerSendAction.js";

test("reading state is isolated and bounded", () => {
  rememberChatReadingState("a", { scrollTop: 450 });
  rememberChatReadingState("b", { expanded: true });
  assert.deepEqual(readChatReadingState("a"), { scrollTop: 450 });
  for (let i = 0; i < 300; i++) rememberChatReadingState(`test:${i}`, { scrollTop: i });
  assert.equal(readChatReadingState("a"), undefined);
  assert.deepEqual(readChatReadingState("test:299"), { scrollTop: 299 });
});

test("queue timing reflects actual dispatch and blocking rules", () => {
  assert.equal(queuedMessageTiming({ working: true }), "Sends when this response finishes");
  assert.equal(queuedMessageTiming({ index: 1, working: true }), "Sends after the messages above");
  assert.equal(queuedMessageTiming({ paused: true }), "Paused · choose Send now to continue");
  assert.equal(queuedMessageTiming({ paused: true, locked: true }), "Waiting for your response");
  assert.equal(queuedMessageTiming(), "Up next");
});
