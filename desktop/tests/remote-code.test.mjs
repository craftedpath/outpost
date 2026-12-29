import assert from "node:assert/strict";
import test from "node:test";
import { REMOTE_DIFF_CHARS, remoteCommandGroups, remoteGitDiff, remoteGitPlan, remoteGitStatus } from "../src/remoteCode.js";

test("git status reaches the phone as branch, files, and totals", () => {
  const status = remoteGitStatus({
    ok: true,
    branch: { name: "main", upstream: "origin/main", ahead: 2, behind: 0, detached: false },
    files: [{ path: "src/a.js", originalPath: "", staged: false, unstaged: true, untracked: false, status: "modified" }, { path: "new.txt", untracked: true, status: "untracked" }],
    insertions: 12,
    deletions: 3,
    lastCommit: { hash: "abc" },
  });
  assert.deepEqual(status, {
    git: true,
    head: "abc",
    branch: { name: "main", ahead: 2, behind: 0 },
    files: [{ path: "src/a.js", originalPath: "", status: "modified", untracked: false }, { path: "new.txt", originalPath: "", status: "untracked", untracked: true }],
    insertions: 12,
    deletions: 3,
  });
  assert.equal(remoteGitStatus({ ok: true, branch: { detached: true } }).branch.name, "detached HEAD");
  assert.deepEqual(remoteGitStatus({ ok: false, error: "not a git repository" }), { git: false, error: "not a git repository" });
});

test("a long diff is cut to fit one relay frame", () => {
  assert.deepEqual(remoteGitDiff({ ok: true, patch: "+a\n", truncated: false }), { patch: "+a\n", truncated: false });
  const long = remoteGitDiff({ ok: true, patch: "x".repeat(REMOTE_DIFF_CHARS + 10) });
  assert.equal(long.patch.length, REMOTE_DIFF_CHARS);
  assert.equal(long.truncated, true);
  assert.equal(remoteGitDiff({ ok: false, error: "gone" }).error, "gone");
});

test("Run groups drop the typed row and keep running state", () => {
  const groups = remoteCommandGroups([
    { id: "saved", label: "Saved", entries: [{ id: "p1", command: "npm run dev", source: "saved", running: true, label: "dev" }] },
    { id: "typed", label: "", entries: [{ id: "adhoc:ls", command: "ls", source: "typed", running: false }] },
  ]);
  assert.deepEqual(groups, [{ id: "saved", label: "Saved", entries: [{ id: "p1", command: "npm run dev", source: "saved", running: true }] }]);
});

test("phone git actions commit every changed file and push only when asked or ahead", () => {
  const dirty = { ok: true, branch: { name: "main", ahead: 0 }, files: [{ path: "a.js" }, { path: "b.js" }] };
  assert.deepEqual(remoteGitPlan("commit", dirty), { files: ["a.js", "b.js"], push: false });
  assert.deepEqual(remoteGitPlan("commit-push", dirty), { files: ["a.js", "b.js"], push: true });
  // Nothing to commit, but unpushed commits: Commit & Push still pushes.
  const ahead = { ok: true, branch: { name: "main", ahead: 2 }, files: [] };
  assert.deepEqual(remoteGitPlan("commit-push", ahead), { files: [], push: true });
  assert.throws(() => remoteGitPlan("commit", ahead), /nothing to commit/);
  assert.throws(() => remoteGitPlan("commit-push", { ok: true, branch: { name: "main", ahead: 0 }, files: [] }), /nothing to commit or push/);
  assert.throws(() => remoteGitPlan("commit-push", { ok: true, branch: { detached: true }, files: [{ path: "a.js" }] }), /Check out a branch/);
  assert.throws(() => remoteGitPlan("force-push", dirty), /Unknown git action/);
  assert.throws(() => remoteGitPlan("commit", { ok: false, code: "NOT_A_REPO" }), /isn't a git repository/);
});
