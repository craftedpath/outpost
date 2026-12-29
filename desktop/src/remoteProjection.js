import { LIVE_THREAD_ID, normalizeChatArchives, parkedChatTitle, sidebarThreadList } from "./chatArchive.js";
import { choicePromptQuestion } from "./choicePrompt.js";
import { normalizeChatQuotes } from "./chatQuotes.js";
import { canEditQueuedMessageText } from "./composerEntities.js";
import { generatedImageCalls, imageAspectRatio, imageGroupSummary, withoutGeneratedImages } from "./generatedImages.js";
import { isQueueLocked, visibleQueue } from "./messageQueue.js";
import { codebaseList, codebaseThreads, isCodebase } from "./codebases.js";
import { canMarkConversationUnread } from "./conversationUnread.js";
import { previewPlainText } from "./previewText.js";
import { isPrimaryAgent } from "./primaryAgent.js";
import { parseRemoteThreadKey, remoteThreadKey } from "./remoteProtocol.js";
import { runningFolderHex } from "./runningFolderColor.js";
import { projectParkedThread } from "./runThreads.js";
import { resolveThreadStatus } from "./threadStatus.js";
import { threadRunPlace } from "./threadWorktrees.js";
import { toolGroupIcon, toolGroupSummary, workFinalText, workHistoryGroups, workStatusPresentation, workTimeline, workToolPresentation } from "./workTranscript.js";

/**
 * What the iPhone app sees of the desktop's chats. The renderer owns chat
 * state, so it projects the places (Agent and each folder), their threads, and
 * each subscribed thread's messages into this compact, stable shape. The
 * phone never sees provider events or Outpost's internal message fields.
 */

export const REMOTE_THREAD_WINDOW = 60;
/** Rows the phone receives. `queue.count` carries the real total. */
export const REMOTE_QUEUE_WINDOW = 50;
/** Closed chats listed per place. */
export const REMOTE_DONE_WINDOW = 25;
const MAX_QUEUED_TEXT = 400;
const MAX_QUOTE = 200;
const MAX_TEXT = 40_000;
const MAX_NOTE = 4_000;
const RECENT_TOOLS = 8;
const MAX_TOOL_ERROR = 600;

function clip(value, max = MAX_TEXT) {
  const text = String(value || "");
  return text.length <= max ? text : `${text.slice(0, max)}\n\n…`;
}

function remotePlaceList(bots = []) {
  const agent = bots.find((bot) => isPrimaryAgent(bot));
  return [...(agent ? [agent] : []), ...codebaseList(bots)];
}

function placeName(place) {
  return isPrimaryAgent(place) ? "Agent" : place.name || "Folder";
}

function lineageOf(thread) {
  return (thread?.messages || []).find((message) => message?.id)?.id || "";
}

/**
 * Places and their threads, newest activity first after Agent. Each thread
 * carries a `lineage` (its first message id) so the phone can follow a chat
 * when the desktop parks it and its key changes from `live` to a thread id.
 */
