import test from "node:test";
import assert from "node:assert/strict";
import {
  ARCHIVE_RETENTION_MS,
  archiveParkedChat,
  archivePreview,
  emptyLiveChat,
  unarchiveToPreviousChats,
  formatArchiveLabel,
  hasLiveChat,
  normalizeChatArchives,
  normalizeConversationHistory,
  openParkedChat,
  parkedChatTitle,
  parkLiveChat,
  LIVE_THREAD_ID,
  moveThreadBetween,
  sidebarThreadList,
  togglePinnedChat,
  archiveLiveToArchives,
  purgeExpiredChatArchives,
  renameThread,
  restoreArchivedChat,
  threadAfterArchive,
} from "../src/chatArchive.js";

function liveBot(overrides = {}) {
  return {
    id: "maven",
    name: "Maven",
    status: "working",
    thinking: "planning",
    runId: "run-1",
    threadId: "thread-live",
    threadFinished: true,
    messages: [{ id: "live-msg", author: "user", text: "Current task" }],
    messageQueue: [{ id: "queued", text: "Follow up" }],
    queuePaused: false,
    activities: [{ id: "step", label: "Clicked" }],
    activityRunId: "run-1",
    pendingGroupTaskIds: ["task-1"],
    groupTurn: { activeParticipantId: "maven" },
    previousChats: [],
    chatArchives: [],
    ...overrides,
  };
}

test("hasLiveChat is false for a fresh empty thread", () => {
  assert.equal(hasLiveChat({ ...emptyLiveChat() }), false);
  assert.equal(hasLiveChat(liveBot()), true);
});

test("parkLiveChat snapshots the current thread as a previous conversation", () => {
  const parked = parkLiveChat(liveBot(), { id: "thread-1", archivedAt: "2026-08-17T12:00:00.000Z" });

  assert.deepEqual(parked.messages, []);
  assert.equal(parked.threadId, null);
  assert.equal(parked.threadFinished, false);
  assert.deepEqual(parked.messageQueue, []);
  assert.deepEqual(parked.activities, []);
  assert.equal(parked.runId, null);
  assert.equal(parked.status, "idle");
  assert.equal(parked.thinking, "");
  assert.equal(parked.groupTurn, null);
  assert.equal(parked.previousChats.length, 1);
  assert.equal(parked.previousChats[0].id, "thread-1");
  assert.equal(parked.previousChats[0].threadId, "thread-live");
  assert.deepEqual(parked.previousChats[0].messages, [{ id: "live-msg", author: "user", text: "Current task" }]);
  assert.deepEqual(parked.previousChats[0].messageQueue, [{ id: "queued", text: "Follow up" }]);
  assert.equal(parked.previousChats[0].preview, "Current task");
  assert.deepEqual(parked.chatArchives, []);
  assert.equal(hasLiveChat(parked), false);
});

test("parkLiveChat does not create a previous chat for an empty live thread", () => {
  const empty = { id: "maven", ...emptyLiveChat(), previousChats: [], chatArchives: [] };
  const parked = parkLiveChat(empty, { id: "thread-empty" });
  assert.deepEqual(parked.previousChats, []);
  assert.equal(parked.status, "idle");
});

test("switching chats preserves the last title check and protects branch labels", () => {
  for (const source of ["model", "manual"]) {
    const parked = parkLiveChat(liveBot({ chatTitle: "Billing", chatTitleSource: source, chatTitleTurns: 7 }), { id: "billing" });
    const restored = openParkedChat(parked, "billing");
    assert.equal(restored.chatTitleSource, source);
    if (source === "model") assert.equal(restored.chatTitleTurns, 7);
  }
});

test("openParkedChat swaps by parking the live thread first", () => {
  const bot = liveBot({
    previousChats: [{
      id: "old",
      archivedAt: "2026-08-01T12:00:00.000Z",
      messages: [{ id: "old-msg", author: "user", text: "Older brief" }],
      threadId: "thread-old",
      threadFinished: true,
      messageQueue: [],
      activities: [{ id: "old-step" }],
    }],
  });

  const opened = openParkedChat(bot, "old", { id: "swap", archivedAt: "2026-08-17T15:00:00.000Z" });

  assert.equal(opened.threadId, "thread-old");
  assert.deepEqual(opened.messages, [{ id: "old-msg", author: "user", text: "Older brief" }]);
  assert.deepEqual(opened.activities, [{ id: "old-step" }]);
  assert.equal(opened.status, "idle");
  assert.equal(opened.runId, null);
  assert.equal(opened.previousChats.length, 1);
  assert.equal(opened.previousChats[0].id, "swap");
  assert.equal(opened.previousChats[0].threadId, "thread-live");
  assert.equal(opened.previousChats[0].messages[0].text, "Current task");
  assert.equal(opened.previousChats.some((item) => item.id === "old"), false);
});

