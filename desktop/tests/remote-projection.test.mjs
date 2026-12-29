import test from "node:test";
import assert from "node:assert/strict";
import { createChoicePromptMessage } from "../src/choicePrompt.js";
import { PRIMARY_AGENT_ID } from "../src/primaryAgent.js";
import { remoteOlderMessages, remotePlaces, remoteThreadProjection } from "../src/remoteProjection.js";
import { createWorkMessage, placeCanvasInWork, updateWorkTranscript } from "../src/workTranscript.js";

const T0 = Date.parse("2026-10-11T10:00:00.000Z");

function agent(overrides = {}) {
  return { id: PRIMARY_AGENT_ID, name: "Outpost", workspaceRole: "primary", messages: [], previousChats: [], status: "idle", ...overrides };
}

function folder(overrides = {}) {
  return { id: "codebase-1", kind: "codebase", name: "orbit", workspace: "/Users/qa/orbit", messages: [], previousChats: [], status: "idle", ...overrides };
}

function runningWorkThread(runId = "run-1") {
  let conversation = {
    status: "working",
    runId,
    messages: [{ id: "user-1", author: "user", text: "Fix the build", createdAt: "2026-10-11T10:00:00.000Z" }, createWorkMessage(runId, T0)],
  };
  conversation = updateWorkTranscript(conversation, { type: "activity", runId, activity: { id: "tool-1", label: "Ran command", detail: "npm test", status: "completed" } }, T0 + 1000);
  conversation = updateWorkTranscript(conversation, { type: "activity", runId, activity: { id: "tool-2", label: "Read file", detail: "src/App.jsx", status: "in_progress" } }, T0 + 2000);
  return conversation;
}

test("places list Agent first, then folders by latest activity, with thread status", () => {
  const working = runningWorkThread();
  const bots = [
    folder({ id: "codebase-old", name: "old", workspace: "/old", messages: [{ id: "m-old", author: "user", text: "Old", createdAt: "2026-10-01T10:00:00.000Z" }] }),
    agent({ ...working }),
    folder({ messages: [{ id: "m-new", author: "user", text: "New work", createdAt: "2026-10-11T09:00:00.000Z" }], previousChats: [{ id: "thread-9", chatTitle: "Parked chat", messages: [{ id: "m-p", author: "user", text: "Earlier", createdAt: "2026-10-10T09:00:00.000Z" }], status: "idle" }] }),
  ];
  const places = remotePlaces(bots, { now: new Date(T0) });
  assert.deepEqual(places.map((place) => [place.id, place.kind, place.name]), [
    [PRIMARY_AGENT_ID, "agent", "Agent"],
    ["codebase-1", "folder", "orbit"],
    ["codebase-old", "folder", "old"],
  ]);
  const [agentPlace, newest] = places;
  assert.equal(agentPlace.threads[0].key, `${PRIMARY_AGENT_ID}|live`);
  assert.equal(agentPlace.threads[0].status, "working");
  assert.equal(agentPlace.threads[0].lineage, "user-1");
  assert.deepEqual(newest.threads.map((thread) => thread.key), ["codebase-1|live", "codebase-1|thread-9"]);
  assert.equal(newest.threads[1].title, "Parked chat");
  assert.equal(newest.path, "/Users/qa/orbit");
});

test("a thread says whether the phone's menu can mark it unread, by the desktop menu's rule", () => {
  const bots = [
    agent({ messages: [{ id: "u1", author: "user", text: "Hi", createdAt: "2026-10-11T09:00:00.000Z" }, { id: "b1", author: "bot", text: "Hello", createdAt: "2026-10-11T09:00:05.000Z" }] }),
    folder({ messages: [{ id: "u2", author: "user", text: "Only a question so far", createdAt: "2026-10-11T09:00:00.000Z" }] }),
  ];
  const [agentPlace, folderPlace] = remotePlaces(bots, { now: new Date(T0) });
  assert.equal(agentPlace.threads[0].canMarkUnread, true);
  assert.equal(folderPlace.threads[0].canMarkUnread, false);
});

