import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

const MAX_OUTPUT = 12 * 1024 * 1024;
const MAX_DIFF_CHARS = 400_000;
const GIT_READ_TIMEOUT_MS = 30_000;
const MAX_UNTRACKED_STAT_FILES = 80;
const MAX_UNTRACKED_STAT_BYTES = 1_000_000;

class GitError extends Error {
  constructor(message, { code = "GIT_FAILED", stderr = "" } = {}) {
    super(message);
    this.name = "GitError";
    this.code = code;
    this.stderr = stderr;
  }
}

function assertCodebasePath(cwd) {
  const value = String(cwd || "").trim();
  if (!value || !isAbsolute(value)) throw new GitError("Choose a codebase folder first.", { code: "NO_CODEBASE" });
  return resolve(value);
}

export async function runGit(cwd, args, { input, env, allowExitCodes = [], timeout = 0 } = {}) {
  const directory = assertCodebasePath(cwd);
  try {
    await stat(directory);
  } catch {
    throw new GitError(`The folder ${directory} no longer exists.`, { code: "MISSING_FOLDER" });
  }
  return new Promise((resolvePromise, reject) => {
    const child = execFile("git", ["-c", "color.ui=never", ...args], {
      cwd: directory,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", ...env },
      maxBuffer: MAX_OUTPUT,
      timeout,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error && allowExitCodes.includes(error.code)) return resolvePromise({ stdout: String(stdout), stderr: String(stderr) });
      if (error) {
        const detail = String(stderr || error.message || "").trim();
        if (error.code === "ENOENT") return reject(new GitError("Git is not installed or not on PATH.", { code: "GIT_MISSING" }));
        if (/not a git repository/i.test(detail)) return reject(new GitError("This folder is not a Git repository.", { code: "NOT_A_REPO", stderr: detail }));
        return reject(new GitError(detail || `git ${args[0]} failed`, { stderr: detail }));
      }
      resolvePromise({ stdout: String(stdout), stderr: String(stderr) });
    });
    if (input !== undefined) {
      child.stdin.end(String(input));
    }
  });
}

/**
 * Parse `git status --porcelain=v2 --branch -z` output into branch facts and one
 * entry per path with staged / unstaged / untracked flags.
 */
export function parsePorcelainStatus(output = "") {
  const records = String(output).split("\0");
  const branch = { name: "", upstream: "", ahead: 0, behind: 0, detached: false, initial: false };
  const files = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (!record) continue;
    if (record.startsWith("# ")) {
      const [, key, ...rest] = record.split(" ");
      const value = rest.join(" ");
      if (key === "branch.head") {
        branch.name = value === "(detached)" ? "" : value;
        branch.detached = value === "(detached)";
      } else if (key === "branch.upstream") {
        branch.upstream = value;
      } else if (key === "branch.ab") {
        const match = value.match(/\+(\d+) -(\d+)/);
        if (match) {
          branch.ahead = Number(match[1]);
          branch.behind = Number(match[2]);
        }
      } else if (key === "branch.oid" && value === "(initial)") {
        branch.initial = true;
      }
      continue;
    }
    const type = record[0];
    if (type === "1" || type === "2") {
      const parts = record.split(" ");
      const xy = parts[1];
      const staged = xy[0] !== ".";
      const unstaged = xy[1] !== ".";
      let path;
      let originalPath = "";
      if (type === "2") {
        path = parts.slice(9).join(" ");
        originalPath = records[index + 1] || "";
        index += 1;
      } else {
        path = parts.slice(8).join(" ");
      }
      files.push({
        path,
        originalPath,
        staged,
        unstaged,
        untracked: false,
        status: statusLabel(xy, type === "2"),
        conflicted: false,
      });
    } else if (type === "u") {
      const parts = record.split(" ");
      files.push({ path: parts.slice(10).join(" "), originalPath: "", staged: false, unstaged: true, untracked: false, status: "conflicted", conflicted: true });
    } else if (type === "?") {
      files.push({ path: record.slice(2), originalPath: "", staged: false, unstaged: true, untracked: true, status: "untracked", conflicted: false });
    }
  }
  files.sort((left, right) => left.path.localeCompare(right.path));
  return { branch, files };
}

