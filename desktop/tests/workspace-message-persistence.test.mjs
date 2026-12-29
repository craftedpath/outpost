import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, stat, writeFile, appendFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workspaceMessagePatch, applyWorkspaceMessagePatch } from "../src/workspaceMessagePatches.js";
import { createWorkspaceDeltaTracker } from "../src/workspaceStateChunks.js";
import { createWorkspaceWriter } from "../src/workspacePersistence.js";
import { createWorkspaceStateStore } from "../electron/workspace/workspace-state-store.mjs";
import { createWorkspaceStateClient } from "../electron/workspace/workspace-state-client.mjs";

function checkpointFile(directory) { return join(directory, `chunk-${createHash("sha256").update("bot/a").digest("hex").slice(0, 32)}.json`); }
function fixture(count = 1000) { return { selectedId: "a", bots: [{ id: "a", messages: Array.from({ length: count }, (_, index) => ({ id: `m${index}`, text: "Historical content ".repeat(100) })) }] }; }

test("message patches preserve duplicate ids, edits, deletions and reorderings", () => {
  const before = [{ id: "duplicate", text: "first" }, { id: "duplicate", text: "second" }, { text: "no id" }];
  const next = [{ ...before[0], text: "updated" }, before[1], before[2]];
  const patch = workspaceMessagePatch(before, next);
  assert.deepEqual(Object.keys(patch.values), ["duplicate"]);
  assert.deepEqual(applyWorkspaceMessagePatch(before, patch), next);
  const trimmed = [next[2], next[0]];
  assert.deepEqual(applyWorkspaceMessagePatch(next, workspaceMessagePatch(next, trimmed)), trimmed);
});