test("a working run shows its live status and tool groups, not the private transcript", () => {
  const bots = [agent(runningWorkThread())];
  const thread = remoteThreadProjection(bots, `${PRIMARY_AGENT_ID}|live`);
  assert.equal(thread.status, "working");
  assert.equal(thread.running, true);
  const [user, assistant] = thread.messages;
  assert.deepEqual(user, { id: "user-1", at: "2026-10-11T10:00:00.000Z", kind: "user", text: "Fix the build", attachments: [], pending: false });
  assert.equal(assistant.kind, "assistant");
  assert.equal(assistant.text, "");
  assert.equal(assistant.work.state, "working");
  assert.equal(assistant.work.statusText, "Reading App.jsx");
  assert.equal(assistant.work.statusIcon, "file");
  assert.equal(assistant.work.endedAt, null);
  assert.deepEqual(assistant.work.groups.map((group) => group.summary), ["Ran a command, read a file"]);
  assert.equal(assistant.work.groups[0].icon, "command");
  assert.deepEqual(assistant.work.groups[0].items.map((item) => item.text), ["Ran npm test", "Read App.jsx"]);
  assert.deepEqual(assistant.work.groups[0].items.map(({ verb, target }) => [verb, target]), [["Ran", "npm test"], ["Read", "App.jsx"]]);
});

test("generated images show beside the work and leave the answer's copies out", () => {
  let conversation = runningWorkThread();
  conversation = updateWorkTranscript(conversation, { type: "activity", runId: "run-1", activity: { id: "img-1", label: "Generated image", detail: "nebula", status: "completed", image: { path: "/Users/me/images/nebula.png", prompt: "A nebula" } } }, T0 + 3000);
  conversation = updateWorkTranscript(conversation, { type: "run.item", runId: "run-1", item: { id: "answer", type: "message", phase: "final", text: "Here it is:\n\n![Nebula](/Users/me/images/nebula.png)" } }, T0 + 4000);
  const thread = remoteThreadProjection([agent(conversation)], `${PRIMARY_AGENT_ID}|live`);
  const assistant = thread.messages[1];
  assert.deepEqual(assistant.work.images, [{ id: "img-1", src: "/Users/me/images/nebula.png", prompt: "A nebula" }]);
  assert.equal(assistant.text, "Here it is:");
});

test("viewed images reach the phone as their own group with file paths, and connected tools name their server", () => {
  let conversation = runningWorkThread();
  conversation = updateWorkTranscript(conversation, { type: "activity", runId: "run-1", activity: { id: "mcp-1", kind: "tool", label: "mcp__blender__execute_blender_code", detail: "Using connected tool", server: "Blender", title: "Execute blender code for CLI", status: "completed" } }, T0 + 3000);
  conversation = updateWorkTranscript(conversation, { type: "activity", runId: "run-1", activity: { id: "view-1", kind: "tool", label: "Read file", detail: "/renders/front.png", filePath: "/renders/front.png", status: "completed" } }, T0 + 4000);
  const thread = remoteThreadProjection([agent(conversation)], `${PRIMARY_AGENT_ID}|live`);
  const groups = thread.messages[1].work.groups;
  assert.deepEqual(groups.map((group) => group.kind), ["tools", "images"]);
  assert.equal(groups[0].summary, "Ran a command, read a file, used Blender");
  assert.equal(groups[0].items.at(-1).text, "Execute blender code for CLI");
  assert.deepEqual(groups[1], { id: "view-1", kind: "images", summary: "Viewed an image", items: [{ id: "view-1", src: "/renders/front.png", name: "front.png" }] });
});

test("the phone fetches a viewed image's saved copy when the Read kept one", () => {
  let conversation = runningWorkThread();
  const saved = "file:///Users/me/Library/Application%20Support/Orbit/workspace-state/media/abc.png";
  conversation = updateWorkTranscript(conversation, { type: "activity", runId: "run-1", activity: { id: "view-1", kind: "tool", label: "Read file", detail: "/tmp/shots/dock.png", filePath: "/tmp/shots/dock.png", dataUrl: saved, status: "completed" } }, T0 + 3000);
  conversation = updateWorkTranscript(conversation, { type: "activity", runId: "run-1", activity: { id: "view-2", kind: "tool", label: "Read file", detail: "/tmp/shots/tabs.png", filePath: "/tmp/shots/tabs.png", dataUrl: "data:image/png;base64,AAAA", status: "completed" } }, T0 + 4000);
  const thread = remoteThreadProjection([agent(conversation)], `${PRIMARY_AGENT_ID}|live`);
  const images = thread.messages[1].work.groups.find((group) => group.kind === "images");
  assert.deepEqual(images.items.map((item) => item.src), [saved, "/tmp/shots/tabs.png"], "inline bytes never go to the phone as a src");
});

