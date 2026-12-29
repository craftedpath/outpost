import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile, mkdir, access, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitCommit, gitCreateBranch, gitDiscardChanges, gitDiscardFile, gitDiff, gitListBranches, gitPush, gitStatus, gitSwitchBranch, parseNumstat, parsePorcelainStatus, sanitizeBranchName } from "../electron/code/git.mjs";

const identity = { GIT_AUTHOR_NAME: "Outpost", GIT_AUTHOR_EMAIL: "orbit@example.com", GIT_COMMITTER_NAME: "Outpost", GIT_COMMITTER_EMAIL: "orbit@example.com" };

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...identity } });
}

async function repo() {
  const root = await mkdtemp(join(tmpdir(), "orbit-git-"));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "orbit@example.com");
  git(root, "config", "user.name", "Outpost");
  await writeFile(join(root, "README.md"), "# Demo\n");
  git(root, "add", "README.md");
  git(root, "commit", "-q", "-m", "Initial");
  return root;
}

test("numstat totals insertions and deletions and skips binary rows", () => {
  assert.deepEqual(parseNumstat("12\t3\tsrc/app.js\n-\t-\tlogo.png\n4\t0\tREADME.md\n"), { insertions: 16, deletions: 3 });
  assert.deepEqual(parseNumstat(""), { insertions: 0, deletions: 0 });
});

test("porcelain v2 status parses branch facts and per-file flags", () => {
  const output = [
    "# branch.oid abc",
    "# branch.head main",
    "# branch.upstream origin/main",
    "# branch.ab +2 -1",
    "1 .M N... 100644 100644 100644 aaaa bbbb src/app.js",
    "1 A. N... 000000 100644 100644 0000 cccc src/new.js",
    "2 R. N... 100644 100644 100644 dddd eeee R100 src/renamed.js",
    "src/old.js",
    "? notes.txt",
  ].join("\0");
  const parsed = parsePorcelainStatus(output);
  assert.deepEqual(parsed.branch, { name: "main", upstream: "origin/main", ahead: 2, behind: 1, detached: false, initial: false });
  assert.deepEqual(parsed.files.map((file) => [file.path, file.status, file.staged, file.unstaged, file.untracked]), [
    ["notes.txt", "untracked", false, true, true],
    ["src/app.js", "modified", false, true, false],
    ["src/new.js", "added", true, false, false],
    ["src/renamed.js", "renamed", true, false, false],
  ]);
  assert.equal(parsed.files[3].originalPath, "src/old.js");
});

test("status, diff, and commit work against a real repository", async () => {
  const root = await repo();
  await writeFile(join(root, "README.md"), "# Demo\n\nMore.\n");
  await mkdir(join(root, "src"));
  await writeFile(join(root, "src", "index.js"), "console.log(1);\n");

  const status = await gitStatus(root);
  assert.equal(status.branch.name, "main");
  assert.equal(status.lastCommit.subject, "Initial");
  assert.deepEqual(status.files.map((file) => [file.path, file.untracked]), [["README.md", false], ["src/index.js", true]]);
  assert.ok(status.insertions >= 3, "tracked edits and the untracked file both count as insertions");
  assert.equal(status.deletions, 0);

  const tracked = await gitDiff(root, { path: "README.md" });
  assert.match(tracked.patch, /^diff --git a\/README\.md b\/README\.md/m);
  assert.match(tracked.patch, /\+More\./);
  const untracked = await gitDiff(root, { path: "src/index.js", untracked: true });
  assert.match(untracked.patch, /\+console\.log\(1\);/);
  const all = await gitDiff(root);
  assert.match(all.patch, /README\.md/);

  const commit = await gitCommit(root, { message: "Add index", files: ["src/index.js"] });
  assert.match(commit.hash, /^[0-9a-f]{7,}$/);
  const after = await gitStatus(root);
  assert.deepEqual(after.files.map((file) => file.path), ["README.md"], "only the selected file was committed");
  assert.equal(after.lastCommit.subject, "Add index");

  await assert.rejects(() => gitCommit(root, { message: "", files: ["README.md"] }), /commit message/);
  await assert.rejects(() => gitCommit(root, { message: "x", files: [] }), /Select at least one/);
});

