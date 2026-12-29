import { execFile } from "node:child_process";
import { chmod, copyFile, lstat, mkdir, mkdtemp, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { runGit } from "./git.mjs";

/**
 * Per-run file checkpoints for Code threads. Each run gets a snapshot of the
 * working tree before and after, stored as commits under hidden refs so they
 * survive `git gc` without touching the user's branch, HEAD, or index. An edit
 * that replaces a reply can then undo exactly what that run changed.
 */
export const CHECKPOINT_REF_PREFIX = "refs/outpost/checkpoints/";
const LEGACY_CHECKPOINT_PREFIX = "refs/orbit/checkpoints/";
const KEEP_REFS = 200;
const MAX_UNTRACKED_FILES = 5000;
const MAX_SNAPSHOT_FILE_BYTES = 20 * 1024 * 1024;
const MAX_OUTPUT = 64 * 1024 * 1024;
const EMPTY_MODE = "000000";
const IDENTITY = {
  GIT_AUTHOR_NAME: "Outpost",
  GIT_AUTHOR_EMAIL: "checkpoints@outpost.local",
  GIT_COMMITTER_NAME: "Outpost",
  GIT_COMMITTER_EMAIL: "checkpoints@outpost.local",
};

function git(cwd, args, { env = {}, buffer = false } = {}) {
  return new Promise((resolvePromise, reject) => {
    execFile("git", ["-c", "color.ui=never", "-c", "core.quotepath=off", ...args], {
      cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", ...env },
      encoding: buffer ? "buffer" : "utf8",
      maxBuffer: MAX_OUTPUT,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error) reject(new Error(String(stderr || error.message).trim() || `git ${args[0]} failed`));
      else resolvePromise(stdout);
    });
  });
}

async function repositoryRoot(cwd) {
  const folder = String(cwd || "").trim();
  if (!folder || !isAbsolute(folder)) throw new Error("Choose a codebase folder first.");
  return (await git(folder, ["rev-parse", "--show-toplevel"])).trim();
}