export function remotePlaces(bots = [], { selectedId = null, now = new Date() } = {}) {
  const places = remotePlaceList(bots).map((place) => {
    const rows = codebaseThreads(place, now, selectedId, { includeSnoozed: true });
    const threadsById = new Map(sidebarThreadList(place).map((thread) => [thread.id, thread]));
    const threads = rows.map((row) => {
      const thread = threadsById.get(row.id);
      return {
        key: remoteThreadKey(place.id, row.id),
        threadId: row.id,
        title: row.title || "New chat",
        status: row.remoteStatus,
        // The sidebar row's state: approval, input, working, failed, finished, or "" when quiet.
        state: row.rowState,
        startedAt: row.startedAt || 0,
        snoozedUntil: row.snoozedUntil || null,
        unread: Boolean(row.unread),
        pinned: Boolean(row.pinned),
        updatedAt: row.timestamp || 0,
        preview: previewPlainText(thread?.preview || "").slice(0, 160),
        lineage: lineageOf(thread),
        branch: row.branch || "",
        cloud: Boolean(row.cloud),
        // The desktop menu's rule for Mark as unread: there is a reply to mark.
        canMarkUnread: canMarkConversationUnread(thread),
      };
    });
    // Closed chats, newest first, so a client can list them under Done and reopen one with thread.reopen.
    const closed = normalizeChatArchives(place.chatArchives);
    const done = closed.slice(0, REMOTE_DONE_WINDOW).map((thread) => ({
      key: remoteThreadKey(place.id, thread.id),
      threadId: thread.id,
      title: parkedChatTitle(thread) || "Chat",
      cloud: thread.worktree?.cloud === true,
      updatedAt: Date.parse(thread.archivedAt || "") || 0,
    }));
    return {
      id: place.id,
      name: placeName(place),
      kind: isCodebase(place) ? "folder" : "agent",
      path: isCodebase(place) ? place.workspace : "",
      color: isCodebase(place) ? runningFolderHex(place) : "",
      // Where the folder's next new chat runs. Its presence tells the phone this Mac takes thread.runOn.
      ...(isCodebase(place) ? { newChatsInCloud: place.runOn === "cloud" } : {}),
      updatedAt: Math.max(0, ...threads.map((thread) => thread.updatedAt)),
      threads,
      done,
      doneCount: closed.length,
    };
  });
  const [agent, ...folders] = places[0]?.kind === "agent" ? places : [null, ...places];
  folders.sort((left, right) => right.updatedAt - left.updatedAt || left.name.localeCompare(right.name));
  return agent ? [agent, ...folders] : folders;
}

function projectHistoryGroup(group) {
  if (group.type === "message") return { id: group.id, kind: "note", text: clip(group.text, MAX_NOTE) };
  // Images the agent looked at; the phone fetches each one by path with thread.image.
  if (group.type === "images") {
    return {
      id: group.id,
      kind: "images",
      summary: toolGroupSummary(group.items),
      items: group.items.slice(-RECENT_TOOLS).map((item) => {
        const { path, target } = workToolPresentation(item);
        // The copy saved when the Read finished outlives the agent's scratch file.
        const saved = /^file:/i.test(String(item.dataUrl || "")) ? item.dataUrl : "";
        return { id: item.id, src: saved || path, name: target };
      }),
    };
  }
  return {
    id: group.id,
    kind: "tools",
    summary: toolGroupSummary(group.items),
    icon: toolGroupIcon(group.items),
    count: group.items.length,
    failed: group.items.some((item) => item.status === "failed"),
    items: group.items.slice(-RECENT_TOOLS).map((item) => {
      const presentation = workToolPresentation(item);
      return {
        id: item.id,
        icon: presentation.icon,
        text: presentation.text,
        verb: presentation.verb,
        target: presentation.target,
        ...(presentation.path ? { file: true } : {}),
        status: item.status || "completed",
        // A failed step's reason and how long each took, as the desktop row shows when opened; output stays on the Mac.
        ...(item.error ? { error: clip(item.error, MAX_TOOL_ERROR) } : {}),
        ...(Number.isFinite(item.durationMs) ? { durationMs: item.durationMs } : {}),
      };
    }),
  };
}

/** Lets a phone that predates output groups draw one as a plain step row instead of failing on it. */
function outputGroup(id, kind, summary, icon, extra) {
  return { id, kind, summary, icon, count: 0, failed: false, items: [], ...extra };
}

/**
 * The run in order: notes, tool steps, and what it made where it made it, so
 * a gallery or canvas stays put while later steps land below it.
 */
function projectTimeline(work, calls) {
  return workTimeline(work, calls).flatMap((entry) => {
    if (entry.type === "history") return workHistoryGroups(entry).map(projectHistoryGroup);
    // The phone has no player yet, so finished sounds stay a step row there.
    if (entry.type === "sounds") return [projectHistoryGroup({ id: entry.id, type: "tools", items: entry.items })];
    // projectedMessages fills in the canvas's title, or drops it when the canvas is gone.
    if (entry.type === "canvas") return [outputGroup(entry.id, "canvas", "Canvas", "tool", { messageId: entry.messageId, title: "" })];
    const images = entry.calls.filter((call) => call.phase !== "deleted").map((call) => ({
      id: call.id,
      src: call.phase === "done" ? call.src : "",
      prompt: call.prompt,
      phase: call.phase,
      aspect: imageAspectRatio(call.size),
      ...(call.message ? { error: clip(call.message, MAX_TOOL_ERROR) } : {}),
    }));
    return images.length ? [outputGroup(entry.id, "generated", imageGroupSummary(entry.calls), "image", { images })] : [];
  });
}

