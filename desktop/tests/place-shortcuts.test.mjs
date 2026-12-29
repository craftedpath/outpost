import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { mostRecentThread, needsYouQueue, placeAtShortcut, placeShortcutLabel, placeShortcutOrder, stepNeedsYou, stepSidebarThread } from "../src/placeShortcuts.js";
import { liveCodebaseSections } from "../src/codebases.js";
import { openParkedChat } from "../src/chatArchive.js";

const now = new Date("2026-09-15T12:00:00Z");
const hoursAgo = (hours) => new Date(now.getTime() - hours * 3600000).toISOString();

const places = [
  { id: "late", name: "zeta", openedAt: 30 },
  { id: "agent", name: "Agent", openedAt: 99 },
  { id: "early", name: "alpha", openedAt: 10 },
  { id: "pinned", name: "beta", openedAt: 20 },
];

test("folders run Agent, pinned, then by first opened, never by recent use", () => {
  const order = placeShortcutOrder(places, { agentId: "agent", pinnedIds: ["pinned"] });
  assert.deepEqual(order.map((place) => place.id), ["agent", "pinned", "early", "late"]);
  assert.deepEqual(placeShortcutOrder(places).map((place) => place.id), ["early", "pinned", "late", "agent"], "no agent or pins: first opened first");
});

test("Cmd+Down walks each open thread through Needs you and Running, then wraps", () => {
  let folders = [
    { ...thread("first", 1), id: "home", previousChats: [thread("second", 2)], chatArchives: [thread("done", 1)] },
    { ...thread("idle", 3), id: "agent" },
    { ...thread("running", 1, { working: true }), id: "docs" },
    { ...thread("unread", 4, { unread: true }), id: "client", previousChats: [thread("client older", 5)] },
  ];
  let selectedId = "home";
  let last = null;
  function step(delta) {
    const place = folders.find((folder) => folder.id === selectedId);
    const sections = liveCodebaseSections(folders, selectedId, selectedId, now);
    last = stepSidebarThread(place, sections, { selectedId }, delta, last);
    selectedId = last.placeId;
    folders = folders.map((folder) => {
      if (folder.id !== selectedId) return folder;
      const next = last.thread.current ? folder : openParkedChat(folder, last.thread.id);
      return { ...next, lastReadMessageId: next.messages.at(-1).id };
    });
    return last.thread.title;
  }
  assert.deepEqual(Array.from({ length: 6 }, () => step(1)), ["second", "unread", "client older", "idle", "running", "first"]);
  assert.deepEqual(Array.from({ length: 6 }, () => step(-1)), ["running", "idle", "client older", "unread", "second", "first"]);
});

test("the visible row below wins even when reading a thread changed the order", () => {
  const folder = { ...thread("selected", 1), id: "home", previousChats: [thread("older", 3)] };
  const sections = { waiting: [thread("elsewhere", 2)], running: [] };
  const last = { placeId: folder.id, order: ["home", "elsewhere"] };
  assert.equal(stepSidebarThread(folder, sections, { selectedId: folder.id }, 1, last).thread.title, "older");
});

test("an empty chat can reach the only other thread and a lone open thread stays put", () => {
  const empty = { id: "empty", messages: [] };
  const only = thread("only", 1);
  assert.equal(stepSidebarThread(empty, { waiting: [], running: [] }), null);
  assert.equal(stepSidebarThread(empty, { waiting: [only], running: [] }, { selectedId: empty.id }, -1).placeId, only.id);
  assert.equal(stepSidebarThread(only, { waiting: [], running: [] }, { selectedId: only.id }), null);
});

test("Cmd+1 to 8 pick that folder and Cmd+9 the last", () => {
  const order = placeShortcutOrder(places, { agentId: "agent", pinnedIds: ["pinned"] });
  assert.equal(placeAtShortcut(order, 1).id, "agent");
  assert.equal(placeAtShortcut(order, 3).id, "early");
  assert.equal(placeAtShortcut(order, 7), null);
  assert.equal(placeAtShortcut(order, 9).id, "late");
  assert.equal(placeShortcutLabel(order, "early"), "⌘3");
  const many = Array.from({ length: 11 }, (_, index) => ({ id: `f${index}`, name: `f${index}`, openedAt: index }));
  assert.equal(placeShortcutLabel(many, "f7"), "⌘8");
  assert.equal(placeShortcutLabel(many, "f8"), "", "the ninth of eleven has no key");
  assert.equal(placeShortcutLabel(many, "f10"), "⌘9", "the last folder is Cmd+9");
});

