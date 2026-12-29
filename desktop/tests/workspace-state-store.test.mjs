import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorkspaceStateStore } from "../electron/workspace/workspace-state-store.mjs";
import { createWorkspaceDeltaTracker, joinWorkspaceState, splitWorkspaceState } from "../src/workspaceStateChunks.js";
import { isArchiveSummary, summarizeArchivedChat } from "../src/workspaceArchiveSummary.js";
import { collectChatImages, setImagesDeleted } from "../src/imageLibrary.js";
import { releaseThreadWorktree } from "../src/threadWorktrees.js";

function workspace() {
  return {
    selectedId: "a",
    preferences: { appMode: "code" },
    bots: [
      {
        id: "a",
        name: "Outpost",
        messages: [{ id: "m1", text: "live" }],
        previousChats: [{ id: "p1", messages: [{ id: "m2", text: "parked" }] }],
        chatArchives: [{ id: "x1", messages: [{ id: "m3", text: "archived" }] }, { id: "x1", messages: [{ id: "m4", text: "same id" }] }],
      },
      { id: "b", kind: "codebase", messages: [] },
    ],
  };
}

async function withDirectory(run) {
  const directory = await mkdtemp(join(tmpdir(), "orbit-workspace-state-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("split and join round-trip a workspace, including chats that share an id", () => {
  const state = workspace();
  const { core, chunks } = splitWorkspaceState(state);
  assert.deepEqual(core.bots, ["bot/a", "bot/b"]);
  assert.equal(new Set(chunks.map((chunk) => chunk.key)).size, chunks.length);
  const values = new Map(chunks.map((chunk) => [chunk.key, chunk.value]));
  assert.deepEqual(joinWorkspaceState(core, (key) => values.get(key)), state);
});

test("join drops a chat whose chunk is unreadable instead of failing the workspace", () => {
  const { core, chunks } = splitWorkspaceState(workspace());
  const values = new Map(chunks.map((chunk) => [chunk.key, chunk.value]));
  values.delete("bot/a/parked/p1");
  const restored = joinWorkspaceState(core, (key) => values.get(key));
  assert.deepEqual(restored.bots[0].previousChats, []);
  assert.equal(restored.bots[0].chatArchives.length, 2);
});

test("the delta tracker sends only chats whose object changed", () => {
  const tracker = createWorkspaceDeltaTracker();
  const state = workspace();
  const first = tracker.next(state);
  first.commit();
  assert.equal(Object.keys(first.delta.chunks).length, 5);

  const streamed = { ...state, bots: [{ ...state.bots[0], messages: [...state.bots[0].messages, { id: "m9", text: "token" }] }, state.bots[1]] };
  const second = tracker.next(streamed);
  assert.deepEqual(Object.keys(second.delta.chunks), ["bot/a"], "a streaming token rewrites the live bot only");
  assert.equal(second.delta.core.chunkKeys.length, 5);

  tracker.reset();
  assert.equal(Object.keys(tracker.next(streamed).delta.chunks).length, 5);
});

test("the store migrates the legacy blob once, keeps a backup, and clears it from settings", async () => {
  await withDirectory(async (directory) => {
    let legacy = workspace();
    let cleared = 0;
    const store = createWorkspaceStateStore({ directory, readLegacy: () => legacy, clearLegacy: () => { legacy = null; cleared += 1; } });
    assert.deepEqual(store.load(), workspace());
    assert.equal(cleared, 1);
    assert.deepEqual(JSON.parse(await readFile(join(directory, "legacy-workspace-backup.json"), "utf8")), workspace());
    assert.deepEqual(store.load(), workspace(), "later loads read the split files");
    assert.deepEqual(createWorkspaceStateStore({ directory }).load(), workspace(), "a new process reads the same state");
  });
});

test("the store applies deltas, refuses ones that reference chats it lacks, and removes deleted chats", async () => {
  await withDirectory(async (directory) => {
    const store = createWorkspaceStateStore({ directory });
    assert.equal(store.load(), null);
    const tracker = createWorkspaceDeltaTracker();
    const state = workspace();

    const first = tracker.next(state);
    first.commit();
    assert.deepEqual(store.save(first.delta), { ok: true });

    const trimmed = { ...state, bots: [{ ...state.bots[0], chatArchives: [] }, state.bots[1]] };
    const second = tracker.next(trimmed);
    second.commit();
    assert.deepEqual(Object.keys(second.delta.chunks), ["bot/a"]);
    assert.deepEqual(store.save(second.delta), { ok: true });
    assert.deepEqual(store.load(), trimmed);
    const files = await readdir(directory);
    assert.equal(files.filter((file) => file.startsWith("chunk-") && file.endsWith(".json")).length, 3, "archived chat checkpoints are deleted with their chats");
    assert.equal(files.filter((file) => file.endsWith(".jsonl")).length, 3, "archived chat journals are deleted too");
    assert.equal(files.some((file) => file.endsWith(".tmp")), false);

    const fresh = createWorkspaceStateStore({ directory: join(directory, "other") });
    const third = tracker.next({ ...trimmed, selectedId: "b" });
    assert.deepEqual(third.delta.chunks, {});
    const refused = fresh.save(third.delta);
    assert.equal(refused.ok, false);
    assert.deepEqual(refused.missing.sort(), ["bot/a", "bot/a/parked/p1", "bot/b"]);
    assert.equal(fresh.load(), null, "a refused delta writes nothing");
  });
});

test("the store still accepts a whole snapshot", async () => {
  await withDirectory(async (directory) => {
    const store = createWorkspaceStateStore({ directory });
    assert.deepEqual(store.save(workspace()), { ok: true });
    assert.deepEqual(store.load(), workspace());
  });
});

test("startup reads only the core and selected chat, then asynchronous hydration summarizes archives without reading archive chunks", async () => {
  await withDirectory(async (directory) => {
    const saved = workspace();
    const reads = [];
    const store = createWorkspaceStateStore({ directory, readFileAsync: async (...args) => {
      reads.push(args[0]);
      return readFile(...args);
    } });
    store.save(saved);
    const preview = await store.loadStartup();
    assert.equal(reads.length, 3, "only core, selected chat checkpoint and selected chat journal are read before the first paint");
    assert.equal(preview.bots.length, 1);
    assert.deepEqual(preview.bots[0].messages, saved.bots[0].messages);
    assert.deepEqual(preview.bots[0].previousChats, []);
    assert.deepEqual(preview.bots[0].chatArchives, []);
    assert.deepEqual(preview.preferences, saved.preferences);

    reads.length = 0;
    const hydrated = await store.loadAsync();
    const archiveChunkFiles = [
      `chunk-${createHash("sha256").update("bot/a/archive/x1").digest("hex").slice(0, 32)}.json`,
      `chunk-${createHash("sha256").update("bot/a/archive/x1#2").digest("hex").slice(0, 32)}.json`,
    ];
    for (const file of archiveChunkFiles) {
      assert.equal(reads.some((path) => path.endsWith(file)), false, `hydration must not read archived chunk ${file}`);
    }
    assert.deepEqual(hydrated.bots[0].messages, saved.bots[0].messages);
    assert.deepEqual(hydrated.bots[0].previousChats, saved.bots[0].previousChats);
    assert.equal(hydrated.bots[0].chatArchives.length, 2);
    assert.equal(hydrated.bots[0].chatArchives.every(isArchiveSummary), true);
    assert.equal(hydrated.bots[0].chatArchives[0].preview, "archived");
    assert.equal(hydrated.bots[0].chatArchives[1].preview, "same id");
    assert.equal(hydrated.bots[0].chatArchives[0].messages, undefined);
    assert.deepEqual(await store.loadArchive({ botId: "a", archiveId: "x1" }), saved.bots[0].chatArchives[0]);
    assert.deepEqual(await store.loadArchive({ key: "bot/a/archive/x1#2" }), saved.bots[0].chatArchives[1]);
    assert.deepEqual(store.load(), saved, "the preview and lazy hydration never trim stored history");
  });
});

test("asynchronous hydration still migrates a legacy workspace", async () => {
  await withDirectory(async (directory) => {
    let legacy = workspace();
    const store = createWorkspaceStateStore({ directory, readLegacy: () => legacy, clearLegacy: () => { legacy = null; } });
    assert.equal(await store.loadStartup(), null);
    const first = await store.loadAsync();
    assert.equal(legacy, null);
    assert.equal(first.bots[0].chatArchives.every(isArchiveSummary), true);
    assert.deepEqual(await store.loadAsync(), first);
    assert.deepEqual(store.load(), workspace(), "full archive messages remain intact on disk");
  });
});

test("lazy archive indexing builds archive-index.json once and subsequent launches skip reading archive files", async () => {
  await withDirectory(async (directory) => {
    const saved = workspace();
    createWorkspaceStateStore({ directory }).save(saved);
    // Simulate upgrading an existing install that has no archive-index.json yet.
    await rm(join(directory, "archive-index.json"), { force: true });

    const coldReads = [];
    const coldStore = createWorkspaceStateStore({
      directory,
      readFileAsync: async (...args) => { coldReads.push(args[0]); return readFile(...args); },
    });
    const cold = await coldStore.loadAsync();
    assert.equal(cold.bots[0].chatArchives.length, 2);
    assert.equal(cold.bots[0].chatArchives.every(isArchiveSummary), true);

    const warmReads = [];
    const warmStore = createWorkspaceStateStore({
      directory,
      readFileAsync: async (...args) => { warmReads.push(args[0]); return readFile(...args); },
    });
    const warm = await warmStore.loadAsync();
    assert.deepEqual(warm, cold);
    assert.ok(warmReads.length < coldReads.length, "warm launch reads fewer files than index build");
    assert.equal(
      warmReads.some((path) => path.endsWith(`chunk-${createHash("sha256").update("bot/a/archive/x1").digest("hex").slice(0, 32)}.json`)),
      false,
      "warm launch never opens archive chunk files",
    );
  });
});

test("saving archive summaries never overwrites full messages on disk, even after tracker reset or metadata edits", async () => {
  await withDirectory(async (directory) => {
    const initial = {
      selectedId: "a",
      bots: [{
        id: "a",
        messages: [{ id: "m1", text: "live" }],
        previousChats: [],
        chatArchives: [{
          id: "arch-1",
          archivedAt: "2026-12-10T10:00:00.000Z",
          chatTitle: "Worktree thread",
          worktree: { path: "/tmp/wt", root: "/tmp/wt", repo: "/tmp/repo", branch: "feat", base: "main" },
          gitBranch: "feat",
          messages: [{ id: "am1", author: "user", text: "Keep every single message" }],
        }],
      }],
    };
    const store = createWorkspaceStateStore({ directory });
    assert.deepEqual(store.save(initial), { ok: true });

    const hydrated = await store.loadAsync();
    assert.equal(isArchiveSummary(hydrated.bots[0].chatArchives[0]), true);

    const tracker = createWorkspaceDeltaTracker({ incrementalMessages: true });
    tracker.seed(hydrated);

    // 1. Force a full resend (tracker.reset) with summaries in memory.
    tracker.reset();
    const resent = tracker.next(hydrated);
    assert.deepEqual(store.save(resent.delta), { ok: true });
    resent.commit();
    assert.deepEqual(store.load().bots[0].chatArchives[0].messages, initial.bots[0].chatArchives[0].messages);

    // 2. Edit mutable metadata (release worktree) on the unloaded summary.
    const released = {
      ...hydrated,
      bots: [releaseThreadWorktree(hydrated.bots[0], "/tmp/wt", { base: "main" })],
    };
    const update = tracker.next(released);
    assert.deepEqual(store.save(update.delta), { ok: true });
    update.commit();
    const onDisk = store.load().bots[0].chatArchives[0];
    assert.equal(onDisk.worktree, null);
    assert.equal(onDisk.gitBranch, "main");
    assert.deepEqual(onDisk.messages, initial.bots[0].chatArchives[0].messages, "metadata merge keeps full archive messages intact");

    // 3. A fresh store that lacks the archive chunk must refuse a summary-only delta.
    const fresh = createWorkspaceStateStore({ directory: join(directory, "empty") });
    tracker.reset();
    const refused = fresh.save(tracker.next(released).delta);
    assert.equal(refused.ok, false);
    assert.ok(refused.missing.includes("bot/a/archive/arch-1"));
  });
});

test("updateArchiveImages and findArchiveByMessageId work on unloaded archives", async () => {
  await withDirectory(async (directory) => {
    const imgUrl = "file:///tmp/orbit/workspace-state/media/" + "a".repeat(64) + ".png";
    const initial = {
      selectedId: "a",
      bots: [{
        id: "a",
        messages: [],
        previousChats: [],
        chatArchives: [{
          id: "arch-img",
          archivedAt: "2026-12-10T10:00:00.000Z",
          chatTitle: "Image chat",
          messages: [{
            id: "branch-src-msg",
            author: "user",
            text: "Look at this",
            createdAt: "2026-12-10T09:50:00.000Z",
            attachments: [{ kind: "image", name: "shot.png", dataUrl: imgUrl }],
          }],
        }],
      }],
    };
    const store = createWorkspaceStateStore({ directory });
    store.save(initial);
    const hydrated = await store.loadAsync();

    // Images page sees images inside unloaded archive summaries.
    const found = collectChatImages(hydrated.bots);
    assert.equal(found.has(imgUrl), true);
    assert.equal(found.get(imgUrl).usedIn[0].chatId, "arch-img");

    // Deleting marks both renderer summary and on-disk archive chunk, and Undo restores both.
    const markedBot = setImagesDeleted(hydrated.bots[0], [imgUrl], true);
    assert.equal(collectChatImages([markedBot]).size, 0);
    assert.deepEqual(await store.updateArchiveImages({ urls: [imgUrl], deleted: true }), { updated: 1 });
    assert.equal(store.load().bots[0].chatArchives[0].messages[0].attachments[0].deleted, true);

    assert.deepEqual(await store.updateArchiveImages({ urls: [imgUrl], deleted: false }), { updated: 1 });
    assert.equal(store.load().bots[0].chatArchives[0].messages[0].attachments[0].deleted, undefined);

    // Legacy branch lookup resolves an unloaded archived chat by message id.
    const branchFound = await store.findArchiveByMessageId({ botId: "a", messageId: "branch-src-msg" });
    assert.deepEqual(branchFound, { id: "arch-img", archived: true, title: "Image chat" });
    assert.equal(summarizeArchivedChat(hydrated.bots[0].chatArchives[0]), hydrated.bots[0].chatArchives[0]);
  });
});

test("the chat cache is held to its size limit but always keeps the chats in use", async () => {
  await withDirectory(async (directory) => {
    const store = createWorkspaceStateStore({ directory, cachedChunkBytes: 1, checkpointEdits: 1 });
    const tracker = createWorkspaceDeltaTracker({ incrementalMessages: true });
    const state = { selectedId: "b0", preferences: {}, bots: Array.from({ length: 6 }, (_, index) => ({ id: `b${index}`, messages: [{ id: `m${index}`, text: "first" }] })) };
    const first = tracker.next(state);
    assert.deepEqual(store.save(first.delta), { ok: true });
    first.commit();

    // Marking each file shows which chats the next edit reads from disk and which come from the cache.
    for (const file of (await readdir(directory)).filter((name) => /^chunk-.*\.json$/.test(name))) {
      const path = join(directory, file);
      await writeFile(path, (await readFile(path, "utf8")).replaceAll('"first"', '"disk"'));
    }
    for (const index of [5, 0]) {
      const bots = state.bots.map((bot, at) => at === index ? { ...bot, messages: [...bot.messages, { id: "new", text: "second" }] } : bot);
      const edit = tracker.next({ ...state, bots });
      assert.ok(edit.delta.messagePatches?.[`bot/b${index}`], "the edit is a patch");
      assert.deepEqual(store.save(edit.delta), { ok: true });
    }
    const saved = createWorkspaceStateStore({ directory }).load();
    assert.equal(saved.bots[5].messages[0].text, "first", "a recent chat stayed cached over the limit");
    assert.equal(saved.bots[0].messages[0].text, "disk", "the oldest chat was dropped and read again");
  });
});