test("a failed tool step carries its reason and duration, clipped for the phone", () => {
  let conversation = runningWorkThread();
  conversation = updateWorkTranscript(conversation, { type: "activity", runId: "run-1", activity: { id: "tool-3", label: "Ran command", detail: "npm run build", status: "failed", error: `Build failed: ${"x".repeat(900)}`, durationMs: 4200 } }, T0 + 3000);
  const thread = remoteThreadProjection([agent(conversation)], `${PRIMARY_AGENT_ID}|live`);
  const items = thread.messages[1].work.groups.flatMap((group) => group.items);
  const failed = items.find((item) => item.id === "tool-3");
  assert.equal(failed.status, "failed");
  assert.equal(failed.durationMs, 4200);
  assert.ok(failed.error.startsWith("Build failed: "));
  assert.ok(failed.error.length < 620);
  assert.equal("error" in items.find((item) => item.id === "tool-1"), false);
});

test("a finished run shows its final answer and duration", () => {
  let conversation = runningWorkThread();
  conversation = updateWorkTranscript(conversation, { type: "run.item", runId: "run-1", item: { id: "answer", type: "message", phase: "final", text: "The build passes." } }, T0 + 5000);
  conversation = updateWorkTranscript({ ...conversation }, { type: "run.completed", runId: "run-1" }, T0 + 6000);
  const thread = remoteThreadProjection([agent({ ...conversation, status: "idle", runId: null })], `${PRIMARY_AGENT_ID}|live`);
  const assistant = thread.messages[1];
  assert.equal(assistant.text, "The build passes.");
  assert.equal(assistant.work.state, "completed");
  assert.equal(assistant.work.endedAt - assistant.work.startedAt, 5000);
  assert.equal(thread.status, "idle");
});

test("a pending permission shows as an approval with its details", () => {
  const prompt = createChoicePromptMessage({
    id: "choice-1",
    question: "Run this command?",
    choices: ["Allow", "Allow for this chat", "Deny"],
    livePermission: true,
    runId: "run-1",
    permission: { category: "Shell command", icon: "terminal", rows: [{ label: "Command", value: "rm -rf dist", kind: "code" }] },
  });
  const working = runningWorkThread();
  const thread = remoteThreadProjection([agent({ ...working, messages: [...working.messages, prompt] })], `${PRIMARY_AGENT_ID}|live`);
  assert.equal(thread.status, "approval");
  const projected = thread.messages.at(-1);
  assert.equal(projected.kind, "prompt");
  assert.deepEqual(projected.choices, ["Allow", "Allow for this chat", "Deny"]);
  assert.equal(projected.allowCustom, false);
  assert.deepEqual(projected.permission, { category: "Shell command", icon: "terminal", rows: [{ label: "Command", value: "rm -rf dist", kind: "code" }] });
});

test("parked threads resolve by id and missing threads return null", () => {
  const bots = [folder({ previousChats: [{ id: "thread-9", chatTitle: "Parked chat", messages: [{ id: "m-p", author: "user", text: "Earlier" }], status: "idle" }] })];
  const thread = remoteThreadProjection(bots, "codebase-1|thread-9");
  assert.equal(thread.title, "Parked chat");
  assert.equal(thread.placeKind, "folder");
  assert.deepEqual(thread.messages.map((message) => message.text), ["Earlier"]);
  assert.equal(remoteThreadProjection(bots, "codebase-1|thread-404"), null);
  assert.equal(remoteThreadProjection(bots, "teammate-x|live"), null, "only Agent and folders are reachable");
});

test("long threads sync a window and page older messages", () => {
  const messages = Array.from({ length: 75 }, (_, index) => ({ id: `m${index}`, author: index % 2 ? "bot" : "user", text: `Message ${index}` }));
  const bots = [agent({ messages })];
  const thread = remoteThreadProjection(bots, `${PRIMARY_AGENT_ID}|live`);
  assert.equal(thread.messages.length, 60);
  assert.equal(thread.hasOlder, true);
  assert.equal(thread.messages[0].id, "m15");
  const older = remoteOlderMessages(bots, `${PRIMARY_AGENT_ID}|live`, "m15");
  assert.deepEqual(older.messages.map((message) => message.id), Array.from({ length: 15 }, (_, index) => `m${index}`));
  assert.equal(older.hasOlder, false);
});

