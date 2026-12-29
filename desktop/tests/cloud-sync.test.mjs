import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ignoredFiles, markStart, placeRepository, pullState, pushState } from "../electron/cloud/repo-sync.mjs";

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" }).trim();

/** A folder on this Mac that answers like a cloud machine. */
function fakeMachine() {
  return {
    async run(command, { cwd = tmpdir(), env = {} } = {}) {
      const { status, stdout, stderr } = spawnSync("/bin/sh", ["-c", command], { cwd, env: { ...ENV, ...env }, encoding: "utf8" });
      return { exitCode: status, stdout, stderr };
    },
    write: async (path, data) => writeFileSync(path, data),
    read: async (path) => readFileSync(path),
  };
}

async function setup(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "outpost-cloud-sync-test-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "mac");
  const remoteRoot = join(base, "cloud");
  mkdirSync(root);
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, ".gitignore"), "node_modules\n.env\n");
  writeFileSync(join(root, "a.txt"), "one\n");
  writeFileSync(join(root, "gone.txt"), "bye\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "first");
  git(root, "checkout", "-qb", "outpost/thread");
  const machine = fakeMachine();
  return { root, remoteRoot, machine, key: "k1" };
}

test("a thread's uncommitted files, commits and deletions travel both ways", async (t) => {
  const { root, remoteRoot, machine, key } = await setup(t);
  writeFileSync(join(root, "a.txt"), "edited on the Mac\n");
  writeFileSync(join(root, ".env"), "SECRET=1\n");
  let last = await placeRepository(machine, { root, remoteRoot, key });
  assert.equal(readFileSync(join(remoteRoot, "a.txt"), "utf8"), "edited on the Mac\n");
  assert.equal(git(remoteRoot, "status", "--short"), "M a.txt");
  assert.equal(existsSync(join(remoteRoot, ".env")), false, "ignored files stay on the Mac");

  git(remoteRoot, "add", "-A");
  git(remoteRoot, "commit", "-qm", "from the cloud");
  rmSync(join(remoteRoot, "gone.txt"));
  writeFileSync(join(remoteRoot, "new file.txt"), "new\n");
  const pulled = await pullState(machine, { root, remoteRoot, key, last });
  last = pulled.state;
  assert.equal(pulled.savedBranch, "");
  assert.equal(git(root, "log", "--format=%s", "-2"), "from the cloud\nfirst");
  assert.equal(git(root, "rev-parse", "HEAD"), git(remoteRoot, "rev-parse", "HEAD"));
  assert.equal(git(root, "branch", "--show-current"), "outpost/thread");
  assert.equal(existsSync(join(root, "gone.txt")), false);
  assert.equal(git(root, "status", "--short"), "D gone.txt\n?? \"new file.txt\"");
  assert.equal(readFileSync(join(root, ".env"), "utf8"), "SECRET=1\n");

  rmSync(join(root, "new file.txt"));
  writeFileSync(join(root, "mac.txt"), "mac\n");
  last = await pushState(machine, { root, remoteRoot, key, last });
  assert.equal(existsSync(join(remoteRoot, "new file.txt")), false);
  assert.equal(readFileSync(join(remoteRoot, "mac.txt"), "utf8"), "mac\n");
  assert.equal((await pushState(machine, { root, remoteRoot, key, last })), last, "nothing changed, nothing sent");
});

test("edits made on the Mac during a turn are kept on their own branch", async (t) => {
  const { root, remoteRoot, machine, key } = await setup(t);
  const last = await placeRepository(machine, { root, remoteRoot, key });
  writeFileSync(join(remoteRoot, "a.txt"), "cloud\n");
  writeFileSync(join(root, "a.txt"), "mac\n");
  const { savedBranch } = await pullState(machine, { root, remoteRoot, key, last });
  assert.equal(readFileSync(join(root, "a.txt"), "utf8"), "cloud\n");
  assert.match(savedBranch, /^outpost\/thread-mac-/);
  assert.equal(git(root, "show", `${savedBranch}:a.txt`), "mac");
});

test("a merge left with conflicts is finished on the machine as a real merge", async (t) => {
  const { root, remoteRoot, machine, key } = await setup(t);
  let last = await placeRepository(machine, { root, remoteRoot, key });
  writeFileSync(join(root, "a.txt"), "branch\n");
  git(root, "commit", "-qam", "branch side");
  git(root, "checkout", "-q", "main");
  writeFileSync(join(root, "a.txt"), "base\n");
  git(root, "commit", "-qam", "base side");
  const base = git(root, "rev-parse", "HEAD");
  git(root, "checkout", "-q", "outpost/thread");
  assert.throws(() => git(root, "merge", "-q", "main"));

  last = await pushState(machine, { root, remoteRoot, key, last });
  assert.match(readFileSync(join(remoteRoot, "a.txt"), "utf8"), /<<<<<<</);
  writeFileSync(join(remoteRoot, "a.txt"), "both\n");
  git(remoteRoot, "add", "-A");
  git(remoteRoot, "commit", "-qm", "resolve");
  await pullState(machine, { root, remoteRoot, key, last });
  git(root, "merge-base", "--is-ancestor", base, "HEAD");
  assert.equal(git(root, "status", "--short"), "");
});

test("ignored files the thread made are listed, without setup's own, packages or build output", async (t) => {
  const { root, remoteRoot, machine, key } = await setup(t);
  writeFileSync(join(root, ".gitignore"), "node_modules\n.env*\nqa/\ndist\n*.log\n");
  await placeRepository(machine, { root, remoteRoot, key });
  assert.deepEqual(await ignoredFiles(machine, remoteRoot), []);
  mkdirSync(join(remoteRoot, "qa"));
  writeFileSync(join(remoteRoot, ".env"), "from setup");
  writeFileSync(join(remoteRoot, "qa", "old.js"), "from setup");
  assert.deepEqual(await ignoredFiles(machine, remoteRoot), [".env", "qa/old.js"], "a machine without a start mark lists everything");

  await new Promise((resolve) => setTimeout(resolve, 20));
  await markStart(machine, remoteRoot);
  assert.deepEqual(await ignoredFiles(machine, remoteRoot), []);
  await new Promise((resolve) => setTimeout(resolve, 20));
  for (const folder of ["node_modules/x", "dist", "qa/node_modules/y", "qa/it's here"]) mkdirSync(join(remoteRoot, folder), { recursive: true });
  for (const file of ["node_modules/x/i.js", "dist/i.js", "qa/node_modules/y/i.js", "qa/it's here/a b.js", "qa/run.log", "-odd.log", ".env.local", "tracked later.txt"]) writeFileSync(join(remoteRoot, file), "x");
  assert.deepEqual(await ignoredFiles(machine, remoteRoot), [".env.local", "qa/it's here/a b.js"]);
  writeFileSync(join(remoteRoot, ".env"), "changed by the thread");
  assert.deepEqual(await ignoredFiles(machine, remoteRoot), [".env", ".env.local", "qa/it's here/a b.js"]);
});
