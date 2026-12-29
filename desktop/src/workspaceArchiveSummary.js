import { namedChatFields } from "./chatTitle.js";
import { lastVisibleMessage } from "./messageTime.js";
import { previewPlainText } from "./previewText.js";
import { lastUnreadMessageId } from "./conversationUnread.js";

export const ARCHIVE_INDEX_VERSION = 1;

const MUTABLE_SUMMARY_FIELDS = [
  "archivedAt",
  "threadId",
  "branchOrigin",
  "threadFinished",
  "lastReadMessageId",
  "holdUnread",
  "queuePaused",
  "gitBranch",
  "worktree",
  "pinned",
  "pinnedAt",
  "snoozedUntil",
  "chatTitle",
  "chatTitleSource",
  "chatTitleTurns",
  "model",
  "providerId",
  "modelFallback",
  "reasoningEffort",
  "speedMode",
];

/** True when `chat` is a lightweight metadata stub whose full messages live on disk. */
export function isArchiveSummary(chat) {
  return Boolean(chat && typeof chat === "object" && chat.archivedSummary === true);
}

function worktreeField(source = {}) {
  const worktree = source?.worktree;
  if (!worktree || typeof worktree !== "object") return null;
  const fields = ["path", "root", "repo", "branch", "base"].map((key) => (typeof worktree[key] === "string" ? worktree[key] : ""));
  if (fields.some((value) => !value)) return null;
  const [path, root, repo, branch, base] = fields;
  // `cloud` marks a thread whose agent works on a cloud machine; this folder is its copy on the Mac.
  return { path, root, repo, branch, base, ...(worktree.cloud === true ? { cloud: true } : {}) };
}

function archivePreviewFromMessages(messages) {
  const firstUser = messages.find((message) => message?.author === "user" && String(message.text || "").trim());
  if (firstUser) return previewPlainText(firstUser.text);
  const firstVisible = messages.find((message) => String(message?.text || "").trim());
  return firstVisible ? previewPlainText(firstVisible.text) : "Empty chat";
}

function clipSummaryPreview(value) {
  const text = String(value || "");
  return text.length > 240 ? `${text.slice(0, 239)}…` : text;
}

/** Distinct image references in a chat's messages, so the Images page works without hydrating archives. */
export function extractArchiveImageRefs(messages = []) {
  const byUrl = new Map();
  for (const message of Array.isArray(messages) ? messages : []) {
    const createdAt = String(message?.createdAt || "");
    const messageId = String(message?.id || "");
    for (const file of Array.isArray(message?.attachments) ? message.attachments : []) {
      if (file?.kind !== "image" || !file.dataUrl || file.deleted) continue;
      let entry = byUrl.get(file.dataUrl);
      if (!entry) {
        entry = { url: file.dataUrl, source: "attached", label: String(file.name || ""), prompt: "", createdAt, messageId };
        byUrl.set(file.dataUrl, entry);
      } else {
        if (createdAt && (!entry.createdAt || createdAt < entry.createdAt)) entry.createdAt = createdAt;
        if (!entry.label && file.name) entry.label = String(file.name);
      }
    }
    for (const item of Array.isArray(message?.work?.items) ? message.work.items : []) {
      const image = item?.type === "tool" ? item.image : null;
      if (!image?.path || image.deleted) continue;
      let entry = byUrl.get(image.path);
      if (!entry) {
        entry = { url: image.path, source: "generated", label: "", prompt: String(image.prompt || ""), createdAt, messageId };
        byUrl.set(image.path, entry);
      } else {
        if (createdAt && (!entry.createdAt || createdAt < entry.createdAt)) entry.createdAt = createdAt;
        if (!entry.prompt && image.prompt) entry.prompt = String(image.prompt);
      }
    }
  }
  return [...byUrl.values()];
}