test("private handoff replies and empty system rows stay off the phone", () => {
  const bots = [agent({ messages: [
    { id: "m1", author: "user", text: "Hi" },
    { id: "m2", author: "bot", text: "secret", privateHandoff: true },
    { id: "m3", author: "system", text: "" },
    { id: "m4", author: "error", text: "Provider failed" },
  ] })];
  const thread = remoteThreadProjection(bots, `${PRIMARY_AGENT_ID}|live`);
  assert.deepEqual(thread.messages.map((message) => [message.id, message.kind]), [["m1", "user"], ["m4", "error"]]);
});

test("threads carry the model the renderer resolves for them", () => {
  const thread = remoteThreadProjection([agent({ messages: [{ id: "m1", author: "user", text: "Hi" }], reasoningEffort: "high" })], `${PRIMARY_AGENT_ID}|live`, {
    describeModel: (conversation) => ({ providerId: "anthropic", model: "claude-opus-5-5", label: "Opus 5.5", effort: conversation.reasoningEffort }),
  });
  assert.deepEqual(thread.model, { providerId: "anthropic", model: "claude-opus-5-5", label: "Opus 5.5", effort: "high" });
  assert.equal(remoteThreadProjection([agent({ messages: [] })], `${PRIMARY_AGENT_ID}|live`).model, null);
});

test("the queue shows what the desktop card shows, and nothing it hides", () => {
  const key = `${PRIMARY_AGENT_ID}|live`;
  const thread = remoteThreadProjection([agent({
    status: "working",
    runId: "run-1",
    queuePaused: true,
    messageQueue: [
      { id: "relay", text: "private relay", prompt: "private relay", internalRelay: true },
      { id: "q1", text: "x".repeat(500), prompt: "x".repeat(500) },
      { id: "q2", text: "look at this", prompt: "look at this", attachments: [{ name: "shot.png", kind: "image", dataUrl: "data:image/png;base64,AAAA" }, { name: "" }], quotes: [{ text: "quoted line", author: "bot" }] },
    ],
  })], key);
  assert.deepEqual(thread.queued.map((item) => item.id), ["q1", "q2"]);
  assert.equal(thread.queue.count, 2);
  assert.equal(thread.queue.paused, true);
  assert.equal(thread.queue.locked, false);
  assert.equal(thread.queued[0].truncated, true);
  assert.ok(thread.queued[0].text.length < 410);
  const [, attached] = thread.queued;
  assert.equal(attached.truncated, false);
  assert.deepEqual(attached.attachments, [{ name: "shot.png", kind: "image" }]);
  assert.deepEqual(attached.quotes, ["quoted line"]);
  assert.equal(JSON.stringify(thread).includes("base64"), false);
});

test("a long queue reports its real size past the rows it sends", () => {
  const messageQueue = Array.from({ length: 60 }, (_, index) => ({ id: `q${index}`, text: `${index}`, prompt: `${index}` }));
  const thread = remoteThreadProjection([agent({ messageQueue })], `${PRIMARY_AGENT_ID}|live`);
  assert.equal(thread.queued.length, 50);
  assert.equal(thread.queue.count, 60);
});

test("a queued message the desktop cannot edit is not editable on the phone", () => {
  const thread = remoteThreadProjection([agent({ messageQueue: [{ id: "q1", text: "shown", prompt: "something else entirely" }] })], `${PRIMARY_AGENT_ID}|live`);
  assert.equal(thread.queued[0].editable, false);
});

test("a pending question locks the queue; a parked thread keeps its own queue state", () => {
  const prompt = createChoicePromptMessage({ question: "Which?", choices: ["A", "B"] });
  const locked = remoteThreadProjection([agent({ messages: [prompt], messageQueue: [{ id: "q1", text: "next", prompt: "next" }] })], `${PRIMARY_AGENT_ID}|live`);
  assert.equal(locked.queue.locked, true);
  const parked = remoteThreadProjection([agent({ previousChats: [{ id: "thread-1", messages: [{ id: "m1", author: "user", text: "Hi" }], status: "idle", queuePaused: true, messageQueue: [{ id: "q9", text: "later", prompt: "later" }] }] })], `${PRIMARY_AGENT_ID}|thread-1`);
  assert.deepEqual(parked.queued.map((item) => item.id), ["q9"]);
  assert.equal(parked.queue.paused, true);
});

