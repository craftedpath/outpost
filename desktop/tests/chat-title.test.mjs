import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { CHAT_RETITLE_INSTRUCTIONS, CHAT_TITLE_INSTRUCTIONS, CHAT_TITLE_MAX_TOKENS, CHAT_TITLE_MODELS, chatRetitlePrompt, chatTitlePrompt, chatTitleRuntimes, connectedTitleProviderId, conversationNeedsModelTitle, conversationNeedsRetitle, fallbackChatTitle, sanitizeChatTitle } from "../src/chatTitle.js";
import { generateChatTitle } from "../electron/ai/chat-title.mjs";
import { claudeCodeSessionTitle } from "../electron/ai/claude-code-session.mjs";
import { completeWithPi } from "../electron/ai/pi-complete.mjs";

const messages = [
  { id: "u1", author: "user", text: "Can you help me fix the login redirect bug in the auth controller?" },
  { id: "b1", author: "bot", text: "The redirect loops because the guard runs twice." },
];

function recorder(reply = () => "Login redirect loop fix") {
  const calls = [];
  return {
    calls,
    complete: async (options) => {
      calls.push(options);
      return reply(options, calls.length);
    },
  };
}

test("each provider names threads with its cheapest fast model first", () => {
  assert.deepEqual(CHAT_TITLE_MODELS, {
    anthropic: "claude-haiku-5-5",
    openai: "gpt-5.4-nano",
    "openai-codex": "gpt-5.6-luna",
    google: "gemini-3.5-flash-lite",
    fireworks: "accounts/fireworks/models/deepseek-v4-flash-0731",
    openrouter: "google/gemini-3.5-flash-lite",
  });
  assert.deepEqual(chatTitleRuntimes({ providerId: "anthropic", model: "claude-opus-5-5" }), [
    { providerId: "anthropic", model: "claude-haiku-5-5" },
    { providerId: "anthropic", model: "claude-opus-5-5" },
  ], "the thread's own model is the second try");
  assert.deepEqual(chatTitleRuntimes({ providerId: "openai-codex" }), [
    { providerId: "openai-codex", model: "gpt-5.6-luna" },
    { providerId: "openai-codex", model: "" },
  ], "Codex no longer asks for gpt-5.4, which a ChatGPT login does not offer");
  assert.deepEqual(chatTitleRuntimes({ providerId: "openai", model: "gpt-5.4-nano" }), [
    { providerId: "openai", model: "gpt-5.4-nano" },
  ], "no duplicate try when the thread already uses the title model");
  assert.deepEqual(chatTitleRuntimes({ providerId: "meta", model: "muse-spark-1.3" }), [
    { providerId: "meta", model: "muse-spark-1.3" },
  ], "a provider without a title model uses the thread's model");
  assert.deepEqual(chatTitleRuntimes({ providerId: "" }), []);
});

test("naming never uses a disconnected provider", () => {
  assert.equal(connectedTitleProviderId("openrouter", ["openrouter", "claude-code"]), "openrouter");
  assert.equal(connectedTitleProviderId("google", ["openrouter", "claude-code"]), "openrouter", "a disconnected default moves to a connected provider");
  assert.equal(connectedTitleProviderId("", ["claude-code", "anthropic"]), "anthropic");
  assert.equal(connectedTitleProviderId("claude-code", []), "claude-code", "Claude Code threads still read Claude Code's title");
  assert.equal(connectedTitleProviderId("google", ["claude-code"]), "claude-code");
  assert.equal(connectedTitleProviderId("google", []), "");
  assert.equal(connectedTitleProviderId("grok-build", ["grok-build"]), "", "Grok Build has no background completion runtime");
});

test("a Pi thread asks the cheap model with minimal reasoning and a small cap", async () => {
  const { calls, complete } = recorder();
  const result = await generateChatTitle({ messages, providerId: "anthropic", model: "claude-opus-5-5", complete });
  assert.equal(result.title, "Login redirect loop fix");
  assert.equal(result.source, "model");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].providerId, "anthropic");
  assert.equal(calls[0].model, "claude-haiku-5-5");
  assert.equal(calls[0].reasoning, "minimal");
  assert.equal(calls[0].maxTokens, CHAT_TITLE_MAX_TOKENS);
  assert.equal(calls[0].instructions, CHAT_TITLE_INSTRUCTIONS);
  assert.match(calls[0].prompt, /User: Can you help me fix the login redirect bug/);
});

