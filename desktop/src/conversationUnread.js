import { isPrivateHandoffReply } from "./activityStack.js";
import { LIVE_THREAD_ID } from "./chatArchive.js";

const UNREAD_AUTHORS = new Set(["bot", "error", "routine", "teammate-delete", "skill-delete", "choice", "canvas", "run-interrupted"]);

function isUnreadMessage(message, messages = []) {
  return UNREAD_AUTHORS.has(message?.author) && !isPrivateHandoffReply(message, messages);
}

export function lastUnreadMessageId(messages = []) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (isUnreadMessage(messages[index], messages)) return messages[index].id;
  }
  return null;
}

function isRunningConversation(conversation) {
  return conversation?.status === "working" || conversation?.status === "needs-input";
}

/**
 * The newest inbound message the user can have finished reading. A run's reply
 * keeps one id from its first token to completion, so while the run is live
 * its in-flight reply is skipped; otherwise it would be read before it exists.
 */
function lastReadableMessageId(conversation) {
  const messages = conversation?.messages || [];
  const running = isRunningConversation(conversation);
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (running && message?.work?.status === "working") continue;
    if (isUnreadMessage(message, messages)) return message.id;
  }
  return null;
}

export function firstUnreadMessageId(messages = [], lastReadMessageId) {
  const lastReadIndex = lastReadMessageId
    ? messages.findIndex((message) => message.id === lastReadMessageId)
    : -1;
  const start = lastReadIndex >= 0 ? lastReadIndex + 1 : 0;
  for (let index = start; index < messages.length; index += 1) {
    if (isUnreadMessage(messages[index], messages)) return messages[index].id;
  }
  return null;
}

export function unreadDividerMessageId(conversation) {
  if (!conversation) return null;
  const lastId = lastUnreadMessageId(conversation.messages);
  if (!lastId || lastId === conversation.lastReadMessageId) return null;
  return firstUnreadMessageId(conversation.messages, conversation.lastReadMessageId);
}

export function threadHasUnread(conversation, thread, selectedId) {
  if (!thread) return false;
  if (thread.current) return conversationHasUnread(conversation, selectedId);
  return conversationHasUnread({
    id: thread.id,
    messages: thread.messages,
    lastReadMessageId: thread.lastReadMessageId,
    holdUnread: thread.holdUnread,
    status: thread.status || "idle",
  }, null);
}

export function conversationHasUnread(conversation, selectedId) {
  if (!conversation) return false;
  if (isRunningConversation(conversation)) return false;
  if (conversation.archivedSummary === true) {
    if (conversation.hasPendingChoice) return false;
    if (conversation.holdUnread) return true;
    if (conversation.id === selectedId) return false;
    return Boolean(conversation.lastUnreadId) && conversation.lastUnreadId !== conversation.lastReadMessageId;
  }
  if ((conversation.messages || []).some((message) => message.author === "choice" && message.choiceStatus === "pending")) return false;
  if (conversation.holdUnread) return true;
  if (conversation.id === selectedId) return false;
  const lastId = lastUnreadMessageId(conversation.messages);
  return Boolean(lastId) && lastId !== conversation.lastReadMessageId;
}

export function conversationHasSidebarUnread(conversation, selectedId) {
  if (conversationHasUnread(conversation, selectedId)) return true;
  const parkedChats = [
    ...(Array.isArray(conversation?.previousChats) ? conversation.previousChats : []),
    ...(Array.isArray(conversation?.chatArchives) ? conversation.chatArchives : []),
  ];
  return parkedChats.some((thread) => conversationHasUnread(thread, null));
}

export function canMarkConversationUnread(conversation) {
  return Boolean(lastUnreadMessageId(conversation?.messages));
}

export function markConversationRead(conversation) {
  if (!conversation) return conversation;
  const lastReadMessageId = lastReadableMessageId(conversation);
  if (conversation.lastReadMessageId === lastReadMessageId && !conversation.holdUnread) return conversation;
  return { ...conversation, lastReadMessageId, holdUnread: false };
}

export function markConversationUnread(conversation) {
  if (!conversation) return conversation;
  const lastId = lastUnreadMessageId(conversation.messages);
  if (!lastId) return conversation;
  if (conversation.holdUnread && conversation.lastReadMessageId !== lastId) return conversation;
  return {
    ...conversation,
    lastReadMessageId: "",
    holdUnread: true,
  };
}

/**
 * Mark one thread of a conversation read or unread: the live thread uses the
 * conversation's own read state, a parked thread keeps its own.
 */
export function setThreadUnread(conversation, threadId, unread) {
  const mark = unread ? markConversationUnread : markConversationRead;
  if (!conversation) return conversation;
  if (threadId === LIVE_THREAD_ID) return mark(conversation);
  const previousChats = conversation.previousChats || [];
  const index = previousChats.findIndex((thread) => thread.id === threadId);
  if (index < 0) return conversation;
  const thread = previousChats[index];
  const next = mark({ ...thread, status: thread.status || "idle" });
  if (next.lastReadMessageId === thread.lastReadMessageId && Boolean(next.holdUnread) === Boolean(thread.holdUnread)) return conversation;
  return {
    ...conversation,
    previousChats: previousChats.map((item, itemIndex) => (itemIndex === index ? { ...item, lastReadMessageId: next.lastReadMessageId, holdUnread: next.holdUnread } : item)),
  };
}
