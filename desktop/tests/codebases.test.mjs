import { archivedChatHistory, groupChatHistory } from "../src/chatHistory.js";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
import { createTeammateRecord } from "../electron/workspace/teammate-tools.mjs";
import {
  codebaseList,
  codebaseLiveSummary,
  codebaseName,
  codebasesByRecentUse,
  codebasesHaveUnread,
  codebaseThreads,
  createCodebaseRecord,
  filterCodebases,
  folderPickerSections,
  findCodebaseByPath,
  isCodebase,
  isWorkConversation,
  liveCodebaseSections,
  newChatConversationId,
  normalizeAppMode,
  normalizeCodebaseGroups,
  normalizeCodebaseGroupAssignments,
  resumeCodebaseId,
  shortenCodebasePath,
  openThreadCountLabel,
  sortCodebaseThreads, workConversations, normalizePinnedCodebaseIds, splitPinnedCodebases, togglePinnedCodebase } from "../src/codebases.js";
import { folderRunInstructions, isFolderRun, loadRepoInstructions, transcriptContext } from "../electron/code/code-mode.mjs";
import { agentPreamble } from "../electron/ai/outpost-harness.mjs";

test("app mode normalizes to work or code", () => {
  assert.equal(normalizeAppMode("code"), "code");
  assert.equal(normalizeAppMode("work"), "work");
  assert.equal(normalizeAppMode("inbox"), "work");
  assert.equal(normalizeAppMode(undefined), "work");
});

test("a codebase record is a folder-bound conversation, not a Work teammate", () => {
  const codebase = createCodebaseRecord("/Users/me/Projects/orbit/", { createTeammateRecord, now: 1000 });
  assert.equal(codebase.kind, "codebase");
  assert.equal(codebase.workspace, "/Users/me/Projects/orbit", "trailing slashes are dropped");
  assert.equal(codebase.name, "orbit");
  assert.deepEqual(codebase.messages, []);
  assert.deepEqual(codebase.previousChats, []);
  assert.equal(codebase.openedAt, 1000);
  assert.equal(isCodebase(codebase), true);
  assert.equal(isWorkConversation(codebase), false);

  const teammate = createTeammateRecord({ id: "orbit", name: "Outpost", role: "Primary" });
  assert.equal(isCodebase(teammate), false);
  assert.equal(isWorkConversation(teammate), true);
  assert.equal(isWorkConversation({ kind: "group", participantIds: [] }), false);
  assert.throws(() => createCodebaseRecord("   ", { createTeammateRecord }), /Choose a folder/);
});

test("codebase lists exclude teammates and sort by most recently added", () => {
  const teammate = createTeammateRecord({ id: "orbit", name: "Outpost", role: "Primary" });
  const older = createCodebaseRecord("/repos/alpha", { createTeammateRecord, now: 100 });
  const newer = createCodebaseRecord("/repos/beta", { createTeammateRecord, now: 200 });
  const bots = [teammate, older, newer];
  assert.deepEqual(codebaseList(bots).map((item) => item.name), ["beta", "alpha"]);
  assert.deepEqual(workConversations(bots).map((item) => item.id), ["orbit"]);
  assert.equal(findCodebaseByPath(bots, "/repos/alpha/")?.id, older.id);
  assert.equal(findCodebaseByPath(bots, "/repos/missing"), null);
});

test("codebases can be grouped under persistent sidebar headings", () => {
  const alpha = createCodebaseRecord("/repos/alpha", { createTeammateRecord, id: "alpha", now: 100 });
  const beta = createCodebaseRecord("/repos/beta", { createTeammateRecord, id: "beta", now: 200 });
  const groups = normalizeCodebaseGroups([
    { id: "work", name: "Work" },
    { id: "work", name: "Duplicate" },
    { id: "empty", name: "Empty" },
    { id: "", name: "Invalid" },
  ]);
  const assignments = normalizeCodebaseGroupAssignments({ alpha: "work", beta: "missing", stale: "work" }, groups, [alpha, beta]);

  assert.deepEqual(groups, [{ id: "work", name: "Work" }, { id: "empty", name: "Empty" }]);
  assert.deepEqual(assignments, { alpha: "work" });
});