test("a failed cheap model falls back to the thread's own model", async () => {
  const { calls, complete } = recorder((options) => {
    if (options.model === "gpt-5.4-nano") throw new Error("model not enabled");
    return "Login redirect fix";
  });
  const result = await generateChatTitle({ messages, providerId: "openai", model: "gpt-5.5", complete });
  assert.deepEqual(calls.map((call) => call.model), ["gpt-5.4-nano", "gpt-5.5"]);
  assert.equal(result.title, "Login redirect fix");
});

test("a Claude Code thread reads Claude Code's own title before asking any model", async () => {
  const { calls, complete } = recorder();
  const result = await generateChatTitle({
    messages,
    providerId: "claude-code",
    sideJobProviderId: "openrouter",
    readClaudeCodeTitle: async () => "Fix login redirect",
    complete,
  });
  assert.equal(result.source, "claude-code");
  assert.equal(calls.length, 0);
});

test("when every model fails the renderer keeps its local title", async () => {
  const result = await generateChatTitle({
    messages,
    providerId: "google",
    complete: async () => { throw new Error("offline"); },
  });
  assert.equal(result.title, "");
  assert.equal(result.error, "offline");
});

test("Claude Code threads reuse Claude Code's own title and start no model call", async () => {
  const { calls, complete } = recorder();
  const result = await generateChatTitle({
    messages,
    providerId: "claude-code",
    sideJobProviderId: "anthropic",
    readClaudeCodeTitle: async () => "Auth redirect loop",
    complete,
  });
  assert.deepEqual(result, { title: "Auth redirect loop", source: "claude-code", providerId: "claude-code", model: "" });
  assert.equal(calls.length, 0);
});

test("without a Claude Code title, naming moves to another Pi provider, never Claude", async () => {
  const { calls, complete } = recorder();
  const result = await generateChatTitle({
    messages,
    providerId: "claude-code",
    model: "opus",
    sideJobProviderId: "openai-codex",
    readClaudeCodeTitle: async () => "",
    complete,
  });
  assert.equal(result.title, "Login redirect loop fix");
  assert.deepEqual(calls.map((call) => [call.providerId, call.model]), [["openai-codex", "gpt-5.6-luna"]]);
  assert.ok(calls.every((call) => call.providerId !== "claude-code"));
});

test("a side job that resolves back to Claude Code makes no model call", async () => {
  const { calls, complete } = recorder();
  const result = await generateChatTitle({
    messages,
    providerId: "claude-code",
    sideJobProviderId: "claude-code",
    readClaudeCodeTitle: async () => "",
    complete,
  });
  assert.equal(result.title, "");
  assert.equal(calls.length, 0);
});

test("Claude Code as the only provider waits for Claude Code's title", async () => {
  const { calls, complete } = recorder();
  const result = await generateChatTitle({
    messages,
    providerId: "claude-code",
    sideJobProviderId: "",
    readClaudeCodeTitle: async () => "",
    complete,
  });
  assert.equal(result.title, "");
  assert.equal(calls.length, 0, "the user's Claude plan is never used for a title");
});

test("no user message means no naming work", async () => {
  const { calls, complete } = recorder();
  const result = await generateChatTitle({ messages: [], providerId: "anthropic", complete });
  assert.equal(result.title, "");
  assert.equal(calls.length, 0);
});

test("the Claude Code title is read from session metadata only once it exists", async () => {
  const seen = [];
  const readSessionInfo = (summary, firstPrompt = "Can you help me fix the login redirect bug") => async (id, options) => {
    seen.push([id, options]);
    return { sessionId: id, summary, firstPrompt };
  };
  assert.equal(await claudeCodeSessionTitle("s1", { dir: "/repo", readSessionInfo: readSessionInfo("Auth redirect loop") }), "Auth redirect loop");
  assert.deepEqual(seen[0], ["s1", { dir: "/repo" }]);
  assert.equal(await claudeCodeSessionTitle("s1", { readSessionInfo: readSessionInfo("Can you help me fix the login redirect bug") }), "", "the first prompt is not a title");
  assert.equal(await claudeCodeSessionTitle("s1", { readSessionInfo: async () => { throw new Error("missing"); } }), "");
  assert.equal(await claudeCodeSessionTitle("", { readSessionInfo: readSessionInfo("Anything") }), "");
  assert.equal(seen[1][1], undefined, "no dir searches every project");
});

