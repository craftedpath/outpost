import { workFinalText } from "./workTranscript.js";

const textCache = new WeakMap();

export function conversationSearchText(message) {
  if (textCache.has(message)) return textCache.get(message);
  const text = [message.text, message.title, message.work && workFinalText(message),
    ...(message.work?.items || []).flatMap((item) => [item.text, item.output, item.diff, item.error]),
  ].filter((value) => typeof value === "string").join("\n").toLocaleLowerCase();
  textCache.set(message, text);
  return text;
}

/** Search the complete history, including turns currently outside the DOM. */
export function findConversationMessages(messages, query) {
  const needle = query.trim().toLocaleLowerCase();
  return needle ? messages.filter((message) => conversationSearchText(message).includes(needle)).map((message) => message.id) : [];
}
