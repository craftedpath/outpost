import { LIVE_THREAD_ID, isRunningStatus, worktreeField } from "./chatArchive.js";

/**
 * A thread in a git folder can work on its own branch in its own worktree
 * (`electron/code/worktrees.mjs`). These helpers decide when a new thread gets
 * one and resolve the folder a thread works in.
 */

/** The thread's branch and worktree, or null when it works in the shared folder. */
export function threadWorktree(thread) {
  return worktreeField(thread);
}

/** The folder a thread's runs, git status, terminal and files use. */
export function threadFolder(conversation) {
  return worktreeField(conversation)?.path || (typeof conversation?.workspace === "string" ? conversation.workspace : "");
}

/**
 * The folder for one thread of a folder, by sidebar thread id (`live` or a
 * parked id). An unknown id, such as a pane shared by the whole folder, gets
 * the shared folder.
 */
export function threadFolderById(conversation, threadId) {
  const shared = typeof conversation?.workspace === "string" ? conversation.workspace : "";
  if (!conversation) return "";
  if (threadId === LIVE_THREAD_ID) return threadFolder(conversation);
  const parked = (conversation.previousChats || []).find((thread) => thread?.id === threadId);
  return worktreeField(parked)?.path || shared;
}

/**
 * True when `thread` already has a runtime session, or another run of its own
 * in flight. A session belongs to the folder it started in, so a thread only
 * changes folders between sessions: before its first run, or after a merge.
 */
function hasSession(thread, runId) {
  if (thread?.threadId) return true;
  return Boolean(thread?.runId && thread.runId !== runId && isRunningStatus(thread.status));
}

/**
 * Whether the run that is starting should get its own branch. Branching is
 * manual: only a folder with "Branch every new thread" on (`branchThreads`),
 * or one whose new threads run in the cloud (`runOn`), gets one, and only for a thread without a session: a new thread, or one
 * whose branch was just merged.
 *
 * @param {object} conversation The folder, with every thread.
 * @param {object} thread The thread the run belongs to (live, or a parked projection).
 * @param {{runId: string, message?: object}} run
 */
export function shouldStartThreadOnBranch(conversation, thread, { runId, message = {} } = {}) {
  if (conversation?.branchThreads !== true && conversation?.runOn !== "cloud") return false;
  if (conversation?.kind !== "codebase" || !conversation.workspace || conversation.workspace.startsWith("~")) return false;
  if (worktreeField(thread) || thread?.branchOrigin || hasSession(thread, runId)) return false;
  // A schedule commits to the folder's current branch, and relayed work belongs to its source thread.
  if (message.scheduledRun || message.routine || message.handoff || message.internalRelay || message.groupChatId) return false;
  return true;
}

/**
 * Whether the open thread works in the cloud, and whether that can still
 * change. A thread with a branch can move between turns because the branch's
 * folder holds its files. One with a session in the shared folder stays there.
 *
 * Without a branch, this follows `shouldStartThreadOnBranch`: a thread with no
 * session goes where the folder's choice says, also after a start that failed.
 * While a run is on, the folder's choice may already be for another new thread,
 * so `startingInCloud` says whether this one is on its way to the cloud.
 */
export function threadRunPlace(conversation, { startingInCloud = false } = {}) {
  const worktree = worktreeField(conversation);
  if (worktree) return { cloud: worktree.cloud === true, canChange: !isRunningStatus(conversation.status) };
  if (isRunningStatus(conversation?.status)) return { cloud: startingInCloud, canChange: false };
  const canChange = !conversation?.threadId && !conversation?.branchOrigin;
  return { cloud: canChange && conversation?.runOn === "cloud", canChange };
}

/** Moves the open thread, or the folder's next one, between the Mac and the cloud. */
export function moveThread(conversation, cloud) {
  const worktree = worktreeField(conversation);
  if (!worktree) return { ...conversation, runOn: cloud ? "cloud" : "mac" };
  const { cloud: _was, ...folder } = worktree;
  // The session is stored where it ran, so the next run starts a new one from the transcript.
  return { ...conversation, worktree: cloud ? { ...folder, cloud: true } : folder, threadId: null };
}