/** Request ids of `start_thread` messages inside this chat, so duplicate start checks stay exact. */
export function extractStartedRequestIds(messages = []) {
  const list = Array.isArray(messages) ? messages : [];
  const sourceIds = new Set();
  for (const message of list) {
    if (message?.author === "thread-start" && typeof message.id === "string" && message.id.endsWith("-source")) {
      sourceIds.add(message.id.slice(0, -"-source".length));
    }
  }
  if (!sourceIds.size) return [];
  const ids = [];
  for (const message of list) {
    const id = typeof message?.id === "string" ? message.id : "";
    if (!id.startsWith("user-")) continue;
    const reqId = id.slice(5);
    if (sourceIds.has(reqId) && !ids.includes(reqId)) ids.push(reqId);
  }
  return ids;
}

/**
 * Builds the compact metadata stub kept in memory and `archive-index.json` for
 * a closed chat, leaving its messages, tool work, and activities on disk until
 * the user opens it.
 */
export function summarizeArchivedChat(archive) {
  if (!archive || typeof archive !== "object" || !archive.id) return null;
  if (isArchiveSummary(archive)) return archive;
  const messages = Array.isArray(archive.messages) ? archive.messages : [];
  const lastVisible = lastVisibleMessage(messages);
  const hasPendingChoice = messages.some((message) => message?.author === "choice" && message.choiceStatus === "pending");
  const lastUnreadId = lastUnreadMessageId(messages);
  const startedRequestIds = extractStartedRequestIds(messages);
  const imageRefs = extractArchiveImageRefs(messages);
  const pinned = Boolean(archive.pinned);
  return {
    archivedSummary: true,
    id: String(archive.id),
    archivedAt: archive.archivedAt || null,
    lastMessageAt: lastVisible?.createdAt || null,
    preview: clipSummaryPreview(archive.preview || archivePreviewFromMessages(messages)),
    threadId: archive.threadId ?? null,
    branchOrigin: archive.branchOrigin || null,
    threadFinished: Boolean(archive.threadFinished),
    lastReadMessageId: archive.lastReadMessageId ?? null,
    lastUnreadId,
    holdUnread: Boolean(archive.holdUnread),
    hasPendingChoice,
    queuePaused: Boolean(archive.queuePaused),
    gitBranch: typeof archive.gitBranch === "string" ? archive.gitBranch : "",
    worktree: worktreeField(archive),
    status: archive.status === "needs-input" ? "needs-input" : "idle",
    model: typeof archive.model === "string" ? archive.model : "",
    providerId: typeof archive.providerId === "string" ? archive.providerId : "",
    modelFallback: archive.modelFallback || null,
    reasoningEffort: typeof archive.reasoningEffort === "string" ? archive.reasoningEffort : "",
    speedMode: typeof archive.speedMode === "string" ? archive.speedMode : "",
    pinned,
    pinnedAt: pinned ? archive.pinnedAt || null : null,
    snoozedUntil: archive.snoozedUntil ?? null,
    ...namedChatFields(archive),
    ...(startedRequestIds.length ? { startedRequestIds } : {}),
    ...(imageRefs.length ? { imageRefs } : {}),
  };
}

function sameJsonValue(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  return JSON.stringify(left) === JSON.stringify(right);
}

/** True when any persisted metadata field on `incoming` differs from `existing`. */
export function archiveSummaryMetadataChanged(existing, incoming) {
  if (!existing || !incoming) return true;
  for (const field of MUTABLE_SUMMARY_FIELDS) {
    if (!sameJsonValue(existing[field] ?? null, incoming[field] ?? null)) return true;
  }
  return false;
}

/**
 * Applies mutable metadata edits from an archive summary onto the full chunk
 * stored on disk without ever touching its messages, activities, or queue.
 */
export function mergeArchiveSummaryMetadata(fullChat, summary) {
  if (!fullChat || typeof fullChat !== "object" || !summary || typeof summary !== "object") return fullChat;
  const next = { ...fullChat };
  for (const field of MUTABLE_SUMMARY_FIELDS) {
    if (field in summary) next[field] = summary[field];
  }
  delete next.archivedSummary;
  return next;
}
