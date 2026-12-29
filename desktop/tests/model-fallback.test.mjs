import assert from "node:assert/strict";
import test from "node:test";
import {
  USAGE_LIMIT_CODE,
  UNKNOWN_RESET_MS,
  claudeCodeUsageLimit,
  createModelLimitStore,
  modelFallbackEvent,
  pickFallbackModel,
  usageLimitError,
  usageLimitFailureMessage,
  usageLimitFromError,
} from "../electron/ai/model-fallback.mjs";
import {
  appendModelFallbackNotice,
  modelFallbackNoticeText,
  modelFallbackNoticeCopy,
  modelFallbackForRun,
  normalizeModelFallbacks,
  resolveDisplayedRunModel,
  updateModelFallbacks,
  usageLimitContinuation,
} from "../src/modelFallback.js";
import { runFailureConversationState } from "../src/runFailure.js";
import { openParkedChat, parkLiveChat, normalizeChatArchives, snapshotLiveChat } from "../src/chatArchive.js";
import { updateRunThread } from "../src/runThreads.js";
import { resolveConversationRunModel } from "../src/modeModels.js";
import { readFile } from "node:fs/promises";

const NOW = Date.UTC(2026, 9, 27, 18, 0);
const codex = { providerId: "openai-codex", model: "gpt-6.1-sol" };
const sonnet = { providerId: "claude-code", model: "sonnet" };
const opus = { providerId: "claude-code", model: "opus" };

test("plan limits and spent credits from each runtime read as usage limits", () => {
  const run = { providerId: "openai-codex", model: "gpt-6.1-sol", now: NOW };
  const codexLimit = usageLimitFromError(new Error("You have hit your ChatGPT usage limit (plus plan). Try again in ~42 min."), run);
  assert.equal(codexLimit.scope, "provider");
  assert.equal(codexLimit.resetsAt, NOW + 42 * 60_000);
  for (const message of [
    "You've hit your limit · resets 3pm (America/Los_Angeles)",
    "Claude AI usage limit reached|1793124000",
    "Weekly limit reached ∙ resets Nov 3",
    "Insufficient credits. Add more using https://openrouter.ai/credits",
    "This request requires more credits, or fewer max_tokens.",
    "Your credit balance is too low to access the Anthropic API.",
    "You exceeded your current quota, please check your plan and billing details.",
  ]) {
    assert.ok(usageLimitFromError(new Error(message), run), message);
  }
  assert.equal(usageLimitFromError(new Error("Claude AI usage limit reached|1793124000"), run).resetsAt, 1793124000 * 1000);
});

test("transient rate limits, network drops and stops are not usage limits", () => {
  for (const message of ["Rate limit exceeded, retrying", "You have hit your rate limit", "fetch failed", "Overloaded", "Context window exceeded"]) {
    assert.equal(usageLimitFromError(new Error(message), {}), null, message);
  }
  const stopped = Object.assign(new Error("You have hit your usage limit"), { name: "AbortError" });
  assert.equal(usageLimitFromError(stopped, {}), null);
});

test("a typed usage limit error keeps its scope and fills the model the run used", () => {
  const limit = usageLimitFromError(usageLimitError("Out of Opus", { providerId: "claude-code", scope: "model", resetsAt: NOW + 1000 }), { providerId: "claude-code", model: "opus" });
  assert.deepEqual(limit, { providerId: "claude-code", model: "opus", scope: "model", resetsAt: NOW + 1000, message: "Out of Opus" });
  assert.equal(usageLimitError("x").code, USAGE_LIMIT_CODE);
});

test("Claude Code model windows block one model and plan windows block the provider", () => {
  assert.deepEqual(claudeCodeUsageLimit({ status: "rejected", rateLimitType: "seven_day_sonnet", resetsAt: 1800000000 }), { scope: "model", resetsAt: 1800000000000, window: "seven_day_sonnet" });
  assert.equal(claudeCodeUsageLimit({ status: "rejected", rateLimitType: "seven_day_overage_included" }).scope, "model", "the weekly Fable limit leaves Opus and Sonnet usable");
  assert.equal(claudeCodeUsageLimit({ status: "rejected", rateLimitType: "five_hour" }).scope, "provider");
  assert.equal(claudeCodeUsageLimit({ status: "rejected", rateLimitType: "seven_day" }).scope, "provider");
  assert.equal(claudeCodeUsageLimit({ status: "allowed" }), null);
});

