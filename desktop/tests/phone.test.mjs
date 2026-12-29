import test from "node:test";
import assert from "node:assert/strict";
import { changes } from "../electron/remote/phone-push.mjs";
import { reviewedDiff, verifyReview } from "../src/remoteCode.js";
import { phoneWorkspace } from "../src/remoteWorkspace.js";

const list = (status, key = "live") => [
  { threads: [{ status, key, lineage: "first", title: "private title", preview: "private message" }] },
];
const registration = { token: "phone", activity: "live", watched: ["first"] };
test("no push on sync or move, alert on a question without sending chat text", () => {
  assert.deepEqual(changes(null, list("input"), registration, "mac"), []);
  assert.deepEqual(changes(list("input"), list("input", "parked"), registration, "mac"), []);
  const events = changes(list("working"), list("input"), registration, "mac");
  assert.equal(events.length, 2);
  assert.equal(events[0].payload.route, "mac|first");
  assert.ok(!JSON.stringify(events).includes("private"));
  assert.deepEqual(events[1].payload.aps["content-state"], { running: 0, waiting: 1 });
});
test("completion is opt-in and ends a live activity", () => {
  assert.deepEqual(changes(list("working"), list("idle"), { token: "phone" }, "mac"), []);
  const events = changes(list("working"), list("idle"), registration, "mac");
  assert.equal(events[0].finished, "first");
  assert.equal(events[1].payload.aps.event, "end");
});
test("phone review binds the patch, branch, commit and path, excluding later files", async () => {
  const status = { ok: true, branch: { name: "main" }, lastCommit: { hash: "abc" }, files: [{ path: "a" }, { path: "b" }] };
  const read = async () => ({ ok: true, patch: "+a" });
  const { review } = await reviewedDiff(status, "a", read);
  const selection = { branch: "main", head: "abc", files: { a: review } };
  assert.deepEqual(await verifyReview(status, selection, read), ["a"]);
  assert.deepEqual(await verifyReview(status, { ...selection, files: {} }, read), []);
  await assert.rejects(verifyReview(status, selection, async () => ({ ok: true, patch: "+changed" })));
  await assert.rejects(verifyReview(status, { ...selection, branch: "moved" }, read));
  await assert.rejects(verifyReview(status, { ...selection, files: { b: review } }, read));
  assert.equal(
    (await reviewedDiff(status, "a", async () => ({ ok: true, truncated: true, patch: "partial" }))).review,
    undefined,
  );
});
test("phone workspace uses provider data, limits exposed fields and rejects stale IDs", async () => {
  const database = { id: "db", slug: "work", name: "Todo" };
  const item = { id: "todo", database, title: "Example", data: { note: "private" }, providerId: "account", isDueToday: true };
  let completed, created, started;
  globalThis.window = {
    outpost: {
      listMits: async () => ({ database, providerId: "account", items: [item], candidates: [] }),
      listWorkspaceToday: async () => ({ items: [item] }),
      listWorkspaceProjects: async () => ({ projects: [{ id: "p", name: "Project", providerId: "account" }] }),
      getWorkspaceProject: async () => ({ tasks: [item] }),
      completeMit: async (arg) => (completed = arg),
      getDatabase: async () => ({ database }),
      createDatabaseRecord: async (arg) => (created = arg),
    },
  };
  try {
    const run = (cmd) =>
      phoneWorkspace(
        cmd,
        (t) => (started = t),
        () => {},
      );
    const result = await run({});
    assert.equal(result.tasks.length, 1);
    assert.ok(!JSON.stringify(result).includes("private"));
    await run({ action: "start", projectId: "p", id: "todo" });
    assert.equal(started, item);
    await run({ action: "finish", id: "todo" });
    assert.equal(completed.completed, true);
    await run({ action: "add", title: "New" });
    assert.equal(created.title, "New");
    await assert.rejects(run({ action: "finish", id: "gone" }));
  } finally {
    delete globalThis.window;
  }
});
