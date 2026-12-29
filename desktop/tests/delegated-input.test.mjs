import assert from "node:assert/strict";
import test from "node:test";
import {
  delegatedInputItems,
  delegatedInputPillLabel,
  findPendingPermissionInWorkspace,
  isOpenHandoffStatus,
  permissionHostId,
  permissionSurfaceForRun,
} from "../src/delegatedInput.js";

test("a one-to-one handoff surfaces permissions on the source teammate", () => {
  const surface = permissionSurfaceForRun({
    handoff: {
      id: "handoff-1",
      sourceBotId: "operator",
      targetBotName: "Project Manager",
    },
  }, "pm");
  assert.deepEqual(surface, {
    conversationId: "operator",
    askingBotId: "pm",
    handoffId: "handoff-1",
    askingBotName: "Project Manager",
    delegated: true,
    groupChatId: null,
    groupTask: null,
  });
});

test("a direct run keeps permissions on the asking teammate", () => {
  const surface = permissionSurfaceForRun({}, "pm");
  assert.equal(surface.conversationId, "pm");
  assert.equal(surface.delegated, false);
});

test("a group task keeps permissions in its group conversation", () => {
  const task = { groupChatId: "group-1", teamHandoff: { id: "team-1", sourceBotId: "operator" } };
  const surface = permissionSurfaceForRun(task, "pm");
  assert.equal(surface.conversationId, "group-1");
  assert.equal(surface.delegated, false);
  assert.equal(surface.groupChatId, "group-1");
  assert.equal(surface.groupTask, task);
});

test("delegated input pills name the asking teammate", () => {
  const items = delegatedInputItems({
    messages: [
      { id: "c1", author: "choice", choiceStatus: "pending", handoffId: "h1", askingBotName: "Project Manager", botId: "pm", text: "Which client?" },
      { id: "c2", author: "choice", choiceStatus: "pending", handoffId: "h2", askingBotName: "Researcher", botId: "r1", text: "Scope?" },
    ],
  });
  assert.equal(delegatedInputPillLabel(items), "2 need input");
  assert.equal(delegatedInputPillLabel(items.slice(0, 1)), "Project Manager needs input");
  assert.equal(permissionHostId({ hostConversationId: "operator", groupChatId: "group-1" }, "selected"), "operator");
  assert.equal(isOpenHandoffStatus("needs-input"), true);
  assert.equal(isOpenHandoffStatus("completed"), false);
});

test("workspace lookup finds a hosted permission by run", () => {
  const found = findPendingPermissionInWorkspace([
    { id: "pm", messages: [] },
    { id: "operator", messages: [{ id: "mcp-1", author: "mcp-install", installStatus: "pending", runId: "run-9", handoffId: "h1" }] },
  ], "run-9");
  assert.equal(found.conversation.id, "operator");
  assert.equal(found.message.id, "mcp-1");
});
