import { namedChatFields, sanitizeChatTitle } from "./chatTitle.js";
import { previewPlainText } from "./previewText.js";
import { requeueUndeliveredSteers } from "./workTranscript.js";

export function emptyLiveChat() {
  return {
    messages: [],
    threadId: null,
    branchOrigin: null,
    threadFinished: false,
    lastReadMessageId: null,
    holdUnread: false,
    pinned: false,
    pinnedAt: null,
    snoozedUntil: null,
    messageQueue: [],
    deleteRequestQueue: [],
    queuePaused: false,
    activities: [],
    activityRunId: null,
    runId: null,
    status: "idle",
    thinking: "",
    responseComplete: false,
    pendingGroupTaskIds: [],
    groupTurn: null,
    chatTitle: "",
    chatTitleSource: "",
    chatTitleTurns: 0,
    model: "",
    providerId: "",
    modelFallback: null,
    reasoningEffort: "",
    speedMode: "",
    gitBranch: "",
    worktree: null,
  };
}

/** The git branch a Code thread last ran on, shown under its title in the sidebar. */
function gitBranchField(source = {}) {
  return typeof source?.gitBranch === "string" ? source.gitBranch : "";
}

/**
 * The thread's own branch and worktree, when it has one: `{ path, root, repo,
 * branch, base }`. `path` is where the thread works, `repo` the folder's own
 * checkout. Null for a thread that works in the shared folder.
 */
export function worktreeField(source = {}) {
  const worktree = source?.worktree;
  if (!worktree || typeof worktree !== "object") return null;
  const fields = ["path", "root", "repo", "branch", "base"].map((key) => (typeof worktree[key] === "string" ? worktree[key] : ""));
  if (fields.some((value) => !value)) return null;
  const [path, root, repo, branch, base] = fields;
  // `cloud` marks a thread whose agent works on a cloud machine; this folder is its copy on the Mac.
  return { path, root, repo, branch, base, ...(worktree.cloud === true ? { cloud: true } : {}) };
}

/**
 * Run state a thread keeps while an agent is still working on it. A parked
 * thread carries these so its run can keep streaming in the background after
 * the user switches to another chat.
 */
export function emptyRunState() {
  return {
    runId: null,
    status: "idle",
    activityRunId: null,
    activityRuntime: "",
    thinking: "",
    thoughts: [],
    responseComplete: false,
    runEventCursor: null,
  };
}

export const RUN_STATE_FIELDS = Object.freeze(Object.keys(emptyRunState()));

/**
 * Model a thread runs with. Threads are isolated: changing the model in one
 * thread snapshots it with that thread, and reopening the thread restores it.
 * Parking clears the live model so a fresh thread inherits the mode default
 * instead of the previous chat's override.
 */
export const THREAD_MODEL_FIELDS = Object.freeze(["model", "providerId", "reasoningEffort", "speedMode", "modelFallback"]);

export function threadModelFields(source = {}) {
  return {
    model: typeof source?.model === "string" ? source.model : "",
    providerId: typeof source?.providerId === "string" ? source.providerId : "",
    modelFallback: source?.modelFallback || null,
    reasoningEffort: typeof source?.reasoningEffort === "string" ? source.reasoningEffort : "",
    speedMode: typeof source?.speedMode === "string" ? source.speedMode : "",
  };
}

export function isRunningStatus(status) {
  return status === "working" || status === "needs-input";
}

export function runStateFields(conversation = {}) {
  const runId = conversation?.runId ?? null;
  const status = typeof conversation?.status === "string" && conversation.status ? conversation.status : "idle";
  return {
    runId,
    status,
    activityRunId: conversation?.activityRunId ?? null,
    activityRuntime: typeof conversation?.activityRuntime === "string" ? conversation.activityRuntime : "",
    thinking: typeof conversation?.thinking === "string" ? conversation.thinking : "",
    thoughts: cloneList(conversation?.thoughts),
    responseComplete: Boolean(conversation?.responseComplete),
    runEventCursor: conversation?.runEventCursor?.runId ? { runId: conversation.runEventCursor.runId, seq: Number(conversation.runEventCursor.seq) || 0 } : null,
  };
}

