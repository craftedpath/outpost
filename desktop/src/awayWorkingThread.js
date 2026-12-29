import { isGroupConversation } from "./groupChatUtils.js";
import { resolveThreadStatus } from "./threadStatus.js";

export function awayWorkingConversation(conversation, conversations = []) {
  if (!conversation || isGroupConversation(conversation) || conversation.status !== "working") return null;
  return conversations.find((candidate) => (
    isGroupConversation(candidate)
    && candidate.groupTurn?.activeParticipantId === conversation.id
  )) || null;
}

export function conversationWorkingLabel(conversation, conversations = [], { preview = false } = {}) {
  const away = awayWorkingConversation(conversation, conversations);
  if (away) return "Working in another thread";
  if (conversation?.status === "working") return preview ? "Working…" : "Working now";
  if (conversation?.status === "needs-input") return "Needs input";
  return "";
}

export function conversationHeaderStatus(conversation, conversations = []) {
  const label = conversationWorkingLabel(conversation, conversations);
  return label && label !== "Working now" ? label : "";
}

function parkedThreadStatus(conversation) {
  const threads = [
    ...(Array.isArray(conversation?.previousChats) ? conversation.previousChats : []),
    ...(Array.isArray(conversation?.chatArchives) ? conversation.chatArchives : []),
  ];
  if (!threads.length) return "";
  let working = false;
  for (const thread of threads) {
    const { status } = resolveThreadStatus(thread, { unread: false });
    if (status === "approval" || status === "input") return "needs-input";
    if (status === "working") working = true;
  }
  return working ? "working" : "";
}

/**
 * Sidebar status covers every thread of the conversation: a run that keeps
 * working in a parked chat after the user switched away still shows as working.
 */
export function conversationSidebarStatus(conversation, conversations = []) {
  const { status, label } = resolveThreadStatus(conversation, { unread: false });
  if (status === "approval" || status === "input") return { tone: "needs-input", label };
  if (status === "working") {
    return {
      tone: "working",
      label: awayWorkingConversation(conversation, conversations) ? "Working in another thread" : label,
    };
  }
  const parked = parkedThreadStatus(conversation);
  if (parked === "working") return { tone: "working", label: "Working in a previous chat" };
  if (parked === "needs-input") return { tone: "needs-input", label: "Needs input in a previous chat" };
  return { tone: "idle", label: "Idle" };
}
