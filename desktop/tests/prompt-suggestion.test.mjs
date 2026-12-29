import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DEFAULT_PROMPT_SUGGESTION_MODE,
  PROMPT_SUGGESTION_INSTRUCTION,
  PROMPT_SUGGESTION_MAX_TOKENS,
  normalizePromptSuggestionMode,
  parsePromptSuggestion,
  promptSuggestionPrompt,
  promptSuggestionsEnabledFor,
  sanitizePromptSuggestion,
  visiblePromptSuggestion,
} from "../src/promptSuggestion.js";
import { predictNextPrompt, promptSuggestionRuntimes } from "../electron/ai/prompt-suggestion.mjs";
import { readFile } from "node:fs/promises";
import { awaitClaudeCodePromptSuggestion, runClaudeCodeAgent } from "../electron/ai/claude-code-session.mjs";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("suggested replies are on by default for every model, and older choices read as On", () => {
  assert.equal(DEFAULT_PROMPT_SUGGESTION_MODE, "on");
  assert.equal(normalizePromptSuggestionMode("off"), "off");
  for (const older of ["claude-code", "all", "bogus", undefined]) assert.equal(normalizePromptSuggestionMode(older), "on");
  assert.equal(promptSuggestionsEnabledFor("on"), true);
  assert.equal(promptSuggestionsEnabledFor("claude-code"), true);
  assert.equal(promptSuggestionsEnabledFor("off"), false);
});

test("model replies become one clean line or nothing", () => {
  assert.equal(parsePromptSuggestion('{"suggestion": "Run the tests"}'), "Run the tests");
  assert.equal(parsePromptSuggestion('```json\n{"suggestion":"  Yes,\\n go  ahead "}\n```'), "Yes, go ahead");
  assert.equal(parsePromptSuggestion('{"suggestion": null}'), "");
  assert.equal(parsePromptSuggestion("Run the tests"), "", "prose without JSON is not trusted");
  assert.equal(parsePromptSuggestion("{not json}"), "");
  assert.equal(sanitizePromptSuggestion('"Ship it"'), "Ship it");
  assert.equal(sanitizePromptSuggestion("x".repeat(201)), "", "an essay is not a suggestion");
});

test("the composer shows a suggestion only while its reply ends the idle chat and the draft is empty", () => {
  const suggestion = { conversationId: "c1", runId: "r2", text: "Run the tests" };
  const conversation = {
    id: "c1",
    status: "idle",
    runId: null,
    messages: [{ id: "u1", author: "user" }, { id: "stream-r2", author: "bot", runId: "r2" }],
  };
  assert.equal(visiblePromptSuggestion({ suggestion, conversation }), "Run the tests");
  assert.equal(visiblePromptSuggestion({ suggestion, conversation, draft: "R" }), "", "typing hides it");
  assert.equal(visiblePromptSuggestion({ suggestion, conversation, mode: "off" }), "");
  assert.equal(visiblePromptSuggestion({ suggestion, conversation, blocked: true }), "", "a pending choice or attachment wins");
  assert.equal(visiblePromptSuggestion({ suggestion, conversation: { ...conversation, id: "c2" } }), "", "another chat");
  assert.equal(visiblePromptSuggestion({ suggestion, conversation: { ...conversation, status: "working", runId: "r3" } }), "");
  assert.equal(visiblePromptSuggestion({
    suggestion,
    conversation: { ...conversation, messages: [...conversation.messages, { id: "u2", author: "user" }] },
  }), "", "a newer message makes it stale");
});

test("a suggestion sends only the last message and the end of the reply, to a cheap model", async () => {
  const longReply = `${"Background detail. ".repeat(400)}Want me to run the tests next?`;
  const text = promptSuggestionPrompt({ prompt: "Fix the redirect", reply: longReply });
  assert.ok(text.startsWith("User:\nFix the redirect\n\nAssistant:\n…"), "the reply is cut from the front");
  assert.ok(text.endsWith("Want me to run the tests next?"), "the end of the reply, where the next step is asked, stays");
  assert.ok(text.length < 4_700, "about 1,500 tokens at most");
  assert.equal(promptSuggestionPrompt({ prompt: "", reply: "Done." }), "");

  const calls = [];
  const suggestion = await predictNextPrompt({
    prompt: "Fix the redirect",
    reply: "Fixed it. Want me to run the tests?",
    runtimes: [{ providerId: "openrouter", model: "google/gemini-3.5-flash-lite" }],
    complete: async (options) => { calls.push(options); return '{"suggestion": "Run the tests"}'; },
  });
  assert.equal(suggestion, "Run the tests");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].providerId, "openrouter");
  assert.equal(calls[0].model, "google/gemini-3.5-flash-lite");
  assert.equal(calls[0].instructions, PROMPT_SUGGESTION_INSTRUCTION);
  assert.equal(calls[0].reasoning, "minimal");
  assert.equal(calls[0].maxTokens, PROMPT_SUGGESTION_MAX_TOKENS);
  assert.equal(calls[0].prompt, "User:\nFix the redirect\n\nAssistant:\nFixed it. Want me to run the tests?");
});

