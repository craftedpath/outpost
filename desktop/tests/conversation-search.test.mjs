import test from "node:test";
import assert from "node:assert/strict";
import { conversationSearchText, findConversationMessages } from "../src/conversationSearch.js";

test("conversation find searches complete history and recorded Activity text", () => {
  const messages = Array.from({ length: 2000 }, (_, index) => ({ id: `m${index}`, text: `Turn ${index}` }));
  messages[1000] = { id: "activity", work: { items: [{ type: "tool", output: "Historical OUTPUT", diff: "changed line", error: "recorded failure" }, { type: "message", phase: "final", text: "Final answer" }] } };
  assert.deepEqual(findConversationMessages(messages, " turn 40 "), ["m40", ...Array.from({ length: 10 }, (_, index) => `m40${index}`)]);
  assert.deepEqual(findConversationMessages(messages, "historical output"), ["activity"]);
  assert.deepEqual(findConversationMessages(messages, "final answer"), ["activity"]);
  assert.deepEqual(findConversationMessages(messages, ""), []);
  assert.match(conversationSearchText(messages[1000]), /changed line/);
  const updated = { ...messages[0], text: "New content" };
  assert.deepEqual(findConversationMessages([messages[0], updated], "new content"), ["m0"]);
});