test("openParkedChat does not park an empty live thread", () => {
  const parked = {
    id: "old",
    archivedAt: "2026-08-01T12:00:00.000Z",
    messages: [{ id: "old-msg", author: "bot", text: "Saved reply" }],
    threadId: "thread-old",
    messageQueue: [{ id: "queued" }],
  };
  const opened = openParkedChat({ id: "maven", ...emptyLiveChat(), previousChats: [parked], chatArchives: [] }, "old");

  assert.equal(opened.threadId, "thread-old");
  assert.equal(opened.queuePaused, false);
  assert.deepEqual(opened.previousChats, []);
});

test("openParkedChat sends the queue of a response that finished while parked", () => {
  const parked = {
    id: "old",
    status: "idle",
    responseComplete: true,
    queuePaused: false,
    messages: [{ id: "reply", author: "bot", text: "Done" }],
    messageQueue: [{ id: "queued", text: "Next" }],
  };
  const opened = openParkedChat({ id: "racer", ...emptyLiveChat(), previousChats: [parked], chatArchives: [] }, "old");

  assert.equal(opened.status, "idle");
  assert.equal(opened.queuePaused, false);
  assert.deepEqual(opened.messageQueue.map((message) => message.id), ["queued"]);
});

test("openParkedChat keeps a stopped thread's queue paused", () => {
  const parked = {
    id: "old",
    status: "idle",
    queuePaused: true,
    messages: [{ id: "reply", author: "bot", text: "Stopped" }],
    messageQueue: [{ id: "queued", text: "Next" }],
  };
  const opened = openParkedChat({ id: "racer", ...emptyLiveChat(), previousChats: [parked], chatArchives: [] }, "old");

  assert.equal(opened.queuePaused, true);
});

test("archiveParkedChat moves a previous conversation into archived chats", () => {
  const bot = {
    id: "maven",
    ...emptyLiveChat(),
    previousChats: [{
      id: "old",
      archivedAt: "2026-08-01T12:00:00.000Z",
      messages: [{ id: "old-msg", author: "user", text: "Older brief" }],
      preview: "Older brief",
    }],
    chatArchives: [],
  };
  const archived = archiveParkedChat(bot, "old", { archivedAt: "2026-08-21T12:00:00.000Z" });
  assert.deepEqual(archived.previousChats, []);
  assert.equal(archived.chatArchives[0].id, "old");
  assert.equal(archived.chatArchives[0].archivedAt, "2026-08-21T12:00:00.000Z");
  assert.equal(archived.chatArchives[0].preview, "Older brief");
});

test("unarchiveToPreviousChats returns an archived chat to previous conversations", () => {
  const archived = archiveParkedChat({
    id: "maven",
    ...emptyLiveChat(),
    previousChats: [{
      id: "old",
      archivedAt: "2026-08-01T12:00:00.000Z",
      messages: [{ id: "old-msg", author: "user", text: "Older brief" }],
      preview: "Older brief",
    }],
    chatArchives: [],
  }, "old", { archivedAt: "2026-08-21T12:00:00.000Z" });
  const undone = unarchiveToPreviousChats(archived, "old");
  assert.equal(undone.previousChats[0].id, "old");
  assert.deepEqual(undone.chatArchives, []);
});

test("restoreArchivedChat parks the live thread as previous, not archived", () => {
  const bot = liveBot({
    chatArchives: [{
      id: "old",
      archivedAt: "2026-08-01T12:00:00.000Z",
      messages: [{ id: "old-msg", author: "user", text: "Older brief" }],
      threadId: "thread-old",
      threadFinished: true,
      messageQueue: [],
      activities: [{ id: "old-step" }],
    }],
  });

  const restored = restoreArchivedChat(bot, "old", { id: "swap", archivedAt: "2026-08-17T15:00:00.000Z" });

  assert.equal(restored.threadId, "thread-old");
  assert.deepEqual(restored.messages, [{ id: "old-msg", author: "user", text: "Older brief" }]);
  assert.deepEqual(restored.chatArchives, []);
  assert.equal(restored.previousChats[0].id, "swap");
  assert.equal(restored.previousChats[0].threadId, "thread-live");
});

