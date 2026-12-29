import { placeChats } from "./imageLibrary.js";

export function logThread(bots, entry) {
  const bot = bots.find((item) => item.id === entry.conversationId);
  if (!bot) return null;
  for (const { chat, state, chatId } of placeChats(bot)) {
    const messages = chat.messages || [];
    const match = messages.findLast((message) => message.runId === entry.runId);
    if (match || (messages.length && entry.id === bot.id + ":" + messages[0].id)) {
      return { botId: bot.id, chatId, state, messageId: (match || messages.at(-1)).id };
    }
  }
  return null;
}

export function logDays({ entries, schedules, icons, seenAt }, onlyWaiting, today = new Date()) {
  const days = new Map();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  function dayFor(at) {
    const date = new Date(at);
    const id = date.toDateString();
    const label = id === today.toDateString() ? "Today" : id === yesterday.toDateString() ? "Yesterday"
      : date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric", ...(date.getFullYear() !== today.getFullYear() && { year: "numeric" }) });
    if (!days.has(id)) days.set(id, { id, label, at, fresh: at > seenAt, posts: new Map(), schedules: [] });
    return days.get(id);
  }
  for (const entry of entries) {
    if (onlyWaiting && !entry.ask) continue;
    const day = dayFor(entry.at);
    const place = entry.place;
    if (!day.posts.has(place.id)) day.posts.set(place.id, { ...place, icon: icons[place.folder], entries: [] });
    day.posts.get(place.id).entries.push({ ...entry, time: new Date(entry.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) });
  }
  if (!onlyWaiting) for (const run of schedules) dayFor(run.at).schedules.push(run);
  return [...days.values()].sort((a,b) => b.at.localeCompare(a.at));
}
