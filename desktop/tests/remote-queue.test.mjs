import test from "node:test";
import assert from "node:assert/strict";
import { createChoicePromptMessage } from "../src/choicePrompt.js";
import { createQueueHolds } from "../src/messageQueue.js";
import { REMOTE_QUEUE_LOCKED, runRemoteQueueCommand } from "../src/remoteQueue.js";

const queued = (id, extra = {}) => ({ id, text: id, prompt: id, ...extra });

/** A one-place workspace with the parts of App the commands touch. */
function workspace(place) {
  let bot = { id: "place", messages: [], messageQueue: [], previousChats: [], status: "idle", ...place };
  const log = { steered: [], started: [], opened: [] };
  const holds = createQueueHolds({ setTimer: () => 1, clearTimer: () => {} });
  const app = {
    locate: (key) => {
      const threadId = key.split("|")[1];
      const parked = bot.previousChats.find((thread) => thread.id === threadId) || null;
      return { place: bot, threadId, parked, liveKey: "place|live" };
    },
    liveThread: () => bot,
    updateThread: (_id, change) => { bot = change(bot); },
    openParked: async (_id, parkedId) => {
      log.opened.push(parkedId);
      const thread = bot.previousChats.find((item) => item.id === parkedId);
      bot = { ...bot, ...thread, id: "place", previousChats: bot.previousChats.filter((item) => item.id !== parkedId) };
    },
    steer: async (conversation, message) => { log.steered.push({ runId: conversation.runId, id: message.id }); },
    startRun: (conversation, message) => { log.started.push({ status: conversation.status, id: message.id }); },
    holds,
  };
  return { app, log, holds, bot: () => bot, run: (type, fields = {}) => runRemoteQueueCommand({ type, key: "place|live", ...fields }, app) };
}

const ids = (thread) => thread.messageQueue.map((message) => message.id);

test("Steer on a queued row hands it to the working run and takes it out of the queue", async () => {
  const env = workspace({ status: "working", runId: "run-1", messageQueue: [queued("a"), queued("b")] });
  assert.deepEqual(await env.run("queue.send", { messageId: "b" }), { key: "place|live" });
  assert.deepEqual(ids(env.bot()), ["a"]);
  assert.deepEqual(env.log.steered, [{ runId: "run-1", id: "b" }]);
  assert.equal(env.log.started.length, 0);
});

test("Send on a paused queue starts a run, leaving the rest for the run's finish", async () => {
  const env = workspace({ queuePaused: true, messageQueue: [queued("a"), queued("b")] });
  await env.run("queue.send", { messageId: "b" });
  assert.deepEqual(ids(env.bot()), ["a"]);
  assert.deepEqual(env.log.started, [{ status: "idle", id: "b" }]);
});

test("nothing sends past a pending question, and the message stays queued", async () => {
  const env = workspace({ status: "working", runId: "run-1", messages: [createChoicePromptMessage({ question: "Which?", choices: ["A", "B"] })], messageQueue: [queued("a")] });
  await assert.rejects(env.run("queue.send", { messageId: "a" }), { message: REMOTE_QUEUE_LOCKED });
  assert.deepEqual(ids(env.bot()), ["a"]);
  assert.equal(env.log.steered.length, 0);
});

test("opening the editor holds the message and returns its full text; saving releases it", async () => {
  const long = "x".repeat(900);
  const env = workspace({ messageQueue: [queued("a", { text: long, prompt: long })] });
  assert.equal((await env.run("queue.hold", { messageId: "a" })).text, long);
  assert.equal(env.holds.has("a"), true);
  await env.run("queue.edit", { messageId: "a", text: "shorter" });
  assert.equal(env.holds.has("a"), false);
  assert.equal(env.bot().messageQueue[0].text, "shorter");
});

test("Cancel releases the hold without changing the message", async () => {
  const env = workspace({ messageQueue: [queued("a")] });
  await env.run("queue.hold", { messageId: "a" });
  await env.run("queue.hold", { messageId: "a", release: true });
  assert.equal(env.holds.has("a"), false);
  assert.equal(env.bot().messageQueue[0].text, "a");
});

