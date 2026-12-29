import { nextSelectedBotId, removeBotAndResolveHandoffs } from "./botMenuUtils.js";
import { groupName, isGroupConversation } from "./groupChatUtils.js";
import { isPrimaryAgent } from "./primaryAgent.js";

function pendingDeleteMessage(message) {
  return message?.author === "teammate-delete" && message.deleteStatus === "pending";
}

function queuedDeleteRequest(request, id) {
  return {
    id,
    teammateId: request.teammateId,
    teammateName: request.teammateName,
    requestedByBotId: request.requestedByBotId,
    runId: request.runId || null,
  };
}

function hasDeleteRequest(bot, teammateId) {
  if (!teammateId) return false;
  if ((bot.messages || []).some((message) => pendingDeleteMessage(message) && message.teammateId === teammateId)) return true;
  return (bot.deleteRequestQueue || []).some((request) => request.teammateId === teammateId);
}

function requestsFromDeleteMessage(message) {
  const teammates = Array.isArray(message.teammates) && message.teammates.length
    ? message.teammates
    : [{ id: message.teammateId, name: message.teammateName }];
  return teammates.filter((teammate) => teammate?.id).map((teammate, index) => ({
    id: index === 0 ? message.id : `${message.id}-${teammate.id}`,
    teammateId: teammate.id,
    teammateName: teammate.name || teammate.teammateName,
    requestedByBotId: message.requestedByBotId,
    runId: message.runId,
  }));
}

export function teammateDeletePermissionCopy(teammateName) {
  const name = String(teammateName || "this teammate").trim() || "this teammate";
  return {
    title: `Delete ${name}?`,
    approveLabel: `Yes, delete ${name}`,
    keepLabel: `No, keep ${name}`,
  };
}

export function createTeammateDeleteRequestMessage({
  id,
  teammateId,
  teammateName,
  requestedByBotId,
  runId,
} = {}) {
  const name = String(teammateName || "this teammate").trim() || "this teammate";
  return {
    id,
    author: "teammate-delete",
    text: teammateDeletePermissionCopy(name).title,
    time: "Now",
    teammateId,
    teammateName: name,
    requestedByBotId,
    runId: runId || null,
    deleteStatus: "pending",
  };
}

export function resolveTeammateDeleteMessage(message, status) {
  const name = message.teammateName || "this teammate";
  if (status === "approved") {
    return { ...message, deleteStatus: "approved", text: `Deleted ${name}` };
  }
  if (status === "missing") {
    return { ...message, deleteStatus: "cancelled", text: `${name} is no longer in this workspace.` };
  }
  return { ...message, deleteStatus: "cancelled", text: `Kept ${name}` };
}

export function collapseTeammateDeleteConfirmations(bot) {
  const messages = bot.messages || [];
  const pendingIndexes = [];
  const expanded = [];
  messages.forEach((message, index) => {
    if (!pendingDeleteMessage(message)) return;
    pendingIndexes.push(index);
    expanded.push(...requestsFromDeleteMessage(message));
  });
  const queue = Array.isArray(bot.deleteRequestQueue) ? bot.deleteRequestQueue : [];
  if (!pendingIndexes.length) return { ...bot, deleteRequestQueue: queue };

  const firstPending = messages[pendingIndexes[0]];
  const bulkCard = (firstPending.teammates || []).length > 1;
  if (pendingIndexes.length <= 1 && expanded.length <= 1 && !bulkCard) {
    return { ...bot, deleteRequestQueue: queue };
  }

  const [visible, ...extras] = expanded;
  const extraIds = new Set(pendingIndexes.slice(1).map((index) => messages[index].id));
  const queued = [];
  const seen = new Set([visible.teammateId]);
  const enqueue = (request) => {
    if (!request?.teammateId || seen.has(request.teammateId)) return;
    seen.add(request.teammateId);
    queued.push(queuedDeleteRequest(request, request.id));
  };
  extras.forEach(enqueue);
  queue.forEach(enqueue);

  return {
    ...bot,
    messages: messages
      .map((message, index) => (
        index === pendingIndexes[0]
          ? createTeammateDeleteRequestMessage({ ...visible, id: firstPending.id })
          : message
      ))
      .filter((message) => !extraIds.has(message.id)),
    deleteRequestQueue: queued,
  };
}

