function pendingMcpInstallMessage(message) {
  return message?.author === "mcp-install" && message.installStatus === "pending";
}

function queuedMcpInstall(request, id) {
  return {
    id,
    mcpId: request.mcpId,
    name: request.name,
    displayName: request.displayName,
    reason: request.reason,
    url: request.url,
    transport: request.transport === "stdio" ? "stdio" : "",
    command: request.command || "",
    args: Array.isArray(request.args) ? request.args : [],
    cwd: request.cwd || "",
    needsApiKey: Boolean(request.needsApiKey),
    apiKeyHint: request.apiKeyHint,
    needsOauth: Boolean(request.needsOauth),
    found: Boolean(request.found),
    needsUrl: Boolean(request.needsUrl),
    needsCommand: Boolean(request.needsCommand),
    mode: request.mode === "update" ? "update" : "add",
    requestedByBotId: request.requestedByBotId,
    runId: request.runId || null,
    groupChatId: request.groupChatId || null,
    groupTask: request.groupTask || null,
    hostConversationId: request.hostConversationId || null,
    handoffId: request.handoffId || "",
    askingBotName: request.askingBotName || "",
  };
}

function hasMcpInstallRequest(bot, mcpId) {
  if (!mcpId) return false;
  if ((bot.messages || []).some((message) => pendingMcpInstallMessage(message) && message.mcpId === mcpId)) return true;
  return (bot.mcpInstallQueue || []).some((request) => request.mcpId === mcpId);
}

export function findPendingMcpInstall(messages = [], runId) {
  return (messages || []).find((message) => (
    pendingMcpInstallMessage(message) && (!runId || message.runId === runId)
  )) || null;
}

export function hasPendingMcpInstall(conversation) {
  return Boolean(findPendingMcpInstall(conversation?.messages));
}

export function declinedMcpInstallIds(messages = []) {
  const latest = new Map();
  for (const message of messages || []) {
    if (message?.author !== "mcp-install" || !message.mcpId) continue;
    if (message.installStatus === "cancelled") latest.set(message.mcpId, true);
    else if (message.installStatus === "approved") latest.set(message.mcpId, false);
  }
  return [...latest.entries()].filter(([, declined]) => declined).map(([id]) => id);
}

export function messageRetriesDeclinedMcp(message, mcpId) {
  if (!mcpId) return false;
  return (message?.capabilities || []).some((item) => (
    item?.type === "mcp" && (item.id === mcpId || item.name === mcpId)
  ));
}

export function skippedMcpIdsForRun(messages = [], message = null) {
  return declinedMcpInstallIds(messages).filter((id) => !messageRetriesDeclinedMcp(message, id));
}

export function shouldSuppressRunFailureForMcpAuth(event = {}, conversation) {
  if (event.reason === "mcp-auth") return true;
  const pending = findPendingMcpInstall(conversation?.messages, event.runId)
    || findPendingMcpInstall(conversation?.messages);
  return Boolean(pending?.needsOauth);
}

export function mcpInstallPermissionCopy(request = {}) {
  const name = String(request.displayName || request.name || "this connector").trim() || "this connector";
  const reason = String(request.reason || "").trim();
  const updating = request.mode === "update";
  if (request.needsOauth) {
    return {
      title: reason || `Sign in to ${name}?`,
      approveLabel: `Sign in to ${name}`,
      skipLabel: "Not now",
    };
  }
  return {
    title: reason || (updating ? `Update ${name}?` : `Add ${name}?`),
    approveLabel: updating || request.needsApiKey ? `Save ${name}` : `Add ${name}`,
    skipLabel: "Not now",
  };
}

export function createMcpInstallRequestMessage({
  id,
  mcpId,
  name,
  displayName,
  reason,
  url,
  transport,
  command,
  args,
  cwd,
  needsApiKey,
  apiKeyHint,
  found,
  needsUrl,
  needsCommand,
  needsOauth,
  mode,
  requestedByBotId,
  runId,
  groupChatId,
  groupTask,
  hostConversationId,
  handoffId,
  askingBotName,
} = {}) {
  const copy = mcpInstallPermissionCopy({ displayName, name, reason, needsApiKey, needsOauth, mode });
  return {
    id,
    author: "mcp-install",
    text: copy.title,
    time: "Now",
    mcpId,
    name,
    displayName: displayName || name,
    reason: reason || "",
    url: url || "",
    transport: transport === "stdio" ? "stdio" : "",
    command: command || "",
    args: Array.isArray(args) ? args : [],
    cwd: cwd || "",
    needsApiKey: Boolean(needsApiKey),
    apiKeyHint: apiKeyHint || "",
    needsOauth: Boolean(needsOauth),
    found: Boolean(found),
    needsUrl: Boolean(needsUrl),
    needsCommand: Boolean(needsCommand),
    mode: mode === "update" ? "update" : "add",
    requestedByBotId,
    runId: runId || null,
    groupChatId: groupChatId || null,
    groupTask: groupTask || null,
    hostConversationId: hostConversationId || null,
    handoffId: handoffId || "",
    askingBotName: askingBotName || "",
    installStatus: "pending",
  };
}

