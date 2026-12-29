import { findPendingChoice } from "./choicePrompt.js";
import { conversationHasUnread, threadHasUnread } from "./conversationUnread.js";

/**
 * Canonical thread status order, most urgent first.
 * Every surface (sidebar rows, Needs you queue, chat history menu,
 * conversation sidebar status, Chrome extension badge, and remote projection)
 * resolves thread status through `resolveThreadStatus`.
 */
export const THREAD_STATUS_ORDER = [
  "approval",
  "input",
  "working",
  "failed",
  "stopped",
  "unread",
  "idle",
];

export const THREAD_STATUS_LABELS = {
  approval: "Needs approval",
  input: "Needs input",
  working: "Working",
  failed: "Failed",
  stopped: "Stopped",
  unread: "Unread",
  idle: "",
};

/**
 * How the thread's latest turn ended: "failed", "stopped", or "". Only messages
 * after the latest user message count, so an older error followed by a normal
 * reply does not mark it failed.
 */
export function threadOutcome(thread) {
  const messages = thread?.messages || [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    if (message.author === "user") return "";
    if (message.author === "error" || message.work?.status === "failed") return "failed";
    if (message.author === "run-interrupted" || message.work?.status === "stopped") return "stopped";
    if (message.author === "bot" || message.work?.status === "completed") return "";
  }
  return "";
}

/**
 * Resolves a thread's status in a single fixed order:
 * 1. approval — pending live tool permission (even while status === "working")
 * 2. input — pending ask_user choice or status === "needs-input"
 * 3. working — active run in progress
 * 4. failed — latest turn failed
 * 5. stopped — latest turn stopped or interrupted by restart
 * 6. unread — quiet thread with an unread inbound message
 * 7. idle — quiet, read thread
 */
export function resolveThreadStatus(thread, { conversation = null, selectedId = null, unread } = {}) {
  if (!thread) {
    return {
      status: "idle",
      label: "",
      awaiting: "",
      working: false,
      failed: false,
      stopped: false,
      unread: false,
      needsYou: false,
      needsYouReason: "",
      rowState: "",
      remoteStatus: "idle",
    };
  }

  const isUnread = typeof unread === "boolean"
    ? unread
    : conversation
      ? threadHasUnread(conversation, thread, selectedId)
      : (!thread.current && conversationHasUnread({ ...thread, status: thread.status || "idle" }, selectedId));

  const pending = thread.archivedSummary === true
    ? (thread.hasPendingChoice ? { livePermission: false } : null)
    : findPendingChoice(thread.messages);

  let status = "idle";
  if (pending) {
    status = pending.livePermission ? "approval" : "input";
  } else if (thread.status === "needs-input") {
    status = "input";
  } else if (thread.status === "working") {
    status = "working";
  } else {
    const outcome = threadOutcome(thread);
    if (outcome === "failed") status = "failed";
    else if (outcome === "stopped") status = "stopped";
    else if (isUnread) status = "unread";
  }

  const awaiting = status === "approval" ? "approval" : status === "input" ? "input" : "";
  const working = status === "working";
  const failed = status === "failed";
  const stopped = status === "stopped";
  const needsYouReason = status === "approval"
    ? "approval"
    : status === "input"
      ? "input"
      : status === "failed" && isUnread
        ? "failed"
        : isUnread && !working
          ? "unread"
          : "";
  const needsYou = Boolean(needsYouReason);
  const rowState = status === "approval"
    ? "approval"
    : status === "input"
      ? "input"
      : status === "working"
        ? "working"
        : status === "failed" && isUnread
          ? "failed"
          : isUnread
            ? "finished"
            : "";
  const remoteStatus = status === "approval" || status === "input" || status === "working" ? status : "idle";

  return {
    status,
    label: THREAD_STATUS_LABELS[status],
    awaiting,
    working,
    failed,
    stopped,
    unread: isUnread,
    needsYou,
    needsYouReason,
    rowState,
    remoteStatus,
  };
}
