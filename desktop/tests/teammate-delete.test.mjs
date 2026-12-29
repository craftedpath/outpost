import test from "node:test";
import assert from "node:assert/strict";
import {
  appendTeammateDeleteRequest,
  applyTeammateDelete,
  applyTeammateDeleteResolution,
  buildTeammateDeleteOutcomeRelay,
  collapseTeammateDeleteConfirmations,
  createTeammateDeleteRequestMessage,
  resolveTeammateDeleteMessage,
  teammateDeletePermissionCopy,
  withTeammateDeleteOutcome,
} from "../src/teammateDelete.js";
import { PRIMARY_AGENT_ROLE } from "../src/primaryAgent.js";

const maven = {
  id: "maven",
  name: "Maven",
  messages: [],
  messageQueue: [],
};
const researcher = {
  id: "researcher",
  name: "Researcher",
  messages: [],
  messageQueue: [],
};

function pendingDeletes(bot) {
  return (bot.messages || []).filter((message) => message.author === "teammate-delete" && message.deleteStatus === "pending");
}

test("approve removes the teammate and cancel leaves the workspace unchanged", () => {
  const confirmation = createTeammateDeleteRequestMessage({
    id: "confirm-1",
    teammateId: "researcher",
    teammateName: "Researcher",
    requestedByBotId: "maven",
  });
  const bots = [
    { ...maven, messages: [confirmation] },
    researcher,
    { id: "group-1", kind: "group", participantIds: ["maven", "researcher"], name: "Maven, Researcher" },
  ];

  const cancelled = applyTeammateDeleteResolution(bots, {
    messageId: "confirm-1",
    requestedByBotId: "maven",
    status: "cancelled",
  });
  assert.equal(cancelled.length, 3);
  assert.equal(cancelled[0].messages[0].deleteStatus, "cancelled");
  assert.equal(cancelled[0].messages[0].text, "Kept Researcher");
  assert.ok(cancelled.some((bot) => bot.id === "researcher"));

  const approved = applyTeammateDelete(bots, "researcher", "researcher");
  assert.equal(approved.deleted, true);
  assert.equal(approved.selectedId, "maven");
  assert.deepEqual(approved.bots.map((bot) => bot.id), ["maven"]);
  assert.ok(!approved.bots.some((bot) => bot.id === "researcher"));
});

test("the built-in primary agent cannot be deleted after it is renamed", () => {
  const primary = {
    ...maven,
    name: "Chief of Staff",
    workspaceRole: PRIMARY_AGENT_ROLE,
  };
  const bots = [primary, researcher];

  const result = applyTeammateDelete(bots, primary.id, primary.id);

  assert.equal(result.deleted, false);
  assert.equal(result.protected, true);
  assert.equal(result.bots, bots);
  assert.equal(result.selectedId, primary.id);
});

test("self-delete still requires a confirmation message and switches selection", () => {
  const confirmation = createTeammateDeleteRequestMessage({
    id: "confirm-self",
    teammateId: "maven",
    teammateName: "Maven",
    requestedByBotId: "maven",
  });
  assert.equal(confirmation.text, "Delete Maven?");
  const bots = [
    { ...maven, messages: [confirmation] },
    researcher,
  ];
  const approved = applyTeammateDelete(bots, "maven", "maven");
  assert.equal(approved.selectedId, "researcher");
  assert.deepEqual(approved.bots.map((bot) => bot.id), ["researcher"]);
});

test("a delete request is appended once and cancel queues a declined relay", () => {
  const first = appendTeammateDeleteRequest(maven, {
    teammateId: "researcher",
    teammateName: "Researcher",
    requestedByBotId: "maven",
  }, { id: "confirm-1" });
  const second = appendTeammateDeleteRequest(first, {
    teammateId: "researcher",
    teammateName: "Researcher",
    requestedByBotId: "maven",
  }, { id: "confirm-2" });
  assert.equal(second.messages.length, 1);
  assert.equal(second.messages[0].deleteStatus, "pending");
  assert.deepEqual(second.deleteRequestQueue, []);

  const resolved = resolveTeammateDeleteMessage(second.messages[0], "cancelled");
  const withRelay = withTeammateDeleteOutcome({ ...second, messages: [resolved] }, {
    confirmationId: "confirm-1",
    teammateName: "Researcher",
    approved: false,
  });
  assert.equal(withRelay.messages[0].text, "Kept Researcher");
  assert.equal(withRelay.messageQueue[0].id, "delete-outcome-confirm-1");
  assert.match(withRelay.messageQueue[0].prompt, /declined to delete Researcher/);
  assert.equal(buildTeammateDeleteOutcomeRelay({ confirmationId: "confirm-1", teammateName: "Researcher", approved: true }).internalRelay, true);
});

