import test from "node:test";
import assert from "node:assert/strict";
import {
  LIVE_THREAD_ID,
  RESTART_INTERRUPTED_TEXT,
  appendRestartNotice,
  archiveLiveToArchives,
  archiveParkedChat,
  liveChatFromArchive,
  normalizeConversationHistory,
  openParkedChat,
  parkLiveChat,
  settleRunState,
  sidebarThreadList,
} from "../src/chatArchive.js";
import {
  conversationForRun,
  conversationForStartedRun,
  conversationHasRunningThread,
  parkedThreadForRun,
  parkedThreadMatchingOrigin,
  runThreadId,
  runningParkedThreads,
  updateOriginThread,
  updateRunThread,
} from "../src/runThreads.js";
import { conversationSidebarStatus } from "../src/awayWorkingThread.js";
import { codebaseThreads } from "../src/codebases.js";
import { groupChatHistory } from "../src/chatHistory.js";
import { threadHasUnread } from "../src/conversationUnread.js";

function workingBot(overrides = {}) {
  return {
    id: "orbit",
    name: "Outpost",
    kind: "codebase",
    workspace: "/tmp/repo",
    status: "working",
    runId: "run-1",
    activityRunId: "run-1",
    activityRuntime: "tools",
    thinking: "Reading files",
    thoughts: ["Reading files"],
    responseComplete: false,
    threadId: "codex-thread",
    threadFinished: false,
    queuePaused: false,
    messages: [
      { id: "u1", author: "user", text: "Fix the bug", runId: "run-1", createdAt: "2026-09-16T12:00:00.000Z" },
    ],
    messageQueue: [],
    activities: [{ id: "a1", label: "read_file" }],
    lastReadMessageId: null,
    holdUnread: false,
    previousChats: [],
    chatArchives: [],
    ...overrides,
  };
}

test("parking a working thread keeps its run state on the snapshot", () => {
  const parked = parkLiveChat(workingBot(), { id: "thread-1" });
  const [snapshot] = parked.previousChats;

  assert.equal(parked.status, "idle");
  assert.equal(parked.runId, null);
  assert.equal(snapshot.runId, "run-1");
  assert.equal(snapshot.status, "working");
  assert.equal(snapshot.activityRunId, "run-1");
  assert.equal(snapshot.activityRuntime, "tools");
  assert.equal(snapshot.thinking, "Reading files");
  assert.deepEqual(snapshot.thoughts, ["Reading files"]);
  assert.equal(snapshot.queuePaused, false);
});

test("run events resolve to the parked thread that owns the run", () => {
  const parked = parkLiveChat(workingBot(), { id: "thread-1" });

  assert.equal(runThreadId(parked, "run-1"), "thread-1");
  assert.equal(parkedThreadForRun(parked, "run-1").id, "thread-1");
  assert.equal(runThreadId(parked, "run-unknown"), LIVE_THREAD_ID, "a run the conversation has never seen starts on the live thread");
  assert.equal(runThreadId(workingBot(), "run-1"), LIVE_THREAD_ID, "the live thread wins when it owns the run");
  assert.equal(parkedThreadForRun(workingBot(), "run-1"), null);
});

test("a finished run still resolves to its parked thread for notification clicks", () => {
  const parked = parkLiveChat(workingBot(), { id: "thread-1" });
  const finished = {
    ...parked,
    previousChats: parked.previousChats.map((thread) => ({
      ...thread,
      runId: null,
      activityRunId: null,
      status: "idle",
      messages: [...thread.messages, { id: "stream-run-1", author: "bot", text: "Done." }],
    })),
  };

  assert.equal(runThreadId(finished, "run-1"), "thread-1");
});

test("a run replaced by a later run on its thread still streams into that thread, not the open chat", () => {
  // run-1 was stopped before main registered it, so it kept running after the
  // thread moved on to run-2. The user then opened another chat.
  const replaced = workingBot({
    runId: "run-2",
    activityRunId: "run-2",
    messages: [
      { id: "u1", author: "user", text: "Give me tests", runId: "run-1" },
      { id: "stream-run-1", author: "bot", runId: "run-1", text: "" },
      { id: "u2", author: "user", text: "What decides cursor use?", runId: "run-2" },
      { id: "stream-run-2", author: "bot", runId: "run-2", text: "" },
    ],
  });
  const conversation = {
    ...parkLiveChat(replaced, { id: "thread-browser" }),
    activityRunId: "run-9",
    threadId: "claude-code:other",
    messages: [{ id: "u9", author: "user", text: "What is --accent?", runId: "run-9" }],
  };

  assert.equal(runThreadId(conversation, "run-1"), "thread-browser");
  const streamed = updateRunThread(conversation, "run-1", (thread) => ({
    ...thread,
    threadId: "claude-code:browser",
    messages: thread.messages.map((message) => message.id === "stream-run-1" ? { ...message, text: "Here are test prompts" } : message),
  }));
  assert.deepEqual(streamed.messages.map((message) => message.id), ["u9"], "the open chat gets none of the stale run's reply");
  assert.equal(streamed.threadId, "claude-code:other", "the open chat keeps its own Claude Code session");
  assert.equal(streamed.previousChats[0].messages[1].text, "Here are test prompts");
  assert.equal(runThreadId(conversation, "run-2"), "thread-browser", "the newer run still resolves by its run id first");
});

