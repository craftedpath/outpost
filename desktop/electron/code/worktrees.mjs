import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { GitError, gitStatus, runGit, sanitizeBranchName } from "./git.mjs";
import { FORMER_HOME, OUTPOST_HOME } from "../outpost-home.mjs";
import { migrateCheckpointRefs } from "./file-checkpoints.mjs";

/**
 * A thread can work on its own branch in its own git worktree, so threads in
 * one folder never edit each other's files. Outpost owns the whole lifecycle:
 * create the branch and worktree, copy the untracked dependencies a build
 * needs, merge the branch back into the branch it started from, and remove
 * the worktree. The user's own checkout is only touched by the final merge.
 */

const BRANCH_PREFIX = "outpost/";
const LEGACY_BRANCH_PREFIX = "orbit/";
const COPY_TIMEOUT_MS = 10 * 60_000;
/** Ignored folders a build needs, copied from the main checkout instead of reinstalled. */
const DEPENDENCY_DIRECTORIES = new Set(["node_modules", "vendor", ".venv"]);
/** Ignored files a build needs: local env files and SQLite databases. */
const LOCAL_FILE = /^(?:\.env(?:\..+)?|.+\.sqlite3?)$/;

/** Where Outpost keeps thread worktrees: outside every repository, so no checkout ever lists them. */
export function outpostWorktreesDir(home) {
  return join(home, OUTPOST_HOME, "worktrees");
}

function repoKey(repo) {
  const hash = createHash("sha1").update(repo).digest("hex").slice(0, 8);
  return `${sanitizeBranchName(basename(repo))}-${hash}`;
}

/** The folders thread worktrees live in: the current one, and the one used before 0.17, whose worktrees never move. */
function worktreeFolders(worktreesDir) {
  const parent = dirname(resolve(worktreesDir));
  return basename(parent) === OUTPOST_HOME ? [worktreesDir, join(dirname(parent), FORMER_HOME, basename(worktreesDir))] : [worktreesDir];
}

function pathInside(parent, child) {
  const path = relative(resolve(parent), resolve(child));
  return path && !path.startsWith("..") && !isAbsolute(path) ? path : "";
}

