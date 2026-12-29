import { snoozeDeadline } from "./threadSnooze.js";
import { parkedChatTitle, sidebarThreadList } from "./chatArchive.js";
import { chatThreadTimestamp, formatChatHistoryAge } from "./chatHistory.js";
import { threadHasUnread } from "./conversationUnread.js";
import { resolveThreadStatus, threadOutcome } from "./threadStatus.js";
export { threadOutcome };
import { isGroupConversation } from "./groupChatUtils.js";
import { isPrimaryAgent } from "./primaryAgent.js";
import { defaultCodebaseRole, folderBaseName } from "./codebaseFolder.js";

export const APP_MODES = ["work", "code"];
export const CODEBASE_KIND = "codebase";

export function normalizeAppMode(value) {
  return APP_MODES.includes(value) ? value : "work";
}

/**
 * A codebase is a conversation bound to a folder the user opened in Code mode.
 * It reuses the teammate record shape (messages, previousChats, workspace) but
 * is never a Work-mode teammate.
 */
export function isCodebase(conversation) {
  return conversation?.kind === CODEBASE_KIND && typeof conversation.workspace === "string" && conversation.workspace.length > 0;
}

export function isWorkConversation(conversation) {
  return Boolean(conversation) && !isGroupConversation(conversation) && !isCodebase(conversation);
}

/**
 * The conversation File > New Chat (Cmd+N) restarts. Code keeps the open
 * codebase, or falls back to the first one; Work keeps the open conversation,
 * or falls back to the primary agent, then any Work conversation.
 */
export function newChatConversationId(conversations = [], selectedId = null, appMode = "work", lastCodebaseId = "") {
  const selected = conversations.find((conversation) => conversation.id === selectedId);
  if (normalizeAppMode(appMode) === "code") {
    return isCodebase(selected) ? selected.id : resumeCodebaseId(conversations, lastCodebaseId);
  }
  if (selected && !isCodebase(selected)) return selected.id;
  const fallback = conversations.find(isPrimaryAgent) || conversations.find(isWorkConversation);
  return fallback?.id || null;
}

export function codebaseName(path = "") {
  return folderBaseName(path);
}

export function shortenCodebasePath(path = "", home = "") {
  const value = String(path || "");
  if (home && value.startsWith(home)) return `~${value.slice(home.length)}`;
  return value;
}

export function normalizeCodebasePath(path = "") {
  return String(path || "").trim().replace(/[\\/]+$/, "");
}

export function findCodebaseByPath(conversations = [], path = "") {
  const wanted = normalizeCodebasePath(path);
  if (!wanted) return null;
  return conversations.find((conversation) => isCodebase(conversation) && normalizeCodebasePath(conversation.workspace) === wanted) || null;
}

/**
 * Build a codebase conversation from a teammate record factory so it carries
 * every field the run pipeline and chat history expect.
 */
export function createCodebaseRecord(path, { createTeammateRecord, id, existingCount = 0, notifications = true, now = Date.now() } = {}) {
  const folder = normalizeCodebasePath(path);
  if (!folder) throw new Error("Choose a folder to open as a codebase.");
  const name = codebaseName(folder);
  const record = createTeammateRecord({
    id: id || `codebase-${now}-${Math.random().toString(16).slice(2)}`,
    name,
    role: defaultCodebaseRole(name),
    color: "#0f766e",
    shape: "square",
    notifications,
    existingCount,
  });
  return {
    ...record,
    kind: CODEBASE_KIND,
    workspace: folder,
    sectionId: "",
    openedAt: now,
    lastOpenedAt: now,
  };
}

export function codebaseList(conversations = []) {
  return conversations
    .filter(isCodebase)
    .slice()
    .sort((left, right) => (right.openedAt || 0) - (left.openedAt || 0) || left.name.localeCompare(right.name));
}

/**
 * The codebase Code mode returns to after Work. Prefer the one the user was
 * last in, then the most recently opened, then the newest added.
 */
export function resumeCodebaseId(conversations = [], lastCodebaseId = "") {
  const remembered = conversations.find((conversation) => conversation.id === lastCodebaseId);
  if (isCodebase(remembered)) return remembered.id;
  const codebases = codebaseList(conversations);
  const recent = codebases.reduce((best, codebase) => ((codebase.lastOpenedAt || 0) > (best?.lastOpenedAt || 0) ? codebase : best), null);
  return recent?.id || codebases[0]?.id || null;
}