test("a limit lasts until it resets, an hour without a reset time, or until the model finishes a run", () => {
  let now = NOW;
  const store = createModelLimitStore({ now: () => now });
  store.record({ providerId: "claude-code", model: "opus", scope: "model", resetsAt: NOW + 30 * 60_000 });
  assert.ok(store.limited("claude-code", "opus"));
  assert.equal(store.limited("claude-code", "sonnet"), null, "a model-scoped limit leaves the provider's other models usable");
  store.record({ providerId: "openai-codex", model: "gpt-6.1-sol" });
  assert.ok(store.limited("openai-codex", "gpt-6-luna"), "a provider-wide limit blocks every model on that account");
  now = NOW + 31 * 60_000;
  assert.equal(store.limited("claude-code", "opus"), null, "back to the default once the limit resets");
  assert.ok(store.limited("openai-codex", "gpt-6.1-sol"));
  store.clear("openai-codex", "gpt-6.1-sol");
  assert.equal(store.limited("openai-codex", "gpt-6.1-sol"), null);
});

test("the fallback is the first listed model that is not current, tried, limited or unrunnable", () => {
  const chain = [opus, sonnet, codex];
  assert.deepEqual(pickFallbackModel({ chain, current: opus }), sonnet);
  assert.deepEqual(pickFallbackModel({ chain, current: opus, tried: [sonnet] }), codex);
  assert.deepEqual(pickFallbackModel({ chain, current: opus, isLimited: (providerId) => (providerId === "claude-code" ? {} : null) }), codex);
  assert.equal(pickFallbackModel({ chain, current: opus, isRunnable: () => false }), null);
  assert.equal(pickFallbackModel({ chain: [], current: opus }), null);
});

test("usage limit failures say what stopped and what to do next", () => {
  const resetsAt = NOW + 2 * 60 * 60_000;
  assert.match(usageLimitFailureMessage({ fromLabel: "Claude Code Opus", resetsAt, progressed: true, fallbackLabel: "GPT-6.1 Sol" }, NOW), /^Claude Code Opus hit its usage limit partway through this reply\. It resets at .+\.$/);
  assert.match(usageLimitFailureMessage({ fromLabel: "GPT-6.1 Sol", hasFallbacks: true }, NOW), /your fallback models are out of usage too/);
  assert.match(usageLimitFailureMessage({ fromLabel: "GPT-6.1 Sol" }, NOW), /Add a fallback model in Settings > Models/);
});

test("the saved fallback list keeps three distinct models in order", () => {
  assert.deepEqual(normalizeModelFallbacks([opus, { providerId: "", model: "x" }, opus, sonnet, codex, { providerId: "openrouter", model: "a" }]), [opus, sonnet, codex]);
  assert.deepEqual(updateModelFallbacks([opus, sonnet], 1, codex.providerId, codex.model), [opus, codex]);
  assert.deepEqual(updateModelFallbacks([opus, sonnet, codex], 0, "", ""), [sonnet, codex]);
  assert.deepEqual(updateModelFallbacks([opus], 1, sonnet.providerId, sonnet.model), [opus, sonnet]);
});

test("the switch notice sits above its reply and reports reset without promising to switch the reply back", () => {
  const event = { type: "run.model_fallback", runId: "run-1", fallbackAction: "switched", from: { ...opus, label: "Claude Code Opus" }, to: { ...codex, label: "GPT-6.1 Sol" }, resetsAt: NOW + 60 * 60_000 };
  assert.match(modelFallbackNoticeText(event, NOW), /^Switched to GPT-6\.1 Sol\. Claude Code Opus is at its usage limit\. Resets .+\.$/);
  assert.equal(modelFallbackNoticeText({ ...event, resetsAt: null }, NOW), "Switched to GPT-6.1 Sol. Claude Code Opus is at its usage limit.");
  const bot = { messages: [{ id: "u1", author: "user", text: "Plan it" }, { id: "stream-run-1", runId: "run-1", author: "bot", text: "" }] };
  const next = appendModelFallbackNotice(bot, event, NOW);
  assert.deepEqual(next.messages.map((message) => message.author), ["user", "model-fallback", "bot"]);
  assert.deepEqual(resolveDisplayedRunModel(next, opus, NOW), codex);
  assert.equal(appendModelFallbackNotice(next, event, NOW), next, "a replayed event adds no second notice");
});

