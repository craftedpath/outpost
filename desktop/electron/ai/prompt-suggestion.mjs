import {
  PROMPT_SUGGESTION_INSTRUCTION,
  PROMPT_SUGGESTION_MAX_TOKENS,
  parsePromptSuggestion,
  promptSuggestionPrompt,
} from "../../src/promptSuggestion.js";
import { chatTitleRuntimes } from "../../src/chatTitle.js";

/** Accounts that cannot answer a plain side request: Claude Code keeps its plan for the user's own work, Antigravity has no text API. */
const NO_SIDE_REQUESTS = new Set(["claude-code", "google-antigravity", "grok-build"]);

/**
 * Where a suggestion is asked: the run's own account's cheap title model.
 * Never the run's own model, which can be a frontier model; a provider
 * without a cheap model gets no suggestion.
 */
export function promptSuggestionRuntimes({ providerId = "" } = {}) {
  return chatTitleRuntimes({ providerId, cheapOnly: true }).filter((runtime) => !NO_SIDE_REQUESTS.has(runtime.providerId));
}

/**
 * Predicts the user's next message with one small request: their last message
 * and the end of the reply, about 1,500 tokens, no tools and minimal
 * reasoning. Tries each runtime in turn until one answers; a clear "no
 * suggestion" answer counts and stops there.
 */
export async function predictNextPrompt({ prompt, reply, runtimes = [], complete, signal } = {}) {
  const text = promptSuggestionPrompt({ prompt, reply });
  if (!text || typeof complete !== "function") return "";
  let failure = null;
  for (const runtime of runtimes) {
    signal?.throwIfAborted();
    try {
      const answer = await complete({
        providerId: runtime.providerId,
        model: runtime.model,
        instructions: PROMPT_SUGGESTION_INSTRUCTION,
        prompt: text,
        reasoning: "minimal",
        maxTokens: PROMPT_SUGGESTION_MAX_TOKENS,
        signal,
      });
      return parsePromptSuggestion(answer);
    } catch (error) {
      if (signal?.aborted) throw error;
      failure = error;
    }
  }
  if (failure) throw failure;
  return "";
}