function projectWork(message, active) {
  const work = message.work;
  const finalText = workFinalText(message);
  const working = active && work.status === "working";
  const live = working && !finalText;
  const interrupted = !active && work.status === "working";
  const showStatus = live && !work.streamingText;
  const status = showStatus ? workStatusPresentation(work) : null;
  const final = work.items.find((item) => item.type === "message" && item.phase === "final");
  // A segment settled by a steer can still have images finishing in the live run.
  const calls = generatedImageCalls(work, { running: active && ["working", "steered"].includes(work.status) });
  // The answer skips images the run already shows, as on the desktop.
  const shownPaths = calls.filter((call) => call.phase === "done" || call.phase === "deleted").map((call) => call.path || call.src);
  return {
    text: clip(withoutGeneratedImages(finalText, shownPaths)),
    work: {
      state: interrupted ? "stopped" : working ? "working" : work.status,
      startedAt: work.startedAt || null,
      endedAt: working && !final ? null : (final?.startedAt ?? work.endedAt ?? work.updatedAt ?? null),
      statusText: status?.text || "",
      statusIcon: status?.icon || "",
      streaming: Boolean(working && work.streamingText),
      hasTools: work.items.some((item) => item.type === "tool"),
      groups: projectTimeline(work, calls).filter((group) => !status || group.id !== status.sourceItemId),
      // Phones that predate `generated` groups read the saved images from here.
      images: calls.filter((call) => call.phase === "done").map((call) => ({ id: call.id, src: call.src, prompt: call.prompt })),
      error: work.error || "",
    },
  };
}

const projectionCache = new WeakMap();

/** One message in the phone's shape, or null for messages the phone does not show. */
export function projectRemoteMessage(message, { active = false } = {}) {
  if (!message || typeof message !== "object" || message.privateHandoff) return null;
  const cached = projectionCache.get(message);
  if (cached && cached.active === active) return cached.value;
  const value = buildRemoteMessage(message, active);
  projectionCache.set(message, { active, value });
  return value;
}

function buildRemoteMessage(message, active) {
  const base = { id: message.id, at: message.createdAt || null };
  switch (message.author) {
    case "user":
      return {
        ...base,
        kind: "user",
        text: clip(message.text),
        attachments: (message.attachments || []).map((attachment) => String(attachment?.name || "File")).slice(0, 8),
        pending: Boolean(message.steerPending),
      };
    case "bot":
      if (message.work) return { ...base, kind: "assistant", ...projectWork(message, active) };
      if (!String(message.text || "").trim()) return null;
      return { ...base, kind: "assistant", text: clip(message.text), work: null };
    case "choice":
      return {
        ...base,
        kind: "prompt",
        question: choicePromptQuestion(message) || String(message.text || ""),
        detail: String(message.detail || ""),
        choices: Array.isArray(message.choices) ? message.choices : [],
        allowCustom: Boolean(message.allowCustom) && !message.livePermission,
        permission: message.livePermission ? {
          category: message.permission?.category || "Tool permission",
          icon: message.permission?.icon || "",
          rows: message.permission?.rows || [],
        } : null,
        state: message.choiceStatus || "pending",
        answer: String(message.answer || ""),
      };
    case "error":
      return { ...base, kind: "error", text: clip(message.text, MAX_NOTE) };
    case "routine":
      return { ...base, kind: "notice", icon: "routine", text: `Routine: ${message.text || "Scheduled run"}` };
    case "canvas":
      return { ...base, kind: "notice", icon: "canvas", text: message.canvas?.title ? `Canvas: ${message.canvas.title}` : "Canvas" };
    default: {
      const text = previewPlainText(message.text || "");
      return text ? { ...base, kind: "notice", icon: "", text: text.slice(0, 280) } : null;
    }
  }
}