test("suggestions go to the account's cheap model, never the run's own model", () => {
  assert.deepEqual(promptSuggestionRuntimes({ providerId: "anthropic" }), [{ providerId: "anthropic", model: "claude-haiku-5-5" }]);
  assert.deepEqual(promptSuggestionRuntimes({ providerId: "openai-codex" }), [{ providerId: "openai-codex", model: "gpt-5.6-luna" }]);
  assert.deepEqual(promptSuggestionRuntimes({ providerId: "meta" }), [], "an account without a cheap model gets no suggestion");
  assert.deepEqual(promptSuggestionRuntimes({ providerId: "google-antigravity" }), []);
});

test("a failed cheap model falls through to the next, and a clear no-suggestion answer stops there", async () => {
  const runtimes = [{ providerId: "openrouter", model: "google/gemini-3.5-flash-lite" }, { providerId: "anthropic", model: "claude-haiku-5-5" }];
  const tried = [];
  const fallback = await predictNextPrompt({
    prompt: "Hi", reply: "Hello.", runtimes,
    complete: async ({ providerId }) => { tried.push(providerId); if (providerId === "openrouter") throw new Error("out of credits"); return '{"suggestion": "Thanks"}'; },
  });
  assert.equal(fallback, "Thanks");
  assert.deepEqual(tried, ["openrouter", "anthropic"]);
  const asked = [];
  assert.equal(await predictNextPrompt({ prompt: "Hi", reply: "Hello.", runtimes, complete: async ({ providerId }) => { asked.push(providerId); return '{"suggestion": null}'; } }), "");
  assert.deepEqual(asked, ["openrouter"]);
  await assert.rejects(predictNextPrompt({ prompt: "Hi", reply: "Hello.", runtimes, complete: async () => { throw new Error("offline"); } }), /offline/);
});

test("every non-Claude Code run queues the side request; Claude Code keeps its own suggestions", async () => {
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.match(main, /if \(suggestReply && !claudeCode\) queuePromptSuggestion\(win, request, runId, result\.finalResponse, runtime\);/);
  assert.match(main, /promptSuggestionRuntimes\(\{ providerId: runtime\.providerId \}\)/);
  assert.doesNotMatch(main, /backgroundSlot|taskSlots/, "Models by task is gone");
  assert.match(main, /promptSuggestions: suggestReply,\n\s*onPromptSuggestion/);
  assert.doesNotMatch(main, /promptSuggestionContext/, "the full-context replay is gone");
});

test("Claude Code runs finish at result and deliver the suggestion afterwards", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "orbit-claude-suggest-"));
  let seen;
  let releaseSuggestion;
  const suggestionReady = new Promise((resolve) => { releaseSuggestion = resolve; });
  const query = ({ prompt, options }) => {
    seen = options;
    return (async function* run() {
      for await (const message of prompt) {
        yield { type: "system", subtype: "init", session_id: "s1" };
        yield { type: "result", subtype: "success", is_error: false, result: "Done.", session_id: "s1", user_message_uuids: [message.uuid] };
      }
      await suggestionReady;
      yield { type: "prompt_suggestion", suggestion: "  Run the tests ", uuid: "p1", session_id: "s1" };
    })();
  };
  const suggestions = [];
  const result = await runClaudeCodeAgent({
    request: { codebase: { id: "codebase-1", name: "site" }, prompt: "Fix it", threadId: "claude-code:s1" },
    workingDirectory: cwd,
    userDataPath: cwd,
    executablePath: "/bin/claude",
    promptSuggestions: true,
    onPromptSuggestion: (text) => suggestions.push(text),
    query,
    env: {},
  });
  assert.equal(seen.promptSuggestions, true);
  assert.equal(result.finalResponse, "Done.");
  assert.deepEqual(suggestions, [], "the run does not wait for the suggestion");
  releaseSuggestion();
  await tick();
  await tick();
  assert.deepEqual(suggestions, ["Run the tests"]);
});

test("Claude Code runs without the setting never ask for suggestions", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "orbit-claude-nosuggest-"));
  let seen;
  const query = ({ prompt, options }) => {
    seen = options;
    return (async function* run() {
      for await (const message of prompt) {
        yield { type: "result", subtype: "success", is_error: false, result: "ok", session_id: "s2", user_message_uuids: [message.uuid] };
      }
    })();
  };
  await runClaudeCodeAgent({ request: { prompt: "Hi" }, workingDirectory: cwd, userDataPath: cwd, executablePath: "/bin/claude", query, env: {} });
  assert.equal("promptSuggestions" in seen, false);
});

test("a newer wait on the same Claude Code session stops the older one, and waits time out", async () => {
  const pending = () => ({ next: () => new Promise(() => {}) });
  const stopped = [];
  awaitClaudeCodePromptSuggestion(pending(), { sessionId: "s3", stop: () => stopped.push("first") });
  awaitClaudeCodePromptSuggestion(pending(), { sessionId: "s3", stop: () => stopped.push("second"), waitMs: 5 });
  assert.deepEqual(stopped, ["first"], "two claude processes never share a session");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(stopped, ["first", "second"], "a missing suggestion does not keep claude running");
});
