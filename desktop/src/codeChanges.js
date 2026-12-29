export const CHANGE_STATUS_LABELS = {
  modified: "M",
  added: "A",
  deleted: "D",
  renamed: "R",
  copied: "C",
  typechange: "T",
  untracked: "U",
  conflicted: "!",
};

/**
 * Summarize a git status for the header: branch name plus ahead/behind marks.
 */
export function describeBranch(status) {
  if (!status) return "";
  const { branch } = status;
  const name = branch?.detached ? "detached HEAD" : branch?.name || "no branch";
  const sync = [];
  if (branch?.ahead) sync.push(`↑${branch.ahead}`);
  if (branch?.behind) sync.push(`↓${branch.behind}`);
  return [name, sync.join(" ")].filter(Boolean).join(" ");
}

/** The bare branch name for compact chrome; ahead/behind counts stay in the Changes panel. */
export function branchName(status) {
  const branch = status?.branch;
  if (!branch) return "";
  return branch.detached ? "detached HEAD" : branch.name || "";
}

/** True when the codebase sits on a branch other than main or master, which the header flags with a dot. */
export function isOffDefaultBranch(status) {
  const name = branchName(status);
  return Boolean(name) && name !== "main" && name !== "master";
}

/**
 * Rows for the Changes panel branch switcher. Uncommitted work or unsaved drafts lock
 * every row and lead with a note saying why; the current branch is never selectable.
 */
export function branchMenuItems({ branches = [], current = "", dirty = false } = {}) {
  const rows = branches.map((branch) => ({
    id: `branch:${branch.name}`,
    name: branch.name,
    current: branch.name === current,
    disabled: dirty || branch.name === current,
  }));
  return dirty ? [{ id: "branch-note", note: "Commit or discard changes to switch", disabled: true }, ...rows] : rows;
}

/**
 * Rows for the header Git menu's branch list: the current branch first, then
 * the rest in the order git listed them, filtered by the search text.
 * Uncommitted work locks every row, the same rule as `gitSwitchBranch`.
 */
export function branchSearchRows({ branches = [], current = "", query = "", dirty = false } = {}) {
  const needle = query.trim().toLowerCase();
  const names = branches.map((branch) => (typeof branch === "string" ? branch : branch.name)).filter(Boolean);
  const matches = needle ? names.filter((name) => name.toLowerCase().includes(needle)) : names;
  const ordered = [...matches.filter((name) => name === current), ...matches.filter((name) => name !== current)];
  return ordered.map((name) => ({ name, current: name === current, disabled: dirty || name === current }));
}

/**
 * The branch `gitCreateBranch` makes from typed text (it slugs names the same
 * way), or "" when the text is empty or names a branch that already exists.
 */
export function newBranchName(query = "", branches = []) {
  const slug = String(query || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  if (!slug) return "";
  const names = branches.map((branch) => (typeof branch === "string" ? branch : branch.name));
  return names.includes(slug) ? "" : slug;
}

export function changeCountLabel(count) {
  if (!count) return "No changes";
  return `${count} ${count === 1 ? "change" : "changes"}`;
}

/**
 * Header +/- for a live git status. Hidden when the working tree has no line
 * additions or deletions (clean, or binary-only changes).
 */
export function describeDiffStats(status) {
  const insertions = Math.max(0, Number(status?.insertions) || 0);
  const deletions = Math.max(0, Number(status?.deletions) || 0);
  if (!insertions && !deletions) return null;
  return { insertions, deletions };
}

export function changeStatsLabel(stats) {
  if (!stats) return "";
  const parts = [];
  if (stats.insertions) parts.push(`+${stats.insertions}`);
  if (stats.deletions) parts.push(`-${stats.deletions}`);
  return parts.join(" ");
}

export function sameChangeFiles(left = [], right = []) {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  return left.every((file, index) => {
    const other = right[index];
    return file.path === other.path
      && file.status === other.status
      && Boolean(file.untracked) === Boolean(other.untracked)
      && Boolean(file.staged) === Boolean(other.staged)
      && Boolean(file.unstaged) === Boolean(other.unstaged)
      && Boolean(file.conflicted) === Boolean(other.conflicted)
      && String(file.originalPath || "") === String(other.originalPath || "");
  });
}

export function sameGitStatus(left, right) {
  if (left === right) return true;
  if (!left || !right) return false;
  return (left.branch?.name || "") === (right.branch?.name || "")
    && Boolean(left.branch?.detached) === Boolean(right.branch?.detached)
    && (left.branch?.ahead || 0) === (right.branch?.ahead || 0)
    && (left.branch?.behind || 0) === (right.branch?.behind || 0)
    && (left.insertions || 0) === (right.insertions || 0)
    && (left.deletions || 0) === (right.deletions || 0)
    && (left.lastCommit?.hash || "") === (right.lastCommit?.hash || "")
    && sameChangeFiles(left.files, right.files);
}

/**
 * Paths a commit should include: the checked set, limited to files that are
 * still present in the latest status.
 */
export function selectedChangePaths(files = [], selected = new Set()) {
  return files.filter((file) => selected.has(file.path)).map((file) => file.path);
}

/**
 * Keep the checked set in step with a fresh status: drop files that are gone,
 * check everything when nothing was checked yet, and return the same Set when
 * nothing changed so React can skip the update.
 */
export function reconcileSelection(files = [], current = new Set()) {
  const known = new Set(files.map((file) => file.path));
  const next = new Set([...current].filter((item) => known.has(item)));
  if (current.size === 0 && files.length) files.forEach((file) => next.add(file.path));
  if (next.size === current.size && [...next].every((item) => current.has(item))) return current;
  return next;
}