test("the picker stays one plain list until there are many folders or a group", () => {
  const folder = (index) => ({ id: `f${index}`, name: `Folder ${String.fromCharCode(90 - index)}`, workspace: `/f${index}`, openedAt: index, lastOpenedAt: 100 - index });
  const shape = (sections) => sections.map((section) => [section.title, Boolean(section.fold), section.folders.map((item) => item.id).join(" ")]);
  const few = [1, 2, 3].map(folder);
  assert.deepEqual(shape(folderPickerSections(few)), [["Folders", false, "f1 f2 f3"]]);
  assert.deepEqual(shape(folderPickerSections(few, { pinnedIds: ["f2"] })), [["Pinned", false, "f2"], ["All folders", false, "f1 f3"]]);

  const many = Array.from({ length: 10 }, (_, index) => folder(index));
  assert.deepEqual(shape(folderPickerSections(many, { pinnedIds: ["f0"] })), [
    ["Pinned", false, "f0"],
    ["Recent", false, "f1 f2 f3 f4 f5"],
    ["All folders", true, "f9 f8 f7 f6 f5 f4 f3 f2 f1 f0"],
  ], "Recent leaves out pinned folders, and the fold holds every folder A to Z");

  const groups = [{ id: "work", name: "Work" }, { id: "empty", name: "Empty" }];
  const grouped = { groups, assignments: { f1: "work", f3: "work" }, pinnedIds: ["f3"] };
  assert.deepEqual(shape(folderPickerSections(few, grouped)), [
    ["Pinned", false, "f3"], ["Recent", false, "f1 f2"], ["Work", true, "f1 f3"], ["Empty", true, ""], ["No group", true, "f2"],
  ], "a group lists all its folders, pinned and recent ones too");
  assert.deepEqual(shape(folderPickerSections(few, { ...grouped, query: "folder" })), [["Matches", false, "f3 f1 f2"]], "a pinned match comes first");
});

test("codebase names and paths shorten for the sidebar", () => {
  assert.equal(codebaseName("/Users/me/Herd/Orbit"), "Orbit");
  assert.equal(codebaseName("C:\\repos\\thing\\"), "thing");
  assert.equal(codebaseName(""), "Codebase");
  assert.equal(shortenCodebasePath("/Users/me/Herd/Orbit", "/Users/me"), "~/Herd/Orbit");
  assert.equal(shortenCodebasePath("/srv/app", "/Users/me"), "/srv/app");
});

test("a cloud thread is marked in the sidebar, chat history and Done", () => {
  const worktree = { path: "/w/a", root: "/w/a", repo: "/repos/alpha", branch: "outpost/a", base: "main" };
  const messages = [{ id: "m1", author: "user", text: "Hi", createdAt: "2026-09-14T11:00:00Z" }];
  const threads = [{ id: "c", messages, worktree: { ...worktree, cloud: true } }, { id: "l", messages, worktree }];
  const codebase = { ...createCodebaseRecord("/repos/alpha", { createTeammateRecord, now: 100 }), previousChats: threads };
  const cloudIds = (items) => items.filter((item) => item.cloud).map((item) => item.id);
  assert.deepEqual(cloudIds(codebaseThreads(codebase)), ["c"]);
  assert.deepEqual(cloudIds(groupChatHistory(threads).flatMap((group) => group.items)), ["c"]);
  assert.deepEqual(cloudIds(archivedChatHistory(threads)), ["c"]);
});

test("codebase threads keep last-activity order when another thread is current", () => {
  const codebase = createCodebaseRecord("/repos/alpha", { createTeammateRecord, now: 100 });
  assert.deepEqual(codebaseThreads(codebase), [], "an empty codebase has no threads yet");
  const now = new Date("2026-09-14T12:00:00Z");
  const newerMessages = [{ id: "m1", author: "user", text: "Fix the login redirect", createdAt: "2026-09-14T11:30:00Z" }];
  const olderMessages = [{ id: "p1", author: "user", text: "Hi", createdAt: "2026-09-14T11:00:00Z" }];
  const active = {
    ...codebase,
    chatTitle: "Fix login redirect",
    messages: newerMessages,
    previousChats: [{ id: "park-1", archivedAt: "2026-09-14T11:00:00Z", chatTitle: "Hi", messages: olderMessages }],
  };
  const threads = codebaseThreads(active, now);
  assert.equal(threads.length, 2);
  assert.deepEqual(threads.map((thread) => thread.title), ["Fix login redirect", "Hi"]);
  assert.equal(threads[0].current, true);
  assert.equal(threads[0].age, "30m");
  assert.equal(threads[0].unread, false, "the open live thread is not unread while selected");
  assert.equal(threads[1].id, "park-1");
  assert.equal(threads[1].current, false);
  assert.equal(threads[1].age, "1h");
  const openedOlder = codebaseThreads({
    ...codebase,
    chatTitle: "Hi",
    messages: olderMessages,
    previousChats: [{ id: "swap", archivedAt: "2026-09-14T11:30:00Z", chatTitle: "Fix login redirect", messages: newerMessages }],
  }, now);
  assert.deepEqual(openedOlder.map((thread) => thread.title), ["Fix login redirect", "Hi"], "opening Hi must not hoist it above the newer thread");
  assert.equal(openedOlder[1].current, true);
  const unreadParked = codebaseThreads({
    ...active,
    previousChats: [{
      id: "park-1",
      lastReadMessageId: "p1",
      messages: [
        { id: "p1", author: "user", text: "Add tests for the parser" },
        { id: "p2", author: "bot", text: "Added." },
      ],
    }],
  }, now, active.id);
  assert.equal(unreadParked[0].id, "park-1", "an unread thread rises above newer read ones");
  assert.equal(unreadParked[0].unread, true);
  const pinnedParked = codebaseThreads({
    ...active,
    previousChats: [{
      id: "park-1",
      pinned: true,
      pinnedAt: "2026-09-14T10:00:00Z",
      messages: [{ id: "p1", author: "user", text: "Add tests for the parser" }],
    }],
  }, now, active.id);
  assert.equal(pinnedParked[0].id, "park-1");
  assert.equal(pinnedParked[0].pinned, true);
});