export function normalizeCodebaseGroups(groups = []) {
  const seen = new Set();
  return (Array.isArray(groups) ? groups : []).flatMap((group) => {
    const id = String(group?.id || "").trim();
    const name = String(group?.name || "").trim();
    if (!id || !name || seen.has(id)) return [];
    seen.add(id);
    return [{ id, name }];
  });
}

export function normalizeCodebaseGroupAssignments(assignments = {}, groups = [], codebases = null) {
  const groupIds = new Set(normalizeCodebaseGroups(groups).map((group) => group.id));
  const codebaseIds = Array.isArray(codebases) ? new Set(codebases.map((codebase) => codebase.id)) : null;
  return Object.fromEntries(Object.entries(assignments && typeof assignments === "object" ? assignments : {})
    .map(([codebaseId, groupId]) => [String(codebaseId || "").trim(), String(groupId || "").trim()])
    .filter(([codebaseId, groupId]) => codebaseId && groupIds.has(groupId) && (!codebaseIds || codebaseIds.has(codebaseId))));
}

export function workConversations(conversations = []) {
  return conversations.filter((conversation) => !isCodebase(conversation));
}

/**
 * Threads shown under a place in the sidebar. Pinned stay first, newest pin on
 * top. Threads that need the user come next (unread, or waiting on an ask_user
 * question or a permission), so a thread that starts waiting rises to just
 * under the pins, and the rest follow by last activity. A thread opened while
 * unread is marked `heldUnread` and keeps its unread place while it stays open,
 * so reading it does not move the row out from under the pointer.
 */
export function sortCodebaseThreads(threads = []) {
  const unreadRank = (thread) => Boolean(thread.needsYou || thread.unread || thread.heldUnread || thread.awaiting);
  return threads.slice().sort((left, right) => {
    if (Boolean(left.pinned) !== Boolean(right.pinned)) return left.pinned ? -1 : 1;
    if (left.pinned && right.pinned) {
      return (Date.parse(right.pinnedAt || "") || 0) - (Date.parse(left.pinnedAt || "") || 0);
    }
    if (unreadRank(left) !== unreadRank(right)) return unreadRank(left) ? -1 : 1;
    return (right.timestamp || 0) - (left.timestamp || 0);
  });
}

/**
 * `holdOpenUnread` keeps the place's open (live) thread in the unread group,
 * for a thread that was unread when the user opened it.
 */
export function codebaseThreads(codebase, now = new Date(), selectedId = null, { holdOpenUnread = false, includeSnoozed = false } = {}) {
  if (!codebase) return [];
  return sortCodebaseThreads(sidebarThreadList(codebase)
    .filter((thread) => includeSnoozed || snoozeDeadline(thread.snoozedUntil) <= +now)
    .map((thread) => (thread.current ? threadRow(thread, codebase, now, selectedId, holdOpenUnread) : parkedThreadRow(thread, codebase, now))));
}

const parkedThreadRows = new WeakMap();

/**
 * Chats are replaced, never mutated, so a parked chat keeps its row until its
 * age reads differently. While one chat streams, the others keep the same row
 * object and the sidebar skips them.
 */
function parkedThreadRow(thread, codebase, now) {
  const kept = parkedThreadRows.get(thread);
  if (kept) {
    const age = kept.timestamp ? formatChatHistoryAge(new Date(kept.timestamp), now) : "";
    if (age === kept.age) return kept;
  }
  const row = threadRow(thread, codebase, now, null, false);
  parkedThreadRows.set(thread, row);
  return row;
}

function threadRow(thread, codebase, now, selectedId, holdOpenUnread) {
  const date = chatThreadTimestamp(thread);
  const resolved = resolveThreadStatus(thread, { conversation: codebase, selectedId });
  return {
    id: thread.id,
    current: Boolean(thread.current),
    title: parkedChatTitle(thread) || "Thread",
    age: date ? formatChatHistoryAge(date, now) : "",
    status: resolved.status,
    statusLabel: resolved.label,
    rowState: resolved.rowState,
    remoteStatus: resolved.remoteStatus,
    unread: resolved.unread,
    working: resolved.working,
    needsYou: resolved.needsYou,
    needsYouReason: resolved.needsYouReason,
    snoozedUntil: thread.snoozedUntil,
    startedAt: resolved.working
      ? thread.messages.findLast((message) => message.work?.status === "working")?.work.startedAt
        || Date.parse(thread.messages.findLast((message) => message.author === "user")?.createdAt) || null
      : null,
    awaiting: resolved.awaiting,
    failed: resolved.failed,
    branch: thread.gitBranch || "",
    cloud: thread.worktree?.cloud === true,
    model: thread.model || "",
    providerId: thread.providerId || "",
    pinned: Boolean(thread.pinned),
    pinnedAt: thread.pinnedAt || null,
    heldUnread: Boolean(holdOpenUnread && thread.current),
    timestamp: date ? date.getTime() : 0,
  };
}

