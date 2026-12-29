import test from "node:test";
import assert from "node:assert/strict";
import { duplicateBotProfile, nextSelectedBotId, removeBotAndResolveHandoffs } from "../src/botMenuUtils.js";

test("duplicateBotProfile copies identity settings but starts a clean conversation", () => {
  const copy = duplicateBotProfile({
    id: "source",
    name: "Researcher",
    role: "Find facts",
    workspaceRole: "primary",
    primaryAgentVersion: 1,
    status: "working",
    threadId: "thread-1",
    runId: "run-1",
    messages: [{ id: "message" }],
    messageQueue: [{ id: "queued" }],
    activities: [{ id: "activity" }],
    previousChats: [{ id: "prev-1", messages: [{ id: "older" }] }],
    chatArchives: [{ id: "archive-1", messages: [{ id: "old" }] }],
  }, { id: "copy", color: "#fff", shape: "round" });

  assert.equal(copy.id, "copy");
  assert.equal(copy.name, "Researcher copy");
  assert.equal(copy.role, "Find facts");
  assert.equal(copy.workspaceRole, undefined);
  assert.equal(copy.primaryAgentVersion, undefined);
  assert.equal(copy.status, "idle");
  assert.equal(copy.threadId, null);
  assert.deepEqual(copy.messages, []);
  assert.deepEqual(copy.messageQueue, []);
  assert.deepEqual(copy.activities, []);
  assert.deepEqual(copy.previousChats, []);
  assert.deepEqual(copy.chatArchives, []);
});

test("nextSelectedBotId chooses the next teammate, then the previous teammate", () => {
  const bots = [{ id: "one" }, { id: "two" }, { id: "three" }];
  assert.equal(nextSelectedBotId(bots, "two", "two"), "three");
  assert.equal(nextSelectedBotId(bots, "three", "three"), "two");
  assert.equal(nextSelectedBotId(bots, "two", "one"), "one");
  assert.equal(nextSelectedBotId([{ id: "one" }], "one", "one"), null);
});

test("deleting a teammate fails handoffs that were waiting on it", () => {
  const bots = [
    {
      id: "source",
      status: "idle",
      threadFinished: false,
      messages: [{ id: "handoff", author: "handoff", targetBotId: "target", handoffStatus: "running", text: "Working" }],
      messageQueue: [],
    },
    {
      id: "target",
      name: "Researcher",
      messages: [],
      messageQueue: [{ id: "queued", handoff: { sourceBotId: "source" } }],
    },
  ];
  const remaining = removeBotAndResolveHandoffs(bots, "target");
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].messages[0].handoffStatus, "failed");
  assert.equal(remaining[0].messages[0].text, "Researcher was deleted before this handoff finished.");
  assert.equal(remaining[0].threadFinished, true);
});

test("deleting a handoff source clears queued work it delegated", () => {
  const bots = [
    { id: "source", name: "Planner", messages: [] },
    {
      id: "target",
      status: "idle",
      messages: [],
      messageQueue: [
        { id: "delegated", handoff: { sourceBotId: "source" } },
        { id: "direct", text: "Keep me" },
      ],
    },
  ];

  const remaining = removeBotAndResolveHandoffs(bots, "source");
  assert.deepEqual(remaining[0].messageQueue, [{ id: "direct", text: "Keep me" }]);
  assert.equal(remaining[0].threadFinished, false);
});
