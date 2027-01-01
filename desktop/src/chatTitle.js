import { previewPlainText } from "./previewText.js";
import { migrateProviderId } from "../electron/ai/pi-providers.mjs";

/**
 * The cheapest fast model each Pi provider offers for naming a thread. A
 * provider without an entry names with the thread's own model.
 */
export const CHAT_TITLE_MODELS = {
  anthropic: "claude-haiku-5-5",
  openai: "gpt-5.4-nano",
  "openai-codex": "gpt-5.6-luna",
  google: "gemini-3.5-flash-lite",
  fireworks: "accounts/fireworks/models/deepseek-v4-flash-0731",
  openrouter: "google/gemini-3.5-flash-lite",
};
export const CHAT_TITLE_MAX_LENGTH = 48;
/** Titles are a few words; the cap leaves room for minimal reasoning on models that always think. */
export const CHAT_TITLE_MAX_TOKENS = 256;

const TITLE_STYLE = [
  "Write a short sidebar label the user would recognize later. Lead with the specific subject in their own words.",
  "Prefer a noun phrase. Drop routine verbs like research, build or review. Keep the detail that distinguishes this thread.",
  "For a named series use Category: Name. Otherwise use a plain phrase.",
  `Aim for 2 to 4 words, at most ${CHAT_TITLE_MAX_LENGTH} characters. Use sentence case and preserve product names, acronyms and version numbers.`,
  "Name what the user asked for, not how it went. No quotes, emoji or ending punctuation.",
  "Examples (request -> title):",
  "Run the benchmark on Odyssey 2 again -> Benchmark: Odyssey 2",
  "Benchmark Online-Mind2Web with the same settings -> Benchmark: Online-Mind2Web",
  "Show me a few different designs for the Vault card -> Vault card design variations",
  "Look into advertising on X.com -> X.com Ads",
  "What would it take to build an iOS app for Atlas? -> Atlas iOS app",
].join("\n");

export const CHAT_TITLE_INSTRUCTIONS = [
  "Name this Outpost conversation from the user's requests.",
  TITLE_STYLE,
  "Return only the title.",
].join("\n");

/** The answer a retitle returns when the current title still fits. */
export const CHAT_TITLE_KEEP = "KEEP";

export const CHAT_RETITLE_INSTRUCTIONS = [
  "An Outpost conversation has a title and the user's requests so far.",
  `Decide from the last request, even if it is short. Use earlier requests only for context. If this is a follow-up on the same subject, return exactly ${CHAT_TITLE_KEEP}.`,
  "If the conversation has moved to a different task, return a new title for what it is about now.",
  TITLE_STYLE,
  `Return only the title or ${CHAT_TITLE_KEEP}.`,
].join("\n");

// Keep short subjects such as "Stripe billing". Skip only standalone replies.
const FOLLOW_UP = /^(?:(?:yes|yeah|yep|sure|ok|okay|please)[,\s]+)?(?:yes|yeah|yep|no|nope|sure|ok|okay|please|sounds good|looks good|got it|done|continue|keep going|go ahead|do (?:it|that)|go ahead and do (?:it|that)|make it (?:shorter|longer|darker|lighter))[.!?,\s]*$/i;
const RETITLE_CONTEXT = 3;