function statusLabel(xy, renamed) {
  if (renamed) return "renamed";
  const code = xy[0] !== "." ? xy[0] : xy[1];
  return { M: "modified", A: "added", D: "deleted", R: "renamed", C: "copied", T: "typechange" }[code] || "modified";
}

/**
 * Parse `git diff --numstat` lines into total insertions and deletions.
 * Binary files (`-	-	path`) are skipped.
 */
export function parseNumstat(output = "") {
  let insertions = 0;
  let deletions = 0;
  for (const line of String(output).split("\n")) {
    if (!line) continue;
    const match = line.match(/^(\d+|-)\t(\d+|-)\t/);
    if (!match) continue;
    if (match[1] !== "-") insertions += Number(match[1]);
    if (match[2] !== "-") deletions += Number(match[2]);
  }
  return { insertions, deletions };
}

async function trackedDiffStats(cwd) {
  try {
    const { stdout } = await runGit(cwd, ["diff", "--numstat", "HEAD"], { allowExitCodes: [1] });
    return parseNumstat(stdout);
  } catch (error) {
    if (!/bad revision 'HEAD'|ambiguous argument 'HEAD'/i.test(error.message || "")) {
      throw error;
    }
    try {
      const { stdout } = await runGit(cwd, ["diff", "--numstat"], { allowExitCodes: [1] });
      return parseNumstat(stdout);
    } catch {
      return { insertions: 0, deletions: 0 };
    }
  }
}

async function untrackedInsertions(cwd, files = []) {
  const untracked = files.filter((file) => file.untracked && file.path).slice(0, MAX_UNTRACKED_STAT_FILES);
  const counts = await Promise.all(untracked.map(async (file) => {
    try {
      const fullPath = join(cwd, file.path);
      const info = await stat(fullPath);
      if (!info.isFile() || info.size > MAX_UNTRACKED_STAT_BYTES) return 0;
      const text = await readFile(fullPath, "utf8");
      if (text.includes("\0")) return 0;
      return text.length ? text.split("\n").length : 0;
    } catch {
      return 0;
    }
  }));
  return counts.reduce((total, count) => total + count, 0);
}