function thread(id, hours, extra = {}) {
  return {
    id,
    chatTitle: id,
    archivedAt: hoursAgo(hours),
    messages: [
      { id: `${id}-q`, author: "user", text: id, createdAt: hoursAgo(hours + 0.1) },
      { id: `${id}-a`, author: "bot", text: "done", createdAt: hoursAgo(hours) },
      ...(extra.choice ? [{ id: `${id}-c`, author: "choice", choiceStatus: "pending", livePermission: extra.choice === "approval", text: "?", createdAt: hoursAgo(hours) }] : []),
    ],
    lastReadMessageId: extra.unread ? null : `${id}-a`,
    status: extra.working ? "working" : "idle",
  };
}

test("Needs you runs approvals, then questions, then unread, oldest first, and skips running threads", () => {
  const folders = [
    { id: "a", name: "a", messages: [], previousChats: [thread("a-unread-new", 1, { unread: true }), thread("a-approval-new", 1, { choice: "approval" }), thread("a-read", 2)] },
    { id: "b", name: "b", messages: [], previousChats: [thread("b-approval-old", 5, { choice: "approval" }), thread("b-input", 3, { choice: "input" }), thread("b-unread-old", 6, { unread: true }), thread("b-working", 0.1, { working: true })] },
  ];
  const queue = needsYouQueue(folders, { now });
  assert.deepEqual(queue.map((entry) => entry.thread.id), ["b-approval-old", "a-approval-new", "b-input", "b-unread-old", "a-unread-new"]);
  assert.deepEqual(queue.map((entry) => entry.reason), ["approval", "approval", "input", "unread", "unread"]);
});

test("Cmd+Left/Right steps the Needs you queue from the open thread", () => {
  const queue = ["x", "y", "z"].map((id) => ({ placeId: "p", thread: { id }, reason: "unread" }));
  assert.equal(stepNeedsYou(queue, { placeId: "p", threadId: "elsewhere" }, 1).thread.id, "x", "forward starts at the most urgent");
  assert.equal(stepNeedsYou(queue, { placeId: "p", threadId: "elsewhere" }, -1).thread.id, "z", "back starts at the least urgent");
  assert.equal(stepNeedsYou(queue, { placeId: "p", threadId: "y" }, 1).thread.id, "z");
  assert.equal(stepNeedsYou(queue, { placeId: "p", threadId: "z" }, 1).thread.id, "x", "wraps");
  assert.equal(stepNeedsYou([queue[0]], { placeId: "p", threadId: "x" }, 1), null, "only the open thread needs you");
  assert.equal(stepNeedsYou([], {}, 1), null);
});