/** Untracked files the snapshot leaves out because they are too large to copy into Git. */
async function oversizedUntracked(root) {
  const files = (await git(root, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean);
  if (files.length > MAX_UNTRACKED_FILES) throw new Error("Too many untracked files to checkpoint.");
  const sizes = await Promise.all(files.map((file) => stat(join(root, file)).then((info) => info.size).catch(() => 0)));
  return files.filter((_, index) => sizes[index] > MAX_SNAPSHOT_FILE_BYTES);
}

/**
 * Writes the working tree into a tree object through a throwaway index seeded
 * from the real one, so only changed files are rehashed and the user's staging
 * area is never modified.
 */
export async function snapshotTree(root) {
  const realIndex = resolve(root, (await git(root, ["rev-parse", "--git-path", "index"])).trim());
  const directory = await mkdtemp(join(tmpdir(), "outpost-checkpoint-"));
  const env = { GIT_INDEX_FILE: join(directory, "index") };
  try {
    await copyFile(realIndex, env.GIT_INDEX_FILE).catch(() => {});
    const excluded = await oversizedUntracked(root);
    await git(root, ["add", "-A", "--", ".", ...excluded.map((file) => `:(exclude,literal)${file}`)], { env });
    return (await git(root, ["write-tree"], { env })).trim();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function snapshotCommit(root, label) {
  const tree = await snapshotTree(root);
  return (await git(root, ["commit-tree", tree, "-m", `Outpost checkpoint ${label}`], { env: IDENTITY })).trim();
}

function refName(runId, side) {
  const id = String(runId || "run").replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[.-]+/, "") || "run";
  return `${CHECKPOINT_REF_PREFIX}${id}/${side}`;
}

// Newest first. Only manage direct commit refs in the format this app writes.
async function checkpointRuns(root, prefix) {
  const { stdout } = await runGit(root, ["for-each-ref", "--sort=-committerdate", "--format=%(refname) %(objectname) %(objecttype) %(symref)", prefix]);
  const runs = new Map();
  for (const line of stdout.split("\n")) {
    const [ref, oid, type, symbolic] = line.split(" ");
    const match = ref.slice(prefix.length).match(/^([A-Za-z0-9_][A-Za-z0-9._-]*)\/(before|after)$/);
    if (!match || type !== "commit" || symbolic) continue;
    const [, id, side] = match;
    if (!runs.has(id)) runs.set(id, { id });
    runs.get(id)[side] = { ref, oid };
  }
  return runs;
}

async function updateCheckpointRefs(root, commands) {
  if (!commands.length) return;
  // One transaction. Git rejects the whole batch if any source changed or target appeared.
  await runGit(root, ["update-ref", "--no-deref", "--stdin"], { input: commands.join("\n") + "\n" });
}

/** Saved chats use commit IDs, so moving the pins needs no change to the chat or its files. */
export async function migrateCheckpointRefs(root) {
  const legacy = await checkpointRuns(root, LEGACY_CHECKPOINT_PREFIX);
  if (!legacy.size) return 0;
  const current = await checkpointRuns(root, CHECKPOINT_REF_PREFIX);
  const commands = [];
  let moved = 0;
  for (const { id, before, after } of legacy.values()) {
    if (!before || !after || current.has(id)) continue;
    for (const { ref, oid } of [before, after]) {
      commands.push(`create ${CHECKPOINT_REF_PREFIX}${ref.slice(LEGACY_CHECKPOINT_PREFIX.length)} ${oid}`, `delete ${ref} ${oid}`);
    }
    moved++;
  }
  await updateCheckpointRefs(root, commands);
  return moved;
}

/** Keep whole runs together, including both sides of the oldest retained undo. */
export async function pruneCheckpointRefs(root, keep = KEEP_REFS) {
  const runs = await checkpointRuns(root, CHECKPOINT_REF_PREFIX);
  const complete = [...runs.values()].filter(({ before, after }) => before && after);
  const stale = complete.slice(Math.floor(keep / 2));
  await updateCheckpointRefs(root, stale.flatMap(({ before, after }) => [before, after].map(({ ref, oid }) => `delete ${ref} ${oid}`)));
}

/**
 * Snapshots the folder before a run. `finish()` snapshots it again and returns
 * `{ root, before, after }`, or null when the folder is not a Git repository or
 * the snapshot fails. Checkpoints never fail a run.
 */
export async function beginFileCheckpoint(cwd, runId) {
  let root;
  let before;
  try {
    root = await repositoryRoot(cwd);
    before = await snapshotCommit(root, `before ${runId}`);
    await git(root, ["update-ref", refName(runId, "before"), before]);
  } catch {
    return null;
  }
  return {
    async finish() {
      try {
        const after = await snapshotCommit(root, `after ${runId}`);
        await git(root, ["update-ref", refName(runId, "after"), after]);
        await pruneCheckpointRefs(root).catch(() => {});
        return { root, before, after };
      } catch {
        return null;
      }
    },
  };
}

/** Parses `git diff-tree -r -z --no-renames` into one entry per path. */
export function parseTreeDiff(output = "") {
  const parts = String(output).split("\0");
  const entries = [];
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const header = parts[index].replace(/^:/, "");
    if (!header) continue;
    const [oldMode, newMode, oldSha, newSha, status] = header.split(" ");
    entries.push({ path: parts[index + 1], oldMode, newMode, oldSha, newSha, status: status?.[0] || "M" });
  }
  return entries;
}

export async function treeDiff(root, from, to) {
  return parseTreeDiff(await git(root, ["diff-tree", "-r", "-z", "--no-renames", from, to]));
}

/** One span from the first replaced run's start to the last one's end. */
function checkpointSpan(checkpoints = []) {
  const list = (Array.isArray(checkpoints) ? checkpoints : []).filter((entry) => entry?.root && entry.before && entry.after);
  if (!list.length || list.some((entry) => entry.root !== list[0].root)) return null;
  return { root: list[0].root, before: list[0].before, after: list.at(-1).after };
}

const STATUS_LABELS = { A: "added", D: "deleted" };

async function spanChanges(cwd, checkpoints) {
  const span = checkpointSpan(checkpoints);
  if (!span) return null;
  const root = await repositoryRoot(cwd);
  if (resolve(root) !== resolve(span.root)) return null;
  const [changes, current] = await Promise.all([treeDiff(root, span.before, span.after), snapshotTree(root)]);
  const drift = new Set((await treeDiff(root, span.after, current)).map((entry) => entry.path));
  return { root, entries: changes.map((entry) => ({ ...entry, changedSince: drift.has(entry.path) })) };
}

/**
 * The files the replaced runs changed. A file the user changed again after the
 * run is marked `changedSince`, and an undo leaves it alone.
 */
export async function checkpointChanges(cwd, checkpoints) {
  const changes = await spanChanges(cwd, checkpoints);
  if (!changes) return { available: false, files: [] };
  return {
    available: true,
    files: changes.entries.map((entry) => ({ path: entry.path, status: STATUS_LABELS[entry.status] || "modified", changedSince: entry.changedSince })),
  };
}

function insideRoot(root, path) {
  const target = resolve(root, path);
  const offset = relative(root, target);
  if (!offset || offset.startsWith("..") || isAbsolute(offset)) throw new Error(`Refusing to restore ${path} outside the repository.`);
  return target;
}

async function restoreEntry(root, entry) {
  const target = insideRoot(root, entry.path);
  if (entry.oldMode === EMPTY_MODE) {
    await unlink(target).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    return;
  }
  if (entry.oldMode === "160000") throw new Error(`${entry.path} is a submodule.`);
  const content = await git(root, ["cat-file", "blob", entry.oldSha], { buffer: true });
  await mkdir(dirname(target), { recursive: true });
  const existing = await lstat(target).catch(() => null);
  if (existing && (entry.oldMode === "120000" || existing.isSymbolicLink() || existing.isDirectory())) {
    await rm(target, { recursive: true, force: true });
  }
  if (entry.oldMode === "120000") {
    await symlink(content.toString("utf8"), target);
    return;
  }
  await writeFile(target, content);
  await chmod(target, entry.oldMode === "100755" ? 0o755 : 0o644);
}

/**
 * Puts back every file the replaced runs changed, unless the user changed it
 * again since. Leaves HEAD, the index, and other files untouched.
 */
export async function restoreFileCheckpoint(cwd, checkpoints) {
  const changes = await spanChanges(cwd, checkpoints);
  if (!changes) return { available: false, restored: [], skipped: [] };
  const restored = [];
  const skipped = [];
  for (const entry of changes.entries) {
    if (entry.changedSince) {
      skipped.push({ path: entry.path, reason: "changed since" });
      continue;
    }
    try {
      await restoreEntry(changes.root, entry);
      restored.push(entry.path);
    } catch (error) {
      skipped.push({ path: entry.path, reason: error.message });
    }
  }
  return { available: true, restored, skipped };
}
