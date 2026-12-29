import { previewPlainText } from "./previewText.js";
import { workFinalText } from "./workTranscript.js";

export const THREAD_RAIL_TITLE_LIMIT = 90;
export const THREAD_RAIL_EXCERPT_LIMIT = 160;

const messageTextCache = new WeakMap();

export function railMessageText(message) {
  if (!message) return "";
  if (messageTextCache.has(message)) return messageTextCache.get(message);
  const text = uncachedRailMessageText(message);
  messageTextCache.set(message, text);
  return text;
}

function uncachedRailMessageText(message) {
  if (message.work) {
    const finalText = String(workFinalText(message) || "").trim();
    if (finalText) return previewPlainText(finalText);
    const items = Array.isArray(message.work.items) ? message.work.items : [];
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const text = String(items[index]?.text || "").trim();
      if (items[index]?.type === "message" && text) return previewPlainText(text);
    }
  }
  return previewPlainText(message.text || message.title || "");
}

export function truncateRailText(value = "", limit = 90) {
  const text = String(value || "").trim().replace(/\s+/g, " ");
  if (!text || text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

function pushExchange(list, entry) {
  if (!entry || !entry.title) return null;
  const exchange = { excerpt: "", responseIds: [], ...entry };
  list.push(exchange);
  return exchange;
}

export function threadRailExchanges(messages = []) {
  const exchanges = [];
  let current = null;
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message?.id) continue;
    const text = railMessageText(message);
    if (message.author === "user") {
      if (!text) continue;
      current = pushExchange(exchanges, {
        id: message.id,
        targetId: message.id,
        userId: message.id,
        title: truncateRailText(text, THREAD_RAIL_TITLE_LIMIT),
      });
      continue;
    }
    if (!text) continue;
    if (current) {
      if (!current.excerpt) {
        current.excerpt = truncateRailText(text, THREAD_RAIL_EXCERPT_LIMIT);
        current.responseIds.push(message.id);
      }
      continue;
    }
    current = pushExchange(exchanges, {
      id: message.id,
      targetId: message.id,
      title: truncateRailText(text, THREAD_RAIL_TITLE_LIMIT),
      excerpt: "",
    });
  }
  return exchanges;
}

export function railIndexForScroll({ scrollTop = 0, scrollHeight = 0, clientHeight = 0, count = 0 } = {}) {
  if (!count) return -1;
  if (count === 1) return 0;
  if (scrollHeight <= clientHeight) return count - 1;
  const fraction = Math.min(1, Math.max(0, scrollTop / (scrollHeight - clientHeight)));
  return Math.min(count - 1, Math.max(0, Math.round(fraction * (count - 1))));
}