function assertInside(worktreesDir, child) {
  if (!worktreeFolders(worktreesDir).some((parent) => pathInside(parent, child))) {
    throw new GitError("That folder is not an Outpost worktree.", { code: "NOT_A_WORKTREE" });
  }
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function branchExists(repo, branch) {
  try {
    await runGit(repo, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Ignored dependency folders and local files in `repo`, as repo-relative
 * paths. Nested copies inside an already listed folder are left out.
 *
 * @param {string} repo
 * @returns {Promise<string[]>}
 */
export async function worktreeLocalPaths(repo) {
  const { stdout } = await runGit(repo, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"]);
  const paths = stdout.split("\0").filter(Boolean).filter((entry) => {
    const directory = entry.endsWith("/");
    const name = basename(entry);
    return directory ? DEPENDENCY_DIRECTORIES.has(name) : LOCAL_FILE.test(name);
  }).map((entry) => entry.replace(/\/$/, ""));
  return paths.filter((path) => !paths.some((other) => other !== path && path.startsWith(`${other}/`)));
}

function copyPath(from, to, { platform = process.platform } = {}) {
  // APFS clones are copy-on-write: a node_modules folder copies in about a second and uses no extra disk.
  const args = platform === "darwin" ? ["-c", "-R", from, to] : ["-R", from, to];
  return new Promise((resolvePromise, reject) => {
    execFile("cp", args, { timeout: COPY_TIMEOUT_MS }, (error) => (error ? reject(error) : resolvePromise()));
  });
}

/**
 * Copy the main checkout's dependencies and local files into a new worktree.
 * A failed copy never fails the worktree; the thread can still install.
 *
 * @returns {Promise<{copied: string[], failed: string[]}>}
 */
export async function copyWorktreeLocalPaths(repo, root, { platform = process.platform } = {}) {
  const copied = [];
  const failed = [];
  // The folders are independent, and a clone is mostly per-file metadata work, so they copy side by side.
  await Promise.all((await worktreeLocalPaths(repo)).map(async (path) => {
    const target = join(root, path);
    if (await exists(target)) return;
    try {
      await mkdir(dirname(target), { recursive: true });
      await copyPath(join(repo, path), target, { platform });
      copied.push(path);
    } catch {
      failed.push(path);
    }
  }));
  return { copied: copied.sort(), failed: failed.sort() };
}

/**
 * Start a branch and worktree for one thread, branched from the commit the
 * folder has checked out now.
 *
 * @param {string} folder The codebase folder; it may be a subfolder of its repository.
 * @param {{title?: string, worktreesDir: string, platform?: string}} options
 * @returns {Promise<{path: string, root: string, repo: string, branch: string, base: string, copied: string[], failed: string[]}>}
 *   `path` is the thread's working folder, `root` the worktree, `repo` the main checkout.
 */
export async function createThreadWorktree(folder, { title = "", worktreesDir, platform = process.platform } = {}) {
  if (!worktreesDir || !isAbsolute(worktreesDir)) throw new GitError("Outpost has no folder for worktrees.", { code: "NO_WORKTREES_DIR" });
  const { stdout: toplevel } = await runGit(folder, ["rev-parse", "--show-toplevel"]);
  const repo = toplevel.trim();
  const { stdout: prefix } = await runGit(folder, ["rev-parse", "--show-prefix"]);
  const status = await gitStatus(repo);
  if (status.branch.initial) throw new GitError("Make a first commit before working on a branch.", { code: "NO_COMMITS" });
  if (status.branch.detached || !status.branch.name) throw new GitError("Check out a branch before starting a thread on its own branch.", { code: "DETACHED" });
  const base = status.branch.name;

  const slug = sanitizeBranchName(title);
  let branch = `${BRANCH_PREFIX}${slug}`;
  let root = join(worktreesDir, repoKey(repo), slug);
  if (await branchExists(repo, branch) || await exists(root)) {
    const unique = `${slug.slice(0, 43)}-${Date.now().toString(36).slice(-4)}`;
    branch = `${BRANCH_PREFIX}${unique}`;
    root = join(worktreesDir, repoKey(repo), unique);
  }

  await mkdir(dirname(root), { recursive: true });
  await runGit(repo, ["worktree", "add", "--quiet", "-b", branch, root, "HEAD"]);
  const { copied, failed } = await copyWorktreeLocalPaths(repo, root, { platform });
  const subfolder = prefix.trim().replace(/\/$/, "");
  return { path: subfolder ? join(root, subfolder) : root, root, repo, branch, base, copied, failed };
}

async function unmergedFiles(root) {
  const { stdout } = await runGit(root, ["diff", "--name-only", "--diff-filter=U", "-z"]);
  return stdout.split("\0").filter(Boolean);
}

async function aheadBehind(repo, base, branch) {
  const { stdout } = await runGit(repo, ["rev-list", "--left-right", "--count", `${base}...${branch}`]);
  const [behind, ahead] = stdout.trim().split(/\s+/).map(Number);
  return { ahead: ahead || 0, behind: behind || 0 };
}

/**
 * Where a thread's branch stands against the branch it started from.
 *
 * @param {{repo: string, root: string, branch: string, base: string}} worktree
 * @returns {Promise<{exists: boolean, ahead: number, behind: number, changes: number, conflicts: string[], state: "missing"|"conflicts"|"clean"|"ready"}>}
 *   `ready` means there is work to merge: commits ahead of base, or uncommitted changes.
 */
export async function threadWorktreeStatus({ repo, root, branch, base } = {}) {
  if (!await exists(root) || !await branchExists(repo, branch)) {
    return { exists: false, ahead: 0, behind: 0, changes: 0, conflicts: [], state: "missing" };
  }
  const [{ ahead, behind }, status, conflicts] = await Promise.all([aheadBehind(repo, base, branch), gitStatus(root), unmergedFiles(root)]);
  const changes = status.files.length;
  const state = conflicts.length ? "conflicts" : ahead || changes ? "ready" : "clean";
  return { exists: true, ahead, behind, changes, conflicts, state };
}

async function commitAll(root, message) {
  await runGit(root, ["add", "-A"]);
  await runGit(root, ["commit", "--quiet", "-F", "-"], { input: `${String(message || "").trim() || "Update"}\n` });
}

async function removeWorktree(repo, root, branch) {
  if (await exists(root)) {
    // Copied dependencies are ignored files, which a plain remove refuses to delete.
    await runGit(repo, ["worktree", "remove", "--force", root]);
  }
  await runGit(repo, ["worktree", "prune"]);
  if (await branchExists(repo, branch)) await runGit(repo, ["branch", "-D", branch]);
}

/**
 * Finish a thread's branch: commit what is left, bring in the latest base,
 * merge into base, then remove the worktree and branch.
 *
 * A conflict leaves the merge in progress inside the worktree and returns
 * `{ merged: false, conflicts }`, so the thread's agent can resolve it there
 * and merge again. The main checkout is never left half merged.
 *
 * @param {{repo: string, root: string, branch: string, base: string}} worktree
 * @param {{message?: string, worktreesDir: string}} options
 * @returns {Promise<{merged: boolean, commits?: number, base: string, branch: string, conflicts?: string[]}>}
 */
export async function mergeThreadWorktree({ repo, root, branch, base } = {}, { message = "", worktreesDir } = {}) {
  assertInside(worktreesDir, root);
  if (!await exists(root)) throw new GitError("This thread's branch folder is gone.", { code: "MISSING_WORKTREE" });
  if (!await branchExists(repo, base)) throw new GitError(`The branch ${base} no longer exists.`, { code: "MISSING_BASE" });

  let conflicts = await unmergedFiles(root);
  if (conflicts.length) return { merged: false, conflicts, base, branch };
  if ((await gitStatus(root)).files.length) await commitAll(root, message);

  if ((await aheadBehind(repo, base, branch)).behind) {
    try {
      await runGit(root, ["merge", "--no-edit", "--quiet", base]);
    } catch (error) {
      conflicts = await unmergedFiles(root);
      if (conflicts.length) return { merged: false, conflicts, base, branch };
      throw error;
    }
  }

  const { ahead } = await aheadBehind(repo, base, branch);
  if (ahead) {
    const main = await gitStatus(repo);
    if (main.branch.name === base) {
      try {
        await runGit(repo, ["merge", "--ff-only", "--quiet", branch]);
      } catch (error) {
        if (/would be overwritten|not possible to fast-forward|local changes/i.test(error.message || "")) {
          throw new GitError(`${base} has uncommitted changes to files this branch also changed. Commit them, then merge again.`, { code: "BASE_DIRTY", stderr: error.stderr || error.message });
        }
        throw error;
      }
    } else {
      // Base is not checked out, so its ref can move without touching any files.
      await runGit(repo, ["fetch", "--quiet", ".", `${branch}:${base}`]);
    }
  }

  // `git branch -d` compares against the folder's checked-out branch, which may not be base.
  await runGit(repo, ["merge-base", "--is-ancestor", branch, base]);
  await removeWorktree(repo, root, branch);
  return { merged: true, commits: ahead, base, branch };
}

/**
 * Remove a thread's worktree and branch without merging. Work that was never
 * merged is kept unless `discard` is true.
 *
 * @param {{repo: string, root: string, branch: string, base: string}} worktree
 * @param {{discard?: boolean, worktreesDir: string}} options
 * @returns {Promise<{removed: boolean}>}
 */
export async function removeThreadWorktree({ repo, root, branch, base } = {}, { discard = false, worktreesDir } = {}) {
  assertInside(worktreesDir, root);
  const status = await threadWorktreeStatus({ repo, root, branch, base });
  // A missing folder can still have a branch with commits only the thread owns.
  const pending = status.exists ? status.state !== "clean"
    : await branchExists(repo, branch) && (await aheadBehind(repo, base, branch)).ahead > 0;
  if (pending && discard !== true) {
    throw new GitError("This thread's branch has work that is not merged.", { code: "UNMERGED_WORK" });
  }
  await removeWorktree(repo, root, branch);
  return { removed: true };
}

/** True when `path` is inside Outpost's worktrees folder. */
export function isOutpostWorktreePath(path, worktreesDir) {
  if (!path || !worktreesDir) return false;
  return worktreeFolders(worktreesDir).some((parent) => pathInside(parent, path).split(sep).length >= 2);
}

async function outpostWorktrees(repo, worktreesDir) {
  const { stdout } = await runGit(repo, ["worktree", "list", "--porcelain"]);
  return stdout.split("\n\n").map((block) => {
    const root = block.match(/^worktree (.+)$/m)?.[1] || "";
    const branch = (block.match(/^branch refs\/heads\/(.+)$/m)?.[1] || "");
    return { root, branch };
  }).filter((entry) => entry.root && isOutpostWorktreePath(entry.root, worktreesDir));
}

/**
 * Close the loop on branches no thread owns any more, such as after a crash
 * or a deleted thread. A managed worktree or branch with nothing to merge is
 * removed. One that still has work is kept and reported, never deleted.
 *
 * @param {string} folder The codebase folder.
 * @param {{keepRoots?: string[], worktreesDir: string}} options `keepRoots` are the worktrees threads still own.
 * @returns {Promise<{removed: string[], kept: {root: string, branch: string}[]}>} Branch names removed, and orphans kept.
 */
export async function sweepThreadWorktrees(folder, { keepRoots = [], worktreesDir } = {}) {
  if (!worktreesDir || !isAbsolute(worktreesDir)) throw new GitError("Outpost has no folder for worktrees.", { code: "NO_WORKTREES_DIR" });
  const { stdout: toplevel } = await runGit(folder, ["rev-parse", "--show-toplevel"]);
  const repo = toplevel.trim();
  // Opening an old folder adopts its undo history, even on a detached HEAD.
  // A locked ref can wait for the next open without blocking worktree cleanup.
  await migrateCheckpointRefs(repo).catch(() => {});
  const status = await gitStatus(repo);
  const base = status.branch.name;
  const removed = [];
  const kept = [];
  if (!base) return { removed, kept };
  const owned = new Set(keepRoots.map((root) => resolve(root)));
  // Only claim branches Git associates with our worktree directory, under either name.
  // Read this before prune loses the association for a manually deleted folder.
  const worktrees = await outpostWorktrees(repo, worktreesDir);
  const abandoned = new Set();
  for (const { root, branch } of worktrees) {
    if (owned.has(resolve(root)) || !(branch.startsWith(BRANCH_PREFIX) || branch.startsWith(LEGACY_BRANCH_PREFIX))) continue;
    const state = await threadWorktreeStatus({ repo, root, branch, base });
    if (state.state === "missing") {
      abandoned.add(branch);
    } else if (state.state === "clean") {
      await removeWorktree(repo, root, branch);
      removed.push(branch);
    } else {
      kept.push({ root, branch });
    }
  }

  await runGit(repo, ["worktree", "prune"]);
  if (!abandoned.size) return { removed, kept };
  const checkedOut = new Set((await outpostWorktrees(repo, worktreesDir)).map((entry) => entry.branch));
  const { stdout: merged } = await runGit(repo, ["for-each-ref", "--format=%(refname:short)", "--merged", base, `refs/heads/${LEGACY_BRANCH_PREFIX}`, `refs/heads/${BRANCH_PREFIX}`]);
  for (const branch of merged.split("\n").filter(Boolean)) {
    if (branch === base || checkedOut.has(branch)) continue;
    if (!abandoned.has(branch)) continue;
    await runGit(repo, ["branch", "-D", branch]);
    removed.push(branch);
  }
  return { removed, kept };
}
