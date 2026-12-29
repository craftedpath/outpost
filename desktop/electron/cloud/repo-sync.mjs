import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { runGit } from "../code/git.mjs";

/**
 * Keeps a cloud thread's folder on the Mac (its worktree) and its copy on the
 * cloud machine the same. Both sides describe their state as one "work"
 * commit: the working folder's files, uncommitted ones included, on top of
 * HEAD. Moving a state is a Git bundle of that commit, so real commits made on
 * either side arrive as real commits, and only new objects are sent.
 *
 * Ignored files (node_modules, .env) never travel this way.
 */

const HISTORY_DEPTH = 20;
const MAX_REPO_BYTES = 1024 * 1024 * 1024;
const IDENTITY = { GIT_AUTHOR_NAME: "Outpost", GIT_AUTHOR_EMAIL: "outpost@localhost", GIT_COMMITTER_NAME: "Outpost", GIT_COMMITTER_EMAIL: "outpost@localhost" };

/**
 * Records the folder's state without touching its index, branch or files. Prints `head work merge`.
 * The index copy keeps its time (`cp -p`): Git rereads files changed since then, and a newer time
 * would hide an edit made in the same moment as the last Git command.
 */
const CAPTURE_SCRIPT = `set -e
index=$(git rev-parse --git-path outpost-index)
rm -f "$index"
head=$(git rev-parse HEAD)
merge=$(git rev-parse -q --verify MERGE_HEAD || true)
cp -p "$(git rev-parse --git-path index)" "$index" 2>/dev/null || GIT_INDEX_FILE="$index" git read-tree HEAD
GIT_INDEX_FILE="$index" git add -A
tree=$(GIT_INDEX_FILE="$index" git write-tree)
rm -f "$index"
work=$(git commit-tree "$tree" -p "$head" -m "Outpost work state")
echo "$head $work $merge"`;

/**
 * Makes the folder match a fetched state. The first two lines load the current
 * files into the index, so files the new state no longer has are removed.
 */
const APPLY_SCRIPT = `set -e
git add -A
git read-tree --reset -u "$WORK"
git reset -q --mixed "$HEAD_COMMIT"
if [ -n "$MERGE_COMMIT" ]; then
  echo "$MERGE_COMMIT" > "$(git rev-parse --git-path MERGE_HEAD)"
  echo "Merge" > "$(git rev-parse --git-path MERGE_MSG)"
fi`;

function parseState(stdout) {
  const [head, work, merge = ""] = String(stdout).trim().split(/\s+/);
  if (!/^[0-9a-f]{40,64}$/.test(head || "") || !/^[0-9a-f]{40,64}$/.test(work || "")) throw new Error("Git did not report the folder's state.");
  return { head, work, merge };
}

function shell(script, cwd, env = {}) {
  return new Promise((resolve, reject) => {
    execFile("/bin/sh", ["-c", script], { cwd, env: { ...process.env, ...IDENTITY, ...env }, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(String(stderr || error.message).trim()));
      else resolve(stdout);
    });
  });
}

async function remoteShell(machine, script, cwd, env = {}) {
  const result = await machine.run(script, { cwd, env: { ...IDENTITY, ...env }, timeoutMs: 180_000 });
  if (result.exitCode !== 0) throw new Error(`Git failed on the cloud machine: ${(result.stderr || result.stdout).trim().slice(-600)}`);
  return result.stdout;
}

const sameState = async (root, a, b) => {
  if (!a || a.head !== b.head || (a.merge || "") !== (b.merge || "")) return false;
  if (a.work === b.work) return true;
  const trees = await Promise.all([a.work, b.work].map((commit) => runGit(root, ["rev-parse", `${commit}^{tree}`])));
  return trees[0].stdout.trim() === trees[1].stdout.trim();
};

/** Commits held by this ref are never garbage collected while the thread needs them. */
const keepRef = (key) => `refs/outpost/cloud/${key}`;

export async function captureLocal(root) {
  return parseState(await shell(CAPTURE_SCRIPT, root));
}