test("sidebar threads sort pinned first, then unread, then by last activity", () => {
  const thread = (id, timestamp, fields = {}) => ({ id, timestamp, pinned: false, pinnedAt: null, unread: false, ...fields });
  const sorted = sortCodebaseThreads([
    thread("old-read", 100),
    thread("new-read", 400),
    thread("old-unread", 200, { unread: true }),
    thread("new-unread", 300, { unread: true }),
    thread("pin-old", 50, { pinned: true, pinnedAt: "2026-09-14T09:00:00Z" }),
    thread("pin-new-unread", 10, { pinned: true, pinnedAt: "2026-09-14T10:00:00Z", unread: true }),
  ]);
  assert.deepEqual(sorted.map((entry) => entry.id), ["pin-new-unread", "pin-old", "new-unread", "old-unread", "new-read", "old-read"]);

  const said = (id, author, at) => ({ id, author, text: id, createdAt: `2026-09-14T${at}:00Z` });
  const folder = {
    ...createCodebaseRecord("/repos/held", { createTeammateRecord, now: 100 }),
    chatTitle: "Opened while unread",
    messages: [said("o1", "user", "08:00"), said("o2", "bot", "08:05")],
    lastReadMessageId: "o2",
    previousChats: [{ id: "newer", chatTitle: "Newer read", lastReadMessageId: "n2", messages: [said("n1", "user", "11:00"), said("n2", "bot", "11:05")] }],
  };
  assert.deepEqual(codebaseThreads(folder, new Date(), folder.id).map((entry) => entry.title), ["Newer read", "Opened while unread"], "a read thread sorts by activity");
  assert.deepEqual(
    codebaseThreads(folder, new Date(), folder.id, { holdOpenUnread: true }).map((entry) => entry.title),
    ["Opened while unread", "Newer read"],
    "the thread opened while unread keeps its place while it stays open",
  );
});

test("codebases report unread for the Code mode tab from any thread", () => {
  const codebase = createCodebaseRecord("/repos/alpha", { createTeammateRecord, now: 100 });
  const read = {
    ...codebase,
    messages: [{ id: "m1", author: "user", text: "Hi" }, { id: "m2", author: "bot", text: "Hello" }],
    lastReadMessageId: "m2",
  };
  assert.equal(codebasesHaveUnread([]), false);
  assert.equal(codebasesHaveUnread([read]), false, "a fully read codebase has no unread");
  assert.equal(codebasesHaveUnread([{ ...read, lastReadMessageId: "m1" }]), true, "an unread live thread counts");
  assert.equal(codebasesHaveUnread([{ ...read, lastReadMessageId: "m1" }], read.id), false, "the open live thread is read");
  const parkedUnread = {
    ...read,
    previousChats: [{
      id: "park-1",
      lastReadMessageId: "p1",
      messages: [{ id: "p1", author: "user", text: "Add tests" }, { id: "p2", author: "bot", text: "Added." }],
    }],
  };
  assert.equal(codebasesHaveUnread([parkedUnread], read.id), true, "an unread parked thread counts even when its codebase is open");
  assert.equal(codebasesHaveUnread([{ ...read, status: "working", lastReadMessageId: "m1" }]), false, "a working run is not unread yet");
  assert.equal(codebasesHaveUnread([{ id: "work", messages: read.messages }]), false, "Work conversations are ignored");
});

test("the live codebase thread is working when the conversation is running", () => {
  const codebase = createCodebaseRecord("/repos/alpha", { createTeammateRecord, now: 100 });
  const now = new Date("2026-09-14T12:00:00Z");
  const running = {
    ...codebase,
    status: "working",
    messages: [{ id: "m1", author: "user", text: "Fix the login redirect", createdAt: "2026-09-14T11:30:00Z" }],
    previousChats: [{ id: "park-1", archivedAt: "2026-09-14T11:00:00Z", chatTitle: "Hi", messages: [{ id: "p1", author: "user", text: "Hi", createdAt: "2026-09-14T11:00:00Z" }] }],
  };
  const threads = codebaseThreads(running, now);
  assert.equal(threads[0].current, true);
  assert.equal(threads[0].working, true);
  assert.equal(threads[1].working, false);
  assert.equal(codebaseThreads({ ...running, status: "idle" }, now)[0].working, false);
});

