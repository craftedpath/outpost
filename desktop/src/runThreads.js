import { LIVE_THREAD_ID, RUN_STATE_FIELDS, THREAD_MODEL_FIELDS, archivePreview, emptyLiveChat, isRunningStatus } from "./chatArchive.js";

/**
 * Agent runs are bound to a conversation, but the thread they stream into can
 * be parked while the user reads another chat. These helpers resolve which
 * thread a run belongs to and let run events update that thread in place,
 * live or parked, without stopping the run.
 */

const THREAD_FIELDS = Object.freeze([...new Set([...Object.keys(emptyLiveChat()), ...RUN_STATE_FIELDS, ...THREAD_MODEL_FIELDS])]);

/** Fields a parked snapshot stores; everything else on a conversation is teammate identity or settings. */
const PARKED_THREAD_FIELDS = Object.freeze([
  "messages",
  "threadId",
  "branchOrigin",
  "threadFinished",
  "messageQueue",
  "queuePaused",
  "activities",
  "lastReadMessageId",
  "holdUnread",
  "pinned",
  "pinnedAt",
  "snoozedUntil",
  "chatTitle",
  "chatTitleSource",
  "chatTitleTurns",
  "gitBranch",
  "worktree",
  ...RUN_STATE_FIELDS,
  ...THREAD_MODEL_FIELDS,
]);

function threadOwnsRun(thread, runId) {
  return Boolean(runId) && (thread?.runId === runId || thread?.activityRunId === runId);
}

/**
 * A later run on the same thread replaces `runId` and `activityRunId`, but the
 * earlier run can still be streaming (a stop that never reached it, or a
 * second process on the same session). Its prompt and work message keep the
 * run id, so the thread that started it still claims its events.
 */
function threadStartedRun(thread, runId) {
  if (!runId || !Array.isArray(thread?.messages)) return false;
  const streamId = `stream-${runId}`;
  return thread.messages.some((message) => message?.runId === runId || message?.id === streamId);
}

export function parkedThreadForRun(conversation, runId) {
  if (!runId || !conversation) return null;
  if (threadOwnsRun(conversation, runId)) return null;
  const previousChats = Array.isArray(conversation.previousChats) ? conversation.previousChats : [];
  for (const thread of previousChats) {
    if (threadOwnsRun(thread, runId)) return thread;
  }
  if (threadStartedRun(conversation, runId)) return null;
  for (const thread of previousChats) {
    if (threadStartedRun(thread, runId)) return thread;
  }
  return null;
}

/**
 * The thread a run streams into: `LIVE_THREAD_ID`, a parked thread id, or
 * `LIVE_THREAD_ID` when the conversation has never seen this run (a fresh run
 * always starts on the live thread).
 */
export function runThreadId(conversation, runId) {
  const parked = parkedThreadForRun(conversation, runId);
  return parked ? parked.id : LIVE_THREAD_ID;
}

/** View a parked thread as if it were the conversation's live thread. */
export function projectParkedThread(conversation, parked) {
  const projected = { ...conversation, ...emptyLiveChat() };
  for (const key of PARKED_THREAD_FIELDS) {
    if (key in parked) projected[key] = parked[key];
  }
  return projected;
}

/**
 * The conversation as the run sees it. Returns the same object when the run is
 * on the live thread so hot paths pay nothing.
 */
export function conversationForRun(conversation, runId) {
  const parked = parkedThreadForRun(conversation, runId);
  return parked ? projectParkedThread(conversation, parked) : conversation;
}

/**
 * The thread a newly started run should read from. Prefer the parked or live
 * thread that already owns `runId`. If the run is not committed yet — or the
 * user already switched away — fall back to `origin`, the snapshot taken when
 * the run was dispatched. Never silently use a different live thread.
 */
export function conversationForStartedRun(conversation, runId, origin) {
  if (runId && conversation) {
    if (threadOwnsRun(conversation, runId)) return conversation;
    const parked = parkedThreadForRun(conversation, runId);
    if (parked) return projectParkedThread(conversation, parked);
  }
  const matched = parkedThreadMatchingOrigin(conversation, origin);
  if (matched) return projectParkedThread(conversation, matched);
  return origin || conversation;
}

/**
 * The parked snapshot that `origin` describes, or null when origin is already
 * the live thread. Used so a run started from a parked projection cannot write
 * the user message or a new runId onto a different live chat.
 */
export function parkedThreadMatchingOrigin(conversation, origin) {
  if (!conversation || !origin || origin === conversation) return null;
  if (threadOwnsRun(conversation, origin.runId) || threadOwnsRun(conversation, origin.activityRunId)) return null;
  if (origin.threadId && conversation.threadId && origin.threadId === conversation.threadId) return null;
  const previousChats = conversation.previousChats;
  if (!Array.isArray(previousChats) || !previousChats.length) return null;
  for (const thread of previousChats) {
    if (threadOwnsRun(thread, origin.runId) || threadOwnsRun(thread, origin.activityRunId)) return thread;
    if (origin.threadId && thread.threadId && origin.threadId === thread.threadId) return thread;
  }
  const originIds = (origin.messages || []).map((message) => message?.id).filter(Boolean);
  if (!originIds.length) return null;
  const originSet = new Set(originIds);
  return previousChats.find((thread) => (thread.messages || []).some((message) => originSet.has(message?.id))) || null;
}

function applyParkedUpdate(conversation, parked, updater) {
  const projected = projectParkedThread(conversation, parked);
  const next = updater(projected);
  if (!next || next === projected) return conversation;
  const thread = { ...parked };
  for (const key of PARKED_THREAD_FIELDS) {
    if (key in next) thread[key] = next[key];
  }
  if (thread.messages !== parked.messages) thread.preview = archivePreview(thread);
  const rest = { ...next };
  for (const key of THREAD_FIELDS) {
    if (key in conversation) rest[key] = conversation[key];
    else delete rest[key];
  }
  return {
    ...rest,
    previousChats: conversation.previousChats.map((item) => (item.id === parked.id ? thread : item)),
  };
}

export function updateOriginThread(conversation, origin, updater) {
  const parked = parkedThreadMatchingOrigin(conversation, origin);
  if (!parked) {
    const next = updater(conversation);
    return next || conversation;
  }
  return applyParkedUpdate(conversation, parked, updater);
}

/**
 * Apply a live-thread updater to whichever thread owns the run. For a parked
 * thread the updater runs against a projection and only that snapshot is
 * rewritten; the conversation's own live thread is untouched.
 */
export function updateRunThread(conversation, runId, updater) {
  const parked = parkedThreadForRun(conversation, runId);
  if (!parked) {
    const next = updater(conversation);
    return next || conversation;
  }
  return applyParkedUpdate(conversation, parked, updater);
}

/** Parked threads whose run is still streaming. */
export function runningParkedThreads(conversation) {
  const previousChats = conversation?.previousChats;
  if (!Array.isArray(previousChats) || !previousChats.length) return [];
  return previousChats.filter((thread) => thread?.runId && isRunningStatus(thread.status));
}

/** True when the live thread or any parked thread is still being worked. */
export function conversationHasRunningThread(conversation) {
  if (!conversation) return false;
  if (isRunningStatus(conversation.status)) return true;
  const previousChats = conversation.previousChats;
  if (!Array.isArray(previousChats)) return false;
  return previousChats.some((thread) => isRunningStatus(thread?.status));
}
