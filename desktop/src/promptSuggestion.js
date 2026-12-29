/**
 * Suggested replies: after a run, Outpost predicts the user's next message and
 * shows it as ghost text in the empty composer, where Tab accepts it. Claude
 * Code threads use Claude Code's own `prompt_suggestion`. Every other thread
 * sends one small side request: the user's last message and the end of the
 * reply, to the account's cheapest model. It costs a fraction of a cent.
 */
export const PROMPT_SUGGESTION_MODES = [
  { value: "on", label: "On", description: "A cheap model guesses your next message after each reply" },
  { value: "off", label: "Off", description: "No suggested replies" },
];
export const DEFAULT_PROMPT_SUGGESTION_MODE = "on";
export const PROMPT_SUGGESTION_MAX_LENGTH = 200;
/** Suggestions are one short line; the cap leaves room for minimal reasoning on models that always think. */
export const PROMPT_SUGGESTION_MAX_TOKENS = 256;
/** How much of the conversation the side request carries. Small on purpose: this is what keeps it cheap. */
export const PROMPT_SUGGESTION_USER_CHARS = 1_500;
export const PROMPT_SUGGESTION_REPLY_CHARS = 3_000;

export const PROMPT_SUGGESTION_INSTRUCTION = [
  "You predict the next message a user will send to their AI assistant.",
  "You see the user's last message and the end of the assistant's reply.",
  "Write the most likely next message the way the user writes: a short, concrete next step or follow-up under 15 words, such as \"Run the tests\" or \"Yes, go ahead\".",
  "Reply with only JSON: {\"suggestion\": \"...\"}, or {\"suggestion\": null} when no next message is clear.",
].join(" ");

/** The side request's text: the user's last message, and the end of the reply, where the next step is asked for. */
export function promptSuggestionPrompt({ prompt = "", reply = "" } = {}) {
  const user = String(prompt || "").trim().slice(0, PROMPT_SUGGESTION_USER_CHARS);
  const answer = String(reply || "").trim();
  if (!user || !answer) return "";
  const tail = answer.length > PROMPT_SUGGESTION_REPLY_CHARS ? `…${answer.slice(-PROMPT_SUGGESTION_REPLY_CHARS)}` : answer;
  return `User:\n${user}\n\nAssistant:\n${tail}`;
}

/** Off stays off; every older choice ("Claude Code only", "All models") is now On, since suggestions are cheap everywhere. */
export function normalizePromptSuggestionMode(value) {
  return value === "off" ? "off" : DEFAULT_PROMPT_SUGGESTION_MODE;
}

/** Whether a run should produce a suggestion under `mode`. */
export function promptSuggestionsEnabledFor(mode) {
  return normalizePromptSuggestionMode(mode) !== "off";
}

/** One line of plain text, or "" when nothing usable is left. */
export function sanitizePromptSuggestion(value) {
  const text = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .trim();
  if (!text || text.length > PROMPT_SUGGESTION_MAX_LENGTH) return "";
  return text;
}

/** Reads `{"suggestion": ...}` from a model reply, tolerating code fences and surrounding prose. */
export function parsePromptSuggestion(reply) {
  const match = String(reply ?? "").match(/\{[\s\S]*\}/);
  if (!match) return "";
  try {
    const parsed = JSON.parse(match[0]);
    return typeof parsed?.suggestion === "string" ? sanitizePromptSuggestion(parsed.suggestion) : "";
  } catch {
    return "";
  }
}

/**
 * The suggestion to show in the composer, or "". It only shows while the
 * conversation still ends on the reply it was predicted from, nothing is
 * running, and the user has not started typing.
 */
export function visiblePromptSuggestion({ suggestion, conversation, draft = "", mode = DEFAULT_PROMPT_SUGGESTION_MODE, blocked = false } = {}) {
  if (!suggestion?.text || normalizePromptSuggestionMode(mode) === "off" || blocked) return "";
  if (!conversation || conversation.id !== suggestion.conversationId) return "";
  if (conversation.status === "working" || conversation.runId) return "";
  if (String(draft || "").length) return "";
  const last = conversation.messages?.at(-1);
  if (last?.author !== "bot" || !last.runId || last.runId !== suggestion.runId) return "";
  return suggestion.text;
}
