import test from "node:test";
import assert from "node:assert/strict";
import { LIVE_THREAD_ID, openParkedChat, sidebarThreadList } from "../src/chatArchive.js";
import { resolveConversationRunModel } from "../src/modeModels.js";
import { conversationForStartedRun, updateOriginThread } from "../src/runThreads.js";
import {
  hasStartedThread,
  seedStartedThread,
  startedThreadOrigin,
  threadStartMessages,
  threadStartPrompt,
  threadStartSourceLabel,
} from "../src/threadStart.js";

const codeSource = { id: "codebase-orbit", codebase: "Outpost" };

function agent(overrides = {}) {
  return { id: "orbit", name: "Outpost", messages: [], previousChats: [], status: "idle", runId: null, threadId: null, ...overrides };
}

test("started threads name where they came from", () => {
  assert.equal(threadStartSourceLabel(codeSource), "Outpost");
  assert.equal(threadStartSourceLabel({ id: "orbit", codebase: "" }), "Agent");
  assert.match(threadStartPrompt("Create a schedule.", codeSource), /^Create a schedule\.\n\nOutpost started this thread from a thread in the Outpost folder/);
  assert.match(threadStartPrompt("Fix the footer.", { codebase: "" }), /from an Agent thread/);
  assert.equal(threadStartSourceLabel({ mode: "code", name: "site" }), "site", "older events still read");
  assert.equal(threadStartSourceLabel({ mode: "work" }), "Agent");
});

test("the seeded user turn uses the run message id", () => {
  const { message, messages } = threadStartMessages({ id: "req-1", instruction: "  Create a schedule.  ", source: codeSource });
  assert.equal(message.id, "req-1");
  assert.equal(message.text, "Create a schedule.");
  assert.deepEqual(messages.map((item) => [item.id, item.author, item.text]), [
    ["req-1-source", "thread-start", "Outpost"],
    ["user-req-1", "user", "Create a schedule."],
  ]);
});

test("an empty live chat becomes the started thread", () => {
  const { messages } = threadStartMessages({ id: "req-1", instruction: "Create a schedule.", source: codeSource });
  const seed = { threadId: "thread-new", messages, title: "Weekday review" };
  const seeded = seedStartedThread(agent(), seed);
  assert.deepEqual(seeded.messages.map((item) => item.id), ["req-1-source", "user-req-1"]);
  assert.equal(seeded.chatTitle, "Weekday review");
  assert.equal(seeded.chatTitleSource, "model");
  assert.equal(seeded.previousChats.length, 0);
  assert.ok(hasStartedThread(seeded, "req-1"));

  const updated = updateOriginThread(seeded, startedThreadOrigin(agent(), seed), (thread) => ({ ...thread, status: "working", runId: "run-1" }));
  assert.equal(updated.status, "working");
  assert.equal(updated.runId, "run-1");
});

test("a busy live chat stays put and the started thread is parked", () => {
  const busy = agent({ status: "working", runId: "run-live", messages: [{ id: "m1", author: "user", text: "Plan the launch." }] });
  const { messages } = threadStartMessages({ id: "req-2", instruction: "Create a schedule.", source: codeSource });
  const seed = { threadId: "thread-new", messages };
  const seeded = seedStartedThread(busy, seed);
  assert.deepEqual(seeded.messages, busy.messages);
  assert.equal(seeded.runId, "run-live");
  assert.equal(seeded.previousChats[0].id, "thread-new");
  assert.deepEqual(seeded.previousChats[0].messages.map((item) => item.id), ["req-2-source", "user-req-2"]);
  assert.ok(hasStartedThread(seeded, "req-2"));
  assert.deepEqual(sidebarThreadList(seeded).map((thread) => thread.id).sort(), [LIVE_THREAD_ID, "thread-new"].sort());

  // The run started from the origin writes to the parked thread, never the busy live chat.
  const updated = updateOriginThread(seeded, startedThreadOrigin(busy, seed), (thread) => ({ ...thread, status: "working", runId: "run-new" }));
  assert.equal(updated.runId, "run-live");
  assert.deepEqual(updated.messages, busy.messages);
  assert.equal(updated.previousChats[0].runId, "run-new");
  assert.equal(updated.previousChats[0].status, "working");
});

test("hasStartedThread is false for other requests", () => {
  assert.equal(hasStartedThread(agent(), "req-1"), false);
  assert.equal(hasStartedThread(null, "req-1"), false);
  assert.equal(hasStartedThread(agent({ messages: [{ id: "user-req-1" }] }), ""), false);
});

test("a requested model applies on the first run and stays with the new thread", () => {
  const original = { providerId: "openai-codex", model: "gpt-5.6-sol", reasoningEffort: "low" };
  const requested = { providerId: "google-antigravity", model: "gemini-4-neon", reasoningEffort: "high" };
  const { messages } = threadStartMessages({ id: "req-3", instruction: "Review.", source: codeSource });
  const seed = { threadId: "new", messages, modelSettings: requested };
  const settings = (thread) => ({ ...resolveConversationRunModel(thread, original), reasoningEffort: thread.reasoningEffort });
  for (const busy of [false, true]) {
    const target = agent({ ...original, messages: busy ? [{ id: "existing", author: "user", text: "Other work" }] : [] });
    const origin = startedThreadOrigin(target, seed);
    assert.deepEqual(settings(conversationForStartedRun(target, "run-new", origin)), requested);
    const seeded = seedStartedThread(target, seed);
    const running = updateOriginThread(seeded, origin, (thread) => ({ ...thread, status: "working", runId: "run-new" }));
    assert.deepEqual(settings(conversationForStartedRun(running, "run-new", origin)), requested);
    if (busy) {
      assert.deepEqual(settings(running), original);
      assert.deepEqual(settings(openParkedChat(running, "new")), requested);
    } else {
      assert.deepEqual(settings(running), requested);
    }
  }
});