test("commit accepts staged deletions and renames alongside ordinary edits", async () => {
  const root = await repo();
  await writeFile(join(root, "gone.txt"), "bye\n");
  await writeFile(join(root, "old-name.txt"), "same\n");
  await writeFile(join(root, "keep.txt"), "keep\n");
  await writeFile(join(root, "unstaged-gone.txt"), "bye\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "Seed");

  git(root, "rm", "-q", "gone.txt");
  git(root, "mv", "old-name.txt", "new-name.txt");
  await rm(join(root, "unstaged-gone.txt"));
  await writeFile(join(root, "README.md"), "# Demo\n\nEdited.\n");
  await writeFile(join(root, "keep.txt"), "keep, but not in this commit\n");

  const status = await gitStatus(root);
  const renamed = status.files.find((file) => file.path === "new-name.txt");
  assert.equal(renamed.originalPath, "old-name.txt");

  await gitCommit(root, { message: "Mixed", files: ["gone.txt", "new-name.txt", "README.md", "unstaged-gone.txt"] });
  const committed = git(root, "show", "--no-renames", "--name-status", "--format=", "HEAD").trim().split("\n").sort();
  assert.deepEqual(committed, ["D\tgone.txt", "D\told-name.txt", "A\tnew-name.txt", "M\tREADME.md", "D\tunstaged-gone.txt"].sort());
  const after = await gitStatus(root);
  assert.deepEqual(after.files.map((file) => file.path), ["keep.txt"], "unselected work stays uncommitted");
});

test("push sets an upstream on first push and reports the branch", async () => {
  const root = await repo();
  const remote = await mkdtemp(join(tmpdir(), "orbit-git-remote-"));
  git(remote, "init", "-q", "--bare");
  git(root, "remote", "add", "origin", remote);
  const pushed = await gitPush(root);
  assert.equal(pushed.branch, "main");
  assert.equal(pushed.upstream, "origin/main");
  const status = await gitStatus(root);
  assert.equal(status.branch.upstream, "origin/main");
  assert.equal(status.branch.ahead, 0);
});

test("create branch checks out a sanitized name and suffixes collisions", async () => {
  const root = await repo();
  assert.equal(sanitizeBranchName("Add the Split Button!"), "add-the-split-button");
  const first = await gitCreateBranch(root, { name: "Add the Split Button!" });
  assert.equal(first.branch, "add-the-split-button");
  const status = await gitStatus(root);
  assert.equal(status.branch.name, "add-the-split-button");
  git(root, "checkout", "-q", "main");
  const second = await gitCreateBranch(root, { name: "Add the Split Button!" });
  assert.match(second.branch, /^add-the-split-button-[a-z0-9]+$/);
});

test("branches list newest first and switching refuses uncommitted work", async () => {
  const root = await repo();
  git(root, "checkout", "-q", "-b", "feature");
  await writeFile(join(root, "feature.txt"), "feature\n");
  git(root, "add", "feature.txt");
  git(root, "commit", "-q", "-m", "Feature");

  const listed = await gitListBranches(root);
  assert.deepEqual(listed.branches.map((branch) => branch.name), ["feature", "main"]);
  assert.equal(listed.current, "feature");

  await writeFile(join(root, "README.md"), "# Edited\n");
  await assert.rejects(() => gitSwitchBranch(root, { name: "main" }), (error) => error.code === "DIRTY");
  assert.equal((await gitStatus(root)).branch.name, "feature", "a refused switch stays put");

  git(root, "checkout", "-q", "--", "README.md");
  assert.deepEqual(await gitSwitchBranch(root, { name: "main" }), { branch: "main" });
  assert.equal((await gitStatus(root)).branch.name, "main");
  await assert.rejects(() => gitSwitchBranch(root, { name: "--orphan" }), (error) => error.code === "UNKNOWN_BRANCH");
  await assert.rejects(() => gitSwitchBranch(root, { name: "origin/main" }), (error) => error.code === "UNKNOWN_BRANCH");
});

test("non-repositories and relative paths fail clearly", async () => {
  const plain = await mkdtemp(join(tmpdir(), "orbit-not-git-"));
  await assert.rejects(() => gitStatus(plain), /not a Git repository/);
  await assert.rejects(() => gitStatus("relative/path"), /Choose a codebase folder/);
});

test("discard refuses to run without explicit confirmation", async () => {
  const root = await repo();
  await assert.rejects(() => gitDiscardChanges(root, {}), /Confirm discarding all changes first/);
  await assert.rejects(() => gitDiscardChanges(root, { confirmed: false }), /Confirm discarding all changes first/);
});

test("discard wipes staged, unstaged, and untracked work and keeps commits, ignored files, and nested repositories", async () => {
  const root = await repo();
  await writeFile(join(root, ".gitignore"), "ignored.log\n");
  git(root, "add", ".gitignore");
  git(root, "commit", "-q", "-m", "Ignore logs");
  await writeFile(join(root, "README.md"), "# Demo\nchanged without staging\n");
  await writeFile(join(root, "staged.txt"), "staged new file\n");
  git(root, "add", "staged.txt");
  await writeFile(join(root, "untracked.txt"), "never added\n");
  await mkdir(join(root, "vendor/nested-repo"), { recursive: true });
  git(join(root, "vendor/nested-repo"), "init", "-q");
  await writeFile(join(root, "ignored.log"), "kept\n");

  const after = await gitDiscardChanges(root, { confirmed: true });

  assert.deepEqual(after.files.map((file) => file.path), ["vendor/nested-repo/"], "only the preserved nested repository remains in status");
  const readme = execFileSync("git", ["show", "HEAD:README.md"], { cwd: root, encoding: "utf8" });
  assert.equal(readme, "# Demo\n", "tracked files return to their committed contents");
  const commits = execFileSync("git", ["rev-list", "--count", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  assert.equal(commits, "2", "commits are kept");
  await assert.rejects(() => access(join(root, "staged.txt")), "staged new files are removed");
  await assert.rejects(() => access(join(root, "untracked.txt")), "untracked files are removed");
  await assert.ok(await stat(join(root, "ignored.log")), "ignored files survive");
  await assert.ok(await stat(join(root, "vendor/nested-repo/.git")), "nested repositories survive");
});

test("discard on an initial repository empties the worktree", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-git-initial-"));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "orbit@example.com");
  git(root, "config", "user.name", "Outpost");
  await writeFile(join(root, "scratch.txt"), "no commits yet\n");
  git(root, "add", "scratch.txt");

  const after = await gitDiscardChanges(root, { confirmed: true });

  assert.equal(after.files.length, 0);
  await assert.rejects(() => access(join(root, "scratch.txt")));
});


test("discarding one file needs confirmation and a changed file", async () => {
  const root = await repo();
  await writeFile(join(root, "README.md"), "# Demo\nedited\n");
  await assert.rejects(() => gitDiscardFile(root, { file: "README.md" }), /Confirm discarding this file first/);
  await assert.rejects(() => gitDiscardFile(root, { file: "", confirmed: true }), /Choose a changed file/);
  await assert.rejects(() => gitDiscardFile(root, { file: "missing.txt", confirmed: true }), (error) => error.code === "NO_CHANGES");
});

test("discarding one file restores only that file", async () => {
  const root = await repo();
  await writeFile(join(root, "keep.txt"), "committed\n");
  await writeFile(join(root, "gone.txt"), "committed\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "More files");
  await writeFile(join(root, "README.md"), "# Demo\nedited and staged\n");
  git(root, "add", "README.md");
  await writeFile(join(root, "keep.txt"), "edited, keep me\n");
  await rm(join(root, "gone.txt"));
  await writeFile(join(root, "staged-new.txt"), "new\n");
  git(root, "add", "staged-new.txt");
  await writeFile(join(root, "untracked.txt"), "scratch\n");

  await gitDiscardFile(root, { file: "README.md", confirmed: true });
  assert.equal(await readFile(join(root, "README.md"), "utf8"), "# Demo\n", "a staged edit returns to HEAD");
  await gitDiscardFile(root, { file: "gone.txt", confirmed: true });
  assert.equal(await readFile(join(root, "gone.txt"), "utf8"), "committed\n", "a deleted file comes back");
  await gitDiscardFile(root, { file: "staged-new.txt", confirmed: true });
  await assert.rejects(() => access(join(root, "staged-new.txt")), "a staged new file is removed");
  const after = await gitDiscardFile(root, { file: "untracked.txt", confirmed: true });
  await assert.rejects(() => access(join(root, "untracked.txt")), "an untracked file is removed");

  assert.deepEqual(after.files.map((file) => file.path), ["keep.txt"], "the other change survives");
  assert.equal(await readFile(join(root, "keep.txt"), "utf8"), "edited, keep me\n");
});

test("discarding a rename restores the original and removes the new name", async () => {
  const root = await repo();
  git(root, "mv", "README.md", "GUIDE.md");
  const status = await gitStatus(root);
  const renamed = status.files.find((file) => file.status === "renamed");
  assert.ok(renamed, "git reports the rename");
  const after = await gitDiscardFile(root, { file: renamed.path, confirmed: true });
  assert.equal(after.files.length, 0);
  assert.equal(await readFile(join(root, "README.md"), "utf8"), "# Demo\n");
  await assert.rejects(() => access(join(root, "GUIDE.md")));
});
