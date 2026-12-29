import { withoutPrimaryAgentRole } from "./primaryAgent.js";

export function duplicateBotProfile(bot, { id, color, shape }) {
  const profile = withoutPrimaryAgentRole(bot);
  return {
    ...profile,
    id,
    name: `${bot.name} copy`,
    color,
    shape,
    status: "idle",
    threadFinished: false,
    lastReadMessageId: null,
    holdUnread: false,
    threadId: null,
    runId: null,
    messages: [],
    messageQueue: [],
    deleteRequestQueue: [],
    queuePaused: false,
    activities: [],
    activityRunId: null,
    previousChats: [],
    chatArchives: [],
    chatTitle: "",
    chatTitleSource: "",
  };
}

export function nextSelectedBotId(bots, deletedId, selectedId) {
  if (selectedId !== deletedId) return selectedId;
  const deletedIndex = bots.findIndex((bot) => bot.id === deletedId);
  if (deletedIndex < 0) return selectedId;
  return bots[deletedIndex + 1]?.id || bots[deletedIndex - 1]?.id || null;
}

export function removeBotAndResolveHandoffs(bots, deletedId) {
  const deleted = bots.find((bot) => bot.id === deletedId);
  if (!deleted) return bots;
  return bots
    .filter((bot) => bot.id !== deletedId)
    .map((bot) => {
      const messages = (bot.messages || []).map((message) => {
        const pendingForDeletedBot = message.author === "handoff"
          && message.targetBotId === deletedId
          && ["queued", "running"].includes(message.handoffStatus);
        return pendingForDeletedBot
          ? {
              ...message,
              handoffStatus: "failed",
              text: `${deleted.name} was deleted before this handoff finished.`,
            }
          : message;
      });
      const messageQueue = (bot.messageQueue || []).filter(
        (message) => message.handoff?.sourceBotId !== deletedId,
      );
      const hasPendingHandoff = messages.some(
        (message) => message.author === "handoff"
          && ["queued", "running"].includes(message.handoffStatus),
      );

      return {
        ...bot,
        messages,
        messageQueue,
        threadFinished: bot.status === "idle" && messageQueue.length === 0 && !hasPendingHandoff,
      };
    });
}
