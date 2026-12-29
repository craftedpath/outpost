import { lastVisibleMessage } from "./messageTime.js";
import { parkedChatTitle } from "./chatArchive.js";

import { conversationHasUnread } from "./conversationUnread.js";
import { resolveThreadStatus } from "./threadStatus.js";

export function chatThreadStatus(thread) {
  return resolveThreadStatus(thread).label;
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

export function chatThreadTimestamp(thread) {
  const candidate = thread?.archivedSummary === true
    ? (thread.lastMessageAt || thread.archivedAt || null)
    : (lastVisibleMessage(thread?.messages || [])?.createdAt || thread?.archivedAt || null);
  if (!candidate) return null;
  const date = new Date(candidate);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatChatHistoryAge(value, now = new Date()) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const delta = Math.max(0, now.getTime() - date.getTime());
  if (delta < MINUTE) return "just now";
  if (delta < HOUR) return `${Math.floor(delta / MINUTE)}m`;
  if (delta < DAY) return `${Math.floor(delta / HOUR)}h`;
  if (delta < WEEK) return `${Math.floor(delta / DAY)}d`;
  if (delta < 8 * WEEK) return `${Math.floor(delta / WEEK)}w`;
  return date.toLocaleDateString(undefined, date.getFullYear() === now.getFullYear()
    ? { month: "short", day: "numeric" }
    : { month: "short", day: "numeric", year: "numeric" });
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function chatHistoryGroupId(date, now = new Date()) {
  if (!date) return "older";
  const today = startOfDay(now);
  const day = startOfDay(date);
  if (day >= today) return "today";
  if (day >= today - DAY) return "yesterday";
  if (day >= today - 6 * DAY) return "week";
  return "older";
}

const GROUP_LABELS = {
  pinned: "Pinned",
  unread: "Unread",
  today: "Today",
  yesterday: "Yesterday",
  week: "This week",
  older: "Older",
};

/** Whether a thread in the history menu carries the unread mark. The open thread never does. */
export function chatThreadUnread(thread) {
  return Boolean(thread?.id) && !thread.current && conversationHasUnread({ ...thread, status: thread.status || "idle" }, null);
}

/**
 * Unread parked threads lead the menu (after pinned) so the thread behind an
 * unread dot is findable without scrolling through older history.
 */
export function groupChatHistory(threads = [], now = new Date()) {
  const buckets = new Map();
  for (const thread of threads) {
    if (!thread?.id) continue;
    const date = chatThreadTimestamp(thread);
    const unread = chatThreadUnread(thread);
    const groupId = thread.pinned ? "pinned" : unread ? "unread" : thread.current && !date ? "today" : chatHistoryGroupId(date, now);
    const resolved = resolveThreadStatus(thread, { unread });
    const entry = {
      id: thread.id,
      title: parkedChatTitle(thread),
      current: Boolean(thread.current),
      pinned: Boolean(thread.pinned),
      age: thread.current && !date ? "just now" : formatChatHistoryAge(date, now),
      timestamp: date ? date.getTime() : 0,
      working: resolved.working,
      unread,
      statusLabel: resolved.status === "unread" ? "" : resolved.label,
      cloud: thread.worktree?.cloud === true,
      liveBrowser: Boolean(thread.liveBrowser),
      liveTerminal: Boolean(thread.liveTerminal),
    };
    if (!buckets.has(groupId)) buckets.set(groupId, []);
    buckets.get(groupId).push(entry);
  }
  return ["pinned", "unread", "today", "yesterday", "week", "older"]
    .filter((groupId) => buckets.has(groupId))
    .map((groupId) => ({
      id: groupId,
      label: GROUP_LABELS[groupId],
      items: buckets.get(groupId).sort((left, right) => Number(right.current) - Number(left.current) || right.timestamp - left.timestamp),
    }));
}

export function currentChatTitle(conversation, fallback = "New chat") {
  const title = String(conversation?.chatTitle || "").trim();
  if (title) return title;
  const last = lastVisibleMessage(conversation?.messages || []);
  return last ? parkedChatTitle(conversation) : fallback;
}

export function archivedChatHistory(archives = [], now = new Date()) {
  return (Array.isArray(archives) ? archives : [])
    .filter((archive) => archive?.id)
    .map((archive) => {
      const date = chatThreadTimestamp(archive);
      return {
        id: archive.id,
        title: parkedChatTitle(archive),
        age: formatChatHistoryAge(archive.archivedAt || date, now),
        timestamp: archive.archivedAt ? new Date(archive.archivedAt).getTime() || 0 : (date ? date.getTime() : 0),
        unread: chatThreadUnread(archive),
        cloud: archive.worktree?.cloud === true,
        liveBrowser: Boolean(archive.liveBrowser),
        liveTerminal: Boolean(archive.liveTerminal),
      };
    })
    .sort((left, right) => right.timestamp - left.timestamp);
}
