export const CHOICE_LETTERS = ["A", "B", "C", "D"];
export const CUSTOM_CHOICE_LABEL = "Something else (I'll type it)";

export function isCustomChoiceLabel(label) {
  return /^\s*something else\b/i.test(String(label || ""));
}

function pendingChoiceMessage(message) {
  return message?.author === "choice" && message.choiceStatus === "pending";
}

export function choiceLetter(index) {
  return CHOICE_LETTERS[index] || String(index + 1);
}

export function findPendingChoice(messages = [], runId) {
  return (messages || []).find((message) => (
    pendingChoiceMessage(message) && (!runId || message.runId === runId)
  )) || null;
}

export function hasPendingChoice(conversation) {
  return Boolean(findPendingChoice(conversation?.messages));
}

/**
 * Sidebar waiting state for a conversation or parked thread. A live tool
 * permission holds its run open, so status stays "working" while the prompt
 * waits; the pending prompt itself is the signal.
 *
 * @returns {"" | "approval" | "input"}
 */
export function awaitingUserInput(conversation) {
  const pending = findPendingChoice(conversation?.messages);
  if (pending) return pending.livePermission ? "approval" : "input";
  return conversation?.status === "needs-input" ? "input" : "";
}

export function sanitizeChoicePrompt({
  question,
  choices,
  allowCustom,
  allow_custom,
} = {}) {
  const nextQuestion = String(question || "").trim();
  const nextChoices = (Array.isArray(choices) ? choices : [])
    .map((choice) => String(choice || "").trim())
    .filter(Boolean)
    .slice(0, 4);
  return {
    question: nextQuestion,
    choices: nextChoices,
    allowCustom: allowCustom !== false && allow_custom !== false,
  };
}

export function choicePromptQuestion(message) {
  const stored = String(message?.question || "").trim();
  if (stored) return stored;
  const text = String(message?.text || "").trim();
  if (!text) return "";
  if (message?.choiceStatus === "dismissed") {
    if (/^(Prompt dismissed by user|Dismissed the question)$/i.test(text)) return "";
    return text.replace(/^Dismissed:\s*/i, "").trim();
  }
  if (message?.choiceStatus === "answered") return "";
  return text;
}

export function dismissedChoiceText() {
  return "Prompt dismissed by user";
}

export function createChoicePromptMessage({
  id,
  question,
  detail = "",
  choices,
  allowCustom = true,
  livePermission = false,
  runId,
  botId,
  groupChatId,
  groupTask,
  hostConversationId,
  handoffId,
  askingBotName,
  permission = null,
} = {}) {
  const prompt = sanitizeChoicePrompt({ question, choices, allowCustom: livePermission ? false : allowCustom });
  return {
    id,
    author: "choice",
    text: prompt.question,
    question: prompt.question,
    detail: String(detail || "").slice(0, 800),
    time: "Now",
    choices: prompt.choices,
    allowCustom: prompt.allowCustom,
    livePermission: Boolean(livePermission),
    choiceStatus: "pending",
    runId: runId || null,
    botId: botId || null,
    groupChatId: groupChatId || null,
    groupTask: groupTask || null,
    hostConversationId: hostConversationId || null,
    handoffId: handoffId || "",
    askingBotName: askingBotName || "",
    ...(livePermission ? { permission: livePermissionView(permission) } : {}),
  };
}

/**
 * The card data a live tool permission keeps with its message: header label,
 * icon key, label/value rows, the grants an approval covers, whether "Always
 * allow" may save them, whether Enter may approve it, and the prompt id its
 * answer must name.
 */
export function livePermissionView(permission) {
  const value = permission && typeof permission === "object" ? permission : {};
  const rows = (Array.isArray(value.rows) ? value.rows : [])
    .filter((row) => row && String(row.label || "").trim() && String(row.value || "").trim())
    .slice(0, 6)
    .map((row) => ({
      label: String(row.label).trim(),
      value: String(row.value).trim().slice(0, 400),
      kind: ["url", "code"].includes(row.kind) ? row.kind : "text",
    }));
  const grants = (Array.isArray(value.grants) ? value.grants : [])
    .map((grant) => ({ key: String(grant?.key || "").trim(), label: String(grant?.label || grant?.key || "").trim() }))
    .filter((grant) => grant.key);
  return {
    category: String(value.category || "").trim() || "Tool permission",
    icon: String(value.icon || "").trim(),
    rows,
    grants,
    standing: value.standing === true && grants.length > 0,
    risky: value.risky === true,
    permissionId: String(value.permissionId || "").trim(),
  };
}

export function resolveChoicePromptMessage(message, { status, answer, choiceKey } = {}) {
  const question = choicePromptQuestion(message);
  if (status === "dismissed") {
    return {
      ...message,
      choiceStatus: "dismissed",
      choiceKey: null,
      answer: "",
      question,
      text: dismissedChoiceText(),
    };
  }
  const resolved = String(answer || "").trim();
  const key = String(choiceKey || "").trim();
  return {
    ...message,
    choiceStatus: "answered",
    choiceKey: key || null,
    answer: resolved,
    answeredAt: Date.now(),
    question,
    text: key ? `Chose: ${resolved}` : `Answered: ${resolved}`,
  };
}

export function appendChoicePrompt(conversation, request, { id } = {}) {
  if (findPendingChoice(conversation?.messages, request?.runId) || findPendingChoice(conversation?.messages)) {
    return conversation;
  }
  const prompt = sanitizeChoicePrompt(request);
  if (!prompt.question || prompt.choices.length < 2) return conversation;
  return {
    ...conversation,
    messages: [...(conversation.messages || []), createChoicePromptMessage({ id, ...request, ...prompt })],
  };
}

export function buildChoicePromptRelay({
  promptId,
  question,
  answer,
  choiceKey,
} = {}) {
  const resolved = String(answer || "").trim();
  const key = String(choiceKey || "").trim();
  const asked = String(question || "").trim();
  return {
    id: `choice-outcome-${promptId}`,
    text: "",
    prompt: [
      "The user answered your ask_user question.",
      asked ? `Question: ${asked}` : "",
      key ? `They chose ${key}: ${resolved}` : `They wrote: ${resolved}`,
      "Continue the work with that decision. Do not ask the same question again unless the user changes it.",
    ].filter(Boolean).join("\n"),
    time: "Now",
    mentions: [],
    internalRelay: true,
  };
}

export function withChoicePromptOutcome(bot, relay) {
  if (!relay?.id) return bot;
  if ((bot.messageQueue || []).some((item) => item.id === relay.id)) return bot;
  return {
    ...bot,
    queuePaused: false,
    messageQueue: [relay, ...(bot.messageQueue || [])],
  };
}

export function dismissChoicePromptsForRun(conversation, runId) {
  if (!runId) return conversation;
  let changed = false;
  const messages = (conversation.messages || []).map((message) => {
    if (!pendingChoiceMessage(message) || message.runId !== runId) return message;
    changed = true;
    return resolveChoicePromptMessage(message, { status: "dismissed" });
  });
  return changed ? { ...conversation, messages } : conversation;
}