test("each place lists its closed chats under done, newest first, for Reopen", () => {
  const bots = [agent({ chatArchives: [
    { id: "closed-2", chatTitle: "Renew the domain", archivedAt: "2026-10-11T08:00:00.000Z", messages: [{ id: "c2", author: "user", text: "Renew", createdAt: "2026-10-11T07:00:00.000Z" }], status: "idle" },
    { id: "closed-1", chatTitle: "Pricing thread", archivedAt: "2026-10-10T08:00:00.000Z", messages: [{ id: "c1", author: "user", text: "Pricing", createdAt: "2026-10-10T07:00:00.000Z" }], status: "idle" },
  ] })];
  const [agentPlace] = remotePlaces(bots, { now: new Date(T0) });
  assert.deepEqual(agentPlace.done.map((thread) => [thread.key, thread.title]), [[`${PRIMARY_AGENT_ID}|closed-2`, "Renew the domain"], [`${PRIMARY_AGENT_ID}|closed-1`, "Pricing thread"]]);
  assert.equal(agentPlace.done[0].updatedAt, Date.parse("2026-10-11T08:00:00.000Z"));
  assert.ok(agentPlace.threads.every((thread) => !thread.key.includes("closed")));
});

const image = (id, status = "completed", extra = {}) => ({ type: "activity", runId: "run-1", activity: { id, kind: "tool", label: "Generated image", detail: id, status, image: { path: status === "completed" ? `/images/${id}.png` : "", prompt: id, size: "1536x1024" }, ...extra } });
const note = (id, text) => ({ type: "run.item", runId: "run-1", item: { id, type: "message", phase: "progress", text } });
const step = (id) => ({ type: "activity", runId: "run-1", activity: { id, kind: "tool", label: "Ran command", detail: id, status: "completed" } });
const play = (conversation, events, at = T0 + 1000) => events.reduce((next, event, index) => updateWorkTranscript(next, event, at + index * 1000), conversation);
const started = () => ({ status: "working", runId: "run-1", messages: [{ id: "user-1", author: "user", text: "Make covers", createdAt: "2026-10-11T10:00:00.000Z" }, createWorkMessage("run-1", T0)] });
const groupsOf = (conversation) => remoteThreadProjection([agent(conversation)], `${PRIMARY_AGENT_ID}|live`).messages.find((message) => message.work).work.groups;

test("a gallery stays where the run made it as later steps land below it", () => {
  let run = play(started(), [note("n1", "First, the covers."), image("a"), image("b")]);
  assert.deepEqual(groupsOf(run).map((group) => group.kind), ["note", "generated"]);
  run = play(run, [note("n2", "Now the page."), step("t1"), image("c"), note("n3", "Checking."), step("t2")], T0 + 10_000);
  const groups = groupsOf(run);
  assert.deepEqual(groups.map((group) => group.kind), ["note", "generated", "note", "tools", "generated", "note", "tools"]);
  assert.deepEqual(groups[1].images.map((item) => item.src), ["/images/a.png", "/images/b.png"]);
  assert.deepEqual(groups[4].images.map((item) => item.src), ["/images/c.png"]);
  assert.equal(new Set(groups.map((group) => group.id)).size, groups.length, "every group keeps its own id");
  // A phone that predates these groups reads them as a step row, and its images from `work.images`.
  assert.deepEqual([groups[1].items, groups[1].count, groups[1].failed], [[], 0, false]);
});

test("a gallery holds its place while images are still generating, and says when one failed", () => {
  const run = play(started(), [image("a"), image("b", "in_progress"), image("c", "failed", { error: "The provider timed out." })]);
  const [gallery] = groupsOf(run).filter((group) => group.kind === "generated");
  assert.deepEqual(gallery.images.map((item) => [item.phase, item.src]), [["done", "/images/a.png"], ["generating", ""], ["failed", ""]]);
  assert.equal(gallery.images[1].aspect, 1.5);
  assert.ok(gallery.images[2].error);
});