test("saving empty text removes the message", async () => {
  const env = workspace({ messageQueue: [queued("a"), queued("b")] });
  await env.run("queue.edit", { messageId: "a", text: "  " });
  assert.deepEqual(ids(env.bot()), ["b"]);
});

test("a message the desktop cannot edit refuses the phone too", async () => {
  const env = workspace({ messageQueue: [queued("a", { prompt: "not the text" })] });
  await assert.rejects(env.run("queue.edit", { messageId: "a", text: "new" }), /only be changed on your Mac/);
  assert.equal(env.bot().messageQueue[0].text, "a");
});

test("a message that already left the queue fails with a reason, not silently", async () => {
  const env = workspace({ messageQueue: [] });
  for (const type of ["queue.hold", "queue.edit", "queue.send"]) {
    await assert.rejects(env.run(type, { messageId: "gone", text: "x" }), /already left the queue/);
  }
});

test("the phone cannot see or touch Outpost's own queued turns", async () => {
  const env = workspace({ messageQueue: [queued("relay", { internalRelay: true }), queued("a")] });
  await assert.rejects(env.run("queue.hold", { messageId: "relay" }), /already left the queue/);
  await env.run("queue.clear");
  assert.deepEqual(ids(env.bot()), ["relay"]);
});

test("Move to front and Remove change only the queue", async () => {
  const env = workspace({ messageQueue: [queued("a"), queued("b"), queued("c")] });
  await env.run("queue.front", { messageId: "c" });
  assert.deepEqual(ids(env.bot()), ["c", "a", "b"]);
  await env.run("queue.remove", { messageId: "a" });
  assert.deepEqual(ids(env.bot()), ["c", "b"]);
});

test("a parked thread's queue changes where it lives, without moving the thread", async () => {
  const env = workspace({ messages: [{ id: "live", author: "user", text: "Live" }], previousChats: [{ id: "t1", messages: [], status: "idle", messageQueue: [queued("a"), queued("b")] }] });
  await env.run("queue.remove", { key: "place|t1", messageId: "a" });
  assert.deepEqual(env.bot().previousChats[0].messageQueue.map((item) => item.id), ["b"]);
  assert.deepEqual(env.log.opened, []);
});

test("a parked working run is steered in place", async () => {
  const env = workspace({ previousChats: [{ id: "t1", messages: [], status: "working", runId: "run-9", messageQueue: [queued("a")] }] });
  assert.deepEqual(await env.run("queue.send", { key: "place|t1", messageId: "a" }), { key: "place|t1" });
  assert.deepEqual(env.log.steered, [{ runId: "run-9", id: "a" }]);
  assert.deepEqual(env.log.opened, []);
  assert.deepEqual(env.bot().previousChats[0].messageQueue, []);
});

test("sending from a parked idle thread brings it back and reports the live key", async () => {
  const env = workspace({ previousChats: [{ id: "t1", messages: [], status: "idle", queuePaused: true, messageQueue: [queued("a"), queued("b")] }] });
  assert.deepEqual(await env.run("queue.send", { key: "place|t1", messageId: "b" }), { key: "place|live" });
  assert.deepEqual(env.log.opened, ["t1"]);
  assert.deepEqual(env.log.started, [{ status: "idle", id: "b" }]);
  assert.deepEqual(ids(env.bot()), ["a"]);
});

test("a message the reopened thread already dispatched does not send twice", async () => {
  const env = workspace({ previousChats: [{ id: "t1", messages: [], status: "idle", messageQueue: [queued("a")] }] });
  env.app.openParked = async () => { env.app.updateThread("place", (bot) => ({ ...bot, previousChats: [], messageQueue: [] })); };
  assert.deepEqual(await env.run("queue.send", { key: "place|t1", messageId: "a" }), { key: "place|live" });
  assert.equal(env.log.started.length, 0);
});

test("an unknown queue command asks for an update", async () => {
  const env = workspace({});
  await assert.rejects(env.run("queue.future"), /Update Outpost on your Mac/);
});

test("a new chat has no queue to act on", async () => {
  const env = workspace({});
  await assert.rejects(env.run("queue.clear", { key: "place|new" }), /nothing queued/);
});