export function appendTeammateDeleteRequest(bot, request, { id } = {}) {
  const collapsed = collapseTeammateDeleteConfirmations(bot);
  if (hasDeleteRequest(collapsed, request.teammateId)) return collapsed;
  if ((collapsed.messages || []).some(pendingDeleteMessage)) {
    return {
      ...collapsed,
      deleteRequestQueue: [...(collapsed.deleteRequestQueue || []), queuedDeleteRequest(request, id)],
    };
  }
  return {
    ...collapsed,
    messages: [...(collapsed.messages || []), createTeammateDeleteRequestMessage({ id, ...request })],
  };
}

export function advanceTeammateDeleteQueue(bot) {
  const collapsed = collapseTeammateDeleteConfirmations(bot);
  if ((collapsed.messages || []).some(pendingDeleteMessage)) return collapsed;
  const [next, ...rest] = collapsed.deleteRequestQueue || [];
  if (!next) return { ...collapsed, deleteRequestQueue: [] };
  return {
    ...collapsed,
    deleteRequestQueue: rest,
    messages: [...(collapsed.messages || []), createTeammateDeleteRequestMessage(next)],
  };
}

export function applyTeammateDeleteResolution(bots, { messageId, requestedByBotId, status }) {
  return bots.map((bot) => {
    if (bot.id !== requestedByBotId) return bot;
    return advanceTeammateDeleteQueue({
      ...bot,
      messages: (bot.messages || []).map((message) => (
        message.id === messageId ? resolveTeammateDeleteMessage(message, status) : message
      )),
    });
  });
}

export function buildTeammateDeleteOutcomeRelay({ confirmationId, teammateName, approved }) {
  const name = teammateName || "that teammate";
  return {
    id: `delete-outcome-${confirmationId}`,
    text: "",
    prompt: approved
      ? `The user approved deleting ${name}. They have been removed from the workspace. Confirm this briefly if you are still in this conversation.`
      : `The user declined to delete ${name}. Do not try to delete them again unless the user asks. Acknowledge briefly if needed.`,
    time: "Now",
    mentions: [],
    internalRelay: true,
  };
}

export function withTeammateDeleteOutcome(bot, { confirmationId, teammateName, approved }) {
  const relay = buildTeammateDeleteOutcomeRelay({ confirmationId, teammateName, approved });
  if ((bot.messageQueue || []).some((item) => item.id === relay.id)) return bot;
  return {
    ...bot,
    queuePaused: false,
    messageQueue: [...(bot.messageQueue || []), relay],
  };
}

export function applyTeammateDelete(bots, targetId, selectedId) {
  const target = bots.find((bot) => bot.id === targetId);
  if (!target) return { bots, selectedId, deleted: false };
  if (isPrimaryAgent(target)) return { bots, selectedId, deleted: false, protected: true };
  const nextId = nextSelectedBotId(bots, target.id, selectedId);
  const withoutTarget = removeBotAndResolveHandoffs(bots, target.id);
  const nextBots = (isGroupConversation(target)
    ? withoutTarget
    : withoutTarget
      .map((conversation) => {
        if (!isGroupConversation(conversation) || !conversation.participantIds.includes(target.id)) return conversation;
        const participantIds = conversation.participantIds.filter((id) => id !== target.id);
        const participants = participantIds.map((id) => withoutTarget.find((candidate) => candidate.id === id)).filter(Boolean);
        return {
          ...conversation,
          participantIds,
          name: conversation.nameSource === "custom" ? conversation.name : groupName(participants),
        };
      })
      .filter((conversation) => !isGroupConversation(conversation) || conversation.participantIds.length >= 2))
    .map((conversation) => ({
      ...conversation,
      deleteRequestQueue: (conversation.deleteRequestQueue || []).filter((request) => request.teammateId !== target.id),
    }));
  const nextSelectedId = selectedId === target.id || !nextBots.some((conversation) => conversation.id === selectedId)
    ? (nextBots.some((conversation) => conversation.id === nextId) ? nextId : nextBots[0]?.id || null)
    : selectedId;
  return { bots: nextBots, selectedId: nextSelectedId, deleted: true };
}
