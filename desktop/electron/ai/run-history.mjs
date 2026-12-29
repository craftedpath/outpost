import { botReplyMarkdown } from "../../src/botReplyCopy.js";
import { transcriptContext } from "../code/code-mode.mjs";

/**
 * A run that resumes its own session sends only the new prompt. Anything else
 * seeds the visible transcript, so a thread keeps its context when it starts a
 * fresh session or moves between agent runtimes.
 */
export function promptWithHistory(request, resuming) {
  const prompt = String(request.prompt || "");
  if (resuming) return prompt;
  const history = request.branchOrigin || request.rewind
    ? transcriptContext((request.messages || []).map((message) => message.author === "bot" ? { ...message, text: botReplyMarkdown(message) } : message), { limit: request.messages?.length || 1 })
    : transcriptContext(request.messages);
  if (!history) return prompt;
  return [`Recent Outpost context:\n${history}`, `Current request:\n${prompt}`].filter(Boolean).join("\n\n");
}