test("restore does not park an empty live thread", () => {
  const archive = {
    id: "old",
    archivedAt: "2026-08-01T12:00:00.000Z",
    messages: [{ id: "old-msg", author: "bot", text: "Saved reply" }],
    threadId: "thread-old",
    messageQueue: [{ id: "queued" }],
  };
  const restored = restoreArchivedChat({ id: "maven", ...emptyLiveChat(), previousChats: [], chatArchives: [archive] }, "old");

  assert.equal(restored.threadId, "thread-old");
  assert.equal(restored.queuePaused, true);
  assert.deepEqual(restored.chatArchives, []);
  assert.deepEqual(restored.previousChats, []);
});

test("restore leaves the conversation unchanged when the archive is missing", () => {
  const bot = liveBot();
  assert.equal(restoreArchivedChat(bot, "missing"), bot);
});

test("normalizeChatArchives drops invalid entries and does not seed samples", () => {
  assert.deepEqual(normalizeChatArchives(undefined), []);
  assert.deepEqual(normalizeChatArchives([{ text: "no id" }, { id: "keep", messages: [{ id: "m", author: "user", text: "Hi" }] }]).map((archive) => archive.id), ["keep"]);
});

test("legacy archives migrate into previous chats once", () => {
  const migrated = normalizeConversationHistory({
    chatArchives: [{ id: "old", messages: [{ id: "m", author: "user", text: "Hi" }] }],
  });
  assert.equal(migrated.previousChats[0].id, "old");
  assert.deepEqual(migrated.chatArchives, []);

  const explicit = normalizeConversationHistory({
    previousChats: [],
    chatArchives: [{ id: "kept", messages: [{ id: "m", author: "user", text: "Hi" }] }],
  });
  assert.deepEqual(explicit.previousChats, []);
  assert.equal(explicit.chatArchives[0].id, "kept");
});

test("purgeExpiredChatArchives drops chats older than 30 days", () => {
  const now = Date.parse("2026-08-21T12:00:00.000Z");
  const kept = purgeExpiredChatArchives([
    { id: "fresh", archivedAt: "2026-08-01T12:00:00.000Z", messages: [] },
    { id: "stale", archivedAt: "2026-07-01T12:00:00.000Z", messages: [] },
  ], now);
  assert.deepEqual(kept.map((item) => item.id), ["fresh"]);
  assert.ok(ARCHIVE_RETENTION_MS > 29 * 24 * 60 * 60 * 1000);
});

test("group threads park and reopen the same way as direct chats", () => {
  const group = {
    id: "group-1",
    kind: "group",
    participantIds: ["maven", "researcher"],
    threadId: "group-thread",
    messages: [{ id: "g1", author: "user", text: "Plan this together" }],
    messageQueue: [],
    activities: [],
    previousChats: [],
    chatArchives: [],
  };
  const parked = parkLiveChat(group, { id: "group-thread-1" });
  assert.equal(parked.threadId, null);
  assert.equal(parked.previousChats[0].threadId, "group-thread");
  const opened = openParkedChat({ ...parked, messages: [{ id: "g2", author: "user", text: "New group thread" }], threadId: "group-live" }, "group-thread-1", { id: "group-swap" });
  assert.equal(opened.threadId, "group-thread");
  assert.equal(opened.previousChats[0].threadId, "group-live");
});

test("archivePreview and labels use the last user-visible message", () => {
  assert.equal(archivePreview({ messages: [{ author: "system", text: "Hidden" }, { author: "user", text: "Ship the brief" }] }), "Ship the brief");
  assert.equal(parkedChatTitle({
    messages: [{ author: "user", text: "Weekly account health" }, { author: "bot", text: "Done" }],
    preview: "Done",
  }), "Weekly account health");
  assert.match(formatArchiveLabel({
    archivedAt: "2026-08-17T16:00:00.000Z",
    messages: [{ author: "user", text: "Ship the brief" }],
  }), /Ship the brief/);
});

test("sidebarThreadList puts the live thread first", () => {
  const listed = sidebarThreadList(liveBot({
    chatTitle: "Current task",
    previousChats: [{ id: "old", messages: [{ id: "old-msg", author: "user", text: "Older brief" }] }],
  }));
  assert.equal(listed[0].id, LIVE_THREAD_ID);
  assert.equal(listed[0].current, true);
  assert.equal(listed[0].chatTitle, "Current task");
  assert.equal(listed[1].id, "old");
  assert.deepEqual(sidebarThreadList({ ...emptyLiveChat(), previousChats: [] }), []);
});