test("conversationForRun returns the same object on the live path and a projection for a parked run", () => {
  const live = workingBot();
  assert.equal(conversationForRun(live, "run-1"), live, "no allocation when the run is on the live thread");

  const parked = parkLiveChat(live, { id: "thread-1" });
  const projected = conversationForRun(parked, "run-1");
  assert.equal(projected.id, "orbit", "the conversation identity is preserved");
  assert.equal(projected.status, "working");
  assert.equal(projected.runId, "run-1");
  assert.deepEqual(projected.messages.map((message) => message.id), ["u1"]);
  assert.equal(projected.previousChats, parked.previousChats);
});

test("updateRunThread streams into the parked thread and leaves the live thread alone", () => {
  const parked = parkLiveChat(workingBot(), { id: "thread-1" });
  const liveBefore = { messages: parked.messages, status: parked.status, runId: parked.runId };

  const streamed = updateRunThread(parked, "run-1", (thread) => ({
    ...thread,
    messages: [...thread.messages, { id: "stream-run-1", author: "bot", text: "Found it", time: "Now" }],
    thinking: "Editing",
  }));

  assert.deepEqual({ messages: streamed.messages, status: streamed.status, runId: streamed.runId }, liveBefore, "the visible live thread did not change");
  const [thread] = streamed.previousChats;
  assert.deepEqual(thread.messages.map((message) => message.id), ["u1", "stream-run-1"]);
  assert.equal(thread.thinking, "Editing");
  assert.equal(thread.preview, "Found it", "the snapshot preview follows the streamed reply");

  const completed = updateRunThread(streamed, "run-1", (thread) => (
    thread.runId === "run-1" ? { ...thread, status: "idle", runId: null, threadFinished: true, thinking: "" } : thread
  ));
  const [done] = completed.previousChats;
  assert.equal(done.status, "idle");
  assert.equal(done.runId, null);
  assert.equal(done.activityRunId, "run-1", "the finished run is still addressable through activityRunId");
  assert.equal(runThreadId(completed, "run-1"), "thread-1", "late events for the finished run still reach that thread");
  assert.equal(completed.status, "idle");
});

test("updateRunThread returns the same conversation when the updater makes no change", () => {
  const parked = parkLiveChat(workingBot(), { id: "thread-1" });
  assert.equal(updateRunThread(parked, "run-1", (thread) => thread), parked);
  assert.equal(updateRunThread(parked, "run-1", () => null), parked);
});

test("updateRunThread on the live path applies the updater directly", () => {
  const live = workingBot();
  const next = updateRunThread(live, "run-1", (thread) => ({ ...thread, thinking: "Editing" }));
  assert.equal(next.thinking, "Editing");
  assert.equal(next.previousChats, live.previousChats);
});

test("non-thread fields changed by a parked-run updater still apply to the conversation", () => {
  const parked = parkLiveChat(workingBot(), { id: "thread-1" });
  const next = updateRunThread(parked, "run-1", (thread) => ({ ...thread, lastOpenedAt: 42, threadId: "codex-2" }));
  assert.equal(next.lastOpenedAt, 42);
  assert.equal(next.threadId, null, "the live thread id is untouched");
  assert.equal(next.previousChats[0].threadId, "codex-2");
});

test("reopening a working parked thread restores its run state as the live thread", () => {
  const parked = parkLiveChat(workingBot(), { id: "thread-1" });
  const reopened = openParkedChat(parked, "thread-1", { id: "thread-outgoing" });

  assert.equal(reopened.status, "working");
  assert.equal(reopened.runId, "run-1");
  assert.equal(reopened.activityRunId, "run-1");
  assert.equal(reopened.thinking, "Reading files");
  assert.equal(reopened.queuePaused, false, "a running thread keeps its queue state instead of pausing on reopen");
  assert.equal(runThreadId(reopened, "run-1"), LIVE_THREAD_ID);
});

test("an idle parked thread with queued messages still reopens paused", () => {
  const live = liveChatFromArchive({ id: "t", status: "idle", messageQueue: [{ id: "q1", text: "later" }] });
  assert.equal(live.queuePaused, true);
});

test("running parked threads are reported for sidebar status and cleanup", () => {
  const parked = parkLiveChat(workingBot(), { id: "thread-1" });
  assert.deepEqual(runningParkedThreads(parked).map((thread) => thread.id), ["thread-1"]);
  assert.equal(conversationHasRunningThread(parked), true);
  assert.deepEqual(conversationSidebarStatus(parked, []), { tone: "working", label: "Working in a previous chat" });

  const idle = parkLiveChat({ ...workingBot(), status: "idle", runId: null }, { id: "thread-1" });
  assert.deepEqual(runningParkedThreads(idle), []);
  assert.equal(conversationHasRunningThread(idle), false);
  assert.equal(conversationSidebarStatus(idle, []).tone, "idle");
});

