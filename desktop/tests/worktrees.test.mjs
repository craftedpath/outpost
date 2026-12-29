import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createThreadWorktree,
  isOutpostWorktreePath,
  mergeThreadWorktree,
  removeThreadWorktree,
  sweepThreadWorktrees,
  threadWorktreeStatus,
  worktreeLocalPaths,
} from "../electron/code/worktrees.mjs";

const identity = { GIT_AUTHOR_NAME: "Outpost", GIT_AUTHOR_EMAIL: "orbit@example.com", GIT_COMMITTER_NAME: "Outpost", GIT_COMMITTER_EMAIL: "orbit@example.com" };

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...identity } }).trim();
}

async function present(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function workspace() {
  const home = await realpath(await mkdtemp(join(tmpdir(), "orbit-worktrees-")));
  const repo = join(home, "app");
  const worktreesDir = join(home, "worktrees");
  await mkdir(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "orbit@example.com");
  git(repo, "config", "user.name", "Outpost");
  await writeFile(join(repo, ".gitignore"), "node_modules\nvendor\n.env\n*.sqlite\ndist\n");
  await writeFile(join(repo, "app.js"), "one\n");
  await writeFile(join(repo, "other.js"), "other\n");
  await mkdir(join(repo, "desktop"));
  await writeFile(join(repo, "desktop", "main.js"), "desktop\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "Initial");
  return { repo, worktreesDir };
}

async function commitIn(root, file, contents, message = "Change") {
  await writeFile(join(root, file), contents);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", message);
}

test("a thread worktree is a new outpost/ branch from the checked-out commit, outside the repository", async () => {
  const { repo, worktreesDir } = await workspace();
  const worktree = await createThreadWorktree(repo, { title: "Fix the Sidebar unread dot!", worktreesDir });

  assert.equal(worktree.branch, "outpost/fix-the-sidebar-unread-dot");
  assert.equal(worktree.base, "main");
  assert.equal(worktree.repo, repo);
  assert.equal(worktree.path, worktree.root);
  assert.ok(isOutpostWorktreePath(worktree.root, worktreesDir));
  assert.equal(git(worktree.root, "rev-parse", "--abbrev-ref", "HEAD"), "outpost/fix-the-sidebar-unread-dot");
  assert.equal(git(worktree.root, "rev-parse", "HEAD"), git(repo, "rev-parse", "HEAD"));
  assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), "main", "the user's checkout stays on its branch");
  assert.equal(await readFile(join(worktree.root, "app.js"), "utf8"), "one\n");
});

test("two threads with the same title get separate branches and folders", async () => {
  const { repo, worktreesDir } = await workspace();
  const first = await createThreadWorktree(repo, { title: "Same title", worktreesDir });
  const second = await createThreadWorktree(repo, { title: "Same title", worktreesDir });
  assert.notEqual(first.branch, second.branch);
  assert.notEqual(first.root, second.root);
  assert.match(second.branch, /^outpost\/same-title-[a-z0-9]{4}$/);
});

test("a codebase that is a subfolder of its repository keeps working in that subfolder", async () => {
  const { repo, worktreesDir } = await workspace();
  const worktree = await createThreadWorktree(join(repo, "desktop"), { title: "Desktop work", worktreesDir });
  assert.equal(worktree.repo, repo);
  assert.equal(worktree.path, join(worktree.root, "desktop"));
  assert.equal(await readFile(join(worktree.path, "main.js"), "utf8"), "desktop\n");
});