/**
 * Moves the thread that works in the worktree at `root`, open or parked. A
 * thread with a run in progress stays where it is.
 */
export function moveThreadAt(conversation, root, cloud) {
  if (!conversation || !root) return conversation;
  const move = (thread) => (worktreeField(thread)?.root === root && !isRunningStatus(thread.status) ? moveThread(thread, cloud) : thread);
  const next = move(conversation);
  return Array.isArray(conversation.previousChats) ? { ...next, previousChats: conversation.previousChats.map(move) } : next;
}

/** The words a thread's branch is named from: its title, or its first message. */
export function threadBranchTitle(thread, message = {}) {
  const title = String(thread?.chatTitleSource && thread?.chatTitle ? thread.chatTitle : "").trim();
  return (title || String(message.text || "").trim()).replace(/\s+/g, " ").slice(0, 80);
}

/** What the Git pill and sidebar say about a thread's branch. */
export function worktreeStateLabel(status, worktree) {
  if (!worktree || !status?.exists) return "";
  if (status.state === "conflicts") return "Conflicts";
  if (status.state === "clean") return "Nothing to merge";
  const parts = [];
  if (status.ahead) parts.push(`${status.ahead} ${status.ahead === 1 ? "commit" : "commits"}`);
  if (status.changes) parts.push(`${status.changes} uncommitted`);
  return `${parts.join(", ")} to merge into ${worktree.base}`;
}

/** The message sent to a thread's agent when merging its base in hits conflicts. */
export function mergeConflictPrompt({ base, conflicts = [] } = {}) {
  return [
    `Merging ${base} into this thread's branch hit conflicts in:`,
    conflicts.map((file) => `- ${file}`).join("\n"),
    `The merge is in progress in this folder. Resolve each conflict keeping both sides' intent, run the affected tests, then commit the merge. Do not abort it and do not switch branches.`,
  ].join("\n\n");
}

function everyThread(conversation) {
  return [conversation, ...(conversation?.previousChats || []), ...(conversation?.chatArchives || [])].filter(Boolean);
}

/** Worktree roots the folder's threads still own, including closed threads that can be restored. */
export function ownedWorktreeRoots(conversation) {
  return everyThread(conversation).map((thread) => worktreeField(thread)?.root).filter(Boolean);
}

function releaseThread(thread, root, base) {
  if (worktreeField(thread)?.root !== root) return thread;
  // The session lived in the removed worktree, so the next run starts a new one from the transcript.
  return {
    ...thread,
    worktree: null,
    threadId: null,
    gitBranch: base || "",
    branchOrigin: thread.branchOrigin ? { ...thread.branchOrigin, checkpoint: null } : thread.branchOrigin ?? null,
  };
}

/**
 * Return the thread that owned the worktree at `root` to the shared folder,
 * after its branch was merged or discarded.
 */
export function releaseThreadWorktree(conversation, root, { base = "" } = {}) {
  if (!conversation || !root) return conversation;
  const next = releaseThread(conversation, root, base);
  const mapThreads = (threads) => (Array.isArray(threads) ? threads.map((thread) => releaseThread(thread, root, base)) : threads);
  return { ...next, previousChats: mapThreads(conversation.previousChats), chatArchives: mapThreads(conversation.chatArchives) };
}

/**
 * Where a cloud thread works once its branch is merged, for the merge message.
 * Empty for a thread that was already on the Mac.
 */
export function mergedPlaceNote(conversation, worktree) {
  if (worktree?.cloud !== true) return "";
  const owner = everyThread(conversation).find((thread) => worktreeField(thread)?.root === worktree.root);
  if (!owner) return "";
  const released = { ...releaseThread(owner, worktree.root, worktree.base), runOn: conversation.runOn };
  return threadRunPlace(released).cloud ? "Your next message starts a new cloud machine." : "This thread now runs on your Mac.";
}