test("completeWithPi forwards reasoning and the token cap to Pi", async () => {
  const seen = [];
  const modelRuntime = {
    getModel: () => ({ id: "claude-haiku-4-5", provider: "anthropic" }),
    completeSimple: async (model, context, options) => {
      seen.push(options);
      return { content: [{ type: "text", text: "Title" }] };
    },
  };
  assert.equal(await completeWithPi({ modelRuntime, providerId: "anthropic", model: "claude-haiku-4-5", prompt: "x", reasoning: "minimal", maxTokens: 256 }), "Title");
  assert.equal(seen[0].reasoning, "minimal");
  assert.equal(seen[0].maxTokens, 256);
  await completeWithPi({ modelRuntime, providerId: "anthropic", model: "claude-haiku-4-5", prompt: "x" });
  assert.ok(!("reasoning" in seen[1]) && !("maxTokens" in seen[1]), "other callers are unchanged");
});

test("the local title keeps the subject and drops chat filler", () => {
  const title = (text) => fallbackChatTitle([{ author: "user", text }]);
  assert.equal(title("Can you help me fix the login redirect bug in the auth controller?"), "Fix the login redirect bug");
  assert.equal(title("hey, look up the best way to cache Inertia shared props"), "Best way to cache Inertia shared props");
  assert.equal(title("Write a migration that adds a status column to the invoices table and backfills it"), "Migration that adds a status column");
  assert.equal(title("ok so I have this weird thing where the sidebar flickers when I switch threads, any idea?"), "Sidebar flickers when I switch threads");
  assert.equal(title("Refactor OutpostSetup.jsx to use the new Button component"), "Refactor OutpostSetup.jsx", "file names are not sentence ends");
  assert.equal(title("I need you to rename the Archive button to Close"), "Rename the Archive button to Close");
  assert.equal(title("why is this failing"), "Why is this failing");
  assert.equal(title("Fix the build"), "Fix the build");
});