test("a working parked codebase thread shows the working mark and no unread dot", () => {
  const parked = parkLiveChat(workingBot(), { id: "thread-1" });
  const rows = codebaseThreads(parked, new Date("2026-09-16T12:05:00.000Z"), "orbit");
  const row = rows.find((thread) => thread.id === "thread-1");
  assert.equal(row.working, true);
  assert.equal(row.unread, false);

  const [snapshot] = sidebarThreadList(parked);
  assert.equal(threadHasUnread(parked, snapshot, "orbit"), false);
  const [group] = groupChatHistory(sidebarThreadList(parked), new Date("2026-09-16T12:05:00.000Z"));
  assert.equal(group.items.find((item) => item.id === "thread-1").working, true);
});

test("archiving settles a running snapshot so it never reports a live run", () => {
  const parked = parkLiveChat(workingBot(), { id: "thread-1" });
  const archived = archiveParkedChat(parked, "thread-1", { archivedAt: "2026-09-16T12:10:00.000Z" });
  assert.equal(archived.chatArchives[0].status, "idle");
  assert.equal(archived.chatArchives[0].runId, null);
  assert.equal(archived.chatArchives[0].queuePaused, true);

  const fromLive = archiveLiveToArchives(workingBot(), { id: "archive-1" });
  assert.equal(fromLive.chatArchives[0].status, "idle");
  assert.equal(fromLive.chatArchives[0].runId, null);
});

test("settleRunState keeps needs-input and is a no-op for settled threads", () => {
  const settled = { id: "t", status: "idle", runId: null, thinking: "" };
  assert.equal(settleRunState(settled), settled);
  assert.equal(settleRunState({ id: "t", status: "needs-input", runId: null, thinking: "" }).status, "needs-input");
});

test("restoring persisted history treats a parked working thread as interrupted and adds a visible restart notice", () => {
  const persisted = parkLiveChat({
    ...workingBot(),
    messages: [
      { id: "u1", author: "user", text: "Fix the build" },
      { id: "stream-run-1", runId: "run-1", author: "bot", text: "", work: { status: "working", items: [] } },
    ],
  }, { id: "thread-1" });
  const restored = normalizeConversationHistory(persisted);
  const thread = restored.previousChats[0];
  assert.equal(thread.status, "idle");
  assert.equal(thread.runId, null);
  assert.equal(thread.queuePaused, true);
  assert.deepEqual(thread.messages.map((message) => message.id), ["u1", "stream-run-1", "restart-run-1"]);
  assert.equal(thread.messages[1].work.status, "stopped");
  assert.equal(thread.messages[2].author, "run-interrupted");
  assert.equal(thread.messages[2].text, RESTART_INTERRUPTED_TEXT);
  assert.equal(threadHasUnread(persisted, thread, "orbit"), true, "an interrupted run surfaces as unread");
  assert.equal(appendRestartNotice(thread.messages, "run-1").length, thread.messages.length, "re-running notice append is idempotent");
});

test("restoring persisted history keeps a parked thread whose run outlived the reload", () => {
  const persisted = parkLiveChat({ ...workingBot(), runEventCursor: { runId: "run-1", seq: 12 } }, { id: "thread-1" });
  const restored = normalizeConversationHistory(persisted, { liveRunIds: new Set(["run-1"]) });
  assert.equal(restored.previousChats[0].status, "working");
  assert.equal(restored.previousChats[0].runId, "run-1");
  assert.deepEqual(restored.previousChats[0].runEventCursor, { runId: "run-1", seq: 12 });

  const otherRun = normalizeConversationHistory(persisted, { liveRunIds: new Set(["run-2"]) });
  assert.equal(otherRun.previousChats[0].status, "idle");
  assert.equal(otherRun.previousChats[0].runId, null);
});

test("a started run keeps using the originating thread after the user switches chats", () => {
  const origin = workingBot();
  const parked = parkLiveChat(origin, { id: "thread-1" });
  const live = {
    ...parked,
    threadId: "thread-live",
    messages: [{ id: "other", author: "user", text: "Other thread" }],
  };

  assert.equal(parkedThreadMatchingOrigin(origin, origin), null, "the live origin is not treated as parked");
  assert.equal(parkedThreadMatchingOrigin(live, origin).id, "thread-1");

  const resolved = conversationForStartedRun(live, "run-1", origin);
  assert.equal(resolved.threadId, "codex-thread");
  assert.deepEqual(resolved.messages.map((message) => message.id), ["u1"]);

  const next = updateOriginThread(live, origin, (thread) => ({
    ...thread,
    messages: [...thread.messages, { id: "u2", author: "user", text: "Follow up" }],
    runId: "run-2",
  }));
  assert.deepEqual(next.messages.map((message) => message.id), ["other"], "the visible live thread stays untouched");
  assert.deepEqual(next.previousChats[0].messages.map((message) => message.id), ["u1", "u2"]);
  assert.equal(next.previousChats[0].runId, "run-2");
});
