/**
 * Pure helpers for the side panel's Chat history menu, after Envoy's chat beside
 * a page: one place's open chats, pinned first and then by day, closed chats
 * under Closed, and whether the open chat can be marked done.
 */

/** A thread's state for ThreadStatusMark: working, approval, input, finished (unread result) or "". */
export function panelRowState(thread) {
  if (!thread) return "";
  if (thread.status === "working") return "working";
  if (thread.status === "approval" || thread.status === "input") return thread.status;
  if (thread.unread) return "finished";
  return "";
}

const DAY = 24 * 60 * 60 * 1000;
const byNewest = (left, right) => (right.updatedAt || 0) - (left.updatedAt || 0);

function startOfDay(time) {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function dayGroup(updatedAt, now) {
  if (!updatedAt) return "older";
  const today = startOfDay(now);
  const day = startOfDay(updatedAt);
  if (day >= today) return "today";
  if (day >= today - DAY) return "yesterday";
  if (day >= today - 6 * DAY) return "week";
  return "older";
}

const GROUPS = [
  ["pinned", "Pinned"],
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["week", "This week"],
  ["older", "Older"],
];

/** A place's open chats for Chat history: Pinned in the desktop's order, then newest first by day. */
export function historyGroups(place, now = Date.now()) {
  const buckets = new Map(GROUPS.map(([id]) => [id, []]));
  for (const thread of place?.threads || []) {
    buckets.get(thread.pinned ? "pinned" : dayGroup(thread.updatedAt, now)).push(thread);
  }
  return GROUPS
    .map(([id, label]) => ({ id, label, threads: id === "pinned" ? buckets.get(id) : buckets.get(id).sort(byNewest) }))
    .filter((group) => group.threads.length);
}

/** The open chat to show after `key` is marked done: the next one in Chat history, else the one above. */
export function chatAfterDone(place, key) {
  const order = historyGroups(place).flatMap((group) => group.threads);
  const index = order.findIndex((thread) => thread.key === key);
  if (index < 0) return null;
  return order[index + 1]?.key || order[index - 1]?.key || null;
}

/** Whether the open chat can be marked done: it has a finished turn and nothing running or waiting. */
export function canMarkDone(thread) {
  if (!thread || thread.running) return false;
  if (thread.status === "working" || thread.status === "approval" || thread.status === "input") return false;
  return (thread.messages || []).some((message) => message.kind === "assistant" || message.kind === "error");
}

/** The question or approval the chat waits on, docked above the field. */
export function pendingPrompt(thread) {
  return (thread?.messages || []).findLast((message) => message.kind === "prompt" && message.state === "pending") || null;
}

/** A short age for Closed rows: 5m, 3h, 2d, or a date. */
export function shortAge(time, now = Date.now()) {
  if (!time) return "";
  const delta = Math.max(0, now - time);
  if (delta < 60 * 60 * 1000) return `${Math.max(1, Math.floor(delta / 60000))}m`;
  if (delta < DAY) return `${Math.floor(delta / 3600000)}h`;
  if (delta < 7 * DAY) return `${Math.floor(delta / DAY)}d`;
  return new Date(time).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