test("togglePinnedChat keeps pinned threads above unpinned ones", () => {
  const bot = liveBot({
    previousChats: [{ id: "old", messages: [{ id: "old-msg", author: "user", text: "Older brief" }] }],
  });
  const pinned = togglePinnedChat(bot, "old", { now: Date.parse("2026-09-14T12:00:00Z") });
  assert.equal(pinned.previousChats[0].pinned, true);
  assert.equal(pinned.previousChats[0].pinnedAt, "2026-09-14T12:00:00.000Z");
  const listed = sidebarThreadList(pinned);
  assert.equal(listed[0].id, "old");
  assert.equal(listed[0].pinned, true);
  assert.equal(listed[1].id, LIVE_THREAD_ID);
  const livePinned = togglePinnedChat(bot, LIVE_THREAD_ID, { now: Date.parse("2026-09-14T13:00:00Z") });
  assert.equal(livePinned.pinned, true);
  assert.equal(sidebarThreadList(livePinned)[0].id, LIVE_THREAD_ID);
  const unpinned = togglePinnedChat(pinned, "old", { now: Date.parse("2026-09-14T14:00:00Z") });
  assert.equal(unpinned.previousChats[0].pinned, false);
  assert.equal(unpinned.previousChats[0].pinnedAt, null);
});

test("archiveLiveToArchives moves the live thread into archives", () => {
  const archived = archiveLiveToArchives(liveBot(), { id: "live-1", archivedAt: "2026-08-21T12:00:00.000Z" });
  assert.equal(hasLiveChat(archived), false);
  assert.equal(archived.chatArchives[0].id, "live-1");
  assert.deepEqual(archived.previousChats, []);
});

test("a thread keeps the git branch it last ran on through parking and reopening", async () => {
  const { codebaseThreads } = await import("../src/codebases.js");
  const live = liveBot({ status: "idle", runId: null, gitBranch: "feature-x", model: "sonnet", providerId: "claude-code" });
  assert.equal(emptyLiveChat().gitBranch, "", "a new thread has no branch yet");
  const parked = parkLiveChat(live, { id: "thread-1", archivedAt: "2026-08-17T12:00:00.000Z" });
  assert.equal(parked.gitBranch, "", "the fresh live thread starts without a branch");
  assert.equal(parked.previousChats[0].gitBranch, "feature-x");
  assert.equal(normalizeChatArchives(parked.previousChats)[0].gitBranch, "feature-x");
  const reopened = openParkedChat(parked, "thread-1");
  assert.equal(reopened.gitBranch, "feature-x");
  const listed = sidebarThreadList(live).find((thread) => thread.current);
  assert.deepEqual([listed.gitBranch, listed.model, listed.providerId], ["feature-x", "sonnet", "claude-code"]);
  const [row] = codebaseThreads({ ...live, kind: "codebase" });
  assert.deepEqual([row.branch, row.model, row.providerId], ["feature-x", "sonnet", "claude-code"]);
});

test("archiving the open thread moves to the next one down, or up when it was last", () => {
  const list = [{ id: "a" }, { id: "live", current: true }, { id: "b" }];
  assert.equal(threadAfterArchive(list), "b");
  assert.equal(threadAfterArchive([{ id: "a" }, { id: "b" }, { id: "live", current: true }]), "b", "the last thread opens the closest one above");
  assert.equal(threadAfterArchive([{ id: "live", current: true }]), null, "the only thread leaves an empty new chat");
  assert.equal(threadAfterArchive([{ id: "a" }]), null, "no open thread, nothing to move from");
});