test("dependencies, env files and SQLite databases are copied in; build output is not", async () => {
  const { repo, worktreesDir } = await workspace();
  await mkdir(join(repo, "node_modules", "left-pad"), { recursive: true });
  await writeFile(join(repo, "node_modules", "left-pad", "index.js"), "module.exports = 1;\n");
  await mkdir(join(repo, "desktop", "node_modules"), { recursive: true });
  await writeFile(join(repo, "desktop", "node_modules", "marker"), "nested\n");
  await mkdir(join(repo, "vendor"), { recursive: true });
  await writeFile(join(repo, "vendor", "autoload.php"), "<?php\n");
  await writeFile(join(repo, ".env"), "APP_KEY=secret\n");
  await writeFile(join(repo, "database.sqlite"), "db");
  await mkdir(join(repo, "dist"), { recursive: true });
  await writeFile(join(repo, "dist", "bundle.js"), "built\n");

  assert.deepEqual((await worktreeLocalPaths(repo)).sort(), [".env", "database.sqlite", "desktop/node_modules", "node_modules", "vendor"]);

  const worktree = await createThreadWorktree(repo, { title: "With deps", worktreesDir });
  assert.deepEqual(worktree.failed, []);
  assert.equal(await readFile(join(worktree.root, "node_modules", "left-pad", "index.js"), "utf8"), "module.exports = 1;\n");
  assert.equal(await readFile(join(worktree.root, "desktop", "node_modules", "marker"), "utf8"), "nested\n");
  assert.equal(await readFile(join(worktree.root, "vendor", "autoload.php"), "utf8"), "<?php\n");
  assert.equal(await readFile(join(worktree.root, ".env"), "utf8"), "APP_KEY=secret\n");
  assert.equal(await present(join(worktree.root, "dist")), false);
  assert.equal(git(worktree.root, "status", "--porcelain"), "", "copied files are ignored, so the branch starts clean");

  await writeFile(join(worktree.root, "node_modules", "left-pad", "index.js"), "changed\n");
  assert.equal(await readFile(join(repo, "node_modules", "left-pad", "index.js"), "utf8"), "module.exports = 1;\n", "the copy is independent of the main checkout");
});

test("a folder with no commits or a detached HEAD cannot start a branch thread", async () => {
  const { repo, worktreesDir } = await workspace();
  git(repo, "checkout", "-q", "--detach");
  await assert.rejects(createThreadWorktree(repo, { title: "Detached", worktreesDir }), { code: "DETACHED" });

  const empty = await mkdtemp(join(tmpdir(), "orbit-empty-"));
  git(empty, "init", "-q", "-b", "main");
  await assert.rejects(createThreadWorktree(empty, { title: "Empty", worktreesDir }), { code: "NO_COMMITS" });
});

test("status reports clean, uncommitted work, and commits ahead of and behind base", async () => {
  const { repo, worktreesDir } = await workspace();
  const worktree = await createThreadWorktree(repo, { title: "Status", worktreesDir });
  assert.deepEqual(await threadWorktreeStatus(worktree), { exists: true, ahead: 0, behind: 0, changes: 0, conflicts: [], state: "clean" });

  await writeFile(join(worktree.root, "app.js"), "two\n");
  assert.equal((await threadWorktreeStatus(worktree)).state, "ready");
  assert.equal((await threadWorktreeStatus(worktree)).changes, 1);

  git(worktree.root, "commit", "-q", "-am", "Two");
  await commitIn(repo, "other.js", "main moved\n");
  const status = await threadWorktreeStatus(worktree);
  assert.equal(status.ahead, 1);
  assert.equal(status.behind, 1);
  assert.equal(status.state, "ready");
});

test("merging commits leftover work, lands it on base, and removes the worktree and branch", async () => {
  const { repo, worktreesDir } = await workspace();
  const worktree = await createThreadWorktree(repo, { title: "Feature", worktreesDir });
  await commitIn(worktree.root, "app.js", "two\n");
  await writeFile(join(worktree.root, "new.js"), "new\n");

  const result = await mergeThreadWorktree(worktree, { message: "Add new file", worktreesDir });
  assert.deepEqual(result, { merged: true, commits: 2, base: "main", branch: "outpost/feature" });
  assert.equal(await readFile(join(repo, "app.js"), "utf8"), "two\n");
  assert.equal(await readFile(join(repo, "new.js"), "utf8"), "new\n");
  assert.equal(git(repo, "log", "-1", "--format=%s"), "Add new file");
  assert.equal(await present(worktree.root), false);
  assert.equal(git(repo, "branch", "--list", "outpost/*"), "");
  assert.equal((await threadWorktreeStatus(worktree)).state, "missing");
});

test("merging brings in base changes made by another thread while this one worked", async () => {
  const { repo, worktreesDir } = await workspace();
  const first = await createThreadWorktree(repo, { title: "First", worktreesDir });
  const second = await createThreadWorktree(repo, { title: "Second", worktreesDir });
  await commitIn(first.root, "app.js", "first\n");
  await commitIn(second.root, "other.js", "second\n");

  assert.equal((await mergeThreadWorktree(first, { worktreesDir })).merged, true);
  assert.equal((await mergeThreadWorktree(second, { worktreesDir })).merged, true);
  assert.equal(await readFile(join(repo, "app.js"), "utf8"), "first\n");
  assert.equal(await readFile(join(repo, "other.js"), "utf8"), "second\n");
  assert.equal(git(repo, "status", "--porcelain"), "");
});

