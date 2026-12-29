import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  liveChatFromArchive,
  normalizeChatArchives,
  openParkedChat,
  parkLiveChat,
  snapshotLiveChat,
} from "../src/chatArchive.js";
import {
  conversationForRun,
  updateRunThread,
} from "../src/runThreads.js";
import { resolveConversationRunModel } from "../src/modeModels.js";

function threadBot(overrides = {}) {
  return {
    id: "orbit",
    model: "gpt-5.6-sol",
    providerId: "openai-codex",
    reasoningEffort: "high",
    speedMode: "fast",
    messages: [{ id: "m1", author: "user", text: "Hello" }],
    threadId: "backend-1",
    status: "idle",
    runId: null,
    activityRunId: null,
    previousChats: [],
    chatArchives: [],
    ...overrides,
  };
}

test("snapshot preserves the thread model", () => {
  const snapshot = snapshotLiveChat(threadBot(), { id: "thread-1" });
  assert.equal(snapshot.model, "gpt-5.6-sol");
  assert.equal(snapshot.providerId, "openai-codex");
  assert.equal(snapshot.reasoningEffort, "high");
  assert.equal(snapshot.speedMode, "fast");
});

test("parking snapshots the thread model and starts the next chat from the mode default", () => {
  const parked = parkLiveChat(threadBot(), { id: "thread-1" });
  assert.equal(parked.previousChats[0].model, "gpt-5.6-sol");
  assert.equal(parked.previousChats[0].providerId, "openai-codex");
  assert.equal(parked.previousChats[0].reasoningEffort, "high");
  assert.equal(parked.model, "", "a fresh thread does not inherit the previous chat's model");
  assert.equal(parked.providerId, "");
  assert.equal(parked.reasoningEffort, "");
  assert.equal(parked.speedMode, "");
});

test("switching threads swaps models so each thread keeps its own", () => {
  const live = threadBot({ model: "model-b", providerId: "openai-codex" });
  const parked = {
    id: "thread-a",
    archivedAt: "2026-09-16T12:00:00.000Z",
    messages: [{ id: "old", author: "user", text: "Old" }],
    model: "model-a",
    providerId: "anthropic",
    reasoningEffort: "low",
    speedMode: "",
  };
  const bot = { ...live, previousChats: [parked], chatArchives: [] };
  const opened = openParkedChat(bot, "thread-a", { id: "outgoing" });
  assert.equal(opened.model, "model-a");
  assert.equal(opened.providerId, "anthropic");
  assert.equal(opened.reasoningEffort, "low");
  assert.equal(opened.previousChats[0].model, "model-b", "the outgoing live thread keeps its model");
  assert.equal(opened.previousChats[0].id, "outgoing");
});

test("liveChatFromArchive restores the parked model", () => {
  const live = liveChatFromArchive({
    id: "t",
    messages: [],
    model: "claude-sonnet",
    providerId: "anthropic",
    reasoningEffort: "minimal",
    speedMode: "fast",
  });
  assert.equal(live.model, "claude-sonnet");
  assert.equal(live.providerId, "anthropic");
  assert.equal(live.reasoningEffort, "minimal");
  assert.equal(live.speedMode, "fast");
});

test("normalize preserves legacy archives without a model as app default", () => {
  const [normalized] = normalizeChatArchives([{ id: "old", messages: [] }]);
  assert.equal(normalized.model, "");
  assert.equal(normalized.providerId, "");
});

test("parked run projection uses the parked thread model", () => {
  const modeDefault = { providerId: "openai-codex", model: "gpt-5.6-sol" };
  const live = threadBot({ status: "idle", runId: null, model: "live-model", providerId: "openai-codex" });
  const parkedBot = {
    ...live,
    ...{ status: "idle", runId: null, thinking: "", messages: [], messageQueue: [], activities: [] },
    previousChats: [{
      id: "thread-1",
      messages: [{ id: "u1", author: "user", text: "Parked" }],
      status: "working",
      runId: "run-1",
      activityRunId: "run-1",
      model: "parked-model",
      providerId: "anthropic",
      reasoningEffort: "low",
      speedMode: "",
    }],
  };
  const projected = conversationForRun(parkedBot, "run-1");
  assert.equal(projected.model, "parked-model");
  assert.deepEqual(resolveConversationRunModel(projected, modeDefault), {
    providerId: "anthropic",
    model: "parked-model",
  });
});

test("updateRunThread isolates model changes to the owning thread", () => {
  const live = threadBot({ status: "idle", runId: null, model: "live-model", providerId: "openai-codex" });
  const parkedBot = {
    ...live,
    ...{ messages: [], messageQueue: [], activities: [], thinking: "", status: "idle", runId: null, activityRunId: null },
    previousChats: [{
      id: "thread-1",
      messages: [],
      status: "working",
      runId: "run-1",
      activityRunId: "run-1",
      model: "parked-model",
      providerId: "anthropic",
      reasoningEffort: "",
      speedMode: "",
    }],
  };
  const next = updateRunThread(parkedBot, "run-1", (thread) => ({ ...thread, model: "changed", providerId: "anthropic" }));
  assert.equal(next.model, "live-model", "the live thread model is untouched");
  assert.equal(next.previousChats[0].model, "changed");
});

test("composer model changes stay on the live thread and runs bind to the originating thread", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const selectBlock = app.slice(app.indexOf("async function selectComposerModel"), app.indexOf("async function refreshFireworksUsage"));
  assert.match(selectBlock, /if \(selected && !isGroupConversation\(selected\)\) \{/);
  assert.match(selectBlock, /updateBot\(selected\.id, \(bot\) => \(\{ \.\.\.bot, providerId, model, modelFallback: null \}\)\)/);
  assert.match(app, /let requestBot = conversationForStartedRun\(latest, runId, bot\)/);
  assert.match(app, /if \(result\?\.threadId\) updateBotForRun\(bot\.id, runId, \(current\) => \(\{ \.\.\.current, threadId: result\.threadId \}\)\)/);
  assert.doesNotMatch(app, /if \(result\?\.threadId\) updateBot\(bot\.id/);
  assert.match(app, /updateBotForOrigin\(bot\.id, bot/);
  const workDefault = app.slice(app.indexOf("async function selectWorkDefaultModel"), app.indexOf("async function selectComputerHandoffModel"));
  assert.doesNotMatch(workDefault, /updateBot\(agent\.id/, "the Work default must not overwrite the open thread's model");
});