test("Shift+Cmd+D and Shift+Cmd+A archive the open thread with Undo and never archive a working run", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /\} else if \(type === "archive-thread"\) \{\s*archiveCurrentThread\(\);/);
  assert.match(app, /if \(isRunningStatus\(bot\.status\)\) \{\s*flashNotice\(\{ tone: "neutral", title: "This thread is still working", detail: "Stop the run before closing it\." \}\);\s*return;/);
  assert.match(app, /const nextId = viewingAgentWorkspace && botId === selectedId\s*\? threadAfterArchive\(codebaseThreads\(bot\)\)/, "closing the open thread from any Close control queues the next one in sidebar order");
  assert.match(app, /await archiveParkedBotChat\(bot\.id, LIVE_THREAD_ID\);/, "the existing archive path keeps the Undo toast");
  assert.match(app, /if \(!pending\.moved && hasLiveChat\(bot\)\) return;\s*pendingOpenThreadRef\.current = null;\s*openParkedBotChat\(pending\.botId, pending\.threadId\);/, "the next thread opens only after the archive has rendered");
  assert.match(app, /title=\{thread\.current \? "Mark as done \(⇧⌘D\)" : "Mark as done"\}/);
  assert.equal(app.match(/<Check size=\{14\} \/>/g)?.length, 2, "both thread rows close with a checkmark");
  assert.match(app, /label: "Mark as done",\s*icon: Check,/);
  const settings = await readFile(new URL("../src/AppSettingsModal.jsx", import.meta.url), "utf8");
  assert.match(settings, /\{ title: "Mark thread as done", detail: "Opens the next thread; Undo in the toast", keys: \[MOD, "shift", "D"\], alternateKeys: \[MOD, "shift", "A"\] \}/, "the shortcut is listed in Settings");
});

test("renameThread names the live or a parked thread, and a blank name restores the automatic title", () => {
  const conversation = liveBot({ previousChats: [{ id: "p1", messages: [{ id: "m", author: "user", text: "Fix the build" }], chatTitle: "Fix the build", chatTitleSource: "auto" }] });
  const live = renameThread(conversation, LIVE_THREAD_ID, "  Release prep  ");
  assert.deepEqual([live.chatTitle, live.chatTitleSource], ["Release prep", "user"]);
  const parked = renameThread(conversation, "p1", "Build fix");
  assert.deepEqual([parked.previousChats[0].chatTitle, parked.previousChats[0].chatTitleSource], ["Build fix", "user"]);
  assert.equal(parkedChatTitle(normalizeChatArchives(parked.previousChats)[0]), "Build fix");
  const cleared = renameThread(parked, "p1", "   ");
  assert.equal(parkedChatTitle(normalizeChatArchives(cleared.previousChats)[0]), "Fix the build", "blank falls back to the automatic title");
  assert.equal(renameThread(conversation, "missing", "x"), conversation);
});

test("Code threads have a right-click menu with rename, pin, unread, branch copy, and archive", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const menu = await readFile(new URL("../src/ContextMenu.jsx", import.meta.url), "utf8");
  assert.match(app, /onContextMenu=\{\(event\) => actions\.current\.openMenu\(\{ id: placeId \}, thread, event\)\}/);
  assert.match(app, /event\.key === "ContextMenu" \|\| \(event\.shiftKey && event\.key === "F10"\)\) actions\.current\.openMenu\(\{ id: placeId \}, thread, event\)/, "the keyboard opens it too");
  for (const label of ['"Rename…"', 'contextCodeThread.pinned ? "Unpin" : "Pin"', 'contextCodeThread.unread ? "Mark as read" : "Mark as unread"', '"Copy branch name"', 'label: "Mark as done"']) {
    assert.ok(app.includes(label), label);
  }
  assert.match(app, /setThreadUnread\(current, contextCodeThread\.id, !contextCodeThread\.unread\)/);
  assert.match(app, /disabled: !lastUnreadMessageId\(contextCodeThreadMessages\)/, "a thread with no replies cannot be marked unread");
  assert.match(app, /hint: contextCodeThread\.current && viewingAgentWorkspace && selected\?\.id === contextThreadCodebase\.id \? "⇧⌘D" : undefined/);
  assert.match(app, /updateBot\(botId, \(current\) => openParkedChat\(current, parkedId, \{ id: outgoingId \}\)\);/, "opening a thread does not read it; the visit timer or an interaction does");
  assert.doesNotMatch(app, /updateBot\(codebaseId, \(current\) => setThreadUnread\(current, LIVE_THREAD_ID, false\)\);/, "clicking the open thread does not read it at once; the visit timer or an interaction does");
  assert.match(app, /<Popup open showTitle title="Rename thread"/);
  assert.match(menu, /\{hint \? <kbd className="context-menu__hint" aria-hidden="true">\{hint\}<\/kbd> : null\}/);
});

test("normalizing keeps an already normalized chat's identity", () => {
  const [first] = normalizeChatArchives([{ id: "parked", messages: [{ id: "m1", author: "user", text: "hi" }] }]);
  const [again] = normalizeChatArchives([first]);
  assert.equal(again, first, "saves compare chats by identity, so a rebuild rewrites every parked chat");
});