/**
 * What a codebase row says about its threads: how many are open (listed and not
 * closed), how many wait on the user (needs approval, needs input, unread
 * failure, or an unread result), and how many are running.
 */
export function codebaseLiveSummary(codebase, selectedId = null, now = new Date()) {
  return summarizeThreads(codebaseThreads(codebase, now, selectedId));
}

function summarizeThreads(threads) {
  return {
    open: threads.length,
    waiting: threads.filter((thread) => thread.needsYou).length,
    working: threads.filter((thread) => thread.working).length,
    lastActivityAt: Math.max(0, ...threads.map((thread) => thread.timestamp)),
  };
}

/**
 * The sidebar shows one place at a time. Every other place with an open thread
 * that is not working lists under Needs you: it waits on the user, has an
 * unread result, or is a thread still open that has not been archived. Places
 * that wait on the user lead, then newest activity. A place whose open threads
 * are all working lists under Running instead.
 */
export function liveCodebaseSections(codebases = [], currentId = null, selectedId = null, now = new Date()) {
  // The picker and keyboard traversal still group places. The bottom sections list
  // individual threads, including active runs in this place and in mixed folders.
  const runningThreads = [];
  const snoozed = [];
  const summaries = Object.fromEntries(codebases.map((place) => {
    const threads = codebaseThreads(place, now, selectedId, { includeSnoozed: true });
    const visible = threads.filter((thread) => {
      if (snoozeDeadline(thread.snoozedUntil) > +now) {
        snoozed.push({ place, thread });
        return false;
      }
      if (thread.working) runningThreads.push({ place, thread });
      return true;
    });
    return [place.id, summarizeThreads(visible)];
  }));
  runningThreads.sort((a, b) => b.thread.startedAt - a.thread.startedAt);
  // Keep each folder's runs together. A Map lists folders by their newest run,
  // so a new run still lands on the first row and brings its folder with it.
  const byFolder = new Map();
  for (const row of runningThreads) byFolder.set(row.place.id, [...(byFolder.get(row.place.id) || []), row]);
  runningThreads.splice(0, runningThreads.length, ...[...byFolder.values()].flat());
  snoozed.sort((a, b) => snoozeDeadline(a.thread.snoozedUntil) - snoozeDeadline(b.thread.snoozedUntil));
  const others = codebases.filter((codebase) => codebase.id !== currentId);
  const newestFirst = (left, right) => summaries[right.id].lastActivityAt - summaries[left.id].lastActivityAt;
  const waitingFirst = (left, right) => Number(summaries[right.id].waiting > 0) - Number(summaries[left.id].waiting > 0) || newestFirst(left, right);
  const needsYou = (codebase) => summaries[codebase.id].open > summaries[codebase.id].working;
  return {
    summaries,
    runningThreads,
    snoozed,
    waiting: others.filter(needsYou).sort(waitingFirst),
    running: others.filter((codebase) => !needsYou(codebase) && summaries[codebase.id].working > 0).sort(newestFirst),
    waitingCount: others.reduce((total, codebase) => total + summaries[codebase.id].waiting, 0),
    workingCount: others.reduce((total, codebase) => total + summaries[codebase.id].working, 0),
  };
}

/** The open thread count after a place's name: "(4)", "(99+)" past 99, and nothing for zero. */
export function openThreadCountLabel(count = 0) {
  const total = Math.max(0, Math.floor(Number(count) || 0));
  if (!total) return "";
  return `(${total > 99 ? "99+" : total})`;
}

