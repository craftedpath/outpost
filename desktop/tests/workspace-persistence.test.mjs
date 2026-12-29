import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createWorkspaceDeltaTracker, WORKSPACE_DELTA_FORMAT } from "../src/workspaceStateChunks.js";
import { createWorkspacePersister, WORKSPACE_PERSIST_DELAY_MS, WORKSPACE_STORAGE_KEY, writeWorkspaceState } from "../src/workspacePersistence.js";

function fakeTimers() {
  const timers = new Map();
  let nextId = 1;
  return {
    setTimer(callback, delay) {
      const id = nextId++;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    fire() {
      const pending = [...timers.entries()];
      timers.clear();
      pending.forEach(([, timer]) => timer.callback());
    },
    size: () => timers.size,
  };
}

test("persister coalesces rapid saves into one trailing write of the newest snapshot", () => {
  const timers = fakeTimers();
  const writes = [];
  const persister = createWorkspacePersister({ write: (state) => writes.push(state), setTimer: timers.setTimer, clearTimer: timers.clearTimer });

  persister.schedule({ tick: 1 });
  persister.schedule({ tick: 2 });
  persister.schedule({ tick: 3 });
  assert.equal(writes.length, 0, "nothing is written synchronously");
  assert.equal(timers.size(), 1, "only one timer is armed");

  timers.fire();
  assert.deepEqual(writes, [{ tick: 3 }]);
  assert.equal(persister.hasPending(), false);

  persister.schedule({ tick: 4 });
  timers.fire();
  assert.deepEqual(writes, [{ tick: 3 }, { tick: 4 }]);
});

test("flush writes the pending snapshot immediately and cancels the timer", () => {
  const timers = fakeTimers();
  const writes = [];
  const persister = createWorkspacePersister({ write: (state) => writes.push(state), setTimer: timers.setTimer, clearTimer: timers.clearTimer });

  assert.equal(persister.flush(), false, "flush without pending work is a no-op");
  persister.schedule({ tick: 1 });
  assert.equal(persister.flush(), true);
  assert.deepEqual(writes, [{ tick: 1 }]);
  assert.equal(timers.size(), 0);
  timers.fire();
  assert.deepEqual(writes, [{ tick: 1 }], "the cancelled timer does not write again");
});

test("dispose drops pending work without writing", () => {
  const timers = fakeTimers();
  const writes = [];
  const persister = createWorkspacePersister({ write: (state) => writes.push(state), setTimer: timers.setTimer, clearTimer: timers.clearTimer });
  persister.schedule({ tick: 1 });
  persister.dispose();
  timers.fire();
  assert.equal(writes.length, 0);
  assert.equal(persister.hasPending(), false);
});

test("writeWorkspaceState prefers the Electron bridge and falls back to localStorage", () => {
  const received = [];
  assert.equal(writeWorkspaceState({ a: 1 }, { api: { setState: (state) => { received.push(state); return Promise.resolve({ ok: true }); } }, tracker: createWorkspaceDeltaTracker() }), "ipc");
  assert.deepEqual(received, [{ format: WORKSPACE_DELTA_FORMAT, core: { a: 1, bots: [], chunkKeys: [] }, chunks: {} }]);

  const stored = new Map();
  assert.equal(writeWorkspaceState({ b: 2 }, { api: null, storage: { setItem: (key, value) => stored.set(key, value) } }), "storage");
  assert.equal(stored.get(WORKSPACE_STORAGE_KEY), JSON.stringify({ b: 2 }));

  assert.equal(writeWorkspaceState({ c: 3 }, { api: null, storage: { setItem: () => { throw new Error("quota"); } } }), "failed");
});

test("App routes workspace saves through the persister and flushes on unload", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.ok(WORKSPACE_PERSIST_DELAY_MS > 0);
  assert.match(app, /createWorkspacePersister\(\{ write: writeWorkspaceState \}\)/);
  assert.match(app, /workspacePersisterRef\.current\.schedule\(\{ bots, selectedId, approvals, preferences/);
  assert.doesNotMatch(app, /window\.outpost\.setState\(state\)/, "App no longer writes the whole workspace synchronously on every state change");
  assert.doesNotMatch(app, /localStorage\.setItem\("orbit-workspace"/);
  assert.match(app, /window\.addEventListener\("beforeunload", flush\)/);
  assert.match(app, /window\.addEventListener\("pagehide", flush\)/);
  assert.match(app, /document\.addEventListener\("visibilitychange", flushWhenHidden\)/);
});

test("writeWorkspaceState resends the newest snapshot whole when the main process is missing a chat", async () => {
  const received = [];
  const replies = [{ ok: true }, { ok: false, missing: ["bot/a/archive/old"] }, { ok: true }];
  const api = { setState: (delta) => { received.push(delta); return Promise.resolve(replies.shift()); } };
  const tracker = createWorkspaceDeltaTracker();
  const archive = { id: "old", messages: [{ id: "m1", text: "kept" }] };
  const bot = { id: "a", messages: [], chatArchives: [archive] };

  writeWorkspaceState({ bots: [bot] }, { api, tracker });
  writeWorkspaceState({ bots: [{ ...bot, messages: [{ id: "m2" }] }] }, { api, tracker });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(received.length, 3);
  assert.deepEqual(Object.keys(received[0].chunks).sort(), ["bot/a", "bot/a/archive/old"]);
  assert.deepEqual(Object.keys(received[1].chunks), ["bot/a"], "an unchanged archive is not resent");
  assert.deepEqual(Object.keys(received[2].chunks).sort(), ["bot/a", "bot/a/archive/old"], "the retry carries every chunk");
  assert.deepEqual(received[2].chunks["bot/a"].messages, [{ id: "m2" }], "the retry uses the newest snapshot");
});
