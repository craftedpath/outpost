import { emptyLiveChat, hasLiveChat, snapshotLiveChat, threadModelFields } from "./chatArchive.js";
import { sanitizeChatTitle } from "./chatTitle.js";
import { projectParkedThread } from "./runThreads.js";

/**
 * `start_thread` lets any run hand an instruction to a fresh thread in a
 * folder or on Agent, including the run's own place. The new thread runs on
 * its own. When the target's live chat is empty it becomes that thread;
 * otherwise the thread is added as a parked chat so it never replaces a chat
 * the user may have open.
 */

/** The folder a started thread came from, or "" for Agent. Older events named it `mode: "code"` and `name`. */
function sourceFolder(source) {
  if (typeof source?.codebase === "string") return source.codebase;
  return source?.mode === "code" ? String(source.name || "codebase") : "";
}

/** "Outpost" for a thread started from the Outpost folder, or "Agent". */
export function threadStartSourceLabel(source) {
  if (!source) return "another thread";
  return sourceFolder(source) || "Agent";
}

export function threadStartPrompt(instruction, source) {
  const folder = sourceFolder(source);
  const where = folder ? `a thread in the ${folder} folder` : "an Agent thread";
  return [
    String(instruction || "").trim(),
    `Outpost started this thread from ${where} at the user's request. Do the work here and report the result in this thread.`,
  ].join("\n\n");
}

/**
 * The run message plus the two messages the new thread opens with: a quiet
 * provenance event and the instruction as the user turn. The user turn keeps
 * the `user-${message.id}` id so the run does not add it a second time.
 *
 * @param {{id: string, instruction: string, source?: {id?: string, codebase: string}}} options
 */
export function threadStartMessages({ id, instruction, source }) {
  const text = String(instruction || "").trim();
  const message = {
    id,
    text,
    prompt: threadStartPrompt(text, source),
    time: "Now",
    mentions: [],
    capabilities: [],
  };
  return {
    message,
    messages: [
      { id: `${id}-source`, author: "thread-start", text: threadStartSourceLabel(source), time: "Now" },
      { id: `user-${id}`, author: "user", text, time: "Now", mentions: [], capabilities: [], workspaceBinding: null, attachments: [], images: [] },
    ],
  };
}

/** True when `conversation` already holds the thread started for `requestId`. */
export function hasStartedThread(conversation, requestId) {
  if (!conversation || !requestId) return false;
  const userMessageId = `user-${requestId}`;
  const threads = [conversation, ...(conversation.previousChats || []), ...(conversation.chatArchives || [])];
  return threads.some((thread) => (
    thread?.archivedSummary === true
      ? Array.isArray(thread.startedRequestIds) && thread.startedRequestIds.includes(requestId)
      : (thread?.messages || []).some((message) => message?.id === userMessageId)
  ));
}

// The first run can dispatch before the seeded chat reaches React state.
function startedThreadFields({ messages, title = "", modelSettings }) {
  const chatTitle = sanitizeChatTitle(title);
  return {
    messages,
    ...threadModelFields(modelSettings),
    ...(chatTitle && { chatTitle, chatTitleSource: "model" }),
  };
}

/**
 * Add the started thread to `conversation`. Uses the live chat when it is
 * empty, and a new parked chat at the top of the list otherwise.
 *
 * @param {object} conversation
 * @param {{threadId: string, messages: object[], title?: string, modelSettings?: object}} seed
 */
export function seedStartedThread(conversation, seed) {
  if (!conversation) return conversation;
  const fields = startedThreadFields(seed);
  if (!hasLiveChat(conversation)) return { ...conversation, ...emptyLiveChat(), ...fields };
  const thread = snapshotLiveChat({ ...emptyLiveChat(), ...fields }, { id: seed.threadId });
  return { ...conversation, previousChats: [thread, ...(conversation.previousChats || [])] };
}

/**
 * The conversation a started thread's run is dispatched from. It carries only
 * the seeded messages, so `updateOriginThread` finds the seeded thread by
 * message id whether it landed on the live chat or was parked.
 */
export function startedThreadOrigin(conversation, seed) {
  return projectParkedThread(conversation, { id: seed.threadId, ...startedThreadFields(seed) });
}