test("the window keys: Cmd+1 to 9, Cmd+Up/Down for open threads, Cmd+Left/Right for Needs you, never while typing", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /if \(\/\^\[1-9\]\$\/\.test\(event\.key\)\) \{\s+event\.preventDefault\(\);\s+placeShortcutsRef\.current\?\.jumpToFolder\(Number\(event\.key\)\);/);
  assert.match(app, /if \(event\.key\.startsWith\("Arrow"\) && !editingText\(event\.target\)\) \{/);
  assert.match(app, /if \(event\.key === "ArrowUp" \|\| event\.key === "ArrowDown"\) placeShortcutsRef\.current\?\.stepThread\(event\.key === "ArrowUp" \? -1 : 1\);\s+else placeShortcutsRef\.current\?\.stepNeedsYouThread\(event\.key === "ArrowLeft" \? -1 : 1\);/);
  assert.match(app, /if \(event\.shiftKey\) \{\s+if \(key === "d"\) \{\s+event\.preventDefault\(\);\s+menuHandlerRef\.current\?\.\(\{ type: "archive-thread" \}\);/);
  assert.match(app, /flashNotice\(\{ title: "Nothing needs you" \}\)/);
  assert.match(app, /folderPickerSections\(placeShortcutOrder\(codebases\), \{/, "a short folder list is in shortcut order");
  assert.match(app, /className="codebase-row__shortcut"/);
});

test("switching folders opens the folder's most recent thread", async () => {
  const threads = [{ id: "old", timestamp: 1 }, { id: "new", timestamp: 5 }, { id: "mid", timestamp: 3 }];
  assert.equal(mostRecentThread(threads).id, "new");
  assert.equal(mostRecentThread([{ id: "parked", timestamp: 5 }, { id: "live", timestamp: 5, current: true }]).id, "live", "a tie keeps the open thread");
  assert.equal(mostRecentThread([]), null);
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /const latest = mostRecentThread\(codebaseThreads\(place, new Date\(\), viewingAgentWorkspace \? selected\?\.id \|\| null : null\)\);\s+snapPanelForSwitch\(\);\s+if \(latest\) \{\s+openFolderThread\(codebaseId, latest\);/);
});

test("switching threads or folders swaps the side panel without the slide", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(app, /function openFolderThread\(codebaseId, thread\) \{\n    snapPanelForSwitch\(\);/, "thread switches snap");
  assert.match(app, /const latest = mostRecentThread\([^\n]+\n    snapPanelForSwitch\(\);/, "folder switches snap");
  assert.match(app, /\$\{panelSnap \? " is-panel-snap" : ""\}/);
  assert.match(app, /const PANEL_SNAP_MS = 500;/, "outlasts the 260ms open and 220ms close");
  assert.match(styles, /\.outpost-shell\.is-panel-snap,\n\.outpost-shell\.is-panel-snap > \.workspace,\n\.outpost-shell\.is-panel-snap > \.inspector,\n\.outpost-shell\.is-panel-snap \.code-sessions,\n\.outpost-shell\.is-panel-snap\.has-inspector \.code-sessions\.is-showing,\n\.outpost-shell\.is-panel-snap \.workspace-header__launch \{ transition: none; \}/);
});

test("the queue remembers the last stop when that thread drops out once read", () => {
  const entry = (id, reason, timestamp) => ({ placeId: "p", thread: { id, timestamp }, reason });
  const queue = [entry("a1", "approval", 1), entry("a2", "approval", 2), entry("q", "input", 3), entry("u2", "unread", 6)];
  const leftU1 = { reason: "unread", timestamp: 5 };
  assert.equal(stepNeedsYou(queue, { placeId: "p", threadId: "live" }, 1, leftU1).thread.id, "u2", "forward continues after the thread just read");
  assert.equal(stepNeedsYou(queue, { placeId: "p", threadId: "live" }, -1, leftU1).thread.id, "q", "back goes to the one before it");
  assert.equal(stepNeedsYou(queue, { placeId: "p", threadId: "live" }, 1, { reason: "unread", timestamp: 9 }).thread.id, "a1", "past the end it wraps");
  assert.equal(stepNeedsYou(queue, { placeId: "p", threadId: "live" }, 1).thread.id, "a1", "with no last stop it starts at the top");
});

test("unread failed threads join Needs you after input and before unread replies, and clear when read", () => {
  const failed = (id, hours, read = false) => ({
    id,
    chatTitle: id,
    archivedAt: hoursAgo(hours),
    messages: [
      { id: `${id}-q`, author: "user", text: id, createdAt: hoursAgo(hours + 0.1) },
      { id: `${id}-e`, author: "error", text: "Timed out", createdAt: hoursAgo(hours) },
    ],
    lastReadMessageId: read ? `${id}-e` : null,
    status: "idle",
  });
  const folders = [
    {
      id: "a",
      ...thread("a-unread", 5, { unread: true }),
      previousChats: [
        failed("a-failed-unread", 2, false),
        failed("a-failed-read", 3, true),
        thread("a-input", 1, { choice: "input" }),
      ],
    },
  ];
  const queue = needsYouQueue(folders, { now });
  assert.deepEqual(queue.map((entry) => [entry.thread.title, entry.reason]), [
    ["a-input", "input"],
    ["a-failed-unread", "failed"],
    ["a-unread", "unread"],
  ]);
});
