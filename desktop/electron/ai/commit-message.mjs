import {
  COMMIT_MESSAGE_INSTRUCTIONS,
  commitMessagePrompt,
  fallbackCommitMessage,
  resolveCommitMessageRuntime,
  sanitizeCommitMessage,
} from "../../src/commitMessage.js";

/**
 * Summarize a working-tree diff with the user's default model. Falls back to a
 * file-name subject when the provider is missing or the run fails.
 */
export async function generateCommitMessage({
  files = [],
  patch = "",
  providerId = "",
  model = "",
  complete,
} = {}) {
  const fallback = fallbackCommitMessage(files);
  const runtime = resolveCommitMessageRuntime({ providerId, model });
  const prompt = commitMessagePrompt({ files, patch });
  if (!runtime || !prompt) return { message: fallback, source: fallback ? "fallback" : "", providerId: runtime?.providerId || "", model: runtime?.model || "" };
  if (typeof complete !== "function") {
    return { message: fallback, source: fallback ? "fallback" : "", providerId: runtime.providerId, model: runtime.model };
  }

  try {
    const text = await complete({
      providerId: runtime.providerId,
      model: runtime.model,
      instructions: COMMIT_MESSAGE_INSTRUCTIONS,
      prompt,
    });
    const message = sanitizeCommitMessage(text) || fallback;
    return {
      message,
      source: sanitizeCommitMessage(text) ? "model" : "fallback",
      providerId: runtime.providerId,
      model: runtime.model,
    };
  } catch (error) {
    return {
      message: fallback,
      source: fallback ? "fallback" : "",
      providerId: runtime.providerId,
      model: runtime.model,
      error: error.message,
    };
  }
}