const TITLE_LEAD_IN = /^(?:(?:hey|hi|hello|ok|okay|so|well|um|please|pls)[,.\s]+)*(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?(?:(?:i\s+(?:need|want|would\s+like)|let'?s)\s+(?:you\s+)?(?:to\s+)?)?(?:help(?:\s+me)?\s+(?:(?:to|with)\s+)?)?(?:(?:look\s+up|look\s+into|find|research|write|draft|create|make|build|summarize|explain|review|analyze|list|check|compare|prepare|get|tell\s+me|give\s+me)\s+)?/i;
const TITLE_SITUATION = /^i(?:'ve|\s+have)\s+(?:got\s+)?(?:this|a|an)\s+(?:\w+\s+){0,2}?(?:thing|issue|problem|bug|error)\s+(?:where|when|with)\s+/i;
const TITLE_TRAILING_ASK = /,?\s*(?:any\s+ideas?|thoughts|help|please|pls)\s*$/i;
// Only "about" and "regarding" introduce a topic. "on desktop app" or "for the
// client" name where the work happens, so they are not taken as the title.
const TITLE_ABOUT = /\b(?:about|regarding)\s+(.{8,80})$/i;
const TITLE_GREETING = /^(?:(?:hey|hi|hello|yo|hiya|howdy|good\s+(?:morning|afternoon|evening)|thanks|thank\s+you|ok|okay|cool|great|test|testing)(?:\s+(?:there|outpost|orbit|again|so\s+much))?[\s!.,?]*)+$/i;
const TITLE_DANGLING = /\s+(?:and|or|but|to|for|per|in|on|at|with|of|from|by|the|a|an|so|that|which|when|where)$/i;
const TITLE_BREAK = /\s(?:in|for|with|on|to|that|and|when|where|which|because|so|but)\s/gi;

/**
 * Models to try for a thread's title, cheapest first: the provider's title
 * model, then the thread's own model ("" means the provider's default).
 * `cheapOnly` keeps only the title model, for retitles.
 */
export function chatTitleRuntimes({ providerId = "", model = "", cheapOnly = false } = {}) {
  const id = migrateProviderId(providerId);
  if (!id) return [];
  const titleModel = CHAT_TITLE_MODELS[id];
  const runtimes = titleModel ? [{ providerId: id, model: titleModel }] : [];
  // A retitle is optional, so it never pays for the thread's own model.
  if (cheapOnly) return runtimes;
  if (String(model || "") !== titleModel) runtimes.push({ providerId: id, model: String(model || "") });
  return runtimes;
}

/**
 * The provider to name a thread with: the requested one when it is connected
 * (Claude Code always counts), otherwise the first connected provider. A
 * disconnected default must not silently drop the title.
 */
export function connectedTitleProviderId(providerId = "", savedProviderIds = []) {
  const id = migrateProviderId(providerId);
  const saved = (savedProviderIds || []).map(migrateProviderId).filter(id => id && id !== "grok-build");
  if (id && (id === "claude-code" || saved.includes(id))) return id;
  return saved.find((candidate) => candidate !== "claude-code") || (saved.includes("claude-code") ? "claude-code" : "");
}

/**
 * Shorten a fallback title at a phrase boundary instead of mid-phrase, so
 * "Fix the login redirect bug in the auth controller" keeps its subject.
 */
function clipAtPhrase(text) {
  if (text.length <= CHAT_TITLE_MAX_LENGTH) return text;
  let cut = -1;
  for (const match of text.matchAll(TITLE_BREAK)) {
    if (match.index > CHAT_TITLE_MAX_LENGTH) break;
    if (match.index >= 16) cut = match.index;
  }
  return cut > 0 ? text.slice(0, cut) : text;
}

export function sanitizeChatTitle(value = "") {
  const cleaned = String(value || "")
    .replace(/```[\s\S]*?```/g, " ")
    .split(/\r?\n/)[0]
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/\s+/g, " ")
    .replace(/[.?!,:;]+$/g, "")
    .trim();
  if (!cleaned) return "";
  if (cleaned.length <= CHAT_TITLE_MAX_LENGTH) return cleaned;
  const clipped = cleaned.slice(0, CHAT_TITLE_MAX_LENGTH + 1);
  const atWord = clipped.lastIndexOf(" ");
  return withoutDanglingWord((atWord >= 18 ? clipped.slice(0, atWord) : cleaned.slice(0, CHAT_TITLE_MAX_LENGTH)).trim());
}

/** A clipped title must not end on "and", "to" or "per", which reads as cut off. */
function withoutDanglingWord(title) {
  let trimmed = title.replace(/[:;,\-–]+$/g, "").trim();
  while (TITLE_DANGLING.test(trimmed) && trimmed.split(" ").length > 2) {
    trimmed = trimmed.replace(TITLE_DANGLING, "").replace(/[:;,\-–]+$/g, "").trim();
  }
  return trimmed;
}

/** A request that names a topic. Greetings and thanks wait for the next message. */
function isTitleRequest(message) {
  if (message?.author === "routine") return Boolean(String(message?.text || "").trim() || message?.routine?.name);
  if (message?.author !== "user") return false;
  const plain = previewPlainText(String(message?.text || "")).replace(/@[\w.-]+/g, " ").trim();
  return Boolean(plain) && !TITLE_GREETING.test(plain) && !FOLLOW_UP.test(plain);
}

function titleRequests(messages = []) {
  return (messages || []).filter(isTitleRequest);
}

/** How many topic requests a thread had when its title was last chosen or confirmed. */
export function chatTitleRequestCount(conversation = {}) {
  return titleRequests(conversation.messages).length;
}

function titleSourceMessage(messages = []) {
  return titleRequests(messages)[0];
}

export function fallbackChatTitle(messages = []) {
  const source = titleSourceMessage(messages);
  if (!source) return "";
  if (source.author === "routine") {
    return sanitizeChatTitle(source.routine?.name || String(source.text || "").replace(/^Ran\s+/i, ""));
  }
  const plain = previewPlainText(source.text)
    .replace(/@[\w.-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return "";
  const clause = plain.split(/[.?!;](?=\s|$)|\n/)[0].replace(TITLE_TRAILING_ASK, "").trim();
  const stripped = clause.replace(TITLE_LEAD_IN, "").replace(TITLE_SITUATION, "").trim() || clause;
  const topical = stripped.match(TITLE_ABOUT)?.[1]?.trim();
  const candidate = (topical && topical.length < stripped.length ? topical : stripped).replace(/^(?:the|a|an)\s+/i, "");
  const title = withoutDanglingWord(sanitizeChatTitle(clipAtPhrase(candidate)));
  return title ? title[0].toUpperCase() + title.slice(1) : "";
}

function requestLine(message, limit = 280) {
  const speaker = message.author === "routine" ? "Routine" : "User";
  const text = message.author === "routine" && !String(message.text || "").trim() ? message.routine?.name : message.text;
  return `${speaker}: ${previewPlainText(String(text || "")).replace(/\s+/g, " ").trim().slice(0, limit)}`;
}

/**
 * The first title reads only the user's opening requests. Agent replies are
 * left out: they describe how the work went ("Done, sorted all 92"), and a
 * title names what was asked.
 */
export function chatTitlePrompt(messages = []) {
  return titleRequests(messages).slice(0, 2).map((message) => requestLine(message)).join("\n");
}

/**
 * A retitle sees the current title, the opening request for context, and the
 * latest requests, which decide whether the thread moved on.
 */
export function chatRetitlePrompt(messages = [], currentTitle = "") {
  const requests = titleRequests(messages);
  const title = sanitizeChatTitle(currentTitle);
  if (!title || requests.length < 2) return "";
  const latest = requests.slice(-RETITLE_CONTEXT);
  const earlier = requests.slice(0, -latest.length);
  return [
    `Current title: ${title}`,
    ...(earlier.length ? ["First request:", requestLine(earlier[0], 160)] : []),
    "Latest requests:",
    ...latest.map((message) => requestLine(message, 200)),
  ].join("\n");
}

export function namedChatFields(conversation = {}) {
  const source = conversation.chatTitleSource;
  const existing = sanitizeChatTitle(conversation.chatTitle);
  if (existing && (source === "user" || source === "manual")) return { chatTitle: existing, chatTitleSource: source };
  if (source === "model" && existing) return { chatTitle: existing, chatTitleSource: "model", chatTitleTurns: Number(conversation.chatTitleTurns) || 1 };
  if (existing) return { chatTitle: existing, chatTitleSource: "auto" };
  const fallback = fallbackChatTitle(conversation.messages);
  return fallback
    ? { chatTitle: fallback, chatTitleSource: "auto" }
    : { chatTitle: "", chatTitleSource: "" };
}

export function conversationNeedsModelTitle(conversation = {}) {
  if (["user", "manual", "model"].includes(conversation.chatTitleSource)) return false;
  return Boolean(titleSourceMessage(conversation.messages));
}

/** Check each new subject once, including the first request after a KEEP. */
export function conversationNeedsRetitle(conversation = {}) {
  if (conversation.chatTitleSource !== "model" || !sanitizeChatTitle(conversation.chatTitle)) return false;
  const latest = conversation.messages?.findLast((message) => message?.author === "user" || message?.author === "routine");
  if (!isTitleRequest(latest)) return false;
  return chatTitleRequestCount(conversation) > (Number(conversation.chatTitleTurns) || 1);
}

export function withFallbackChatTitle(conversation = {}, messages = conversation.messages) {
  if (["user", "manual", "model"].includes(conversation.chatTitleSource)) return conversation;
  if (sanitizeChatTitle(conversation.chatTitle)) return conversation;
  const chatTitle = fallbackChatTitle(messages);
  return chatTitle ? { ...conversation, chatTitle, chatTitleSource: "auto" } : conversation;
}
