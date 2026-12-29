import test from "node:test";
import assert from "node:assert/strict";
import { setThreadUnread, canMarkConversationUnread, conversationHasSidebarUnread, conversationHasUnread, firstUnreadMessageId, lastUnreadMessageId, markConversationRead, markConversationUnread, threadHasUnread, unreadDividerMessageId } from "../src/conversationUnread.js";

test("lastUnreadMessageId uses the newest inbound message and ignores user messages", () => {
  assert.equal(lastUnreadMessageId([]), null);
  assert.equal(lastUnreadMessageId([{ id: "u1", author: "user" }]), null);
  assert.equal(lastUnreadMessageId([
    { id: "b1", author: "bot" },
    { id: "u2", author: "user" },
    { id: "b2", author: "bot" },
  ]), "b2");
  assert.equal(lastUnreadMessageId([
    { id: "b1", author: "bot" },
    { id: "a1", author: "canvas", text: "Past-due invoices" },
  ]), "a1");
});

test("conversationHasUnread is false for the open thread and true after a later inbound message", () => {
  const conversation = {
    id: "sentry",
    lastReadMessageId: "b1",
    messages: [{ id: "b1", author: "bot" }, { id: "b2", author: "bot" }],
  };
  assert.equal(conversationHasUnread(conversation, "sentry"), false);
  assert.equal(conversationHasUnread(conversation, "other"), true);
  assert.equal(conversationHasUnread({ ...conversation, lastReadMessageId: "b2" }, "other"), false);
  assert.equal(conversationHasUnread({ id: "fresh", messages: [] }, "other"), false);
});

test("markConversationRead stores the latest inbound message id", () => {
  const conversation = {
    id: "sentry",
    lastReadMessageId: "b1",
    messages: [{ id: "b1", author: "bot" }, { id: "b2", author: "error" }],
  };
  assert.equal(markConversationRead(conversation).lastReadMessageId, "b2");
  const alreadyRead = { ...conversation, lastReadMessageId: "b2" };
  assert.equal(markConversationRead(alreadyRead), alreadyRead);
});

test("watching a run start does not mark its in-flight reply read", () => {
  const started = {
    id: "codebase",
    status: "working",
    lastReadMessageId: "b1",
    messages: [
      { id: "b1", author: "bot" },
      { id: "u2", author: "user" },
      { id: "stream-run-2", author: "bot", work: { status: "working" } },
    ],
  };
  const viewed = markConversationRead(started);
  assert.equal(viewed.lastReadMessageId, "b1", "the reply placeholder is not read while the run streams");

  const finished = {
    ...viewed,
    status: "idle",
    messages: viewed.messages.map((message) => message.id === "stream-run-2" ? { ...message, work: { status: "completed" } } : message),
  };
  assert.equal(conversationHasUnread(finished, "other"), true, "finishing after the user left leaves an unread dot");
  assert.equal(threadHasUnread(null, { id: "parked", messages: finished.messages, lastReadMessageId: viewed.lastReadMessageId, status: "idle" }, null), true, "parked threads finish unread too");
  assert.equal(markConversationRead(finished).lastReadMessageId, "stream-run-2", "watching the finish marks it read");

  const stale = { ...started, status: "idle" };
  assert.equal(markConversationRead(stale).lastReadMessageId, "stream-run-2", "a reply left mid-run after a restart can still be read");
});

test("waiting-for-input threads do not show an unread dot", () => {
  const conversation = {
    id: "sentry",
    lastReadMessageId: "b1",
    messages: [
      { id: "b1", author: "bot" },
      { id: "c1", author: "choice", choiceStatus: "pending", text: "Is JCJ in SEO scope?" },
    ],
  };
  assert.equal(conversationHasUnread(conversation, "other"), false);
  assert.equal(conversationHasUnread({ ...conversation, status: "needs-input", messages: [{ id: "b2", author: "bot" }] }, "other"), false);
  assert.equal(lastUnreadMessageId(conversation.messages), "c1");
});

test("firstUnreadMessageId starts after the last-read inbound message", () => {
  const messages = [
    { id: "b1", author: "bot" },
    { id: "u2", author: "user" },
    { id: "b2", author: "bot" },
    { id: "b3", author: "error" },
  ];
  assert.equal(firstUnreadMessageId(messages, "b1"), "b2");
  assert.equal(firstUnreadMessageId(messages, "b2"), "b3");
  assert.equal(firstUnreadMessageId(messages, "b3"), null);
  assert.equal(firstUnreadMessageId(messages, ""), "b1");
  assert.equal(firstUnreadMessageId([{ id: "u1", author: "user" }], ""), null);
});

test("unreadDividerMessageId marks the first unseen inbound only when the thread is unread", () => {
  const conversation = {
    id: "sentry",
    lastReadMessageId: "b1",
    messages: [{ id: "b1", author: "bot" }, { id: "u2", author: "user" }, { id: "b2", author: "bot" }],
  };
  assert.equal(unreadDividerMessageId(conversation), "b2");
  assert.equal(unreadDividerMessageId({ ...conversation, lastReadMessageId: "b2" }), null);
  assert.equal(unreadDividerMessageId({ ...conversation, status: "working" }), "b2");
  const held = markConversationUnread({ ...conversation, lastReadMessageId: "b2" });
  assert.equal(unreadDividerMessageId(held), "b1");
});

