import {
  CHAT_RETITLE_INSTRUCTIONS,
  CHAT_TITLE_INSTRUCTIONS,
  CHAT_TITLE_KEEP,
  CHAT_TITLE_MAX_TOKENS,
  chatRetitlePrompt,
  chatTitlePrompt,
  chatTitleRuntimes,
  sanitizeChatTitle,
} from "../../src/chatTitle.js";
import { isClaudeCodeProvider } from "./claude-code-provider.mjs";

export { connectedTitleProviderId } from "../../src/chatTitle.js";

/**
 * Name a thread as cheaply as possible:
 * 1. Claude Code threads reuse the title Claude Code already generated.
 * 2. Otherwise ask the provider's cheapest model, then the thread's own model.
 *    Claude Code threads use `sideJobProviderId` here, never the Claude plan.
 * 3. An empty title keeps the renderer's local first-message title.
 *
 * With `currentTitle` this is a retitle: the cheap model sees the title and
 * the latest requests and answers KEEP or a new title. Claude Code's own title
 * only names the opening prompt, so a retitle always asks a model, and only
 * the provider's cheap title model: a provider without one skips the retitle.
 */
export async function generateChatTitle({
  messages = [],
  providerId = "",
  model = "",
  sideJobProviderId = "",
  currentTitle = "",
  readClaudeCodeTitle,
  complete,
} = {}) {
  const retitle = Boolean(String(currentTitle || "").trim());
  const prompt = retitle ? chatRetitlePrompt(messages, currentTitle) : chatTitlePrompt(messages);
  const empty = { title: "", source: "", providerId: "", model: "" };
  if (!prompt) return empty;

  const claudeCode = isClaudeCodeProvider(providerId);
  if (claudeCode && !retitle && typeof readClaudeCodeTitle === "function") {
    const title = sanitizeChatTitle(await readClaudeCodeTitle().catch(() => ""));
    if (title) return { title, source: "claude-code", providerId, model };
  }

  const runtimes = claudeCode
    ? (isClaudeCodeProvider(sideJobProviderId) ? [] : chatTitleRuntimes({ providerId: sideJobProviderId, cheapOnly: retitle }))
    : chatTitleRuntimes({ providerId, model, cheapOnly: retitle });
  if (!runtimes.length || typeof complete !== "function") return empty;

  let error = "";
  for (const runtime of runtimes) {
    try {
      const text = await complete({
        providerId: runtime.providerId,
        model: runtime.model,
        instructions: retitle ? CHAT_RETITLE_INSTRUCTIONS : CHAT_TITLE_INSTRUCTIONS,
        prompt,
        reasoning: "minimal",
        maxTokens: CHAT_TITLE_MAX_TOKENS,
      });
      if (retitle && String(text || "").trim().replace(/[."'`]/g, "").toUpperCase() === CHAT_TITLE_KEEP) {
        return { ...empty, kept: true, providerId: runtime.providerId, model: runtime.model };
      }
      const title = sanitizeChatTitle(text);
      if (retitle && title && title.toLowerCase() === sanitizeChatTitle(currentTitle).toLowerCase()) {
        return { ...empty, kept: true, providerId: runtime.providerId, model: runtime.model };
      }
      if (title) return { title, source: "model", providerId: runtime.providerId, model: runtime.model };
    } catch (failure) {
      error = failure?.message || String(failure);
    }
  }
  return { ...empty, ...(error ? { error } : {}) };
}
