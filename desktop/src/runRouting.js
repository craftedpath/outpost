export function hasSelectedMcpCapability(capabilities = []) {
  return capabilities.some((item) => item?.type === "mcp");
}

export function shouldUseComputerRuntime(_options = {}) {
  return false;
}

export function isComputerRuntimeBusy(conversations = []) {
  return conversations.some((conversation) => (
    conversation
    && conversation.kind !== "group"
    && conversation.status === "working"
    && conversation.activityRuntime === "computer"
  ));
}

export function canDispatchQueuedRun({
  message,
  conversations = [],
  computerConfigured = false,
  capabilities,
} = {}) {
  if (!isComputerRuntimeBusy(conversations)) return true;
  return !shouldUseComputerRuntime({
    computerConfigured,
    internalRelay: message?.internalRelay,
    groupChatId: message?.groupChatId,
    mentionHandoff: Boolean(message?.mentionHandoff || message?.mentionJobs?.length),
    capabilities: capabilities ?? message?.capabilities,
  });
}
