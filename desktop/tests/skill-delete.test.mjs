import assert from "node:assert/strict";
import test from "node:test";
import {
  appendSkillDeleteRequest,
  applySkillDeleteResolution,
  buildSkillDeleteOutcomeRelay,
  createSkillDeleteRequestMessage,
  skillDeletePermissionCopy,
  withSkillDeleteOutcome,
} from "../src/skillDelete.js";

const orchestrator = {
  id: "orchestrator",
  name: "Orchestrator",
  messages: [],
  messageQueue: [],
};

function pendingDeletes(bot) {
  return (bot.messages || []).filter((message) => message.author === "skill-delete" && message.deleteStatus === "pending");
}

test("skill deletion uses an explicit A/B confirmation", () => {
  assert.deepEqual(skillDeletePermissionCopy("tone-check"), {
    title: "Delete tone-check?",
    approveLabel: "Delete tone-check",
    keepLabel: "Keep tone-check",
  });
  const message = createSkillDeleteRequestMessage({
    id: "delete-skill-1",
    skillId: "orbit:tone-check",
    catalogId: "orbitos:workspace-skills:orbit:tone-check",
    providerId: "orbitos",
    revision: 3,
    skillName: "tone-check",
    requestedByBotId: "orchestrator",
  });
  assert.equal(message.author, "skill-delete");
  assert.equal(message.deleteStatus, "pending");
  assert.equal(message.providerId, "orbitos");
  assert.equal(message.revision, 3);
});

test("skill delete requests are deduplicated and queued one at a time", () => {
  const first = appendSkillDeleteRequest(orchestrator, {
    skillId: "orbit:tone-check",
    skillName: "tone-check",
    requestedByBotId: "orchestrator",
  }, { id: "delete-skill-1" });
  const duplicate = appendSkillDeleteRequest(first, {
    skillId: "orbit:tone-check",
    skillName: "tone-check",
    requestedByBotId: "orchestrator",
  }, { id: "delete-skill-2" });
  const queued = appendSkillDeleteRequest(duplicate, {
    skillId: "orbit:subject-lines",
    providerId: "orbitos",
    revision: 2,
    skillName: "subject-lines",
    requestedByBotId: "orchestrator",
  }, { id: "delete-skill-3" });

  assert.equal(pendingDeletes(queued).length, 1);
  assert.deepEqual(queued.skillDeleteRequestQueue.map((request) => request.skillName), ["subject-lines"]);
  assert.equal(queued.skillDeleteRequestQueue[0].revision, 2);

  const resolved = applySkillDeleteResolution([queued], {
    messageId: "delete-skill-1",
    requestedByBotId: "orchestrator",
    status: "approved",
  })[0];
  assert.equal(resolved.messages[0].text, "Deleted tone-check");
  assert.equal(pendingDeletes(resolved)[0].skillName, "subject-lines");
});

test("skill deletion queues a private outcome relay for the requesting agent", () => {
  const relay = buildSkillDeleteOutcomeRelay({
    confirmationId: "delete-skill-1",
    skillName: "tone-check",
    approved: true,
  });
  assert.equal(relay.internalRelay, true);
  assert.match(relay.prompt, /has been removed/);

  const updated = withSkillDeleteOutcome(orchestrator, {
    confirmationId: "delete-skill-1",
    skillName: "tone-check",
    approved: false,
  });
  assert.equal(updated.messageQueue.length, 1);
  assert.match(updated.messageQueue[0].prompt, /declined/);
});
