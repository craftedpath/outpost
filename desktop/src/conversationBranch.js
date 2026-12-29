import { isRunningStatus, parkLiveChat, parkedChatTitle, threadModelFields } from "./chatArchive.js";
import { botReplyMarkdown } from "./botReplyCopy.js";

export function canBranchFromMessage(conversation, message) {
  return Boolean(conversation && !isRunningStatus(conversation.status)
    && message?.author === "bot" && botReplyMarkdown(message).trim()
    && (!message.work || message.work.status === "completed"));
}

export function branchConversation(conversation, messageId, { id, now = Date.now() } = {}) {
  const index = (conversation.messages || []).findIndex((message) => message.id === messageId);
  const message = conversation.messages?.[index];
  if (!id || index < 0 || !canBranchFromMessage(conversation, message)) return conversation;
  const messages = structuredClone(conversation.messages.slice(0, index + 1))
    .filter((entry) => !(entry.author === "choice" && entry.choiceStatus === "pending")
      && !(entry.author === "mcp-install" && entry.installStatus === "pending"));
  for (const entry of messages) {
    entry.id = `${id}:${entry.id}`;
    // A branch keeps only the path it was made from, not other versions of edited messages.
    delete entry.editVersions;
  }
  const title = parkedChatTitle(conversation);
  return {
    ...parkLiveChat(conversation, { id, archivedAt: new Date(now).toISOString() }),
    messages,
    ...threadModelFields(conversation),
    chatTitle: `Branch · ${title}`,
    chatTitleSource: "manual",
    lastReadMessageId: messages.at(-1)?.id || null,
    branchOrigin: {
      messageId,
      branchMessageId: `${id}:${messageId}`,
      title,
      createdAt: new Date(now).toISOString(),
      checkpoint: message.work?.sessionCheckpoint || null,
    },
  };
}

export function branchSource(conversation) {
  const messageId = conversation?.branchOrigin?.messageId;
  if (!messageId) return null;
  const containsSource = (thread) => thread.messages?.some((message) => message.id === messageId);
  const parked = conversation.previousChats?.find(containsSource);
  if (parked) return { id: parked.id, archived: false, title: parkedChatTitle(parked) };
  const archived = conversation.chatArchives?.find(containsSource);
  return archived ? { id: archived.id, archived: true, title: parkedChatTitle(archived) } : null;
}