test("the renderer and both hosts send the thread's provider, session and folder", async () => {
  const [app, main, dev] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(app, /const runModel = conversationRunModel\(conversation\);\s*const request = \{[\s\S]{0,420}?messages: conversation\.messages\.filter[\s\S]{0,240}?providerId: runModel\.providerId \|\| "",\s*model: runModel\.model \|\| "",\s*threadId: completedThreadId \|\| conversation\.threadId \|\| "",/, "titles use the provider the run used");
  assert.match(app, /requestConversationTitle\(completedMessage\?\.groupChatId \|\| botId, event\.runId, event\.threadId\);/, "the completed run's Claude Code thread is named even before it is saved");
  assert.match(app, /let requestBot = conversationForStartedRun\(latest, runId, bot\);\n[\s\S]{0,900}?\n {4}const runModel = conversationRunModel\(requestBot\);/, "runs and titles share one resolver");
  for (const host of [main, dev]) {
    assert.match(host, /const providerId = connectedTitleProviderId\(requestedProviderId, status\.savedProviderIds\);/);
    assert.match(host, /model: providerId === requestedProviderId \? requestedModel : "",/, "a switched provider never gets another provider's model");
    assert.match(host, /sideJobProviderId: connectedTitleProviderId\(sideJobProviderId\(providerId, status\), status\.savedProviderIds\)/, "a disconnected default is never the side-job provider");
    assert.match(host, /readClaudeCodeTitle: (?:async )?\(\) => (?:\(await loadClaudeCodeSessionModule\(\)\)\.)?claudeCodeSessionTitle\(claudeCodeSessionId\((?:request|body)\.threadId\)/);
  }
});

test("the first title reads the user's requests, never the agent's reply", () => {
  const prompt = chatTitlePrompt([
    { author: "user", text: "Sort all canvases for me to correct projects" },
    { author: "bot", text: "Done, sorted all 92 into their correct projects. The single misfile is acme." },
  ]);
  assert.equal(prompt, "User: Sort all canvases for me to correct projects");
  assert.match(CHAT_TITLE_INSTRUCTIONS, /sentence case/);
  assert.match(CHAT_TITLE_INSTRUCTIONS, /not how it went/);
});

test("initial titles and retitles teach the same sidebar labels and preserve their spelling", () => {
  for (const label of ["Benchmark: Odyssey 2", "Benchmark: Online-Mind2Web", "Vault card design variations", "X.com Ads", "Atlas iOS app"]) {
    for (const instructions of [CHAT_TITLE_INSTRUCTIONS, CHAT_RETITLE_INSTRUCTIONS]) {
      assert.ok(instructions.split("\n").some((line) => line.endsWith(` -> ${label}`)), label);
    }
    assert.equal(sanitizeChatTitle(label), label);
  }
});

test("greetings wait for a request with a topic", () => {
  const hello = { messages: [{ author: "user", text: "Hi" }, { author: "bot", text: "Hi, I'm Outpost. I can help you set up your workspace." }] };
  assert.equal(conversationNeedsModelTitle(hello), false);
  assert.equal(fallbackChatTitle(hello.messages), "");
  assert.equal(fallbackChatTitle([{ author: "user", text: "Hi Outpost!" }]), "");
  const real = { messages: [...hello.messages, { author: "user", text: "What is there to do this week" }] };
  assert.equal(conversationNeedsModelTitle(real), true);
  assert.equal(chatTitlePrompt(real.messages), "User: What is there to do this week");
});

test("a model title is checked on the next request, including short subject changes", () => {
  const user = (text) => ({ author: "user", text });
  const titled = {
    chatTitle: "Desktop design mode refactor",
    chatTitleSource: "model",
    chatTitleTurns: 1,
    messages: [user("We need to refactor design mode on the desktop app"), { author: "bot", text: "Starting." }],
  };
  assert.equal(conversationNeedsRetitle(titled), false);
  const followUps = { ...titled, messages: [...titled.messages, user("Thanks!"), user("yes do it"), user("make it shorter"), user("keep going")] };
  assert.equal(conversationNeedsRetitle(followUps), false, "acknowledgments never pay for a check");
  const later = { ...titled, messages: [...titled.messages, user("tell me what this error message in the bubble says"), user("ok now switch over to working on the composer"), user("make the send button in the composer bigger")] };

  assert.equal(conversationNeedsRetitle(later), true);
  assert.equal(conversationNeedsRetitle({ ...later, chatTitleTurns: 4 }), false, "a confirmed title waits for another request");

  assert.equal(conversationNeedsRetitle({ ...later, chatTitleSource: "user" }), false, "a title the user typed never changes");
  assert.equal(conversationNeedsRetitle({ ...later, chatTitleSource: "manual" }), false, "branch titles never change");
  assert.equal(conversationNeedsRetitle({ ...later, chatTitleTurns: undefined }), true, "threads titled before this counted one request");
  const prompt = chatRetitlePrompt(later.messages, later.chatTitle);
  assert.match(prompt, /^Current title: Desktop design mode refactor\nFirst request:\nUser: We need to refactor design mode/);
  assert.match(prompt, /Latest requests:\nUser: tell me what this error message in the bubble says\nUser: ok now switch over to working on the composer\nUser: make the send button in the composer bigger$/);
  assert.doesNotMatch(prompt, /Starting/);
});

test("one short subject overrides old backoff, while a standalone confirmation does not", () => {
  const thread = { chatTitle: "Google Ads", chatTitleSource: "model", chatTitleTurns: 1, chatTitleKeeps: 5, messages };
  const next = (text) => ({ ...thread, messages: [...messages, { author: "user", text }] });
  for (const text of ["Stripe", "Now check Stripe billing", "Yes, now check billing"]) {
    const moved = next(text);
    assert.equal(conversationNeedsRetitle(moved), true);
    assert.ok(chatRetitlePrompt(moved.messages, thread.chatTitle).endsWith("User: " + text));
    assert.equal(conversationNeedsRetitle({ ...moved, chatTitleTurns: 2 }), false);
  }
  assert.equal(conversationNeedsRetitle(next("Yes, do it.")), false);
  assert.equal(conversationNeedsModelTitle({ ...thread, chatTitleSource: "manual" }), false);
});

test("a retitle uses only the cheap title model", async () => {
  const messages = [
    { author: "user", text: "Build the 30-day Google Ads report for Acme" },
    { author: "user", text: "Now draft the email to Bill about it" },
  ];
  assert.deepEqual(chatTitleRuntimes({ providerId: "anthropic", model: "claude-opus-5-5", cheapOnly: true }), [{ providerId: "anthropic", model: "claude-haiku-5-5" }]);
  const failing = recorder(() => { throw new Error("title model unavailable"); });
  const result = await generateChatTitle({ messages, providerId: "anthropic", model: "claude-opus-5-5", currentTitle: "Acme Google Ads report", complete: failing.complete });
  assert.deepEqual(failing.calls.map((call) => call.model), ["claude-haiku-5-5"], "never falls back to the thread's own model");
  assert.equal(result.title, "");
  const none = recorder();
  await generateChatTitle({ messages, providerId: "meta", model: "muse-spark-1.3", currentTitle: "Acme Google Ads report", complete: none.complete });
  assert.equal(none.calls.length, 0, "a provider without a cheap title model skips the check");
});

test("a retitle keeps the title on KEEP and replaces it when the thread moved on", async () => {
  const messages = [
    { author: "user", text: "Build the 30-day Google Ads report for Acme" },
    { author: "user", text: "Now draft the email to Bill about it" },
    { author: "user", text: "Make it shorter" },
    { author: "user", text: "Schedule the email to send tomorrow morning" },
  ];
  const keep = recorder(() => "KEEP");
  const kept = await generateChatTitle({ messages, providerId: "openai-codex", currentTitle: "Acme Google Ads report", complete: keep.complete });
  assert.equal(kept.title, "");
  assert.equal(kept.kept, true);
  assert.equal(keep.calls[0].instructions, CHAT_RETITLE_INSTRUCTIONS);
  assert.match(keep.calls[0].prompt, /^Current title: Acme Google Ads report/);
  assert.doesNotMatch(keep.calls[0].prompt, /Make it shorter/, "follow-ups are not sent");
  const moved = recorder(() => "Email to Bill about the report");
  const renamed = await generateChatTitle({ messages, providerId: "openai-codex", currentTitle: "Acme Google Ads report", complete: moved.complete });
  assert.equal(renamed.title, "Email to Bill about the report");
  const same = recorder(() => "Acme Google Ads Report");
  assert.equal((await generateChatTitle({ messages, providerId: "openai-codex", currentTitle: "Acme Google Ads report", complete: same.complete })).kept, true, "the same words count as keep");
});

test("a Claude Code retitle asks the side-job model, not Claude Code's opening title", async () => {
  const { calls, complete } = recorder(() => "Composer send button size");
  let read = 0;
  const result = await generateChatTitle({
    messages: [
      { author: "user", text: "Refactor design mode on the desktop app" },
      { author: "user", text: "now switch over to the composer instead" },
      { author: "user", text: "make the send button a little bigger" },
    ],
    providerId: "claude-code",
    sideJobProviderId: "openai-codex",
    currentTitle: "Design mode refactor",
    readClaudeCodeTitle: async () => { read += 1; return "Design mode refactor"; },
    complete,
  });
  assert.equal(read, 0);
  assert.equal(result.title, "Composer send button size");
  assert.deepEqual(calls.map((call) => [call.providerId, call.model]), [["openai-codex", "gpt-5.6-luna"]]);
});

test("clipped titles do not end on a dangling word", () => {
  assert.equal(sanitizeChatTitle("Update agent-inbox skill: outreach setup per workspace and list"), "Update agent-inbox skill: outreach setup");
  assert.equal(sanitizeChatTitle("Globex Technologies 30-day Ads report and negative keywords"), "Globex Technologies 30-day Ads report");
});

test("the local title no longer takes where the work happens as the topic", () => {
  const title = (text) => fallbackChatTitle([{ author: "user", text }]);
  assert.equal(title("Allow me to reorder codebases and projects on desktop app"), "Allow me to reorder codebases and projects");
  assert.equal(title("We need to refactor design mode on the desktop app. When you press it"), "We need to refactor design mode");
  assert.equal(title("Add 'archived chats' in settings so we can unarchive if we want"), "Add 'archived chats' in settings");
  assert.equal(title("tell me about the new pricing tiers for Northwind"), "New pricing tiers for Northwind");
});

test("a failed first run still names its thread", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /A thread whose first run failed still gets a title from its request\.\s*if \(!interruptedMessage\?\.internalRelay && !interruptedMessage\?\.handoff\) requestConversationTitle\(botId, event\.runId, event\.threadId\);/);
  assert.match(app, /\.\.\.\(retitle \? \{ currentTitle: conversation\.chatTitle \} : \{\}\),/);
});
