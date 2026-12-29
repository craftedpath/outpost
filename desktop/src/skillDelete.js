function pendingSkillDelete(message) {
  return message?.author === "skill-delete" && message.deleteStatus === "pending";
}

function queuedSkillDelete(request, id) {
  return {
    id,
    skillId: request.skillId,
    catalogId: request.catalogId,
    providerId: request.providerId,
    revision: request.revision,
    skillName: request.skillName,
    requestedByBotId: request.requestedByBotId,
    runId: request.runId || null,
  };
}

function hasSkillDeleteRequest(bot, skillName) {
  const name = String(skillName || "").toLowerCase();
  if (!name) return false;
  if ((bot.messages || []).some((message) => pendingSkillDelete(message) && message.skillName.toLowerCase() === name)) return true;
  return (bot.skillDeleteRequestQueue || []).some((request) => request.skillName.toLowerCase() === name);
}

export function skillDeletePermissionCopy(skillName) {
  const name = String(skillName || "this skill").trim() || "this skill";
  return {
    title: `Delete ${name}?`,
    approveLabel: `Delete ${name}`,
    keepLabel: `Keep ${name}`,
  };
}

export function createSkillDeleteRequestMessage({
  id,
  skillId,
  catalogId,
  providerId,
  revision,
  skillName,
  requestedByBotId,
  runId,
} = {}) {
  const name = String(skillName || "this skill").trim() || "this skill";
  return {
    id,
    author: "skill-delete",
    text: skillDeletePermissionCopy(name).title,
    time: "Now",
    skillId: skillId || name,
    catalogId: catalogId || null,
    providerId: providerId || null,
    revision: Number(revision) || null,
    skillName: name,
    requestedByBotId,
    runId: runId || null,
    deleteStatus: "pending",
  };
}

export function resolveSkillDeleteMessage(message, status) {
  const name = message.skillName || "this skill";
  if (status === "approved") return { ...message, deleteStatus: "approved", text: `Deleted ${name}` };
  if (status === "missing") return { ...message, deleteStatus: "cancelled", text: `${name} no longer exists` };
  return { ...message, deleteStatus: "cancelled", text: `Kept ${name}` };
}

export function collapseSkillDeleteConfirmations(bot) {
  const messages = bot.messages || [];
  const pending = messages.filter(pendingSkillDelete);
  const queue = Array.isArray(bot.skillDeleteRequestQueue) ? bot.skillDeleteRequestQueue : [];
  if (pending.length <= 1) return { ...bot, skillDeleteRequestQueue: queue };
  const visible = pending[0];
  const seen = new Set([visible.skillName.toLowerCase()]);
  const extras = [];
  for (const request of [...pending.slice(1), ...queue]) {
    const name = String(request.skillName || "").toLowerCase();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    extras.push(queuedSkillDelete(request, request.id));
  }
  const hiddenIds = new Set(pending.slice(1).map((message) => message.id));
  return {
    ...bot,
    messages: messages.filter((message) => !hiddenIds.has(message.id)),
    skillDeleteRequestQueue: extras,
  };
}

export function appendSkillDeleteRequest(bot, request, { id } = {}) {
  const collapsed = collapseSkillDeleteConfirmations(bot);
  if (hasSkillDeleteRequest(collapsed, request.skillName)) return collapsed;
  if ((collapsed.messages || []).some(pendingSkillDelete)) {
    return {
      ...collapsed,
      skillDeleteRequestQueue: [...(collapsed.skillDeleteRequestQueue || []), queuedSkillDelete(request, id)],
    };
  }
  return {
    ...collapsed,
    messages: [...(collapsed.messages || []), createSkillDeleteRequestMessage({ id, ...request })],
  };
}

export function advanceSkillDeleteQueue(bot) {
  const collapsed = collapseSkillDeleteConfirmations(bot);
  if ((collapsed.messages || []).some(pendingSkillDelete)) return collapsed;
  const [next, ...rest] = collapsed.skillDeleteRequestQueue || [];
  if (!next) return { ...collapsed, skillDeleteRequestQueue: [] };
  return {
    ...collapsed,
    skillDeleteRequestQueue: rest,
    messages: [...(collapsed.messages || []), createSkillDeleteRequestMessage(next)],
  };
}

export function applySkillDeleteResolution(bots, { messageId, requestedByBotId, status }) {
  return bots.map((bot) => {
    if (bot.id !== requestedByBotId) return bot;
    return advanceSkillDeleteQueue({
      ...bot,
      messages: (bot.messages || []).map((message) => (
        message.id === messageId ? resolveSkillDeleteMessage(message, status) : message
      )),
    });
  });
}

export function buildSkillDeleteOutcomeRelay({ confirmationId, skillName, approved }) {
  const name = skillName || "that skill";
  return {
    id: `skill-delete-outcome-${confirmationId}`,
    text: "",
    prompt: approved
      ? `The user approved deleting the ${name} skill. It has been removed. Confirm this briefly if you are still in this conversation.`
      : `The user declined to delete the ${name} skill. Do not try again unless the user asks. Acknowledge briefly if needed.`,
    time: "Now",
    mentions: [],
    internalRelay: true,
  };
}

export function withSkillDeleteOutcome(bot, { confirmationId, skillName, approved }) {
  const relay = buildSkillDeleteOutcomeRelay({ confirmationId, skillName, approved });
  if ((bot.messageQueue || []).some((item) => item.id === relay.id)) return bot;
  return {
    ...bot,
    queuePaused: false,
    messageQueue: [...(bot.messageQueue || []), relay],
  };
}