export function resolveMcpInstallMessage(message, status) {
  const name = message.displayName || message.name || "this connector";
  if (status === "approved") {
    const text = message.needsOauth
      ? `Signed in to ${name}`
      : message.mode === "update" ? `Updated ${name}` : `Added ${name}`;
    return { ...message, installStatus: "approved", text };
  }
  return { ...message, installStatus: "cancelled", text: `Skipped ${name}` };
}

export function appendMcpInstallRequest(bot, request, { id, retry = false } = {}) {
  if (hasMcpInstallRequest(bot, request.mcpId)) return bot;
  if (!retry && declinedMcpInstallIds(bot.messages).includes(request.mcpId)) return bot;
  if ((bot.messages || []).some(pendingMcpInstallMessage)) {
    return {
      ...bot,
      mcpInstallQueue: [...(bot.mcpInstallQueue || []), queuedMcpInstall(request, id)],
    };
  }
  return {
    ...bot,
    messages: [...(bot.messages || []), createMcpInstallRequestMessage({ id, ...request })],
  };
}

export function advanceMcpInstallQueue(bot) {
  if ((bot.messages || []).some(pendingMcpInstallMessage)) return bot;
  const [next, ...rest] = bot.mcpInstallQueue || [];
  if (!next) return { ...bot, mcpInstallQueue: [] };
  return {
    ...bot,
    mcpInstallQueue: rest,
    messages: [...(bot.messages || []), createMcpInstallRequestMessage(next)],
  };
}

export function applyMcpInstallResolution(bot, { messageId, status }) {
  let skippedMcpId = "";
  const messages = (bot.messages || []).map((message) => {
    if (message.id !== messageId) return message;
    if (status !== "approved") skippedMcpId = message.mcpId || "";
    return resolveMcpInstallMessage(message, status);
  });
  const mcpInstallQueue = (bot.mcpInstallQueue || []).filter((item) => !skippedMcpId || item.mcpId !== skippedMcpId);
  return advanceMcpInstallQueue({ ...bot, messages, mcpInstallQueue });
}

export function buildMcpInstallOutcomeRelay({ confirmationId, displayName, name, mcpId, approved, mode, needsOauth }) {
  const label = displayName || name || "that connector";
  const updating = mode === "update";
  return {
    id: `mcp-outcome-${confirmationId}`,
    text: "",
    prompt: approved
      ? needsOauth
        ? `The user signed in to ${label}. Use that connector for this request now. Do not send them to Plugins or ask them to sign in again.`
        : updating
          ? `The user updated the ${label} MCP connector. Use the new URL for this request now. Do not ask them to change it again.`
          : `The user added the ${label} MCP connector. Use it for this request now. Do not ask them to add it again.`
      : needsOauth
        ? `The user declined to sign in to ${label}. Continue without that connector. Do not ask again unless they bring it up.`
        : updating
          ? `The user declined to update ${label}. Continue with the existing connector. Do not ask again unless they bring it up.`
          : `The user declined to add ${label}. Continue without that connector. Do not ask again unless they bring it up.`,
    time: "Now",
    mentions: [],
    internalRelay: true,
    capabilities: approved && mcpId ? [{ type: "mcp", id: mcpId, name: name || label }] : [],
  };
}

export function withMcpInstallOutcome(bot, relay) {
  if (!relay?.id) return bot;
  if ((bot.messageQueue || []).some((item) => item.id === relay.id)) return bot;
  return {
    ...bot,
    queuePaused: false,
    messageQueue: [relay, ...(bot.messageQueue || [])],
  };
}

export function dismissMcpInstallsForRun(conversation, runId) {
  if (!runId) return conversation;
  let changed = false;
  const messages = (conversation.messages || []).map((message) => {
    if (!pendingMcpInstallMessage(message) || message.runId !== runId) return message;
    changed = true;
    return resolveMcpInstallMessage(message, "cancelled");
  });
  return changed ? { ...conversation, messages, mcpInstallQueue: [] } : conversation;
}
