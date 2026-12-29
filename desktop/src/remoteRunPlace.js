import { isCodebase } from "./codebases.js";
import { isRunningStatus } from "./chatArchive.js";
import { NEW_THREAD_ID } from "./remoteProtocol.js";
import { projectParkedThread } from "./runThreads.js";
import { moveThreadAt, threadRunPlace, threadWorktree } from "./threadWorktrees.js";

/** The phone gives up on a request after 25 seconds, so answer before that. */
const REMOTE_MOVE_WAIT_MS = 20_000;
const SHOWN_FILES = 6;

/** The promise's value, or null when it takes longer than `ms`. The work itself carries on. */
function settledWithin(promise, ms) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * The phone's Local and Cloud picker (`thread.runOn`). A new chat changes the
 * folder's choice for its next thread, as the composer's picker does. Moving a
 * thread off its cloud machine deletes the machine, so the answer asks first
 * (`confirm`) when it holds files Git ignores, and the phone sends the command
 * again with `discard`. `moving` means the files are still being copied.
 */
export async function runRemoteRunPlaceCommand({ key, cloud, discard = false }, { locate, readPlace, updatePlace, committed, cloudAvailable, ignoredFiles, deleteMachine, onLateError = () => {}, waitMs = REMOTE_MOVE_WAIT_MS }) {
  const { place, threadId, parked } = locate(key);
  const toCloud = cloud === true;
  if (!isCodebase(place)) throw new Error("Only chats in a folder can run in the cloud.");
  if (toCloud && !cloudAvailable) throw new Error("Set up cloud threads in Outpost Settings on your Mac first.");

  const conversation = parked ? projectParkedThread(place, parked) : place;
  const worktree = threadId === NEW_THREAD_ID ? null : threadWorktree(conversation);
  if (threadId !== NEW_THREAD_ID) {
    const current = threadRunPlace(conversation);
    if (current.cloud === toCloud) return { key };
    if (!current.canChange) throw new Error(isRunningStatus(conversation.status) ? "Wait for this turn to finish before moving the chat." : "This chat started in the shared folder, so it stays Local.");
  }
  if (!worktree) {
    updatePlace(place.id, (bot) => ({ ...bot, runOn: toCloud ? "cloud" : "mac" }));
    await committed();
    return { key };
  }

  const move = async () => {
    updatePlace(place.id, (bot) => moveThreadAt(bot, worktree.root, toCloud));
    await committed();
    const now = readPlace(place.id);
    const owner = [now, ...(now?.previousChats || [])].find((thread) => threadWorktree(thread)?.root === worktree.root);
    if (owner && (threadWorktree(owner).cloud === true) !== toCloud) throw new Error("This chat started working before it could move. Try again when it finishes.");
    return { key };
  };
  if (toCloud) return move();

  if (!discard) {
    const found = await settledWithin(ignoredFiles(worktree.root).then((files) => ({ files, problem: "" }), (error) => ({ files: [], problem: error.message || "The cloud did not respond." })), waitMs);
    if (!found) throw new Error("The cloud machine is still waking up. Try again in a moment.");
    if (found.files.length || found.problem) return { key, confirm: { files: found.files.slice(0, SHOWN_FILES), count: found.files.length, problem: found.problem } };
  }
  let answered = false;
  const moved = deleteMachine(worktree.root).then(move);
  moved.catch((error) => { if (answered) onLateError(error); });
  const result = await settledWithin(moved, waitMs);
  answered = true;
  return result || { key, moving: true };
}