test("inter-agent handoff mail does not count as unread inbound", () => {
  const messages = [
    { id: "b1", author: "bot", text: "Ready." },
    { id: "handoff-1", author: "handoff", text: "", handoffStatus: "completed" },
    { id: "delegated-1", runId: "run-ask", author: "delegation", text: "Status please", handoff: { id: "h1" } },
    { id: "stream-run-ask", author: "bot", text: "Capabilities I'm the executor.", privateHandoff: true },
  ];
  assert.equal(lastUnreadMessageId(messages), "b1");
  assert.equal(firstUnreadMessageId(messages, "b1"), null);
  assert.equal(conversationHasUnread({
    id: "director",
    lastReadMessageId: "b1",
    messages,
  }, "other"), false);
});

test("the sidebar Agent link includes unread parked and archived chats", () => {
  const conversation = {
    id: "orbit",
    lastReadMessageId: "live-1",
    messages: [{ id: "live-1", author: "bot" }],
    previousChats: [{
      id: "parked-1",
      lastReadMessageId: "parked-1-user",
      messages: [{ id: "parked-1-user", author: "user" }, { id: "parked-1-reply", author: "bot" }],
    }],
    chatArchives: [{
      id: "archived-1",
      lastReadMessageId: "archived-1-user",
      messages: [{ id: "archived-1-user", author: "user" }, { id: "archived-1-reply", author: "bot" }],
    }],
  };

  assert.equal(conversationHasSidebarUnread(conversation, "orbit"), true);
  assert.equal(conversationHasSidebarUnread(conversation, null), true);
  assert.equal(conversationHasSidebarUnread({
    ...conversation,
    previousChats: [{ ...conversation.previousChats[0], status: "working" }],
    chatArchives: [],
  }, "orbit"), false, "a live status indicator takes precedence over unread for that thread");
});

test("threadHasUnread treats the live thread like the conversation and parked chats independently", () => {
  const conversation = {
    id: "codebase-1",
    lastReadMessageId: "b1",
    messages: [{ id: "b1", author: "bot" }, { id: "b2", author: "bot" }],
  };
  assert.equal(threadHasUnread(conversation, { current: true }, "codebase-1"), false);
  assert.equal(threadHasUnread(conversation, { current: true }, "other"), true);
  assert.equal(threadHasUnread(conversation, {
    current: false,
    id: "park-1",
    lastReadMessageId: "p1",
    messages: [{ id: "p1", author: "user" }, { id: "p2", author: "bot" }],
  }, "codebase-1"), true);
  assert.equal(threadHasUnread(conversation, {
    current: false,
    id: "park-2",
    lastReadMessageId: "p2",
    messages: [{ id: "p1", author: "user" }, { id: "p2", author: "bot" }],
  }, "codebase-1"), false);
});

test("markConversationUnread holds unread even on the open thread", () => {
  const conversation = {
    id: "sentry",
    lastReadMessageId: "b1",
    messages: [{ id: "b1", author: "bot" }],
  };
  const unread = markConversationUnread(conversation);
  assert.equal(unread.holdUnread, true);
  assert.equal(conversationHasUnread(unread, "sentry"), true);
  assert.equal(canMarkConversationUnread({ messages: [] }), false);
  assert.equal(markConversationRead(unread).holdUnread, false);
  assert.equal(conversationHasUnread(markConversationRead(unread), "sentry"), false);
});

test("setThreadUnread marks the live thread or one parked thread without touching the others", () => {
  const conversation = {
    id: "codebase",
    status: "idle",
    lastReadMessageId: "b1",
    messages: [{ id: "b1", author: "bot" }],
    previousChats: [
      { id: "p1", status: "idle", lastReadMessageId: "c1", holdUnread: false, messages: [{ id: "c1", author: "bot" }] },
      { id: "p2", status: "idle", lastReadMessageId: "d1", holdUnread: false, messages: [{ id: "d1", author: "bot" }] },
    ],
  };
  const live = setThreadUnread(conversation, "live", true);
  assert.equal(live.holdUnread, true);
  assert.equal(conversationHasUnread(live, "codebase"), true, "a held unread shows even on the open thread");
  assert.equal(setThreadUnread(live, "live", false).holdUnread, false);

  const parked = setThreadUnread(conversation, "p1", true);
  assert.equal(parked.previousChats[0].holdUnread, true);
  assert.equal(parked.previousChats[1], conversation.previousChats[1], "other parked threads are untouched");
  assert.equal(parked.lastReadMessageId, "b1", "the live thread is untouched");
  assert.equal(threadHasUnread(parked, parked.previousChats[0], null), true);
  const read = setThreadUnread(parked, "p1", false);
  assert.equal(read.previousChats[0].holdUnread, false);
  assert.equal(read.previousChats[0].lastReadMessageId, "c1");
  assert.equal(setThreadUnread(conversation, "missing", true), conversation);
  assert.equal(setThreadUnread(conversation, "p2", false), conversation, "already read is a no-op");
});