export async function gitStatus(cwd) {
  const directory = resolve(cwd);
  // The three reads are independent, so a live refresh costs one subprocess round trip instead of three.
  // A hung read would otherwise freeze live status for this folder until it is closed.
  const statusRun = runGit(cwd, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"], { timeout: GIT_READ_TIMEOUT_MS });
  const logRun = runGit(cwd, ["log", "-1", "--format=%h%x1f%s%x1f%cI"], { timeout: GIT_READ_TIMEOUT_MS }).catch(() => null);
  const trackedRun = trackedDiffStats(cwd).catch(() => ({ insertions: 0, deletions: 0 }));
  const { stdout } = await statusRun;
  const parsed = parsePorcelainStatus(stdout);
  let lastCommit = null;
  const [hash, subject, date] = String((await logRun)?.stdout || "").trim().split("\x1f");
  if (hash) lastCommit = { hash, subject, date };
  const tracked = await trackedRun;
  const insertions = tracked.insertions + await untrackedInsertions(directory, parsed.files);
  return { ...parsed, lastCommit, insertions, deletions: tracked.deletions, path: directory };
}

function truncateDiff(patch) {
  if (patch.length <= MAX_DIFF_CHARS) return { patch, truncated: false };
  return { patch: patch.slice(0, MAX_DIFF_CHARS), truncated: true };
}

/**
 * Unified diff for one path (or the whole working tree) against HEAD. Untracked
 * files are diffed against /dev/null so they render as additions.
 */
export async function gitDiff(cwd, { path = "", untracked = false } = {}) {
  if (path && untracked) {
    const { stdout } = await runGit(cwd, ["diff", "--no-index", "--", "/dev/null", path], { allowExitCodes: [1] });
    return truncateDiff(stdout);
  }
  const args = ["diff", "HEAD", "--"];
  if (path) args.push(path);
  try {
    const { stdout } = await runGit(cwd, args);
    return truncateDiff(stdout);
  } catch (error) {
    if (/bad revision 'HEAD'|ambiguous argument 'HEAD'/i.test(error.message)) {
      const { stdout } = await runGit(cwd, path ? ["diff", "--", path] : ["diff"]);
      return truncateDiff(stdout);
    }
    throw error;
  }
}

/** Restore the current repository without moving HEAD or touching ignored files. */
export async function gitDiscardChanges(cwd, { confirmed = false } = {}) {
  if (confirmed !== true) throw new GitError("Confirm discarding all changes first.", { code: "CONFIRM_REQUIRED" });
  const { stdout: root } = await runGit(cwd, ["rev-parse", "--show-toplevel"]);
  const directory = root.trim();
  const status = await gitStatus(directory);
  if (status.branch.initial) {
    await runGit(directory, ["read-tree", "--empty"]);
  } else {
    await runGit(directory, ["restore", "--source=HEAD", "--staged", "--worktree", "--", ":/"]);
  }
  // A single -f preserves nested repositories; no -x means ignored files survive.
  await runGit(directory, ["clean", "-fd", "--", "."]);
  return gitStatus(directory);
}

/**
 * Restore one changed file to HEAD: tracked edits and deletions come back, a
 * staged or untracked new file is removed, and a rename restores its original
 * and removes the new name. Other files, commits, and ignored files are untouched.
 */
export async function gitDiscardFile(cwd, { file, confirmed = false } = {}) {
  if (confirmed !== true) throw new GitError("Confirm discarding this file first.", { code: "CONFIRM_REQUIRED" });
  const target = String(file || "").trim();
  if (!target) throw new GitError("Choose a changed file to discard.", { code: "NO_FILES" });
  const { stdout: root } = await runGit(cwd, ["rev-parse", "--show-toplevel"]);
  const directory = root.trim();
  const status = await gitStatus(directory);
  const changed = status.files.find((entry) => entry.path === target);
  if (!changed) throw new GitError(`${target} has no changes to discard.`, { code: "NO_CHANGES" });
  // Status paths are literal names, never globs.
  const env = { GIT_LITERAL_PATHSPECS: "1" };
  async function listed(args) {
    const { stdout } = await runGit(directory, args, { env });
    return stdout.trim().length > 0;
  }
  for (const path of [changed.originalPath, changed.path].filter(Boolean)) {
    const inHead = !status.branch.initial && await listed(["ls-tree", "--name-only", "HEAD", "--", path]);
    if (inHead) {
      await runGit(directory, ["restore", "--source=HEAD", "--staged", "--worktree", "--", path], { env });
    } else if (await listed(["ls-files", "--cached", "--", path])) {
      await runGit(directory, ["rm", "-f", "-q", "--", path], { env });
    } else {
      // A single -f leaves nested repositories in place, and no -x keeps ignored files.
      await runGit(directory, ["clean", "-f", ...(path.endsWith("/") ? ["-d"] : []), "--", path], { env });
    }
  }
  return gitStatus(directory);
}

export async function gitCommit(cwd, { message, files = [] } = {}) {
  const subject = String(message || "").trim();
  if (!subject) throw new GitError("Write a commit message first.", { code: "EMPTY_MESSAGE" });
  const paths = (Array.isArray(files) ? files : []).map((file) => String(file || "").trim()).filter(Boolean);
  if (!paths.length) throw new GitError("Select at least one changed file to commit.", { code: "NO_FILES" });
  // Status paths are literal names, never globs.
  const env = { GIT_LITERAL_PATHSPECS: "1" };
  // A selected rename also commits the deletion of its original path.
  const { files: changed } = await gitStatus(cwd);
  const originals = changed.filter((file) => file.originalPath && paths.includes(file.path)).map((file) => file.originalPath);
  const commitPaths = [...new Set([...paths, ...originals])];
  // A staged deletion is in neither the worktree nor the index, so `git add` rejects its
  // pathspec. It is already staged; only stage paths Git can still find.
  const { stdout: listed } = await runGit(cwd, ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...commitPaths], { env });
  const addable = [...new Set(listed.split("\0").filter(Boolean))];
  if (addable.length) await runGit(cwd, ["add", "-A", "--", ...addable], { env });
  const { stdout } = await runGit(cwd, ["commit", "-F", "-", "--", ...commitPaths], { input: `${subject}\n`, env });
  const { stdout: hash } = await runGit(cwd, ["rev-parse", "--short", "HEAD"]);
  return { hash: hash.trim(), summary: stdout.trim().split("\n")[0] || "" };
}