export const RESTART_INTERRUPTED_TEXT = "Outpost restarted while this run was in progress";

export function createRestartNoticeMessage(runId = null) {
  return {
    id: runId ? `restart-${runId}` : `restart-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    author: "run-interrupted",
    text: RESTART_INTERRUPTED_TEXT,
    time: "Now",
    createdAt: new Date().toISOString(),
    ...(runId ? { runId } : {}),
  };
}

/**
 * Marks any in-flight work transcript from an interrupted run as stopped and
 * appends a visible notice explaining that Outpost restarted mid-run. Idempotent
 * per run id so repeated migrations never duplicate the notice.
 */
export function appendRestartNotice(messages = [], runId = null) {
  const list = Array.isArray(messages) ? messages : [];
  const settled = list.map((message) => {
    if (!message?.work || message.work.status !== "working") return message;
    if (runId && message.runId && message.runId !== runId) return message;
    return { ...message, work: { ...message.work, status: "stopped" } };
  });
  const noticeId = runId ? `restart-${runId}` : null;
  if (
    settled.at(-1)?.author === "run-interrupted"
    || (noticeId && settled.some((message) => message?.id === noticeId))
  ) {
    return settled;
  }
  return [...settled, createRestartNoticeMessage(runId)];
}

/**
 * Settle a thread whose run can no longer report back (archived, or restored
 * after a renderer reload). Pending prompts keep needs-input; a working run is
 * treated as interrupted. Runs in `liveRunIds` outlived the reload in the main
 * process, so their threads stay as they are and reattach.
 *
 * @param {object} thread
 * @param {{liveRunIds?: Set<string>, reason?: string}} [options]
 */
export function settleRunState(thread, { liveRunIds, reason = "" } = {}) {
  if (!thread) return thread;
  if (thread.runId && liveRunIds?.has(thread.runId)) return thread;
  const status = thread.status === "needs-input" ? "needs-input" : "idle";
  const interrupted = thread.status === "working";
  if (!interrupted && status === thread.status && thread.runId == null && !thread.thinking) return thread;
  const base = thread.runId ? requeueUndeliveredSteers(thread, thread.runId) : thread;
  const messages = interrupted && reason === "restart"
    ? appendRestartNotice(base.messages, thread.runId)
    : base.messages;
  return {
    // A steer the run never picked up goes back to the queue instead of
    // staying in the thread as a prompt waiting for delivery.
    ...base,
    ...(messages !== base.messages ? { messages } : {}),
    status,
    runId: null,
    thinking: "",
    responseComplete: interrupted ? false : Boolean(thread.responseComplete),
    ...(interrupted ? { queuePaused: true } : {}),
  };
}

export function hasLiveChat(conversation) {
  if (!conversation) return false;
  return Boolean(
    conversation.threadId
    || conversation.runId
    || conversation.groupTurn
    || conversation.status === "working"
    || (conversation.messages || []).length
    || (conversation.messageQueue || []).length
    || (conversation.activities || []).length
    || (conversation.pendingGroupTaskIds || []).length,
  );
}

export function archivePreview(conversation) {
  const last = [...(conversation?.messages || [])].reverse().find((message) => (
    message?.author !== "system"
    && message?.author !== "run-interrupted"
    && String(message?.text || "").trim()
  ));
  return previewPlainText(last?.text) || "Empty chat";
}

export function formatArchiveDate(archivedAt) {
  if (!archivedAt) return "";
  const date = new Date(archivedAt);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function formatArchiveLabel(archive) {
  const preview = (archive?.chatTitle || archivePreview(archive)).slice(0, 42);
  const date = formatArchiveDate(archive?.archivedAt);
  return date ? `${date} · ${preview}` : preview;
}

function cloneList(value) {
  return Array.isArray(value) ? [...value] : [];
}

function createArchiveId() {
  return `archive-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function snapshotLiveChat(conversation, { id, archivedAt } = {}) {
  const messages = cloneList(conversation?.messages);
  const messageQueue = cloneList(conversation?.messageQueue);
  const activities = cloneList(conversation?.activities);
  return {
    id: id || createArchiveId(),
    archivedAt: archivedAt || new Date().toISOString(),
    messages,
    threadId: conversation?.threadId ?? null,
    branchOrigin: conversation?.branchOrigin || null,
    threadFinished: Boolean(conversation?.threadFinished),
    messageQueue,
    activities,
    preview: archivePreview({ messages }),
    lastReadMessageId: conversation?.lastReadMessageId ?? null,
    holdUnread: Boolean(conversation?.holdUnread),
    queuePaused: Boolean(conversation?.queuePaused),
    gitBranch: gitBranchField(conversation),
    worktree: worktreeField(conversation),
    ...runStateFields(conversation),
    ...threadModelFields(conversation),
    ...chatPinFields(conversation),
    snoozedUntil: conversation?.snoozedUntil ?? null,
    ...namedChatFields({ ...conversation, messages }),
  };
}

export function chatPinFields(item = {}) {
  const pinned = Boolean(item?.pinned);
  return {
    pinned,
    pinnedAt: pinned ? item.pinnedAt || null : null,
  };
}

const normalizedArchives = new WeakSet();

function normalizedChatArchive(archive) {
  if (normalizedArchives.has(archive)) return archive;
  if (archive.archivedSummary === true) {
    const normalized = {
      archivedSummary: true,
      id: String(archive.id),
      archivedAt: archive.archivedAt || null,
      lastMessageAt: archive.lastMessageAt || null,
      preview: archive.preview || "Empty chat",
      threadId: archive.threadId ?? null,
      branchOrigin: archive.branchOrigin || null,
      threadFinished: Boolean(archive.threadFinished),
      lastReadMessageId: archive.lastReadMessageId ?? null,
      lastUnreadId: archive.lastUnreadId ?? null,
      holdUnread: Boolean(archive.holdUnread),
      hasPendingChoice: Boolean(archive.hasPendingChoice),
      queuePaused: Boolean(archive.queuePaused),
      gitBranch: gitBranchField(archive),
      worktree: worktreeField(archive),
      status: archive.status === "needs-input" ? "needs-input" : "idle",
      ...threadModelFields(archive),
      ...chatPinFields(archive),
      snoozedUntil: archive?.snoozedUntil ?? null,
      ...namedChatFields(archive),
      ...(Array.isArray(archive.startedRequestIds) && archive.startedRequestIds.length ? { startedRequestIds: archive.startedRequestIds } : {}),
      ...(Array.isArray(archive.imageRefs) && archive.imageRefs.length ? { imageRefs: archive.imageRefs } : {}),
    };
    normalizedArchives.add(normalized);
    return normalized;
  }
  const normalized = {
    id: String(archive.id),
    archivedAt: archive.archivedAt || null,
    messages: cloneList(archive.messages),
    threadId: archive.threadId ?? null,
    branchOrigin: archive.branchOrigin || null,
    threadFinished: Boolean(archive.threadFinished),
    messageQueue: cloneList(archive.messageQueue),
    activities: cloneList(archive.activities),
    preview: archive.preview || archivePreview(archive),
    lastReadMessageId: archive.lastReadMessageId ?? null,
    holdUnread: Boolean(archive.holdUnread),
    queuePaused: Boolean(archive.queuePaused),
    gitBranch: gitBranchField(archive),
    worktree: worktreeField(archive),
    ...runStateFields(archive),
    ...threadModelFields(archive),
    ...chatPinFields(archive),
    snoozedUntil: archive?.snoozedUntil ?? null,
    ...namedChatFields(archive),
  };
  normalizedArchives.add(normalized);
  return normalized;
}

/**
 * Chats are replaced, never mutated, so a normalized chat is returned as is.
 * Saves compare chats by identity: rebuilding them rewrites every parked chat.
 */
export function normalizeChatArchives(archives) {
  if (!Array.isArray(archives)) return [];
  return archives
    .filter((archive) => archive && typeof archive === "object" && archive.id)
    .map(normalizedChatArchive);
}

/**
 * A restored archive pauses any queue it still holds. A parked thread keeps its
 * saved pause state (`keepQueueState`), so a response that finished while the
 * thread was parked sends the next queued message once the thread is reopened.
 * Stops and interrupted runs saved `queuePaused: true` and stay paused.
 *
 * @param {object} archive
 * @param {{keepQueueState?: boolean}} [options]
 */
export function liveChatFromArchive(archive, { keepQueueState = false } = {}) {
  const messageQueue = cloneList(archive?.messageQueue);
  const runState = runStateFields(archive);
  const keepsQueueState = keepQueueState || isRunningStatus(runState.status);
  return {
    ...emptyLiveChat(),
    messages: cloneList(archive?.messages),
    threadId: archive?.threadId ?? null,
    branchOrigin: archive?.branchOrigin || null,
    threadFinished: Boolean(archive?.threadFinished),
    messageQueue,
    queuePaused: keepsQueueState ? Boolean(archive?.queuePaused) : messageQueue.length > 0,
    activities: cloneList(archive?.activities),
    lastReadMessageId: archive?.lastReadMessageId ?? null,
    holdUnread: Boolean(archive?.holdUnread),
    gitBranch: gitBranchField(archive),
    worktree: worktreeField(archive),
    ...runState,
    ...threadModelFields(archive),
    ...chatPinFields(archive),
    snoozedUntil: archive?.snoozedUntil ?? null,
    ...namedChatFields(archive),
  };
}

export const ARCHIVE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export function parkedChatTitle(item) {
  return namedChatFields(item).chatTitle || item?.preview || archivePreview(item) || "Empty chat";
}

export function purgeExpiredChatArchives(archives, now = Date.now()) {
  return normalizeChatArchives(archives).filter((archive) => {
    if (!archive.archivedAt) return true;
    const stamped = new Date(archive.archivedAt).getTime();
    return Number.isNaN(stamped) || now - stamped < ARCHIVE_RETENTION_MS;
  });
}

/**
 * Restore persisted history. A parked thread still marked working is settled
 * as interrupted unless its run is in `liveRunIds`, meaning it outlived the
 * renderer reload in the main process.
 *
 * @param {object} conversation
 * @param {{liveRunIds?: Set<string>}} [options]
 */
export function normalizeConversationHistory(conversation = {}, { liveRunIds } = {}) {
  const settleArchive = (thread) => settleRunState(thread, { liveRunIds });
  const settleParked = (thread) => settleRunState(thread, { liveRunIds, reason: "restart" });
  const archives = normalizeChatArchives(conversation.chatArchives).map(settleArchive);
  if (!Object.hasOwn(conversation, "previousChats")) {
    return { previousChats: archives, chatArchives: [] };
  }
  return {
    previousChats: normalizeChatArchives(conversation.previousChats).map(settleParked),
    chatArchives: purgeExpiredChatArchives(archives),
  };
}

export function parkLiveChat(conversation, options = {}) {
  const previousChats = normalizeChatArchives(conversation?.previousChats);
  const chatArchives = normalizeChatArchives(conversation?.chatArchives);
  if (!hasLiveChat(conversation)) {
    return { ...conversation, ...emptyLiveChat(), previousChats, chatArchives };
  }
  return {
    ...conversation,
    ...emptyLiveChat(),
    previousChats: [snapshotLiveChat(conversation, options), ...previousChats],
    chatArchives,
  };
}

export function archiveLiveChat(conversation, options = {}) {
  return parkLiveChat(conversation, options);
}

export const LIVE_THREAD_ID = "live";

const sidebarThreadLists = new WeakMap();

/**
 * Conversations are replaced, never mutated, so the list is cached per
 * conversation object. The sidebar asks for it on every render.
 */
export function sidebarThreadList(conversation) {
  if (!conversation || typeof conversation !== "object") return buildSidebarThreadList(conversation);
  let threads = sidebarThreadLists.get(conversation);
  if (!threads) {
    threads = buildSidebarThreadList(conversation);
    sidebarThreadLists.set(conversation, threads);
  }
  return threads;
}

function buildSidebarThreadList(conversation) {
  const previousChats = normalizeChatArchives(conversation?.previousChats);
  const listed = !hasLiveChat(conversation) ? previousChats : [{
    id: LIVE_THREAD_ID,
    current: true,
    messages: cloneList(conversation.messages),
    // Read only by a chat without a title. Cleaning a long reply's text on every streamed update is slow.
    get preview() { return archivePreview(conversation); },
    lastReadMessageId: conversation.lastReadMessageId ?? null,
    holdUnread: Boolean(conversation.holdUnread),
    status: conversation.status || "idle",
    gitBranch: gitBranchField(conversation),
    worktree: worktreeField(conversation),
    ...threadModelFields(conversation),
    ...chatPinFields(conversation),
    snoozedUntil: conversation?.snoozedUntil ?? null,
    ...namedChatFields(conversation),
  }, ...previousChats];
  return sortSidebarThreads(listed);
}

/**
 * Rename one thread. A blank name hands the title back to the automatic one.
 */
export function renameThread(conversation, threadId, name = "") {
  if (!conversation) return conversation;
  const chatTitle = sanitizeChatTitle(name);
  const fields = chatTitle ? { chatTitle, chatTitleSource: "user" } : { chatTitle: "", chatTitleSource: "" };
  if (threadId === LIVE_THREAD_ID) return { ...conversation, ...fields };
  const previousChats = conversation.previousChats || [];
  if (!previousChats.some((thread) => thread.id === threadId)) return conversation;
  return { ...conversation, previousChats: previousChats.map((thread) => (thread.id === threadId ? { ...thread, ...fields } : thread)) };
}

/**
 * The thread to open after archiving the current one: the next one down the
 * list, or the one above when the current thread was last. Null only when no
 * other thread is open, which leaves an empty new chat.
 */
export function threadAfterArchive(threads = []) {
  const index = threads.findIndex((thread) => thread?.current);
  if (index < 0) return null;
  return threads[index + 1]?.id || threads[index - 1]?.id || null;
}

export function sortSidebarThreads(threads = []) {
  const pinned = [];
  const rest = [];
  for (const thread of threads) {
    if (thread?.pinned) pinned.push(thread);
    else rest.push(thread);
  }
  pinned.sort((left, right) => (Date.parse(right.pinnedAt || "") || 0) - (Date.parse(left.pinnedAt || "") || 0) || Number(Boolean(right.current)) - Number(Boolean(left.current)));
  return [...pinned, ...rest];
}

export function setThreadSnooze(conversation, threadId, snoozedUntil) {
  if (threadId === LIVE_THREAD_ID) return { ...conversation, snoozedUntil };
  const previousChats = conversation.previousChats || [];
  if (!previousChats.some((thread) => thread.id === threadId)) return conversation;
  return {
    ...conversation,
    previousChats: previousChats.map((thread) => thread.id === threadId ? { ...thread, snoozedUntil } : thread),
  };
}

export function togglePinnedChat(conversation, threadId, { now = Date.now() } = {}) {
  const pinnedAt = new Date(now).toISOString();
  if (threadId === LIVE_THREAD_ID) {
    const pinned = !conversation?.pinned;
    return { ...conversation, pinned, pinnedAt: pinned ? pinnedAt : null };
  }
  const previousChats = normalizeChatArchives(conversation?.previousChats);
  if (!previousChats.some((item) => item.id === threadId)) return conversation;
  return {
    ...conversation,
    previousChats: previousChats.map((item) => {
      if (item.id !== threadId) return item;
      const pinned = !item.pinned;
      return { ...item, pinned, pinnedAt: pinned ? pinnedAt : null };
    }),
  };
}

/**
 * Deletes one thread for good: the live one, a parked one, or a closed one.
 * Returns the conversation without it and `removed`, what `restoreDeletedThread`
 * needs to put it back. A thread still running is refused, since its run would
 * keep writing to it, and so is one on its own branch, which must be merged or
 * discarded first. Both return null.
 *
 * @returns {{ conversation: object, removed: { thread: object, closed: boolean } } | null}
 */
export function deleteThread(conversation, threadId, { id } = {}) {
  if (!conversation) return null;
  const previousChats = normalizeChatArchives(conversation.previousChats);
  const chatArchives = normalizeChatArchives(conversation.chatArchives);
  const live = threadId === LIVE_THREAD_ID;
  if (live && !hasLiveChat(conversation)) return null;
  const closed = !live && !previousChats.some((item) => item.id === threadId);
  const thread = live
    ? snapshotLiveChat(conversation, { id })
    : (closed ? chatArchives : previousChats).find((item) => item.id === threadId);
  if (!thread || isRunningStatus(thread.status) || thread.runId || worktreeField(thread)) return null;
  const without = (list) => list.filter((item) => item.id !== threadId);
  return {
    conversation: live
      ? { ...conversation, ...emptyLiveChat(), previousChats, chatArchives }
      : { ...conversation, previousChats: closed ? previousChats : without(previousChats), chatArchives: closed ? without(chatArchives) : chatArchives },
    removed: { thread, closed },
  };
}

/** Puts a deleted thread back: among the open threads, or among the closed ones if that is where it was. */
export function restoreDeletedThread(conversation, removed) {
  if (!conversation || !removed?.thread?.id) return conversation;
  const previousChats = normalizeChatArchives(conversation.previousChats);
  const chatArchives = normalizeChatArchives(conversation.chatArchives);
  if ([...previousChats, ...chatArchives].some((item) => item.id === removed.thread.id)) return conversation;
  return removed.closed
    ? { ...conversation, previousChats, chatArchives: [removed.thread, ...chatArchives] }
    : { ...conversation, previousChats: [removed.thread, ...previousChats], chatArchives };
}

export function archiveLiveToArchives(conversation, options = {}) {
  const previousChats = normalizeChatArchives(conversation?.previousChats);
  const chatArchives = normalizeChatArchives(conversation?.chatArchives);
  if (!hasLiveChat(conversation)) {
    return { ...conversation, ...emptyLiveChat(), previousChats, chatArchives };
  }
  return {
    ...conversation,
    ...emptyLiveChat(),
    previousChats,
    chatArchives: [{
      ...settleRunState(snapshotLiveChat(conversation, options)),
      snoozedUntil: null,
      archivedAt: options.archivedAt || new Date().toISOString(),
    }, ...chatArchives],
  };
}

export function openParkedChat(conversation, parkedId, options = {}) {
  const previousChats = normalizeChatArchives(conversation?.previousChats);
  const index = previousChats.findIndex((item) => item.id === parkedId);
  if (index < 0) return conversation;
  const chosen = previousChats[index];
  const remaining = previousChats.filter((_, itemIndex) => itemIndex !== index);
  return {
    ...conversation,
    ...liveChatFromArchive(chosen, { keepQueueState: true }),
    snoozedUntil: null,
    previousChats: hasLiveChat(conversation)
      ? [snapshotLiveChat(conversation, options), ...remaining]
      : remaining,
  };
}

export function archiveParkedChat(conversation, parkedId, options = {}) {
  const previousChats = normalizeChatArchives(conversation?.previousChats);
  const chatArchives = normalizeChatArchives(conversation?.chatArchives);
  const index = previousChats.findIndex((item) => item.id === parkedId);
  if (index < 0) return conversation;
  const chosen = previousChats[index];
  return {
    ...conversation,
    previousChats: previousChats.filter((_, itemIndex) => itemIndex !== index),
    chatArchives: [{
      ...settleRunState(chosen),
      snoozedUntil: null,
      archivedAt: options.archivedAt || new Date().toISOString(),
    }, ...chatArchives],
  };
}

/**
 * Moves one thread, live or parked, to another place (a folder or Agent). It
 * arrives parked at the top of the target's list. The runtime session, the
 * git branch, and the branch checkpoint belong to the old folder, so they stay
 * behind: the next run starts a new session in the new folder, seeded with the
 * visible transcript. Running threads are refused, since their run would keep
 * writing to the old place, and so are threads on their own branch.
 *
 * @returns {{ source: object, target: object, threadId: string } | null}
 */
export function moveThreadBetween(source, target, threadId, { id } = {}) {
  if (!source || !target || source === target || source.id === target.id) return null;
  const previousChats = normalizeChatArchives(source.previousChats);
  const live = threadId === LIVE_THREAD_ID;
  if (live && !hasLiveChat(source)) return null;
  const thread = live
    ? snapshotLiveChat(source, { id })
    : previousChats.find((item) => item.id === threadId);
  if (!thread || isRunningStatus(thread.status) || thread.runId) return null;
  // A thread on its own branch owns a worktree of this folder's repository; merge or close it first.
  if (worktreeField(thread)) return null;
  const moved = {
    ...thread,
    threadId: null,
    gitBranch: "",
    branchOrigin: thread.branchOrigin ? { ...thread.branchOrigin, checkpoint: null } : null,
  };
  return {
    source: live
      ? { ...source, ...emptyLiveChat(), previousChats }
      : { ...source, previousChats: previousChats.filter((item) => item.id !== threadId) },
    target: { ...target, previousChats: [moved, ...normalizeChatArchives(target.previousChats)] },
    threadId: moved.id,
  };
}

export const ARCHIVE_UNDO_MS = 5_000;

export function unarchiveToPreviousChats(conversation, archiveId, options = {}) {
  const chatArchives = normalizeChatArchives(conversation?.chatArchives);
  const previousChats = normalizeChatArchives(conversation?.previousChats);
  const index = chatArchives.findIndex((archive) => archive.id === archiveId);
  if (index < 0) return conversation;
  const chosen = options.archive ? normalizedChatArchive(options.archive) : chatArchives[index];
  return {
    ...conversation,
    chatArchives: chatArchives.filter((_, archiveIndex) => archiveIndex !== index),
    previousChats: [chosen, ...previousChats],
  };
}

export function restoreArchivedChat(conversation, archiveId, options = {}) {
  const chatArchives = normalizeChatArchives(conversation?.chatArchives);
  const previousChats = normalizeChatArchives(conversation?.previousChats);
  const index = chatArchives.findIndex((archive) => archive.id === archiveId);
  if (index < 0) return conversation;
  const chosen = options.archive ? normalizedChatArchive(options.archive) : chatArchives[index];
  const remaining = chatArchives.filter((_, archiveIndex) => archiveIndex !== index);
  return {
    ...conversation,
    ...liveChatFromArchive(chosen),
    chatArchives: remaining,
    previousChats: hasLiveChat(conversation)
      ? [snapshotLiveChat(conversation, options), ...previousChats]
      : previousChats,
  };
}