test("Continue with the fallback reruns the request once on that model and keeps the thread's model", () => {
  const continuation = usageLimitContinuation({ id: "m1", prompt: "Plan the release" }, { ...codex, label: "GPT-6.1 Sol" }, "continue-1");
  assert.equal(continuation.id, "continue-1");
  assert.deepEqual(continuation.modelOverride, codex);
  assert.match(continuation.prompt, /Do not redo work that is already complete\.\n\nOriginal request:\nPlan the release$/);
  assert.equal(usageLimitContinuation(null, codex, "x"), null);
});

test("a usage limit with a fallback waits for the user; one without a fallback does not", () => {
  const withFallback = runFailureConversationState({ reason: "usage-limit", recoverable: true, fallback: codex }, { id: "m1" });
  assert.deepEqual(withFallback, { status: "needs-input", queuePaused: true, requiresRecovery: true, recovery: "usage-limit" });
  assert.equal(runFailureConversationState({ reason: "usage-limit", recoverable: false }, { id: "m1" }).requiresRecovery, false);
});

function fallbackThread(overrides = {}) {
  return appendModelFallbackNotice({ ...opus, messages: [], status: "working", runId: "run-1", ...overrides }, {
    type: "run.model_fallback", runId: "run-1", from: opus, to: codex, resetsAt: NOW + 60_000,
  }, NOW);
}

test("the composer follows fallback immediately without changing the preferred request model", () => {
  const thread = fallbackThread();
  assert.deepEqual(resolveDisplayedRunModel(thread, opus, NOW), codex);
  assert.deepEqual(resolveConversationRunModel(thread, sonnet), opus);
  assert.deepEqual(resolveDisplayedRunModel({ messages: [] }, opus, NOW), opus);
});

test("a finished fallback remains displayed until reset; an in-flight fallback stays until it finishes", () => {
  const thread = fallbackThread();
  assert.deepEqual(resolveDisplayedRunModel({ ...thread, status: "idle", runId: null }, opus, NOW), codex);
  assert.deepEqual(resolveDisplayedRunModel({ ...thread, status: "idle", runId: null }, opus, NOW + 60_000), opus);
  assert.deepEqual(resolveDisplayedRunModel(thread, opus, NOW + 60_000), codex);
  assert.deepEqual(resolveDisplayedRunModel({ ...thread, runId: "new-run" }, opus, NOW + 60_000), opus);
});

test("a chain displays the last fallback and retains the original model's reset", () => {
  const first = fallbackThread();
  const next = appendModelFallbackNotice(first, {
    type: "run.model_fallback", runId: "run-1", from: codex, to: sonnet, resetsAt: NOW + 120_000,
  }, NOW);
  assert.deepEqual(resolveDisplayedRunModel(next, opus, NOW), sonnet);
  assert.deepEqual(next.modelFallback.from, opus);
  assert.equal(next.modelFallback.resetsAt, NOW + 60_000);
  assert.deepEqual(resolveDisplayedRunModel({ ...next, status: "idle" }, opus, NOW + 60_000), opus);
});

test("manual choices clear fallback and a different preferred model never borrows its display", () => {
  const thread = fallbackThread();
  assert.deepEqual(resolveDisplayedRunModel(thread, sonnet, NOW), sonnet);
  assert.deepEqual(resolveDisplayedRunModel({ ...thread, modelFallback: null }, opus, NOW), opus);
});

test("a fallback with no known reset uses the same one-hour retry window as main", () => {
  const modelFallback = modelFallbackForRun(null, { runId: "r", from: opus, to: codex }, NOW);
  const thread = { modelFallback, status: "idle" };
  assert.deepEqual(resolveDisplayedRunModel(thread, opus, NOW + 59 * 60_000), codex);
  assert.deepEqual(resolveDisplayedRunModel(thread, opus, NOW + 60 * 60_000), opus);
  assert.equal(modelFallbackForRun(null, { to: { providerId: "openai-codex" } }, NOW), null);
  assert.equal(modelFallback.resetsAt, NOW + UNKNOWN_RESET_MS);
  assert.equal(modelFallbackForRun(null, { from: opus, to: codex, resetsAt: NOW - 1 }, NOW).resetsAt, NOW + UNKNOWN_RESET_MS);
});