test("moveThreadBetween hands the live thread to another place without its folder session", () => {
  const source = liveBot({
    id: "codebase-a",
    status: "idle",
    runId: null,
    activityRunId: null,
    thinking: "",
    model: "opus",
    gitBranch: "feature/map",
    chatTitle: "Map polish",
    chatTitleSource: "user",
    branchOrigin: { messageId: "m1", branchMessageId: "x:m1", title: "Old", checkpoint: { file: "/sessions/a.jsonl" } },
    previousChats: [{ id: "parked-a", messages: [{ id: "p", author: "user", text: "Older" }] }],
  });
  const target = { id: "codebase-b", messages: [], previousChats: [{ id: "parked-b", messages: [{ id: "q", author: "user", text: "Theirs" }] }] };

  const moved = moveThreadBetween(source, target, LIVE_THREAD_ID, { id: "moved-1" });

  assert.equal(moved.threadId, "moved-1");
  assert.equal(hasLiveChat(moved.source), false, "the old place opens an empty chat");
  assert.deepEqual(moved.source.previousChats.map((thread) => thread.id), ["parked-a"]);
  assert.deepEqual(moved.target.previousChats.map((thread) => thread.id), ["moved-1", "parked-b"]);
  const thread = moved.target.previousChats[0];
  assert.deepEqual(thread.messages.map((message) => message.id), ["live-msg"]);
  assert.equal(thread.chatTitle, "Map polish");
  assert.equal(thread.model, "opus", "the thread keeps its own model");
  assert.equal(thread.threadId, null, "the runtime session belongs to the old folder");
  assert.equal(thread.gitBranch, "", "the branch belongs to the old repository");
  assert.equal(thread.branchOrigin.checkpoint, null, "the fork checkpoint belongs to the old folder");
  assert.equal(thread.branchOrigin.messageId, "m1");
});

test("moveThreadBetween moves a parked thread and refuses running or same-place moves", () => {
  const source = { id: "agent", messages: [], previousChats: [
    { id: "idle", threadId: "session-1", messages: [{ id: "a", author: "user", text: "Idle" }] },
    { id: "busy", status: "working", runId: "run-9", messages: [{ id: "b", author: "user", text: "Busy" }] },
  ] };
  const target = { id: "codebase-b", messages: [], previousChats: [] };

  const moved = moveThreadBetween(source, target, "idle");
  assert.deepEqual(moved.source.previousChats.map((thread) => thread.id), ["busy"]);
  assert.deepEqual(moved.target.previousChats.map((thread) => thread.id), ["idle"]);
  assert.equal(moved.target.previousChats[0].threadId, null);

  assert.equal(moveThreadBetween(source, target, "busy"), null, "a running thread stays put");
  assert.equal(moveThreadBetween(source, source, "idle"), null);
  assert.equal(moveThreadBetween(source, target, "missing"), null);
  assert.equal(moveThreadBetween(source, target, LIVE_THREAD_ID), null, "an empty live chat has nothing to move");
});

test("the thread menu offers Move to for every other place, off while the thread runs", async () => {
  const { readFile } = await import("node:fs/promises");
  const [app, contextMenu] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/ContextMenu.jsx", import.meta.url), "utf8"),
  ]);
  assert.match(app, /id: "move-to",\s*label: "Move to",\s*icon: Folder,\s*disabled: contextCodeThread\.working \|\| contextCodeThread\.awaiting,/);
  assert.match(app, /submenu: sidebarPlaces\.filter\(\(place\) => place\.id !== contextThreadCodebase\.id\)/);
  assert.match(app, /onSelect: \(\) => moveThreadToPlace\(contextThreadCodebase\.id, contextCodeThread\.id, place\.id\)/);
  assert.match(app, /composerDraftsRef\.current = moveComposerDraft\(composerDraftsRef\.current, composerDraftKey\(sourceId, threadId\), composerDraftKey\(targetId, movedId\)\);/, "the draft follows the thread");
  assert.match(app, /pendingOpenThreadRef\.current = \{ botId: targetId, threadId: movedId, moved: true \};/, "an open thread stays open in its new place");
  assert.match(contextMenu, /setOpenSubmenuId\(childMenu\?\.length && !disabled \? id : null\);/, "a disabled item never opens its submenu");
});
