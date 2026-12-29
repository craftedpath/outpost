import { codebaseThreads } from "./codebases.js";

/**
 * Folders in keyboard order: the Agent first, then pinned folders in pin order,
 * then the rest in the order they were first opened. The order never follows
 * recent use, so Cmd+1 to 9 always land on the same folder.
 *
 * @param {Array<{id: string, name?: string, openedAt?: number}>} places
 * @param {{ agentId?: string|null, pinnedIds?: string[] }} options
 */
export function placeShortcutOrder(places = [], { agentId = null, pinnedIds = [] } = {}) {
  const list = places.filter(Boolean);
  const agent = list.find((place) => place.id === agentId) || null;
  const folders = list.filter((place) => place !== agent);
  const byId = new Map(folders.map((place) => [place.id, place]));
  const pinned = [...new Set(pinnedIds || [])].map((id) => byId.get(id)).filter(Boolean);
  const pinnedSet = new Set(pinned);
  const rest = folders
    .filter((place) => !pinnedSet.has(place))
    .sort((left, right) => (left.openedAt || 0) - (right.openedAt || 0) || String(left.name || "").localeCompare(String(right.name || "")));
  return [...(agent ? [agent] : []), ...pinned, ...rest];
}

/**
 * Walk the current place, then Needs you and Running, including folded sections.
 * Always step through the current sidebar rows first. Keep only the folder
 * order stable, since opening a folder moves it out of the other sections.
 */
export function stepSidebarThread(place, sections, { selectedId, readExemptId = selectedId, heldUnreadPlaceId } = {}, delta = 1, last = null) {
  if (!place) return null;
  const now = new Date();
  const open = place.id === selectedId;
  const threads = codebaseThreads(place, now, readExemptId, { holdOpenUnread: open && heldUnreadPlaceId === place.id });
  const index = open ? threads.findIndex((thread) => thread.current) : -1;
  const folders = new Map([place, ...sections.waiting, ...sections.running].map((folder) => [folder.id, folder]));
  const resume = last?.placeId === place.id && last.order.length === folders.size && last.order.every((id) => folders.has(id));
  const order = resume ? last.order : [...folders.keys()];
  const adjacent = threads[index + delta];
  if (adjacent) return { placeId: place.id, thread: adjacent, order };

  const position = order.indexOf(place.id);
  for (let step = 1; step <= order.length; step++) {
    const placeId = order[(position + step * delta + order.length) % order.length];
    const rows = placeId === place.id ? threads : codebaseThreads(folders.get(placeId), now, readExemptId);
    const thread = delta > 0 ? rows[0] : rows.at(-1);
    if (thread && thread !== threads[index]) return { placeId, thread, order };
  }
  return null;
}

/** Cmd+1 to 8 open that folder; Cmd+9 opens the last one, as browser tabs do. */
export function placeAtShortcut(order = [], digit = 1) {
  const number = Number(digit);
  if (!Number.isInteger(number) || number < 1 || number > 9) return null;
  if (number === 9) return order[order.length - 1] || null;
  return order[number - 1] || null;
}

/** The keyboard label for a folder's place in the order: ⌘1 to ⌘8, ⌘9 for the last. */
export function placeShortcutLabel(order = [], placeId) {
  const index = order.findIndex((place) => place.id === placeId);
  if (index < 0) return "";
  if (index === order.length - 1 && index >= 8) return "⌘9";
  return index < 8 ? `⌘${index + 1}` : "";
}

/**
 * The thread a folder opens to when you switch to it: the one with the newest
 * activity. A tie goes to the thread already open. Null when the folder has none.
 */
export function mostRecentThread(threads = []) {
  return threads.reduce((best, thread) => {
    if (!best) return thread;
    if (thread.timestamp > best.timestamp) return thread;
    if (thread.timestamp === best.timestamp && thread.current && !best.current) return thread;
    return best;
  }, null);
}

const NEEDS_YOU_RANK = { approval: 0, input: 1, failed: 2, unread: 3 };

/**
 * Every thread that needs the user, in every folder: waiting for approval, then
 * waiting for input, then unread failures, then unread replies, oldest first
 * within each. Running threads are left out; they do not need the user yet.
 *
 * @returns {Array<{ placeId: string, thread: object, reason: "approval"|"input"|"failed"|"unread" }>}
 */
export function needsYouQueue(places = [], { selectedId = null, now = new Date() } = {}) {
  return places.filter(Boolean)
    .flatMap((place) => codebaseThreads(place, now, selectedId).map((thread) => (
      thread.needsYouReason ? { placeId: place.id, thread, reason: thread.needsYouReason } : null
    )))
    .filter(Boolean)
    .sort((left, right) => NEEDS_YOU_RANK[left.reason] - NEEDS_YOU_RANK[right.reason] || left.thread.timestamp - right.thread.timestamp);
}

/** Queue order: approvals, then questions, then failures, then unread, oldest first within each. */
function compareNeedsYou(left, right) {
  return NEEDS_YOU_RANK[left.reason] - NEEDS_YOU_RANK[right.reason] || (left.timestamp || 0) - (right.timestamp || 0);
}

/**
 * The queue entry `delta` steps from the open thread, wrapping. When the open
 * thread has left the queue (it was just read), `anchor` ({ reason, timestamp }
 * of the last stop) keeps the place, so forward goes to the next entry after it.
 * With no anchor, forward starts at the most urgent entry and back at the least.
 * Null when nothing else needs the user.
 */
export function stepNeedsYou(queue = [], { placeId = null, threadId = null } = {}, delta = 1, anchor = null) {
  const isOpen = (entry) => entry.placeId === placeId && entry.thread.id === threadId;
  const index = queue.findIndex(isOpen);
  if (index >= 0) {
    if (queue.length < 2) return null;
    return queue[(index + delta + queue.length) % queue.length];
  }
  if (!queue.length) return null;
  if (anchor) {
    const keyOf = (entry) => ({ reason: entry.reason, timestamp: entry.thread.timestamp });
    if (delta > 0) return queue.find((entry) => compareNeedsYou(keyOf(entry), anchor) > 0) || queue[0];
    return [...queue].reverse().find((entry) => compareNeedsYou(keyOf(entry), anchor) < 0) || queue[queue.length - 1];
  }
  return delta > 0 ? queue[0] : queue[queue.length - 1];
}