test("a canvas shows inside its run with its title, and leaves when it is deleted", () => {
  let run = play(started(), [note("n1", "Comparing them.")]);
  const canvas = { id: "canvas-1", author: "canvas", runId: "run-1", canvas: { id: "icons", title: "Icon comparison" } };
  run = placeCanvasInWork({ ...run, messages: [...run.messages, canvas] }, "run-1", "canvas-1", T0 + 5000);
  run = play(run, [note("n2", "One more check."), step("t1")], T0 + 6000);
  const placed = groupsOf(run).find((group) => group.kind === "canvas");
  assert.deepEqual([placed.messageId, placed.title], ["canvas-1", "Icon comparison"]);
  assert.deepEqual(groupsOf(run).map((group) => group.kind), ["note", "canvas", "note", "tools"]);
  const without = { ...run, messages: run.messages.filter((message) => message.id !== "canvas-1") };
  assert.equal(groupsOf(without).some((group) => group.kind === "canvas"), false);
});

test("rows carry the desktop sidebar's state, start time, snooze and folder color", () => {
  const reply = (id, author = "bot") => [{ id: `${id}-u`, author: "user", text: id, createdAt: "2026-10-11T09:00:00.000Z" }, { id: `${id}-b`, author, text: "Done", createdAt: "2026-10-11T09:00:05.000Z" }];
  const parked = (id, extra) => ({ id, chatTitle: id, status: "idle", messages: reply(id, extra.author), lastReadMessageId: `${id}-b`, ...extra });
  const worktree = { path: "/w/a", root: "/w/a", repo: "/repos/a", branch: "outpost/a", base: "main" };
  const bots = [agent(), folder({
    previousChats: [
      parked("read", {}),
      parked("unread", { lastReadMessageId: "unread-u" }),
      parked("failed", { author: "error", lastReadMessageId: "failed-u" }),
      parked("asleep", { snoozedUntil: T0 + 60_000 }),
      parked("cloud", { worktree: { ...worktree, cloud: true } }),
      { id: "busy", chatTitle: "busy", ...runningWorkThread() },
    ],
    chatArchives: Array.from({ length: 30 }, (_, index) => ({ id: `closed-${index}`, chatTitle: `Closed ${index}`, messages: reply(`c${index}`), worktree: { ...worktree, ...(index === 0 ? { cloud: true } : {}) }, archivedAt: "2026-10-10T09:00:00.000Z" })),
  })];
  const place = remotePlaces(bots, { now: new Date(T0) })[1];
  const row = (id) => place.threads.find((thread) => thread.threadId === id);
  assert.deepEqual(["read", "unread", "failed", "busy"].map((id) => row(id).state), ["", "finished", "failed", "working"]);
  assert.equal(row("busy").startedAt, T0);
  assert.equal(row("asleep").snoozedUntil, T0 + 60_000);
  assert.equal(row("read").snoozedUntil, null);
  assert.match(place.color, /^#[0-9a-f]{6}$/);
  assert.deepEqual(place.threads.filter((thread) => thread.cloud).map((thread) => thread.threadId), ["cloud"]);
  assert.deepEqual(place.done.filter((thread) => thread.cloud).map((thread) => thread.threadId), ["closed-0"]);
  assert.equal(place.done.length, 25);
  assert.equal(place.doneCount, 30, "the heading counts every closed chat, not only the ones sent");
});

test("the phone knows where a folder's chats run", () => {
  const worktree = { path: "/w/fix", root: "/w/fix", repo: "/Users/qa/orbit", branch: "outpost/fix", base: "main", cloud: true };
  const bots = [agent(), folder({ runOn: "cloud", ...runningWorkThread(), previousChats: [{ id: "t1", status: "idle", worktree, messages: [{ id: "m1", author: "user", text: "Fix" }] }] })];
  const [agentPlace, folderPlace] = remotePlaces(bots, { now: new Date(T0) });
  assert.equal("newChatsInCloud" in agentPlace, false);
  assert.equal(folderPlace.newChatsInCloud, true);
  assert.equal(remoteThreadProjection(bots, `${PRIMARY_AGENT_ID}|live`).runPlace, null);
  assert.deepEqual(remoteThreadProjection(bots, "codebase-1|t1").runPlace, { cloud: true, canChange: true });
  assert.deepEqual(remoteThreadProjection(bots, "codebase-1|live").runPlace, { cloud: false, canChange: false });
  assert.deepEqual(remoteThreadProjection(bots, "codebase-1|live", { cloudStarts: new Set(["run-1"]) }).runPlace, { cloud: true, canChange: false }, "it reads Cloud before its machine exists");
});