test("fallback state survives parking and hydration but does not follow into a new chat", () => {
  const thread = fallbackThread({ id: "folder", previousChats: [] });
  const parked = parkLiveChat(thread, { id: "parked" });
  assert.equal(parked.modelFallback, null);
  assert.equal(parked.model, "");
  assert.deepEqual(resolveDisplayedRunModel(parked, sonnet, NOW), sonnet);
  const restored = openParkedChat({ ...parked, previousChats: normalizeChatArchives(JSON.parse(JSON.stringify(parked.previousChats))) }, "parked");
  assert.deepEqual(resolveDisplayedRunModel(restored, opus, NOW), codex);
  assert.deepEqual(snapshotLiveChat(restored).modelFallback, thread.modelFallback);
  assert.deepEqual(resolveConversationRunModel(restored, sonnet), opus);
});

test("a background fallback updates only the originating parked thread", () => {
  const bot = {
    id: "folder", ...sonnet, messages: [], runId: null, status: "idle",
    previousChats: [{ id: "old", ...opus, messages: [], runId: "run-1", status: "working" }],
  };
  const next = updateRunThread(bot, "run-1", (thread) => appendModelFallbackNotice(thread, {
    type: "run.model_fallback", runId: "run-1", from: opus, to: codex, resetsAt: NOW + 60_000,
  }, NOW));
  assert.equal(next.modelFallback, undefined);
  assert.deepEqual(resolveDisplayedRunModel(next, sonnet, NOW), sonnet);
  assert.deepEqual(resolveDisplayedRunModel(next.previousChats[0], opus, NOW), codex);
});

test("App wires the displayed model to the picker and usage without routing requests through it", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /const selectedRunModel = useDisplayedRunModel\(selected, selectedPreferredModel\)/);
  assert.match(app, /<ComposerModelPicker\s+providerId=\{selectedRunModel.providerId\}[\s\S]*?value=\{selectedRunModel.model\}/);
  assert.match(app, /useProviderUsage\(selectedRunModel.providerId/);
  assert.match(app, /const runModel = conversationRunModel\(requestBot\)/);
  assert.match(app, /providerId, model, modelFallback: null/);
  assert.match(app, /modelFallback: message.modelOverride \? modelFallbackForRun/);
});

test("fresh failures say switched, cached fallback starts say used, and old events make no switch claim", async () => {
  const switched = modelFallbackEvent({ runId: "first", from: opus, to: codex, resetsAt: NOW + 60_000 });
  const used = modelFallbackEvent({ runId: "next", from: opus, to: codex, resetsAt: NOW + 60_000, knownLimit: true });
  assert.equal(switched.fallbackAction, "switched");
  assert.equal(used.fallbackAction, "used");
  assert.equal(modelFallbackNoticeCopy(switched, NOW).label, "Switched to");
  assert.equal(modelFallbackNoticeCopy(used, NOW).label, "Used");
  assert.equal(modelFallbackNoticeCopy({ from: opus, to: codex }, NOW).label, "Used");
  const saved = appendModelFallbackNotice({ messages: [] }, used, NOW).messages[0];
  assert.equal(JSON.parse(JSON.stringify(saved)).fallbackAction, "used");
  assert.equal(modelFallbackNoticeCopy(saved).label, "Used");
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.match(main, /switchModel\(requested, startOn, knownLimit\.reportedResetsAt, \{ knownLimit: true, retryAt: knownLimit\.resetsAt \}\)/);
  assert.match(main, /switchModel\(result\.usageLimit, result\.usageFallback, result\.usageLimit\.resetsAt\)/);
});

test("an unknown provider reset keeps its retry deadline out of the notice", () => {
  const store = createModelLimitStore({ now: () => NOW });
  const limit = store.record({ providerId: opus.providerId, model: opus.model });
  assert.equal(limit.reportedResetsAt, null);
  assert.equal(limit.resetsAt, NOW + UNKNOWN_RESET_MS);
  const event = modelFallbackEvent({ runId: "later", from: opus, to: codex, resetsAt: limit.reportedResetsAt, retryAt: limit.resetsAt, knownLimit: true });
  const later = NOW + 20 * 60_000;
  const thread = appendModelFallbackNotice({ messages: [] }, event, later);
  assert.equal(thread.modelFallback.resetsAt, limit.resetsAt, "a later run does not extend the cache window");
  assert.ok(!modelFallbackNoticeCopy(thread.messages[0]).detail.includes("Resets"));
  assert.equal(store.record({ providerId: opus.providerId, resetsAt: NOW + 30_000 }).reportedResetsAt, NOW + 30_000);
});
