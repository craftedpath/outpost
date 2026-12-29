import test from "node:test";
import assert from "node:assert/strict";
import { checkLegacyStatus, commitPaths, prepareReview } from "../src/lib/mobileGit.ts";
import { reviewedDiff, verifyReview, remoteGitStatus } from "../../desktop/src/remoteCode.js";

const repo = {
  ok: true, branch: { name: "main", ahead: 1 }, lastCommit: { hash: "abc" },
  files: [{ path: "one.ts" }, { path: "two.ts" }],
};
const status = remoteGitStatus(repo);
const read = file => ({ ok: true, patch: "+" + file.path });
const diff = file => reviewedDiff(repo, file.path, read);

test("Commit & Push without a selection pins every changed file before confirmation", async () => {
  const review = await prepareReview(status, {}, diff);
  assert.deepEqual(commitPaths(status, {}), ["one.ts", "two.ts"]);
  assert.deepEqual(await verifyReview(repo, review, read), ["one.ts", "two.ts"]);
  await assert.rejects(verifyReview(repo, review, () => ({ ok: true, patch: "+changed" })), /changed/);
  await assert.rejects(verifyReview({ ...repo, branch: { name: "other" } }, review, read), /branch changed/);
});

test("a selected diff keeps its original token and excludes other changes", async () => {
  const selection = { "two.ts": (await diff(repo.files[1])).review };
  assert.deepEqual(commitPaths(status, selection), ["two.ts"]);
  const review = await prepareReview(status, selection, () => assert.fail("must not replace a review"));
  assert.deepEqual(await verifyReview(repo, review, read), ["two.ts"]);
  await assert.rejects(prepareReview(status, { missing: "token" }, diff), /selection changed/);
});

test("a failed or incomplete review never becomes a partial commit", async () => {
  for (const bad of [{ patch: "x" }, { review: "t", truncated: true, patch: "x" }, { review: "t", patch: "\n".repeat(2001) }]) {
    await assert.rejects(prepareReview(status, {}, file => file.path === "one.ts" ? diff(file) : bad), /two.ts/);
  }
});

test("push alone includes no files and a legacy Mac must still match the confirmation", async () => {
  const clean = { ...status, files: [] };
  const review = await prepareReview(clean, {}, diff);
  assert.deepEqual(await verifyReview(repo, review, read), []);
  assert.doesNotThrow(() => checkLegacyStatus(status, structuredClone(status)));
  assert.throws(() => checkLegacyStatus(clean, status));
  assert.throws(() => checkLegacyStatus(status, { ...status, branch: { name: "other" } }));
  assert.throws(() => checkLegacyStatus(status, { ...status, insertions: 5 }));
});