/** The live thread or a parked one, viewed as a conversation. */
export function resolveRemoteThread(bots, key) {
  const parsed = parseRemoteThreadKey(key);
  if (!parsed) return null;
  const place = remotePlaceList(bots).find((candidate) => candidate.id === parsed.placeId);
  if (!place) return null;
  if (parsed.threadId === LIVE_THREAD_ID) return { place, threadId: LIVE_THREAD_ID, conversation: place, listing: sidebarThreadList(place).find((thread) => thread.current) || null };
  const parked = (place.previousChats || []).find((thread) => thread.id === parsed.threadId);
  if (!parked) return null;
  return { place, threadId: parked.id, conversation: projectParkedThread(place, parked), listing: parked };
}

/** Names the canvases a run shows inline. The title lives on the canvas's own message, which can change or go. */
function withCanvasTitles(message, titles) {
  if (!message.work?.groups.some((group) => group.kind === "canvas")) return message;
  const groups = message.work.groups.flatMap((group) => {
    if (group.kind !== "canvas") return [group];
    if (!titles.has(group.messageId)) return [];
    const title = titles.get(group.messageId);
    return [{ ...group, title, summary: `Canvas: ${title}` }];
  });
  return { ...message, work: { ...message.work, groups } };
}

function projectedMessages(conversation) {
  const activeRunId = conversation.status === "working" ? conversation.runId : null;
  const messages = conversation.messages || [];
  const titles = new Map(messages.filter((message) => message?.author === "canvas").map((message) => [message.id, message.canvas?.title || "Canvas"]));
  return messages
    .map((message) => projectRemoteMessage(message, { active: Boolean(activeRunId) && message.runId === activeRunId }))
    .filter(Boolean)
    .map((message) => withCanvasTitles(message, titles));
}

function projectQueuedMessage(message) {
  const text = String(message.text || message.prompt || "");
  return {
    id: message.id,
    text: clip(text, MAX_QUEUED_TEXT),
    // The full text is longer than this: the phone's editor reads it with queue.hold.
    truncated: text.length > MAX_QUEUED_TEXT,
    attachments: (message.attachments || []).filter((file) => file?.name).slice(0, 8).map((file) => ({ name: String(file.name), kind: file.kind || "file" })),
    quotes: normalizeChatQuotes(message.quotes).map((quote) => clip(quote.text, MAX_QUOTE)),
    editable: canEditQueuedMessageText(message),
  };
}

/**
 * A subscribed thread: its header fields, queued messages, and the newest
 * messages. Returns null when the thread no longer exists.
 */
export function remoteThreadProjection(bots, key, { limit = REMOTE_THREAD_WINDOW, describeModel = null, cloudStarts = null } = {}) {
  const resolved = resolveRemoteThread(bots, key);
  if (!resolved) return null;
  const { place, threadId, conversation, listing } = resolved;
  const messages = projectedMessages(conversation);
  const queue = visibleQueue(conversation);
  const { remoteStatus: status } = resolveThreadStatus(conversation, { unread: false });
  return {
    key,
    placeId: place.id,
    placeName: placeName(place),
    placeKind: isCodebase(place) ? "folder" : "agent",
    threadId,
    title: listing ? parkedChatTitle(listing) : "New chat",
    status,
    running: conversation.status === "working" && Boolean(conversation.runId),
    model: describeModel ? describeModel(conversation) : null,
    runPlace: isCodebase(place) ? threadRunPlace(conversation, { startingInCloud: Boolean(cloudStarts?.has(conversation.runId)) }) : null,
    lineage: lineageOf(conversation),
    queued: queue.slice(0, REMOTE_QUEUE_WINDOW).map(projectQueuedMessage),
    // Its presence tells the phone this Mac takes the queue.* commands.
    queue: {
      count: queue.length,
      paused: Boolean(conversation.queuePaused),
      locked: isQueueLocked(conversation),
    },
    hasOlder: messages.length > limit,
    messages: messages.slice(-limit),
  };
}

/** Messages before `beforeId`, for scrolling back past the synced window. */
export function remoteOlderMessages(bots, key, beforeId, { limit = REMOTE_THREAD_WINDOW } = {}) {
  const resolved = resolveRemoteThread(bots, key);
  if (!resolved) throw new Error("That chat is no longer on this Mac.");
  const messages = projectedMessages(resolved.conversation);
  const end = messages.findIndex((message) => message.id === beforeId);
  if (end < 0) return { messages: [], hasOlder: false };
  const start = Math.max(0, end - limit);
  return { messages: messages.slice(start, end), hasOlder: start > 0 };
}