test("multiple delete requests show one A/B confirmation at a time", () => {
  const names = ["Friend", "Intern", "Veteran", "Tester"];
  const ids = ["friend", "intern", "veteran", "tester"];
  const queued = ids.reduce((bot, teammateId, index) => appendTeammateDeleteRequest(bot, {
    teammateId,
    teammateName: names[index],
    requestedByBotId: "maven",
    runId: "run-1",
  }, { id: `confirm-${index}` }), { ...maven });

  assert.equal(pendingDeletes(queued).length, 1);
  assert.equal(queued.messages[0].text, "Delete Friend?");
  assert.deepEqual(queued.deleteRequestQueue.map((request) => request.teammateName), ["Intern", "Veteran", "Tester"]);
  assert.deepEqual(teammateDeletePermissionCopy("Friend"), {
    title: "Delete Friend?",
    approveLabel: "Yes, delete Friend",
    keepLabel: "No, keep Friend",
  });
});

test("keep and approve advance to the next queued delete", () => {
  const bot = ["Friend", "Intern", "Veteran"].reduce((current, name, index) => appendTeammateDeleteRequest(current, {
    teammateId: name.toLowerCase(),
    teammateName: name,
    requestedByBotId: "maven",
    runId: "run-1",
  }, { id: `confirm-${index}` }), { ...maven });

  const afterKeep = applyTeammateDeleteResolution([bot], {
    messageId: "confirm-0",
    requestedByBotId: "maven",
    status: "cancelled",
  })[0];
  assert.equal(afterKeep.messages[0].text, "Kept Friend");
  assert.equal(pendingDeletes(afterKeep)[0].text, "Delete Intern?");
  assert.deepEqual(afterKeep.deleteRequestQueue.map((request) => request.teammateName), ["Veteran"]);

  const afterApprove = applyTeammateDeleteResolution([afterKeep], {
    messageId: pendingDeletes(afterKeep)[0].id,
    requestedByBotId: "maven",
    status: "approved",
  })[0];
  assert.equal(afterApprove.messages.find((message) => message.teammateName === "Intern").text, "Deleted Intern");
  assert.equal(pendingDeletes(afterApprove)[0].text, "Delete Veteran?");
  assert.deepEqual(afterApprove.deleteRequestQueue, []);
});

test("already stacked confirmations collapse into the queue", () => {
  const stacked = {
    ...maven,
    messages: [
      createTeammateDeleteRequestMessage({ id: "c1", teammateId: "friend", teammateName: "Friend", requestedByBotId: "maven", runId: "run-1" }),
      createTeammateDeleteRequestMessage({ id: "c2", teammateId: "intern", teammateName: "Intern", requestedByBotId: "maven", runId: "run-1" }),
      createTeammateDeleteRequestMessage({ id: "c3", teammateId: "veteran", teammateName: "Veteran", requestedByBotId: "maven", runId: "run-1" }),
    ],
  };
  const collapsed = collapseTeammateDeleteConfirmations(stacked);
  assert.equal(pendingDeletes(collapsed).length, 1);
  assert.equal(collapsed.messages[0].teammateName, "Friend");
  assert.deepEqual(collapsed.deleteRequestQueue.map((request) => request.teammateName), ["Intern", "Veteran"]);
});

test("a leftover bulk card splits into sequential confirmations", () => {
  const bulk = {
    ...maven,
    messages: [{
      id: "confirm-bulk",
      author: "teammate-delete",
      text: "Delete Friend, Intern, Veteran, and Tester?",
      teammateId: "friend",
      teammateName: "Friend, Intern, Veteran, and Tester",
      requestedByBotId: "maven",
      runId: "run-bulk",
      deleteStatus: "pending",
      teammates: [
        { id: "friend", name: "Friend" },
        { id: "intern", name: "Intern" },
        { id: "veteran", name: "Veteran" },
        { id: "tester", name: "Tester" },
      ],
    }],
  };
  const collapsed = collapseTeammateDeleteConfirmations(bulk);
  assert.equal(pendingDeletes(collapsed).length, 1);
  assert.equal(collapsed.messages[0].text, "Delete Friend?");
  assert.deepEqual(collapsed.deleteRequestQueue.map((request) => request.teammateName), ["Intern", "Veteran", "Tester"]);
});

test("approve deletes only that one teammate", () => {
  const confirmation = createTeammateDeleteRequestMessage({
    id: "confirm-friend",
    teammateId: "friend",
    teammateName: "Friend",
    requestedByBotId: "maven",
  });
  const bots = [
    { ...maven, messages: [confirmation], deleteRequestQueue: [
      { id: "confirm-intern", teammateId: "intern", teammateName: "Intern", requestedByBotId: "maven" },
    ] },
    { id: "friend", name: "Friend", messages: [] },
    { id: "intern", name: "Intern", messages: [] },
  ];
  const approved = applyTeammateDelete(bots, "friend", "maven");
  assert.equal(approved.deleted, true);
  assert.deepEqual(approved.bots.map((bot) => bot.id), ["maven", "intern"]);
  assert.ok(!approved.bots.some((bot) => bot.id === "friend"));
  assert.deepEqual(approved.bots[0].deleteRequestQueue.map((request) => request.teammateId), ["intern"]);
});