test("a streaming edit sends one message and leaves the old checkpoint untouched", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-message-delta-"));
  try {
    const state = fixture();
    const tracker = createWorkspaceDeltaTracker({ incrementalMessages: true });
    const store = createWorkspaceStateStore({ directory });
    const initial = tracker.next(state); store.save(initial.delta); initial.commit();
    const original = await readFile(checkpointFile(directory), "utf8");
    const next = { ...state, bots: [{ ...state.bots[0], messages: [...state.bots[0].messages.slice(0, -1), { id: "m999", text: "Streaming update" }] }] };
    const update = tracker.next(next);
    assert.equal(Object.keys(update.delta.messagePatches["bot/a"].values).length, 1);
    assert.equal(update.delta.messagePatches["bot/a"].order, undefined);
    assert.equal(update.delta.chunks["bot/a"].messages, undefined);
    assert.ok(JSON.stringify(update.delta).length < 1000);
    assert.deepEqual(store.save(update.delta), { ok: true });
    assert.equal(await readFile(checkpointFile(directory), "utf8"), original);
    assert.deepEqual(createWorkspaceStateStore({ directory }).load(), next);
    assert.deepEqual(await store.loadStartup(), { ...next, bots: [{ ...next.bots[0], previousChats: [], chatArchives: [] }] });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("checkpoint revisions tolerate stale journals, torn final edits and subsequent saves", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-message-recovery-"));
  try {
    let state = fixture(3);
    const tracker = createWorkspaceDeltaTracker({ incrementalMessages: true });
    const store = createWorkspaceStateStore({ directory, checkpointEdits: 2 });
    const save = () => { const update = tracker.next(state); assert.equal(store.save(update.delta).ok, true); update.commit(); };
    save();
    state = { ...state, bots: [{ ...state.bots[0], messages: state.bots[0].messages.slice(1) }] }; save();
    const oldJournal = await readFile(`${checkpointFile(directory)}l`, "utf8");
    state = { ...state, bots: [{ ...state.bots[0], messages: [state.bots[0].messages[1]] }] }; save();
    assert.equal(await readFile(`${checkpointFile(directory)}l`, "utf8"), "");
    await writeFile(`${checkpointFile(directory)}l`, oldJournal);
    assert.deepEqual(createWorkspaceStateStore({ directory }).load(), state, "covered edits cannot resurrect removed messages");
    await appendFile(`${checkpointFile(directory)}l`, '{"revision":3');
    const restarted = createWorkspaceStateStore({ directory });
    state = { ...state, bots: [{ ...state.bots[0], messages: [{ id: "m2", text: "after recovery" }] }] };
    const update = tracker.next(state); assert.equal(restarted.save(update.delta).ok, true);
    assert.deepEqual(createWorkspaceStateStore({ directory }).load(), state);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("the background writer flushes accepted edits in order and reloads legacy files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-message-worker-"));
  let client;
  try {
    const state = fixture(100);
    createWorkspaceStateStore({ directory }).save(state);
    client = createWorkspaceStateClient({ directory });
    assert.deepEqual(await client.loadAsync(), state);
    const tracker = createWorkspaceDeltaTracker({ incrementalMessages: true });
    const initial = tracker.next(state); await client.save(initial.delta); initial.commit();
    const latest = { ...state, bots: [{ ...state.bots[0], messages: [...state.bots[0].messages, { id: "last", text: "latest" }] }] };
    const write = client.save(tracker.next(latest).delta);
    await client.flush();
    assert.equal((await write).ok, true);
    assert.deepEqual(createWorkspaceStateStore({ directory }).load(), latest);
  } finally { await client?.close(); await rm(directory, { recursive: true, force: true }); }
});

test("renderer saves wait for acknowledgement and coalesce newer snapshots", async () => {
  const sent = [];
  let finish;
  const writer = createWorkspaceWriter({ api: { setState: (delta) => { sent.push(delta); return new Promise((resolve) => { finish = resolve; }); } } });
  const state = fixture(3);
  const first = writer.write(state);
  writer.write({ ...state, selectedId: "older" });
  writer.write({ ...state, selectedId: "newest" });
  assert.equal(sent.length, 1);
  finish({ ok: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent.length, 2);
  assert.equal(sent[1].core.selectedId, "newest");
  assert.deepEqual(sent[1].chunks, {});
  finish({ ok: true }); await first;
});

test("failed retries retain the newest snapshot for a later flush", async () => {
  const state = fixture(3);
  let attempts = 0;
  let rejectFirst;
  const sent = [];
  const writer = createWorkspaceWriter({ api: { setState(delta) {
    sent.push(delta);
    attempts += 1;
    if (attempts === 1) return new Promise((_, reject) => { rejectFirst = reject; });
    if (attempts === 2) throw new Error("Disk unavailable");
    return Promise.resolve({ ok: true });
  } } });
  const first = writer.write(state);
  const newest = { ...state, selectedId: "newest" };
  writer.write(newest);
  rejectFirst(new Error("Interrupted save"));
  await first;
  await writer.flush();
  assert.equal(sent.length, 3);
  assert.equal(sent[2].core.selectedId, "newest");
  assert.equal(Object.keys(sent[2].messagePatches["bot/a"].values).length, 3);
});

test("unload submits the newest complete snapshot even with an earlier write in flight", async () => {
  const state = fixture(3);
  let acknowledge;
  let final;
  const writer = createWorkspaceWriter({ api: {
    setState: () => new Promise((resolve) => { acknowledge = resolve; }),
    flushState: (delta) => { final = delta; return { ok: true }; },
  } });
  const writing = writer.write(state);
  writer.write({ ...state, selectedId: "newest" });
  assert.equal(writer.flushOnUnload(), true);
  assert.equal(final.core.selectedId, "newest");
  assert.equal(Object.keys(final.messagePatches["bot/a"].values).length, 3);
  acknowledge({ ok: true });
  await writing;
});

test("writing continues if a window stays open after the final checkpoint", async () => {
  const state = fixture(3);
  let acknowledge;
  const sent = [];
  const writer = createWorkspaceWriter({ api: {
    setState(delta) { sent.push(delta); return sent.length === 1 ? new Promise((resolve) => { acknowledge = resolve; }) : Promise.resolve({ ok: true }); },
    flushState: () => ({ ok: true }),
  } });
  const first = writer.write(state);
  writer.write({ ...state, selectedId: "closing" });
  assert.equal(writer.flushOnUnload(), true);
  writer.write({ ...state, selectedId: "still open" });
  acknowledge({ ok: true });
  await first;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent.length, 2);
  assert.equal(sent[1].core.selectedId, "still open");
  assert.deepEqual(sent[1].chunks, {}, "the final acknowledged checkpoint remains the delta baseline");
});

test("a seeded tracker saves nothing for chats just read from disk", () => {
  const state = fixture(3);
  const tracker = createWorkspaceDeltaTracker({ incrementalMessages: true });
  tracker.seed(state);
  const { delta } = tracker.next(state);
  assert.deepEqual(delta.chunks, {});
  assert.deepEqual(delta.messagePatches, {});
  assert.deepEqual(delta.core.chunkKeys, ["bot/a"]);
});

test("seeded saves apply on top of the stored history", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-workspace-seed-"));
  try {
    const store = createWorkspaceStateStore({ directory });
    const state = fixture(3);
    const first = createWorkspaceDeltaTracker({ incrementalMessages: true }).next(state);
    store.save(first.delta);
    const loaded = createWorkspaceStateStore({ directory }).load();
    const tracker = createWorkspaceDeltaTracker({ incrementalMessages: true });
    tracker.seed(loaded);
    const bot = loaded.bots[0];
    const next = { ...loaded, bots: [{ ...bot, messages: [...bot.messages, { id: "new", text: "added" }] }] };
    const { delta } = tracker.next(next);
    assert.deepEqual(Object.keys(delta.messagePatches["bot/a"].values), ["new"]);
    assert.equal(createWorkspaceStateStore({ directory }).save(delta).ok, true);
    assert.deepEqual(createWorkspaceStateStore({ directory }).load().bots[0].messages, next.bots[0].messages);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("unload sends a delta with the full order, and everything only if it is refused", async () => {
  const state = fixture(3);
  const tracker = createWorkspaceDeltaTracker({ incrementalMessages: true });
  tracker.seed(state);
  const finals = [];
  const writer = createWorkspaceWriter({ tracker, api: {
    setState: () => new Promise(() => {}),
    flushState: (delta) => { finals.push(delta); return { ok: finals.length > 1 }; },
  } });
  const bot = state.bots[0];
  writer.write({ ...state, bots: [{ ...bot, messages: [...bot.messages.slice(0, 2)] }] });
  assert.equal(writer.flushOnUnload(), true);
  assert.deepEqual(finals[0].messagePatches["bot/a"].values, {});
  assert.deepEqual(finals[0].messagePatches["bot/a"].order, ["m0", "m1"]);
  assert.equal(finals.length, 2);
  assert.equal(Object.keys(finals[1].messagePatches["bot/a"].values).length, 2, "the fallback carries the whole chat");
});

test("a chat dropped from the worker cache is reread for its next edit", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-workspace-cache-"));
  try {
    const store = createWorkspaceStateStore({ directory });
    const tracker = createWorkspaceDeltaTracker({ incrementalMessages: true });
    const chats = Array.from({ length: 40 }, (_, index) => ({ id: `chat-${index}`, messages: [{ id: "m0", text: `first ${index}` }] }));
    const state = { bots: [{ id: "a", messages: [], previousChats: chats }] };
    const initial = tracker.next(state);
    assert.equal(store.save(initial.delta).ok, true);
    initial.commit();
    const edited = chats.map((chat, index) => index ? chat : { ...chat, messages: [...chat.messages, { id: "m1", text: "later" }] });
    const update = tracker.next({ bots: [{ ...state.bots[0], previousChats: edited }] });
    assert.equal(store.save(update.delta).ok, true);
    assert.deepEqual(createWorkspaceStateStore({ directory }).load().bots[0].previousChats, edited);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("loading folds a large idle journal into its chat", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-workspace-journal-"));
  try {
    const store = createWorkspaceStateStore({ directory, checkpointBytes: 1024 * 1024 * 16, checkpointEdits: 10_000 });
    const tracker = createWorkspaceDeltaTracker({ incrementalMessages: true });
    let state = { bots: [{ id: "a", messages: [{ id: "m0", text: "start" }] }] };
    const save = () => { const update = tracker.next(state); assert.equal(store.save(update.delta).ok, true); update.commit(); };
    save();
    state = { bots: [{ id: "a", messages: [{ id: "m0", text: "x".repeat(80 * 1024) }] }] };
    save();
    const journal = (await readdir(directory)).find((file) => file.endsWith(".jsonl"));
    assert.ok((await stat(join(directory, journal))).size > 64 * 1024);
    const reader = createWorkspaceStateStore({ directory });
    assert.deepEqual((await reader.loadAsync()).bots, state.bots);
    assert.equal((await stat(join(directory, journal))).size, 0);
    assert.deepEqual(createWorkspaceStateStore({ directory }).load().bots, state.bots);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("preferences load from the core file without reading any chat", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-workspace-preferences-"));
  try {
    const reads = [];
    const store = createWorkspaceStateStore({ directory, readFileAsync: async (file, encoding) => { reads.push(file); return readFile(file, encoding); } });
    const state = { preferences: { accentColor: "white" }, bots: [{ id: "a", messages: [{ id: "m0" }], chatArchives: [{ id: "old", messages: [{ id: "o0" }] }] }] };
    assert.equal(store.save(createWorkspaceDeltaTracker({ incrementalMessages: true }).next(state).delta).ok, true);
    assert.deepEqual(await store.loadPreferences(), { accentColor: "white" });
    assert.deepEqual(reads.map((file) => file.split("/").pop()), ["core.json"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("routines load from bot chunks without reading parked chats", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-workspace-routines-"));
  try {
    const store = createWorkspaceStateStore({ directory });
    const routines = [{ id: "r1", name: "Weekly report" }];
    const state = { bots: [{ id: "a", routines, messages: [{ id: "m0" }], previousChats: [{ id: "parked", messages: [{ id: "p0" }] }] }] };
    assert.equal(store.save(createWorkspaceDeltaTracker({ incrementalMessages: true }).next(state).delta).ok, true);
    assert.deepEqual(await store.loadRoutines(), [{ routines }]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