test("a conflict stays inside the worktree until it is resolved, and base is untouched", async () => {
  const { repo, worktreesDir } = await workspace();
  const worktree = await createThreadWorktree(repo, { title: "Conflict", worktreesDir });
  await commitIn(worktree.root, "app.js", "branch\n");
  await commitIn(repo, "app.js", "main\n");
  const mainHead = git(repo, "rev-parse", "HEAD");

  const blocked = await mergeThreadWorktree(worktree, { worktreesDir });
  assert.deepEqual(blocked, { merged: false, conflicts: ["app.js"], base: "main", branch: "outpost/conflict" });
  assert.equal(git(repo, "rev-parse", "HEAD"), mainHead);
  assert.equal(await readFile(join(repo, "app.js"), "utf8"), "main\n");
  assert.equal((await threadWorktreeStatus(worktree)).state, "conflicts");
  assert.equal((await mergeThreadWorktree(worktree, { worktreesDir })).merged, false, "an unresolved conflict blocks a second attempt too");

  await writeFile(join(worktree.root, "app.js"), "resolved\n");
  git(worktree.root, "add", "app.js");
  const result = await mergeThreadWorktree(worktree, { message: "Merge main", worktreesDir });
  assert.equal(result.merged, true);
  assert.equal(await readFile(join(repo, "app.js"), "utf8"), "resolved\n");
  assert.equal(await present(worktree.root), false);
});

test("uncommitted work on base survives the merge when it touches other files, and blocks it otherwise", async () => {
  const { repo, worktreesDir } = await workspace();
  const worktree = await createThreadWorktree(repo, { title: "Dirty base", worktreesDir });
  await commitIn(worktree.root, "app.js", "branch\n");

  await writeFile(join(repo, "app.js"), "uncommitted\n");
  await assert.rejects(mergeThreadWorktree(worktree, { worktreesDir }), { code: "BASE_DIRTY" });
  assert.equal(await readFile(join(repo, "app.js"), "utf8"), "uncommitted\n");
  assert.equal(await present(worktree.root), true, "a blocked merge keeps the branch");

  git(repo, "checkout", "-q", "--", "app.js");
  await writeFile(join(repo, "other.js"), "still uncommitted\n");
  assert.equal((await mergeThreadWorktree(worktree, { worktreesDir })).merged, true);
  assert.equal(await readFile(join(repo, "app.js"), "utf8"), "branch\n");
  assert.equal(await readFile(join(repo, "other.js"), "utf8"), "still uncommitted\n");
});

test("merging while the folder has another branch checked out moves base without touching files", async () => {
  const { repo, worktreesDir } = await workspace();
  const worktree = await createThreadWorktree(repo, { title: "Elsewhere", worktreesDir });
  await commitIn(worktree.root, "app.js", "branch\n");
  git(repo, "checkout", "-q", "-b", "side");

  assert.equal((await mergeThreadWorktree(worktree, { worktreesDir })).merged, true);
  assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), "side");
  assert.equal(await readFile(join(repo, "app.js"), "utf8"), "one\n");
  assert.equal(git(repo, "show", "main:app.js"), "branch");
});

test("a branch with nothing on it merges as a no-op and cleans up", async () => {
  const { repo, worktreesDir } = await workspace();
  const worktree = await createThreadWorktree(repo, { title: "Just a question", worktreesDir });
  assert.deepEqual(await mergeThreadWorktree(worktree, { worktreesDir }), { merged: true, commits: 0, base: "main", branch: "outpost/just-a-question" });
  assert.equal(await present(worktree.root), false);
});

test("closing a thread removes an untouched branch, keeps unmerged work, and discards only when told to", async () => {
  const { repo, worktreesDir } = await workspace();
  const untouched = await createThreadWorktree(repo, { title: "Untouched", worktreesDir });
  assert.deepEqual(await removeThreadWorktree(untouched, { worktreesDir }), { removed: true });
  assert.equal(await present(untouched.root), false);

  const worked = await createThreadWorktree(repo, { title: "Worked", worktreesDir });
  await commitIn(worked.root, "app.js", "branch\n");
  await assert.rejects(removeThreadWorktree(worked, { worktreesDir }), { code: "UNMERGED_WORK" });
  assert.equal(await present(worked.root), true);

  assert.deepEqual(await removeThreadWorktree(worked, { discard: true, worktreesDir }), { removed: true });
  assert.equal(await present(worked.root), false);
  assert.equal(git(repo, "branch", "--list", "outpost/*"), "");
  assert.equal(await readFile(join(repo, "app.js"), "utf8"), "one\n");
});

