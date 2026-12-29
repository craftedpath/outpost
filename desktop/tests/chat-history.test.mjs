import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { chatThreadStatus, chatThreadUnread, archivedChatHistory, chatThreadTimestamp, currentChatTitle, formatChatHistoryAge, groupChatHistory } from "../src/chatHistory.js";
import { parkedChatTitle } from "../src/chatArchive.js";

const now = new Date("2026-09-14T15:00:00Z");
const hoursAgo = (hours) => new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString();

test("chat history ages read like Linear's compact relative stamps", () => {
  assert.equal(formatChatHistoryAge(hoursAgo(0), now), "just now");
  assert.equal(formatChatHistoryAge(new Date(now.getTime() - 5 * 60 * 1000), now), "5m");
  assert.equal(formatChatHistoryAge(hoursAgo(3), now), "3h");
  assert.equal(formatChatHistoryAge(hoursAgo(24 * 2), now), "2d");
  assert.equal(formatChatHistoryAge(hoursAgo(24 * 20), now), "2w");
  assert.equal(formatChatHistoryAge("", now), "");
});

test("pinned threads get their own group above recency buckets", () => {
  const groups = groupChatHistory([
    { id: "old", pinned: true, archivedAt: hoursAgo(24 * 30), messages: [{ id: "m1", author: "user", text: "Keep this", createdAt: hoursAgo(24 * 30) }] },
    { id: "live", current: true, chatTitle: "Invoice follow-up", messages: [{ id: "m2", author: "user", text: "Follow up on the invoice", createdAt: hoursAgo(1) }] },
  ], now);
  assert.deepEqual(groups.map((group) => group.label), ["Pinned", "Today"]);
  assert.equal(groups[0].items[0].id, "old");
  assert.equal(groups[1].items[0].id, "live");
});

test("threads are grouped by recency with the live chat first", () => {
  const threads = [
    { id: "old", archivedAt: hoursAgo(24 * 30), messages: [{ id: "m1", author: "user", text: "Plan the launch", createdAt: hoursAgo(24 * 30) }] },
    { id: "live", current: true, chatTitle: "Invoice follow-up", messages: [{ id: "m2", author: "user", text: "Follow up on the invoice", createdAt: hoursAgo(1) }] },
    { id: "yday", messages: [{ id: "m3", author: "user", text: "Draft the newsletter", createdAt: hoursAgo(26) }] },
    { id: "week", messages: [{ id: "m4", author: "user", text: "Review the proposal", createdAt: hoursAgo(24 * 4) }] },
    { id: "today-2", messages: [{ id: "m5", author: "user", text: "Check the calendar", createdAt: hoursAgo(6) }] },
  ];
  const groups = groupChatHistory(threads, now);
  assert.deepEqual(groups.map((group) => group.label), ["Today", "Yesterday", "This week", "Older"]);
  assert.deepEqual(groups[0].items.map((item) => item.id), ["live", "today-2"]);
  assert.equal(groups[0].items[0].title, "Invoice follow-up");
  assert.equal(groups[0].items[0].current, true);
  assert.equal(groups[0].items[1].title, parkedChatTitle(threads[4]));
  assert.equal(groups[0].items[1].age, "6h");
  assert.equal(groups[3].items[0].title, parkedChatTitle(threads[0]));
});

test("a live chat with no timestamps still lands in Today", () => {
  const groups = groupChatHistory([{ id: "live", current: true, messages: [] }], now);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].id, "today");
  assert.equal(groups[0].items[0].age, "just now");
  assert.equal(chatThreadTimestamp({ messages: [] }), null);
});

test("the header title falls back to the agent name for an empty chat", () => {
  assert.equal(currentChatTitle({ chatTitle: "", messages: [] }, "Outpost"), "Outpost");
  assert.equal(currentChatTitle({ chatTitle: "Quarterly report", messages: [] }, "Outpost"), "Quarterly report");
  const chatted = { chatTitle: "", messages: [{ id: "m", author: "user", text: "Summarize the meeting notes" }] };
  assert.equal(currentChatTitle(chatted, "Outpost"), parkedChatTitle(chatted));
  assert.notEqual(currentChatTitle(chatted, "Outpost"), "Outpost");
});

test("archived chats list newest first with their archive age", () => {
  const archives = [
    { id: "a1", archivedAt: hoursAgo(24 * 3), messages: [{ id: "m", author: "user", text: "Old plan", createdAt: hoursAgo(24 * 5) }] },
    { id: "a2", archivedAt: hoursAgo(2), messages: [] },
    { id: "", archivedAt: hoursAgo(1), messages: [] },
  ];
  const listed = archivedChatHistory(archives, now);
  assert.deepEqual(listed.map((item) => item.id), ["a2", "a1"]);
  assert.equal(listed[0].age, "2h");
  assert.equal(listed[1].age, "3d");
  assert.equal(listed[1].title, parkedChatTitle(archives[0]));
  assert.deepEqual(archivedChatHistory(undefined, now), []);
});

test("chat history items keep live Browser and Terminal flags off by default", () => {
  const groups = groupChatHistory([
    { id: "live", current: true, liveBrowser: true, messages: [{ id: "m1", author: "user", text: "Live thread", createdAt: hoursAgo(3) }] },
    { id: "parked", liveTerminal: true, messages: [{ id: "m2", author: "user", text: "Parked thread", createdAt: hoursAgo(4) }] },
    { id: "idle", messages: [{ id: "m3", author: "user", text: "Idle thread", createdAt: hoursAgo(5) }] },
  ], now);
  assert.equal(groups[0].items[0].liveBrowser, true);
  assert.equal(groups[0].items[0].liveTerminal, false);
  assert.equal(groups[0].items[1].liveBrowser, false);
  assert.equal(groups[0].items[1].liveTerminal, true);
  assert.equal(groups[0].items[2].liveBrowser, false);
  assert.equal(groups[0].items[2].liveTerminal, false);
});

