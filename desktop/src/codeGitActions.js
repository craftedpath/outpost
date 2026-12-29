export const DEFAULT_CODE_GIT_ACTION = "commit-push";
export const GIT_TOAST_MS = 4_000;
export const GIT_TOAST_ERROR_MS = 5_500;

export const CODE_GIT_ACTIONS = [
  { id: "commit-push", label: "Commit & Push", busy: "Working…", createBranch: false, commit: true, push: true, pullRequest: false },
  { id: "create-branch-commit", label: "Create Branch & Commit", busy: "Working…", createBranch: true, commit: true, push: false, pullRequest: false },
  { id: "create-branch-commit-push", label: "Create Branch, Commit & Push", busy: "Working…", createBranch: true, commit: true, push: true, pullRequest: false },
  { id: "create-branch", label: "Create Branch", busy: "Creating branch…", createBranch: true, commit: false, push: false, pullRequest: false },
  { id: "commit", label: "Commit", busy: "Committing…", createBranch: false, commit: true, push: false, pullRequest: false },
  { id: "commit-pr", label: "Commit & Create PR", busy: "Working…", createBranch: false, commit: true, push: true, pullRequest: true },
];

export function resolveCodeGitAction(id) {
  return CODE_GIT_ACTIONS.find((item) => item.id === id) || CODE_GIT_ACTIONS[0];
}

export function codeGitMenuActions(selectedId) {
  const current = resolveCodeGitAction(selectedId).id;
  return CODE_GIT_ACTIONS.filter((item) => item.id !== current);
}

/**
 * The commit actions the header Git menu lists after the last-used one. The
 * Create Branch actions leave the list because the menu's branch search creates
 * branches; a last-used create action still leads the menu.
 */
export function codeGitMenuCommitActions(selectedId) {
  const current = resolveCodeGitAction(selectedId).id;
  return CODE_GIT_ACTIONS.filter((item) => item.id !== current && !item.createBranch);
}

export function codeGitActionEnabled(id, status = {}) {
  if (!status || status.error) return false;
  const action = resolveCodeGitAction(id);
  const files = Array.isArray(status.files) ? status.files : [];
  const branch = status.branch || {};
  const ahead = Number(branch.ahead) || 0;
  const hasFiles = files.length > 0;
  const canPushExisting = Boolean(branch.name) && !branch.detached && ahead > 0;
  if (action.createBranch && !action.commit) return true;
  if (action.commit && hasFiles) return true;
  if ((action.push || action.pullRequest) && (hasFiles || canPushExisting)) return true;
  return false;
}

export function gitActionToast(action, { error = "", notice = "" } = {}) {
  const resolved = typeof action === "string" ? resolveCodeGitAction(action) : (action || resolveCodeGitAction());
  if (error) {
    return {
      tone: "error",
      title: `${resolved.label} failed`,
      detail: notice ? `${notice} · ${error}` : error,
    };
  }
  if (!notice) return null;
  return {
    tone: "success",
    title: resolved.label,
    detail: notice,
  };
}

/**
 * Decide what Cmd+P does for a fresh `gitStatus` result. Returns
 * `{ run: true }` when Commit & Push has work, or `{ toast }` explaining why it
 * does nothing, so the shortcut never fails silently.
 *
 * @param {{ ok?: boolean, error?: string, code?: string, files?: Array<object>, branch?: { name?: string, upstream?: string, ahead?: number, detached?: boolean } } | null} result
 * @returns {{ run: true } | { run: false, toast: { tone: string, title: string, detail: string } }}
 */
export function commitPushPlan(result) {
  if (!result?.ok) {
    if (result?.code === "NOT_A_REPO") {
      return { run: false, toast: { tone: "error", title: "Not a Git repository", detail: "Open a folder that uses Git to commit and push." } };
    }
    return { run: false, toast: { tone: "error", title: "Could not read Git status", detail: result?.error || "Try again in a moment." } };
  }
  const branch = result.branch || {};
  const hasFiles = Array.isArray(result.files) && result.files.length > 0;
  if (branch.detached || !branch.name) {
    return { run: false, toast: { tone: "error", title: "Not on a branch", detail: "Check out a branch to commit and push." } };
  }
  if (codeGitActionEnabled("commit-push", result)) return { run: true };
  return {
    run: false,
    toast: {
      tone: "neutral",
      title: "Nothing to push",
      detail: branch.upstream && !hasFiles
        ? `No changes to commit, and ${branch.name} is up to date with ${branch.upstream}.`
        : `No changes to commit on ${branch.name}.`,
    },
  };
}

/** The toast shown while a Commit & Push started from the keyboard runs. */
export function commitPushProgressToast(status) {
  const hasFiles = Array.isArray(status?.files) && status.files.length > 0;
  return { tone: "neutral", title: hasFiles ? "Committing and pushing…" : "Pushing…", detail: status?.branch?.name || "", pending: true };
}

function pushFailureReason(message = "") {
  if (/\[rejected\]|fetch first|non-fast-forward|Updates were rejected/i.test(message)) return "behind";
  if (/Authentication failed|Permission denied|could not read Username|terminal prompts disabled|403/i.test(message)) return "auth";
  if (/No configured push destination|does not appear to be a git repository|No such remote/i.test(message)) return "no-remote";
  return "";
}

/**
 * The result toast for Commit & Push. Names the branch it pushed to, uses the
 * commit message instead of only a hash, and says plainly when a commit
 * landed locally but the push did not.
 *
 * @param {{ commit?: { hash?: string, message?: string } | null, push?: { upstream?: string } | null, aheadBefore?: number, branch?: { name?: string, upstream?: string }, stage?: "commit" | "push" | "", error?: string }} outcome
 */
export function commitPushResultToast({ commit = null, push = null, aheadBefore = 0, branch = {}, stage = "", error = "" } = {}) {
  const upstream = push?.upstream || branch.upstream || (branch.name ? `origin/${branch.name}` : "the remote");
  const commitLabel = commit ? [commit.message, commit.hash].filter(Boolean).join(" · ") : "";
  const savedLocally = commit?.hash ? ` Commit ${commit.hash} is saved locally.` : "";
  if (error) {
    if (stage !== "push") return { tone: "error", title: "Commit failed", detail: error };
    const reason = pushFailureReason(error);
    if (reason === "behind") {
      return { tone: "error", title: "Pull first", detail: `${upstream} has commits you don't have.${savedLocally}` };
    }
    if (reason === "auth") {
      return { tone: "error", title: "Push failed", detail: `Git couldn't sign in to the remote. Check your Git credentials.${savedLocally}` };
    }
    if (reason === "no-remote") {
      return { tone: "error", title: "Push failed", detail: `This repository has no remote to push to.${savedLocally}` };
    }
    return { tone: "error", title: "Push failed", detail: `${error}${savedLocally}` };
  }
  if (commit) return { tone: "success", title: `Pushed to ${upstream}`, detail: commitLabel };
  const count = Number(aheadBefore) || 0;
  return {
    tone: "success",
    title: count > 0 ? `Pushed ${count} commit${count === 1 ? "" : "s"} to ${upstream}` : `Pushed to ${upstream}`,
    detail: "",
  };
}

export function gitToastDurationMs(error = "") {
  return error ? GIT_TOAST_ERROR_MS : GIT_TOAST_MS;
}

export function branchNameFromMessage(message = "") {
  const slug = String(message || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug;
}