test("a run is a folder run when it names its codebase, and only the folder lines differ", () => {
  assert.equal(isFolderRun({ codebase: { id: "codebase-1", name: "alpha" } }), true);
  assert.equal(isFolderRun({ codebase: null }), false);
  assert.equal(isFolderRun({ mode: "code" }), false, "the old mode field no longer decides anything");
  assert.equal(isFolderRun({}), false);
  assert.deepEqual(folderRunInstructions({}, "/scratch"), [], "a run with no folder adds no folder lines");

  const folderRequest = { botName: "Outpost", teamworkEnabled: false, codebase: { id: "codebase-1", name: "alpha" } };
  const folder = agentPreamble(folderRequest, undefined, { workingDirectory: "/repos/alpha" }).join("\n");
  const agent = agentPreamble({ botName: "Outpost", teamworkEnabled: false }, undefined, { workingDirectory: "/orbit/workspaces/orbit" }).join("\n");
  for (const preamble of [folder, agent]) {
    assert.match(preamble, /this workspace's Outpost agent/, "one identity in every thread");
    assert.match(preamble, /read, write, edit, bash, grep, find, and ls/, "every thread has file and shell tools");
    assert.match(preamble, /Every thread has the same tools, so do the work in this thread, including Todos, schedules, skills, and memory\./);
    assert.doesNotMatch(preamble, /mode=work|mode=code|belongs to the Work agent|Publishing a canvas belongs/);
    assert.doesNotMatch(preamble, /Outpost teammate/);
  }
  assert.match(folder, /This thread works in the alpha folder at \/repos\/alpha/);
  assert.match(folder, /load_skill with outpost-coding/);
  assert.match(folder, /Commit and push only when the user asks/);
  assert.match(folder, /explain it in the chat: what changed, why, how you verified it/);
  assert.doesNotMatch(folder, /scratch space/);
  assert.match(agent, /This thread has no folder open, so your working folder \(\/orbit\/workspaces\/orbit\) is this agent's own scratch space/);
  assert.doesNotMatch(agent, /Commit and push only when the user asks|outpost-coding/, "commits and the coding procedure come with a folder");
  const readOnly = agentPreamble(folderRequest, undefined, { workingDirectory: "/repos/alpha", canEditFiles: false }).join("\n");
  assert.match(readOnly, /cannot edit files/);
});

test("every run keeps a longer chat thread, and repo instruction files load", async () => {
  const messages = Array.from({ length: 12 }, (_, index) => ({ author: "user", text: `turn ${index + 1}` }));
  const context = transcriptContext(messages, { limit: 10 });
  assert.match(context, /User: turn 3/);
  assert.doesNotMatch(context, /User: turn 2\n/);
  assert.match(context, /User: turn 12/);

  const files = {
    "/repos/alpha/AGENTS.md": "Use bun test.",
    "/repos/alpha/README.md": "Ignore me.",
  };
  const loaded = await loadRepoInstructions("/repos/alpha", {
    readFileImpl: async (path) => {
      if (!files[path]) throw Object.assign(new Error("missing"), { code: "ENOENT" });
      return files[path];
    },
  });
  assert.match(loaded, /Repository instructions from AGENTS.md/);
  assert.match(loaded, /Use bun test/);
  assert.doesNotMatch(loaded, /README/);
});

test("returning to Code resumes the codebase the user was last in", () => {
  const teammate = { id: "writer", name: "Writer" };
  const older = { id: "code-old", kind: "codebase", workspace: "/repo/old", name: "old", openedAt: 1, lastOpenedAt: 50 };
  const newer = { id: "code-new", kind: "codebase", workspace: "/repo/new", name: "new", openedAt: 2, lastOpenedAt: 10 };
  const conversations = [teammate, older, newer];

  assert.equal(resumeCodebaseId(conversations, "code-new"), "code-new");
  assert.equal(resumeCodebaseId(conversations, "writer"), "code-old");
  assert.equal(resumeCodebaseId(conversations, "removed"), "code-old");
  assert.equal(resumeCodebaseId(conversations), "code-old");
  assert.equal(resumeCodebaseId([teammate, { ...older, lastOpenedAt: 0 }, { ...newer, lastOpenedAt: 0 }]), "code-new");
  assert.equal(resumeCodebaseId([teammate]), null);
});

test("Cmd+N restarts the open conversation for the current mode", () => {
  const primary = { id: "orbit-primary", workspaceRole: "primary", name: "Outpost" };
  const teammate = { id: "writer", name: "Writer" };
  const older = { id: "code-old", kind: "codebase", workspace: "/repo/old", name: "old", openedAt: 1 };
  const newer = { id: "code-new", kind: "codebase", workspace: "/repo/new", name: "new", openedAt: 2 };
  const conversations = [teammate, primary, older, newer];

  assert.equal(newChatConversationId(conversations, "code-old", "code"), "code-old");
  assert.equal(newChatConversationId(conversations, "writer", "code"), "code-new");
  assert.equal(newChatConversationId(conversations, "writer", "code", "code-old"), "code-old");
  assert.equal(newChatConversationId([primary], null, "code"), null);

  assert.equal(newChatConversationId(conversations, "writer", "work"), "writer");
  assert.equal(newChatConversationId(conversations, "code-new", "work"), "orbit-primary");
  assert.equal(newChatConversationId(conversations, null, "work"), "orbit-primary");
  assert.equal(newChatConversationId([teammate], null, "work"), "writer");
  assert.equal(newChatConversationId([], null, "work"), null);
});

test("a code thread waiting on a live permission shows as awaiting approval instead of working", () => {
  const codebase = createCodebaseRecord("/repos/awaiting", { createTeammateRecord, now: 100 });
  const waiting = {
    ...codebase,
    status: "working",
    messages: [
      { id: "m1", author: "user", text: "Write a file", createdAt: "2026-09-24T11:00:00Z" },
      { id: "c1", author: "choice", choiceStatus: "pending", livePermission: true, runId: "r1", question: "Allow write?" },
    ],
  };
  const [thread] = codebaseThreads(waiting);
  assert.equal(thread.awaiting, "approval");
  assert.equal(thread.working, false, "the working spinner yields to the approval dot");

  const [asked] = codebaseThreads({ ...waiting, status: "needs-input", messages: waiting.messages.slice(0, 1) });
  assert.equal(asked.awaiting, "input");

  const [running] = codebaseThreads({ ...waiting, messages: waiting.messages.slice(0, 1) });
  assert.equal(running.awaiting, "");
  assert.equal(running.working, true);
});

test("other codebases list under Needs you while they have an open thread, or Running when every open one works", () => {
  const now = new Date("2026-09-14T12:00:00Z");
  const make = (name, fields) => ({ ...createCodebaseRecord(`/repos/${name}`, { createTeammateRecord, now: 100 }), id: name, ...fields });
  const said = (id, author, at) => ({ id, author, text: id, createdAt: `2026-09-14T${at}:00Z` });
  const current = make("current", { messages: [said("c1", "user", "11:50"), said("c2", "bot", "11:55")], lastReadMessageId: "c1" });
  const quiet = make("quiet", { messages: [said("q1", "user", "09:00"), said("q2", "bot", "09:05")], lastReadMessageId: "q2" });
  const unread = make("unread", { messages: [said("u1", "user", "10:00"), said("u2", "bot", "10:05")], lastReadMessageId: "u1" });
  const asking = make("asking", { status: "needs-input", messages: [said("a1", "user", "11:00")] });
  const running = make("running", { status: "working", messages: [said("r1", "user", "11:30")] });
  const both = make("both", {
    status: "working",
    messages: [said("b1", "user", "11:40")],
    previousChats: [{ id: "park", lastReadMessageId: "p1", messages: [said("p1", "user", "08:00"), said("p2", "bot", "08:05")] }],
  });
  const archived = make("archived", {});
  const all = [current, quiet, unread, asking, running, both, archived];

  assert.deepEqual(codebaseLiveSummary(quiet, "current", now), { open: 1, waiting: 0, working: 0, lastActivityAt: Date.parse("2026-09-14T09:05:00Z") });
  assert.deepEqual([codebaseLiveSummary(unread, "current", now).waiting, codebaseLiveSummary(asking, "current", now).waiting], [1, 1]);
  assert.deepEqual([codebaseLiveSummary(both, "current", now).waiting, codebaseLiveSummary(both, "current", now).working], [1, 1]);
  assert.equal(codebaseLiveSummary(both, "current", now).open, 2, "the live chat and the parked thread are both open");
  assert.equal(codebaseLiveSummary(make("empty", {}), "current", now).open, 0, "an empty chat is not a thread yet");

  const live = liveCodebaseSections(all, "current", "current", now);
  assert.deepEqual(live.waiting.map((codebase) => codebase.id), ["both", "asking", "unread", "quiet"], "places waiting on you lead, newest first, then places with read open threads");
  assert.deepEqual(live.running.map((codebase) => codebase.id), ["running"], "a codebase that also waits on you stays under Needs you");
  assert.ok(!live.waiting.concat(live.running).some((codebase) => codebase.id === "archived"), "a codebase with every thread archived is only in the picker");
  assert.deepEqual([live.waitingCount, live.workingCount], [3, 2]);
  assert.equal(live.summaries.current.waiting, 0, "the open thread is read");

  const away = liveCodebaseSections(all, "quiet", "quiet", now);
  assert.ok(away.waiting.some((codebase) => codebase.id === "current"), "the codebase you left joins the list when it has an unread result");
  assert.ok(!away.waiting.concat(away.running).some((codebase) => codebase.id === "quiet"), "the current codebase is never listed");
  const readOnly = liveCodebaseSections([quiet, { ...unread, lastReadMessageId: "u2" }], null, null, now);
  assert.deepEqual(readOnly.waiting.map((codebase) => codebase.id), ["unread", "quiet"], "with nothing waiting, newest activity leads");
  assert.equal(readOnly.waitingCount, 0, "read open threads list under Needs you without adding to the waiting count");
  assert.deepEqual(liveCodebaseSections([], null), { summaries: {}, waiting: [], running: [], runningThreads: [], snoozed: [], waitingCount: 0, workingCount: 0 });
});

test("the open thread count reads (n) after the name, caps at 99+, and hides at zero", () => {
  assert.equal(openThreadCountLabel(4), "(4)");
  assert.equal(openThreadCountLabel(99), "(99)");
  assert.equal(openThreadCountLabel(128), "(99+)");
  assert.equal(openThreadCountLabel(0), "");
  assert.equal(openThreadCountLabel(undefined), "");
});

test("the codebase picker filters by name or folder", () => {
  const alpha = createCodebaseRecord("/repos/clients/alpha", { createTeammateRecord, now: 100 });
  const beta = createCodebaseRecord("/repos/tools/beta", { createTeammateRecord, now: 200 });
  assert.deepEqual(filterCodebases([alpha, beta], ""), [alpha, beta]);
  assert.deepEqual(filterCodebases([alpha, beta], " BET "), [beta]);
  assert.deepEqual(filterCodebases([alpha, beta], "clients"), [alpha]);
  assert.deepEqual(filterCodebases([alpha, beta], "zzz"), []);
});

test("the codebase picker lists the most recently opened codebase first", () => {
  const alpha = { ...createCodebaseRecord("/repos/alpha", { createTeammateRecord, now: 100 }), lastOpenedAt: 900 };
  const beta = createCodebaseRecord("/repos/beta", { createTeammateRecord, now: 500 });
  const gamma = { ...createCodebaseRecord("/repos/gamma", { createTeammateRecord, now: 300 }), lastOpenedAt: 0 };
  assert.deepEqual(codebasesByRecentUse([beta, gamma, alpha]).map((codebase) => codebase.name), ["alpha", "beta", "gamma"], "a codebase never reopened falls back to when it was added");
  const list = [gamma, beta];
  codebasesByRecentUse(list);
  assert.deepEqual(list, [gamma, beta], "the input is not reordered in place");
});

test("pinned codebases lead the picker in pin order and ignore removed ones", () => {
  const list = [
    { id: "a", name: "alpha", workspace: "/a" },
    { id: "b", name: "beta", workspace: "/b" },
    { id: "c", name: "gamma", workspace: "/c" },
  ];
  assert.deepEqual(normalizePinnedCodebaseIds(["c", "", "a", "c", null, 4]), ["c", "a", "4"]);
  assert.deepEqual(normalizePinnedCodebaseIds("nope"), []);
  let pinned = togglePinnedCodebase([], "c");
  pinned = togglePinnedCodebase(pinned, "a");
  assert.deepEqual(pinned, ["c", "a"], "a new pin goes to the end");
  assert.deepEqual(togglePinnedCodebase(pinned, "c"), ["a"], "pinning again unpins");
  assert.deepEqual(togglePinnedCodebase(pinned, ""), ["c", "a"]);

  const split = splitPinnedCodebases(list, ["c", "gone", "a"]);
  assert.deepEqual(split.pinned.map((codebase) => codebase.id), ["c", "a"]);
  assert.deepEqual(split.rest.map((codebase) => codebase.id), ["b"]);
  assert.deepEqual(splitPinnedCodebases(list, []).rest.map((codebase) => codebase.id), ["a", "b", "c"]);
});

test("a folder linked to a Project scopes the full workspace tools to that Project", async () => {
  const binding = { providerId: "orbitos", focus: { databaseId: "projects", databaseSlug: "projects", recordId: "7", title: "Acme" }, context: [] };
  const linkedLines = folderRunInstructions({ codebase: { id: "codebase-1", name: "site" }, workspaceBinding: binding }, "/repos/site").join("\n");
  assert.match(linkedLines, /This folder is linked to a Project\. Keep Todo, Document, and other database work from this thread inside that Project unless the user names another one\./);
  assert.doesNotMatch(folderRunInstructions({ codebase: { id: "codebase-1", name: "site" } }, "/repos/site").join("\n"), /linked to a Project/);

  const [app, main, plugin] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(app, /workspaceBinding: message\.workspaceBinding \|\| codebaseProjectBinding\(requestBot\),/, "folder runs send their Project link");
  assert.match(app, /function codebaseProjectBinding\(bot\) \{\s+const link = isCodebase\(bot\) \? normalizeProjectLink\(bot\.projectLink\) : null;/);
  assert.match(app, /codebase: isCodebase\(requestBot\) \? \{ id: requestBot\.id, name: requestBot\.name, worktree: threadWorktree\(requestBot\) \} : null,/, "a folder thread names its folder instead of a mode");
  assert.doesNotMatch(app, /mode: isCodebase\(requestBot\) \? "code" : "work"/);
  for (const source of [main, plugin]) {
    assert.match(source, /workspaceProviderRegistry\.agentContext\((request|body)\.workspaceBinding[,)]/, "every run loads the workspace the same way");
    assert.match(source, /isFolderRun\((request|body)\) \? workspaceBindingInstruction\((request|body)\.workspaceBinding\) : ""/, "a linked folder's run is told to stay in its Project");
    assert.doesNotMatch(source, /stripWorkspaceContextForCodeRun|codeRunWorkspaceSession/);
  }
});

test("changing a folder keeps the entry and follows the new folder's name", async () => {
  const { changeCodebaseFolder, codebaseFolderConflict, codebaseFolderConflictMessage, parentFolder } = await import("../src/codebaseFolder.js");
  const record = {
    ...createCodebaseRecord("/Users/me/Developer/iOS/HiddenWord", { createTeammateRecord, id: "codebase-hw", now: 1 }),
    routines: [{ id: "routine-1", name: "Nightly" }],
    projectLink: { id: "project-1", name: "BiblePass" },
    previousChats: [
      { id: "thread-1", threadId: "claude-code:abc", worktree: { path: "/Users/me/.orbit/worktrees/hw/a", root: "/Users/me/.orbit/worktrees/hw/a", repo: "/Users/me/Developer/iOS/HiddenWord", branch: "a", base: "main" } },
      { id: "thread-2", threadId: "claude-code:def" },
    ],
  };
  assert.equal(record.role, "Coding agent for the HiddenWord repository.");
  const moved = changeCodebaseFolder(record, "/Users/me/Developer/iOS/Cedar/");
  assert.equal(moved.id, "codebase-hw");
  assert.equal(moved.workspace, "/Users/me/Developer/iOS/Cedar");
  assert.equal(moved.name, "Cedar");
  assert.equal(moved.role, "Coding agent for the Cedar repository.");
  assert.deepEqual(moved.routines, record.routines);
  assert.deepEqual(moved.projectLink, record.projectLink);
  assert.equal(moved.kind, "codebase");
  assert.equal(moved.previousChats[0].threadId, "claude-code:abc");
  assert.equal(moved.previousChats[0].worktree.repo, "/Users/me/Developer/iOS/Cedar");
  assert.equal(moved.previousChats[0].worktree.path, "/Users/me/.orbit/worktrees/hw/a");
  assert.equal(moved.previousChats[1], record.previousChats[1]);

  const custom = changeCodebaseFolder({ ...record, name: "Bible app", role: "Builds the Bible app." }, "/Users/me/Developer/iOS/Cedar");
  assert.equal(custom.name, "Bible app");
  assert.equal(custom.role, "Builds the Bible app.");
  assert.equal(changeCodebaseFolder(record, "/Users/me/Developer/iOS/HiddenWord/"), record);

  const entries = [record, { id: "codebase-other", name: "Cedar", workspace: "/Users/me/Developer/iOS/Cedar", kind: "codebase" }];
  const conflict = codebaseFolderConflict(entries, "codebase-hw", "/Users/me/Developer/iOS/Cedar/");
  assert.equal(conflict?.id, "codebase-other");
  assert.equal(codebaseFolderConflict(entries, "codebase-hw", "/Users/me/Developer/iOS/HiddenWord"), null);
  assert.match(codebaseFolderConflictMessage(conflict, "/Users/me/Developer/iOS/Cedar"), /already open in Outpost as “Cedar”/);

  assert.equal(parentFolder("/Users/me/Developer/iOS/HiddenWord/"), "/Users/me/Developer/iOS");
  assert.equal(parentFolder("/Users"), "/");
});

test("the folder menu offers Change folder for every entry", async () => {
  const source = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(source, /id: "change-folder", label: "Change folder…"/);
  assert.match(source, /pickCodebaseFolder\(\{ defaultPath: parentFolder\(codebase\.workspace\)/);
});

test("Running includes each active thread in this folder and in mixed folders, excluding waits", () => {
  const working = (id, startedAt) => ({
    id, status: "working", chatTitle: id,
    messages: [{ id, author: "bot", work: { startedAt, status: "working" } }],
  });
  const local = { ...working("local", 200), previousChats: [working("parked", 100)] };
  const mixed = { id: "mixed", messages: [{ id: "read", author: "user", text: "Old" }], previousChats: [working("other", 300)] };
  const waiting = { ...working("wait", 400), status: "needs-input" };
  const sections = liveCodebaseSections([local, mixed, waiting], "local");
  assert.deepEqual(sections.runningThreads.map(({ place, thread }) => [place.id, thread.startedAt]), [
    ["mixed", 300], ["local", 200], ["local", 100],
  ]);
  assert.equal(sections.workingCount, 1);
  assert.ok(sections.waiting.includes(mixed));
});

test("Running keeps each folder's runs together, the folder with the newest run first", () => {
  const working = (id, startedAt) => ({
    id, status: "working", chatTitle: id,
    messages: [{ id, author: "bot", work: { startedAt, status: "working" } }],
  });
  const orbit = { ...working("orbit", 400), previousChats: [working("orbit-old", 100)] };
  const squid = { ...working("squid", 300), previousChats: [working("squid-old", 200)] };
  const rows = (places) => liveCodebaseSections(places, "orbit").runningThreads.map(({ place, thread }) => [place.id, thread.startedAt]);
  assert.deepEqual(rows([squid, orbit]), [["orbit", 400], ["orbit", 100], ["squid", 300], ["squid", 200]]);
  const restarted = { ...working("squid", 500), previousChats: [working("squid-old", 200)] };
  assert.deepEqual(rows([orbit, restarted]), [["squid", 500], ["squid", 200], ["orbit", 400], ["orbit", 100]]);
});

test("snoozes follow parked runs through save and reload and do not hide new chats", async () => {
  const { LIVE_THREAD_ID, setThreadSnooze, parkLiveChat, openParkedChat } = await import("../src/chatArchive.js");
  const { updateRunThread } = await import("../src/runThreads.js");
  const { splitWorkspaceState, joinWorkspaceState } = await import("../src/workspaceStateChunks.js");
  const { needsYouQueue } = await import("../src/placeShortcuts.js");
  const source = {
    id: "folder", status: "working", runId: "run", pinned: true,
    messages: [{ id: "q", author: "user", text: "Test" }],
  };
  const now = new Date(1000);
  const sleeping = setThreadSnooze(source, LIVE_THREAD_ID, 2000);
  const parked = parkLiveChat(sleeping, { id: "first" });
  assert.equal(parked.snoozedUntil, null);
  assert.equal(parked.previousChats[0].runId, "run");
  assert.equal(liveCodebaseSections([parked], null, null, now).runningThreads.length, 0);
  const finished = updateRunThread(parked, "run", (thread) => ({
    ...thread, status: "idle", runId: null, messages: [...thread.messages, { id: "reply", author: "bot", text: "Done" }],
  }));
  const { core, chunks } = JSON.parse(JSON.stringify(splitWorkspaceState({ bots: [finished] })));
  const [restored] = joinWorkspaceState(core, (key) => chunks.find((chunk) => chunk.key === key).value).bots;
  const sections = liveCodebaseSections([restored], null, null, now);
  assert.equal(sections.snoozed[0].thread.id, "first");
  assert.equal(sections.summaries.folder.open, 0);
  assert.deepEqual(needsYouQueue([restored], { now }), []);
  assert.equal(needsYouQueue([restored], { now: new Date(2000) }).length, 1);
  const forever = setThreadSnooze(restored, "first", "indefinite");
  assert.equal(codebaseThreads(forever).length, 0);
  const awake = openParkedChat(forever, "first");
  assert.equal(awake.snoozedUntil, null);
  assert.equal(awake.pinned, true);
  assert.equal(awake.messages.at(-1).id, "reply");
});

test("snooze presets use elapsed hours and local calendar boundaries", async () => {
  const { snoozePresets } = await import("../src/threadSnooze.js");
  const sunday = new Date(2026, 2, 8, 1, 45);
  const options = snoozePresets(sunday);
  assert.equal(options[0].until, +sunday + 3600000);
  assert.equal(options[2].until, +new Date(2026, 2, 8, 18));
  assert.equal(options[3].until, +new Date(2026, 2, 9, 9));
  assert.equal(options[4].until, +new Date(2026, 2, 9, 9));
  const monday = snoozePresets(new Date(2026, 2, 9, 18));
  assert.ok(!monday.some(({ label }) => label === "This evening"));
  assert.equal(monday.find(({ label }) => label === "Next week").until, +new Date(2026, 2, 16, 9));
});