test("merge and remove refuse folders outside Outpost's worktrees folder", async () => {
  const { repo, worktreesDir } = await workspace();
  const outside = { repo, root: repo, branch: "main", base: "main" };
  await assert.rejects(mergeThreadWorktree(outside, { worktreesDir }), { code: "NOT_A_WORKTREE" });
  await assert.rejects(removeThreadWorktree(outside, { discard: true, worktreesDir }), { code: "NOT_A_WORKTREE" });
  assert.equal(isOutpostWorktreePath(repo, worktreesDir), false);
  assert.equal(isOutpostWorktreePath(worktreesDir, worktreesDir), false);
});

test("the sweep removes branches no thread owns, keeps owned ones, and never deletes unmerged work", async () => {
  const { repo, worktreesDir } = await workspace();
  const owned = await createThreadWorktree(repo, { title: "Owned", worktreesDir });
  const abandoned = await createThreadWorktree(repo, { title: "Abandoned", worktreesDir });
  const unfinished = await createThreadWorktree(repo, { title: "Unfinished", worktreesDir });
  await commitIn(unfinished.root, "app.js", "unfinished\n");
  git(repo, "branch", "orbit/leftover");
  git(repo, "branch", "feature/mine");
  git(repo, "branch", "outpost/mine");

  const result = await sweepThreadWorktrees(repo, { keepRoots: [owned.root], worktreesDir });
  assert.deepEqual(result.removed, ["outpost/abandoned"]);
  assert.deepEqual(result.kept, [{ root: unfinished.root, branch: "outpost/unfinished" }]);
  assert.equal(await present(owned.root), true);
  assert.equal(await present(abandoned.root), false);
  assert.equal(await present(unfinished.root), true);
  assert.deepEqual(git(repo, "branch", "--format=%(refname:short)").split("\n").sort(), ["feature/mine", "main", "orbit/leftover", "outpost/mine", "outpost/owned", "outpost/unfinished"]);
});

test("the sweep clears a branch whose worktree folder was deleted by hand", async () => {
  const { repo, worktreesDir } = await workspace();
  const gone = await createThreadWorktree(repo, { title: "Gone", worktreesDir });
  await rm(gone.root, { recursive: true, force: true });
  const result = await sweepThreadWorktrees(repo, { worktreesDir });
  assert.deepEqual(result, { removed: ["outpost/gone"], kept: [] });
  assert.equal(git(repo, "branch", "--list", "outpost/*"), "");
});

test("a legacy thread still works and a missing worktree cannot lose unmerged commits", async () => {
  const { repo, worktreesDir } = await workspace();
  const legacy = await createThreadWorktree(repo, { title: "Legacy", worktreesDir });
  git(legacy.root, "branch", "-m", "orbit/legacy");
  const lost = await createThreadWorktree(repo, { title: "Lost", worktreesDir });
  await commitIn(lost.root, "app.js", "unmerged\n");
  await rm(lost.root, { recursive: true, force: true });

  await assert.rejects(removeThreadWorktree(lost, { worktreesDir }), { code: "UNMERGED_WORK" });
  const result = await sweepThreadWorktrees(repo, { worktreesDir, keepRoots: [legacy.root] });
  assert.deepEqual(result.removed, []);
  assert.equal(git(repo, "show", "outpost/lost:app.js"), "unmerged");
  assert.equal(await present(legacy.root), true);
  assert.deepEqual((await sweepThreadWorktrees(repo, { worktreesDir })).removed, ["orbit/legacy"]);
});

test("an old thread resumes and merges from a subfolder alongside a new thread of the same name", async () => {
  const { repo, worktreesDir } = await workspace();
  const root = join(worktreesDir, "app-12345678", "fix");
  git(repo, "worktree", "add", "-q", "-b", "orbit/fix", root);
  const saved = { repo, root, path: join(root, "desktop"), branch: "orbit/fix", base: "main" };
  await writeFile(join(saved.path, "main.js"), "pending edit\n");
  const next = await createThreadWorktree(join(repo, "desktop"), { title: "Fix", worktreesDir });
  await sweepThreadWorktrees(repo, { keepRoots: [saved.root, next.root], worktreesDir });
  assert.equal((await threadWorktreeStatus(saved)).changes, 1);
  assert.equal((await mergeThreadWorktree(saved, { worktreesDir })).merged, true);
  assert.equal(await readFile(join(repo, "desktop", "main.js"), "utf8"), "pending edit\n");
  assert.equal(git(next.root, "branch", "--show-current"), "outpost/fix");
  assert.equal((await threadWorktreeStatus(next)).exists, true);
});