/** A small copy of the worktree's repository, recent history only, as a tar of its .git folder. */
export async function packRepository(root) {
  const scratch = await mkdtemp(join(tmpdir(), "outpost-cloud-pack-"));
  try {
    const branch = (await runGit(root, ["branch", "--show-current"])).stdout.trim();
    await runGit(root, ["clone", "--quiet", "--no-checkout", "--no-tags", "--single-branch", `--depth=${HISTORY_DEPTH}`, "--branch", branch, `file://${root}`, join(scratch, "repo")]);
    await runGit(join(scratch, "repo"), ["remote", "remove", "origin"]);
    for (const key of ["user.name", "user.email"]) {
      const value = await runGit(root, ["config", key]).then(({ stdout }) => stdout.trim(), () => "");
      if (value) await runGit(join(scratch, "repo"), ["config", key, value]);
    }
    const { stdout } = await promisify(execFile)("tar", ["-czf", "-", "-C", join(scratch, "repo"), ".git"], { encoding: "buffer", maxBuffer: MAX_REPO_BYTES, env: { ...process.env, COPYFILE_DISABLE: "1" } });
    return stdout;
  } catch (error) {
    if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") throw new Error("This repository is over 1 GB even with only recent history, which is too large for a cloud thread.");
    throw error;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/**
 * Puts the thread's branch on a machine. An image made earlier for this
 * project already has a checkout; its ignored files (installed packages) stay.
 */
export async function placeRepository(machine, { root, remoteRoot, key }) {
  const archive = `/tmp/outpost-repo-${randomUUID()}.tgz`;
  await machine.write(archive, await packRepository(root), { requestTimeoutMs: 15 * 60_000 });
  await machine.run(`mkdir -p '${remoteRoot}'`);
  await remoteShell(machine, `set -e
rm -rf .git
tar -xzf "$ARCHIVE"
rm -f "$ARCHIVE"
git reset -q --hard
git clean -fdq`, remoteRoot, { ARCHIVE: archive });
  const head = (await runGit(root, ["rev-parse", "HEAD"])).stdout.trim();
  await runGit(root, ["update-ref", keepRef(key), head]);
  // HEAD alone stands for "no uncommitted changes": its tree is the working folder's.
  return pushState(machine, { root, remoteRoot, key, last: { head, work: head, merge: "" } });
}

/** Sends the Mac's edits up. Returns the state both sides now share. */
export async function pushState(machine, { root, remoteRoot, key, last }) {
  const state = await captureLocal(root);
  if (await sameState(root, last, state)) return last;
  const scratch = await mkdtemp(join(tmpdir(), "outpost-cloud-push-"));
  try {
    const file = join(scratch, "up.bundle");
    const ref = `${keepRef(key)}-up`;
    await runGit(root, ["update-ref", ref, state.work]);
    const extra = [];
    if (state.merge) {
      await runGit(root, ["update-ref", `${ref}-merge`, state.merge]);
      extra.push(`${ref}-merge`);
    }
    await runGit(root, ["bundle", "create", "--quiet", file, ref, ...extra, `^${last.head}`, `^${last.work}`]);
    const remoteFile = `/tmp/outpost-${randomUUID()}.bundle`;
    await machine.write(remoteFile, await readFile(file), { requestTimeoutMs: 5 * 60_000 });
    await remoteShell(machine, `set -e
git fetch -q "$BUNDLE" "+refs/outpost/*:refs/outpost/*"
rm -f "$BUNDLE"
${APPLY_SCRIPT}`, remoteRoot, { BUNDLE: remoteFile, WORK: state.work, HEAD_COMMIT: state.head, MERGE_COMMIT: state.merge });
    await runGit(root, ["update-ref", keepRef(key), state.work]);
    return state;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/**
 * Brings the machine's work down into the thread's folder on the Mac. When the
 * user also edited that folder during the turn, their version is kept on a
 * `<branch>-mac-<time>` branch before the machine's version replaces it.
 */
export async function pullState(machine, { root, remoteRoot, key, last }) {
  const remote = parseState(await remoteShell(machine, CAPTURE_SCRIPT, remoteRoot));
  if (remote.head === last.head && remote.work === last.work && !remote.merge) return { state: last, savedBranch: "" };
  const scratch = await mkdtemp(join(tmpdir(), "outpost-cloud-pull-"));
  try {
    const remoteFile = `/tmp/outpost-${randomUUID()}.bundle`;
    await remoteShell(machine, `set -e
git update-ref refs/outpost/down "$WORK"
git bundle create --quiet "$BUNDLE" refs/outpost/down "^$LAST_HEAD" "^$LAST_WORK"`, remoteRoot, { WORK: remote.work, BUNDLE: remoteFile, LAST_HEAD: last.head, LAST_WORK: last.work });
    const file = join(scratch, "down.bundle");
    await writeFile(file, await machine.read(remoteFile));
    await machine.run(`rm -f '${remoteFile}'`);
    await runGit(root, ["fetch", "--quiet", file, `+refs/outpost/down:${keepRef(key)}-down`]);

    let savedBranch = "";
    const local = await captureLocal(root);
    if (!await sameState(root, last, local) && !await sameState(root, remote, local)) {
      const branch = (await runGit(root, ["branch", "--show-current"])).stdout.trim() || "outpost/cloud";
      savedBranch = `${branch}-mac-${Date.now().toString(36)}`;
      await runGit(root, ["branch", savedBranch, local.work]);
    }
    await shell(APPLY_SCRIPT, root, { WORK: remote.work, HEAD_COMMIT: remote.head, MERGE_COMMIT: remote.merge });
    await runGit(root, ["update-ref", keepRef(key), remote.work]);
    return { state: remote, savedBranch };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Folders and files that tools make again, so losing them costs nothing. */
const REBUILT_FOLDERS = [".git", "node_modules", "vendor", "dist", "build", "out", "target", "coverage", "test-results", "playwright-report", ".next", ".nuxt", ".svelte-kit", ".astro", ".vite", ".turbo", ".cache", ".parcel-cache", ".wrangler", "__pycache__", ".pytest_cache", ".venv", "venv", ".gradle", "DerivedData", "Pods"];
const REBUILT_FILES = [".DS_Store", "*.log", "*.pyc", "*.tsbuildinfo"];
const anyName = (names) => names.map((name) => `-name '${name}'`).join(" -o ");

/** Marks when the thread's own work on a machine starts, after setup, so `ignoredFiles` can leave out what setup made. */
export async function markStart(machine, remoteRoot) {
  await remoteShell(machine, `touch "$(git rev-parse --git-path outpost-started)"`, remoteRoot);
}

/**
 * Files Git ignores that the thread wrote or changed on the machine. They
 * never reach the Mac, so they are lost with the machine. Installed packages
 * and build output are left out. A machine from before `markStart` lists every
 * other ignored file.
 */
export async function ignoredFiles(machine, remoteRoot) {
  const output = await remoteShell(machine, `set -e
mark=$(git rev-parse --git-path outpost-started)
[ -e "$mark" ] || mark=""
export mark
git ls-files --others --ignored --exclude-standard --directory -z | xargs -0 sh -c '
for path; do
  path="./\${path%/}"
  if [ -n "$mark" ]; then set -- -cnewer "$mark"; else set --; fi
  find "$path" -type d \\( ${anyName(REBUILT_FOLDERS).replaceAll("'", '"')} \\) -prune -o -type f ! \\( ${anyName(REBUILT_FILES).replaceAll("'", '"')} \\) "$@" -print
done' sh`, remoteRoot);
  return output.split("\n").filter(Boolean).map((path) => path.replace(/^\.\//, "")).sort();
}

/** Drops the refs that kept a finished thread's commits alive. */
export async function forgetState(repo, key) {
  for (const ref of [keepRef(key), `${keepRef(key)}-up`, `${keepRef(key)}-up-merge`, `${keepRef(key)}-down`]) {
    await runGit(repo, ["update-ref", "-d", ref]).catch(() => {});
  }
}
