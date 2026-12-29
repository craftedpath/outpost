export function isPendingPermissionMessage(message) {
  return (message?.author === "choice" && message.choiceStatus === "pending")
    || (message?.author === "mcp-install" && message.installStatus === "pending");
}

export function permissionSurfaceForRun(runningMessage, askingBotId) {
  const handoff = runningMessage?.handoff;
  if (handoff?.sourceBotId && !runningMessage?.groupChatId && handoff.sourceBotId !== askingBotId) {
    return {
      conversationId: handoff.sourceBotId,
      askingBotId,
      handoffId: handoff.id,
      askingBotName: handoff.targetBotName || "",
      delegated: true,
      groupChatId: null,
      groupTask: null,
    };
  }
  const groupId = runningMessage?.groupChatId || "";
  return {
    conversationId: groupId || askingBotId,
    askingBotId,
    handoffId: handoff?.id || "",
    askingBotName: "",
    delegated: false,
    groupChatId: groupId || null,
    groupTask: groupId ? runningMessage : null,
  };
}

export function permissionHostId(message, selectedId = "") {
  return message?.hostConversationId || message?.groupChatId || selectedId;
}

export function delegatedInputItems(conversation) {
  return (conversation?.messages || []).filter((message) => (
    isPendingPermissionMessage(message) && message.handoffId && (message.askingBotName || message.botId || message.requestedByBotId)
  )).map((message) => ({
    id: message.id,
    askingBotId: message.botId || message.requestedByBotId || "",
    askingBotName: message.askingBotName || "Outpost",
    text: message.text || "",
    handoffId: message.handoffId,
  }));
}

export function delegatedInputPillLabel(items = []) {
  if (!items.length) return "";
  if (items.length === 1) return `${items[0].askingBotName} needs input`;
  return `${items.length} need input`;
}

export function findPendingPermissionInWorkspace(conversations = [], runId) {
  for (const conversation of conversations) {
    const found = (conversation.messages || []).find((message) => (
      isPendingPermissionMessage(message) && (!runId || message.runId === runId)
    ));
    if (found) return { conversation, message: found };
  }
  return null;
}

export function isOpenHandoffStatus(status) {
  return ["queued", "running", "needs-input"].includes(status);
}
