import { isPrivateHandoffReply } from "./activityStack.js";

export function lastVisibleMessage(messages = []) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.author === "system" || isPrivateHandoffReply(message, messages)) continue;
    return message;
  }
  return null;
}

export function stampNewMessages(previous = [], next = [], now = new Date()) {
  if (!Array.isArray(next) || next === previous) return next;
  const known = new Set((previous || []).map((message) => message?.id).filter(Boolean));
  const createdAt = now.toISOString();
  let changed = false;
  const stamped = next.map((message) => {
    if (!message || message.createdAt || known.has(message.id)) return message;
    changed = true;
    return { ...message, createdAt };
  });
  return changed ? stamped : next;
}

let clock = { offset: null, format: null };

/** Every row and reply shows a time, and building a formatter for each one is slow. The Mac's time zone can change while Outpost runs. */
function clockTime(date) {
  const offset = new Date().getTimezoneOffset();
  if (clock.offset !== offset) clock = { offset, format: new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }) };
  return clock.format.format(date);
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function formatSidebarTimestamp(value, now = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const dayMs = 24 * 60 * 60 * 1000;
  const deltaDays = Math.round((startOfDay(now) - startOfDay(date)) / dayMs);
  if (deltaDays === 0) {
    return clockTime(date);
  }
  if (deltaDays === 1) return "Yesterday";
  if (deltaDays > 1 && deltaDays < 7) {
    return date.toLocaleDateString(undefined, { weekday: "short" });
  }
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function formatCanvasTimestamp(value, now = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const time = clockTime(date);
  if (startOfDay(now).getTime() === startOfDay(date).getTime()) return time;
  const day = date.toLocaleDateString(undefined, date.getFullYear() === now.getFullYear()
    ? { month: "short", day: "numeric" }
    : { month: "short", day: "numeric", year: "numeric" });
  return `${day}, ${time}`;
}

export function formatActivityTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return clockTime(date);
}

export function activityHeadingTimestamp(message) {
  if (message?.createdAt) return formatActivityTimestamp(message.createdAt);
  const time = String(message?.time || "").trim();
  if (time && !/^now$/i.test(time)) return time;
  return "";
}

export function sidebarLastMessageTime(conversation, now = new Date()) {
  const last = lastVisibleMessage(conversation?.messages);
  return last?.createdAt ? formatSidebarTimestamp(last.createdAt, now) : "";
}