/** The codebase picker lists the most recently opened codebase first. */
export function codebasesByRecentUse(codebases = []) {
  const lastUsed = (codebase) => codebase.lastOpenedAt || codebase.openedAt || 0;
  return codebases.slice().sort((left, right) => lastUsed(right) - lastUsed(left) || left.name.localeCompare(right.name));
}

/** Pinned codebase ids as saved in preferences: unique, non-empty strings, in pin order. */
export function normalizePinnedCodebaseIds(ids) {
  return [...new Set((Array.isArray(ids) ? ids : []).map((id) => String(id || "").trim()).filter(Boolean))];
}

/** Pin a codebase at the end of the pinned list, or unpin it. */
export function togglePinnedCodebase(ids = [], codebaseId = "") {
  const pinned = normalizePinnedCodebaseIds(ids);
  if (!codebaseId) return pinned;
  return pinned.includes(codebaseId) ? pinned.filter((id) => id !== codebaseId) : [...pinned, codebaseId];
}

/**
 * The picker's two groups: pinned codebases in the order they were pinned, then
 * the rest in the order given. Ids of removed codebases are ignored.
 */
export function splitPinnedCodebases(codebases = [], pinnedIds = []) {
  const byId = new Map(codebases.map((codebase) => [codebase.id, codebase]));
  const ids = normalizePinnedCodebaseIds(pinnedIds).filter((id) => byId.has(id));
  const pinnedSet = new Set(ids);
  return {
    pinned: ids.map((id) => byId.get(id)),
    rest: codebases.filter((codebase) => !pinnedSet.has(codebase.id)),
  };
}

/** With this many folders or fewer, and no groups, the picker is one plain list. */
export const SHORT_FOLDER_LIST = 9;
const RECENT_FOLDERS = 5;

/**
 * The picker's headed lists, in display order. A short list with no groups is
 * Pinned, then everything else in the order given (the Cmd+number order). Past
 * that it is Pinned, the five used last, then the user's groups, folded; with
 * no groups, one folded A to Z list of every folder. A folder can therefore
 * show under Recent and in its group. Search drops the headings and lists every
 * match, pinned first and then last used.
 */
export function folderPickerSections(codebases = [], { groups = [], assignments = {}, pinnedIds = [], query = "" } = {}) {
  const recent = codebasesByRecentUse(codebases);
  const { pinned, rest } = splitPinnedCodebases(codebases, pinnedIds);
  if (query.trim()) {
    const unpinned = codebasesByRecentUse(rest);
    return [{ id: "matches", title: "Matches", folders: filterCodebases([...pinned, ...unpinned], query) }];
  }
  const pins = pinned.length ? [{ id: "pinned", title: "Pinned", folders: pinned }] : [];
  if (!groups.length && codebases.length <= SHORT_FOLDER_LIST) {
    return [...pins, { id: "folders", title: pinned.length ? "All folders" : "Folders", folders: rest }];
  }
  const pinnedSet = new Set(pinned);
  const lately = recent.filter((codebase) => !pinnedSet.has(codebase)).slice(0, RECENT_FOLDERS);
  const top = [...pins, ...(lately.length ? [{ id: "recent", title: "Recent", folders: lately }] : [])];
  if (!groups.length) {
    return [...top, { id: "all", title: "All folders", fold: true, folders: codebases.slice().sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" })) }];
  }
  const ungrouped = recent.filter((codebase) => !groups.some((group) => group.id === assignments[codebase.id]));
  return [
    ...top,
    ...groups.map((group) => ({ id: `group-${group.id}`, title: group.name, fold: true, group, folders: recent.filter((codebase) => assignments[codebase.id] === group.id) })),
    ...(ungrouped.length ? [{ id: "ungrouped", title: "No group", fold: true, group: { id: "", name: "" }, folders: ungrouped }] : []),
  ];
}

/** Codebases whose name or folder matches what was typed into the picker. */
export function filterCodebases(codebases = [], query = "") {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return codebases;
  return codebases.filter((codebase) => codebase.name.toLowerCase().includes(needle) || String(codebase.workspace || "").toLowerCase().includes(needle));
}

/**
 * Whether any sidebar thread of these codebases would show the unread mark.
 * Drives the unread dot on the Code mode tab while Work is open.
 */
export function codebasesHaveUnread(codebases = [], selectedId = null) {
  return codebases.some((codebase) => isCodebase(codebase)
    && sidebarThreadList(codebase).some((thread) => threadHasUnread(codebase, thread, selectedId)));
}
