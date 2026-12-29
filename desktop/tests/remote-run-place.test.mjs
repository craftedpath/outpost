import test from "node:test";
import assert from "node:assert/strict";
import { runRemoteRunPlaceCommand } from "../src/remoteRunPlace.js";

const worktree = { path: "/w/fix", root: "/w/fix", repo: "/code/app", branch: "outpost/fix", base: "main" };

function setup(overrides = {}, deps = {}) {
  const state = { place: { id: "cb", kind: "codebase", workspace: "/code/app", status: "idle", messages: [], previousChats: [], ...overrides } };
  const deleted = [];
  const run = (threadId, command) => runRemoteRunPlaceCommand({ key: `cb|${threadId}`, ...command }, {
    locate: () => ({ place: state.place, threadId, parked: state.place.previousChats.find((thread) => thread.id === threadId) || null }),
    readPlace: () => state.place,
    updatePlace: (_id, updater) => { state.place = updater(state.place); },
    committed: async () => {},
    cloudAvailable: true,
    ignoredFiles: async () => [],
    deleteMachine: async (root) => { deleted.push(root); },
    ...deps,
  });
  return { state, deleted, run };
}

test("a new chat changes the folder's choice and leaves the open thread alone", async () => {
  const { state, run } = setup({ worktree, threadId: "session-1" });
  await run("new", { cloud: true });
  assert.equal(state.place.runOn, "cloud");
  assert.deepEqual(state.place.worktree, worktree);
  await run("new", { cloud: false });
  assert.equal(state.place.runOn, "mac");
});

test("cloud needs a folder and a Mac with cloud set up", async () => {
  await assert.rejects(setup({}, { cloudAvailable: false }).run("new", { cloud: true }), /Set up cloud threads/);
  await assert.rejects(setup({ kind: "agent" }).run("new", { cloud: true }), /Only chats in a folder/);
});

test("a thread that is working, or started in the shared folder, does not move", async () => {
  await assert.rejects(setup({ worktree, status: "working", runId: "r1" }).run("live", { cloud: true }), /Wait for this turn/);
  await assert.rejects(setup({ threadId: "session-1" }).run("live", { cloud: true }), /stays Local/);
});

test("a parked thread moves both ways, and its machine is deleted first on the way back", async () => {
  const { state, deleted, run } = setup({ previousChats: [{ id: "t1", status: "idle", worktree, threadId: "s", messages: [] }] });
  await run("t1", { cloud: true });
  assert.equal(state.place.previousChats[0].worktree.cloud, true);
  assert.deepEqual(deleted, []);
  await run("t1", { cloud: false });
  assert.equal(state.place.previousChats[0].worktree.cloud, undefined);
  assert.deepEqual(deleted, ["/w/fix"]);
});

test("files only the cloud machine has are named before it is deleted", async () => {
  const cloud = { worktree: { ...worktree, cloud: true } };
  const files = ["a", "b", "c", "d", "e", "f", "g"];
  const listed = setup(cloud, { ignoredFiles: async () => files });
  assert.deepEqual((await listed.run("live", { cloud: false })).confirm, { files: files.slice(0, 6), count: 7, problem: "" });
  assert.deepEqual(listed.deleted, []);
  assert.equal(listed.state.place.worktree.cloud, true);
  await listed.run("live", { cloud: false, discard: true });
  assert.deepEqual(listed.deleted, ["/w/fix"]);
  assert.equal(listed.state.place.worktree.cloud, undefined);

  const failed = setup(cloud, { ignoredFiles: async () => { throw new Error("E2B is offline"); } });
  assert.equal((await failed.run("live", { cloud: false })).confirm.problem, "E2B is offline", "a check that fails also asks");
  assert.deepEqual(failed.deleted, []);
});

test("a slow copy answers the phone and still finishes, or reports a late failure on the Mac", async () => {
  const cloud = { worktree: { ...worktree, cloud: true } };
  let finish;
  const slow = setup(cloud, { waitMs: 5, deleteMachine: () => new Promise((resolve) => { finish = resolve; }) });
  assert.equal((await slow.run("live", { cloud: false })).moving, true);
  assert.equal(slow.state.place.worktree.cloud, true, "it reads Cloud until the files are here");
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(slow.state.place.worktree.cloud, undefined);

  let fail;
  const late = [];
  const broken = setup(cloud, { waitMs: 5, onLateError: (error) => late.push(error.message), deleteMachine: () => new Promise((_resolve, reject) => { fail = reject; }) });
  await broken.run("live", { cloud: false });
  fail(new Error("gone"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(late, ["gone"]);
  assert.equal(broken.state.place.worktree.cloud, true);
});

test("a failed copy keeps the thread in the cloud", async () => {
  const { state, run } = setup({ worktree: { ...worktree, cloud: true } }, { deleteMachine: async () => { throw new Error("Could not copy"); } });
  await assert.rejects(run("live", { cloud: false }), /Could not copy/);
  assert.equal(state.place.worktree.cloud, true);
});