test("archived rows only keep live flags when that archive has a live session", () => {
  const listed = archivedChatHistory([
    { id: "a1", archivedAt: hoursAgo(2), liveBrowser: true, messages: [] },
    { id: "a2", archivedAt: hoursAgo(3), messages: [] },
  ], now);
  assert.equal(listed[0].liveBrowser, true);
  assert.equal(listed[0].liveTerminal, false);
  assert.equal(listed[1].liveBrowser, false);
  assert.equal(listed[1].liveTerminal, false);
});

test("the Chat history menu shows live marks left of age and keeps equal insets", async () => {
  const [menu, styles, app] = await Promise.all([
    readFile(new URL("../src/ChatHistoryMenu.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  ]);
  assert.match(menu, /item\.liveBrowser \? <span className="chat-history__live is-live" aria-label="Browser open"><Globe size=\{12\} \/>/);
  assert.match(menu, /item\.liveTerminal \? <span className="chat-history__live is-live" aria-label="Terminal open"><TerminalWindow size=\{12\} \/>/);
  assert.match(menu, /className="chat-history__item-age">\{item\.age\}<\/span>/);
  assert.ok(menu.indexOf("chat-history__live") < menu.indexOf("chat-history__item-age"), "live marks sit immediately left of age");
  assert.doesNotMatch(menu, /chat-history__new[\s\S]{0,220}chat-history__live/, "New chat has no live marks");
  assert.doesNotMatch(menu, /chat-history__group-label[\s\S]{0,80}chat-history__live/, "group headings have no live marks");
  assert.match(app, /threads=\{sidebarThreadList\(selected\)\}/);
  assert.match(app, /archives=\{selected\.chatArchives \|\| \[\]\}/);
  assert.match(app, /decorateThreads=\{\(items\) => withLivePaneFlags\(items, isCodebase\(selected\) \? codePanes : \{\}, selected\.id, codeSessionScope\)\}/);
  assert.match(styles, /\.chat-history__trigger \{[^}]*padding: 5px 10px;/);
  assert.match(styles, /\.chat-history__surface \{[^}]*--chat-history-inset: 16px;/);
  assert.match(styles, /\.chat-history__heading \{ padding: 8px var\(--chat-history-inset\) 6px;/);
  assert.match(styles, /\.chat-history__new \{[^}]*padding: 6px var\(--chat-history-inset\);/);
  assert.match(styles, /\.chat-history__group-label \{ padding: 6px var\(--chat-history-inset\) 4px;/);
  assert.match(styles, /\.chat-history__item \{[^}]*padding: 6px var\(--chat-history-inset\);/);
  assert.match(styles, /\.chat-history__item-meta \{ display: flex; align-items: center; justify-content: flex-end; gap: 5px;/);
  assert.match(styles, /\.chat-history__live \{[^}]*width: 14px; height: 14px; color: var\(--muted\);/);
  assert.match(styles, /\.chat-history__live\.is-live::after \{ content: ""; position: absolute; top: -1px; right: -1px; width: 4px; height: 4px; border-radius: 50%; background: var\(--success\);/);
});

test("history distinguishes actionable states and unread replies", () => {
  assert.equal(chatThreadStatus({ status: "working", messages: [{ author: "choice", choiceStatus: "pending", livePermission: true }] }), "Needs approval");
  assert.equal(chatThreadStatus({ status: "needs-input", messages: [] }), "Needs input");
  assert.equal(chatThreadStatus({ status: "working", messages: [] }), "Working");
  assert.equal(chatThreadStatus({ messages: [{ work: { status: "failed" } }] }), "Failed");
  assert.equal(chatThreadStatus({ messages: [{ work: { status: "stopped" } }] }), "Stopped");
  assert.equal(chatThreadStatus({ messages: [{ id: "reply", author: "bot" }] }), "Unread");
  assert.equal(chatThreadStatus({ current: true, messages: [{ id: "reply", author: "bot" }] }), "");
  assert.equal(chatThreadStatus({ lastReadMessageId: "reply", messages: [{ id: "reply", author: "bot" }] }), "");
});

test("unread threads get a dot and their own group so the unread one is findable", () => {
  const reply = (id, createdAt) => ({ id, author: "bot", text: "Done", createdAt });
  const threads = [
    { id: "live", current: true, messages: [reply("a", hoursAgo(1))] },
    { id: "read", messages: [reply("b", hoursAgo(2))], lastReadMessageId: "b" },
    { id: "old-unread", messages: [reply("c", hoursAgo(24 * 30))] },
    { id: "stopped-unread", messages: [{ ...reply("d", hoursAgo(24 * 20)), work: { status: "stopped" } }] },
  ];
  const groups = groupChatHistory(threads, now);
  assert.deepEqual(groups.map((group) => group.id), ["unread", "today"]);
  const unread = groups[0].items;
  assert.deepEqual(unread.map((item) => item.id).sort(), ["old-unread", "stopped-unread"]);
  assert.ok(unread.every((item) => item.unread));
  assert.equal(unread.find((item) => item.id === "old-unread").statusLabel, "", "the dot replaces the Unread label");
  assert.equal(unread.find((item) => item.id === "stopped-unread").statusLabel, "Stopped", "other states still show next to the dot");
  assert.equal(groups[1].items.find((item) => item.id === "live").unread, false, "the open thread is never marked");
  assert.equal(chatThreadUnread(threads[0]), false);
  assert.equal(archivedChatHistory([{ id: "closed", messages: [reply("e", hoursAgo(3))], archivedAt: hoursAgo(1) }], now)[0].unread, true);
});