export async function gitPush(cwd) {
  const status = await gitStatus(cwd);
  if (status.branch.detached || !status.branch.name) throw new GitError("Check out a branch before pushing.", { code: "DETACHED" });
  const args = status.branch.upstream ? ["push"] : ["push", "-u", "origin", "HEAD"];
  const { stdout, stderr } = await runGit(cwd, args);
  return { output: `${stdout}${stderr}`.trim(), branch: status.branch.name, upstream: status.branch.upstream || `origin/${status.branch.name}` };
}

export function sanitizeBranchName(value = "") {
  const slug = String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || `outpost-${Date.now().toString(36)}`;
}

export async function gitCreateBranch(cwd, { name } = {}) {
  const requested = sanitizeBranchName(name);
  try {
    await runGit(cwd, ["checkout", "-b", requested]);
    return { branch: requested };
  } catch (error) {
    if (!/already exists/i.test(error.message || "")) throw error;
    const next = `${requested.slice(0, 43)}-${Date.now().toString(36).slice(-4)}`;
    await runGit(cwd, ["checkout", "-b", next]);
    return { branch: next };
  }
}

/** Local branches, most recently committed first. */
export async function gitListBranches(cwd) {
  const { stdout } = await runGit(cwd, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)%1f%(HEAD)", "refs/heads"]);
  const branches = stdout.split("\n").filter(Boolean).map((line) => {
    const [name, head] = line.split("\x1f");
    return { name, current: head === "*" };
  });
  return { branches, current: branches.find((branch) => branch.current)?.name || "" };
}

/**
 * Switch to an existing local branch. Uncommitted work blocks the switch so edits are
 * never carried to, or lost on, another branch without the user deciding.
 */
export async function gitSwitchBranch(cwd, { name } = {}) {
  const requested = String(name || "").trim();
  const { branches, current } = await gitListBranches(cwd);
  if (!requested || !branches.some((branch) => branch.name === requested)) {
    throw new GitError("That branch does not exist in this codebase.", { code: "UNKNOWN_BRANCH" });
  }
  if (requested === current) return { branch: requested };
  const status = await gitStatus(cwd);
  if (status.files.length) {
    throw new GitError("Commit or discard your changes before switching branches.", { code: "DIRTY" });
  }
  await runGit(cwd, ["switch", "--no-guess", "--quiet", requested]);
  return { branch: requested };
}

export async function gitCreatePullRequest(cwd, { title, body = "" } = {}) {
  const directory = assertCodebasePath(cwd);
  const subject = String(title || "").trim();
  if (!subject) throw new GitError("Write a pull request title first.", { code: "EMPTY_TITLE" });
  const description = String(body || subject).trim() || subject;
  return new Promise((resolvePromise, reject) => {
    execFile("gh", ["pr", "create", "--title", subject, "--body", description], {
      cwd: directory,
      env: { ...process.env, GH_PROMPT: "never" },
      maxBuffer: MAX_OUTPUT,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error) {
        const detail = String(stderr || error.message || "").trim();
        if (error.code === "ENOENT") return reject(new GitError("GitHub CLI (gh) is not installed.", { code: "GH_MISSING" }));
        return reject(new GitError(detail || "Could not create a pull request.", { stderr: detail }));
      }
      resolvePromise({ url: String(stdout || "").trim(), title: subject });
    });
  });
}

export { GitError };
