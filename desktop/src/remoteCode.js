/**
 * Folder tools for Outpost Remote: the phone's view of a folder's git status, a
 * file's diff, and the commands Run offers. Pure, so the shapes are testable
 * apart from the renderer that reads git and package.json.
 */

/** Diffs travel inside one encrypted relay frame, so the phone gets a shorter cap than the desktop. */
export const REMOTE_DIFF_CHARS = 120_000;

export function remoteGitStatus(result) {
  if (!result?.ok) return { git: false, error: result?.error || "" };
  const branch = result.branch || {};
  return {
    git: true,
    ...(result.lastCommit?.hash ? {head:result.lastCommit.hash}:{}),
    branch: { name: branch.detached ? "detached HEAD" : branch.name || "", ahead: Number(branch.ahead) || 0, behind: Number(branch.behind) || 0 },
    files: (Array.isArray(result.files) ? result.files : []).map((file) => ({
      path: String(file.path || ""),
      originalPath: String(file.originalPath || ""),
      status: String(file.status || "modified"),
      untracked: Boolean(file.untracked),
    })),
    insertions: Math.max(0, Number(result.insertions) || 0),
    deletions: Math.max(0, Number(result.deletions) || 0),
  };
}

export function remoteGitDiff(result) {
  if (!result?.ok) return { patch: "", truncated: false, error: result?.error || "Could not read this file's changes." };
  const patch = String(result.patch || "");
  if (patch.length <= REMOTE_DIFF_CHARS) return { patch, truncated: Boolean(result.truncated) };
  return { patch: patch.slice(0, REMOTE_DIFF_CHARS), truncated: true };
}

/** The Run picker's groups (codeCommands runPickerEntries) without the typed-command row. */
export function remoteCommandGroups(groups = []) {
  return groups
    .filter((group) => group.id !== "typed")
    .map((group) => ({ id: group.id, label: group.label, entries: group.entries.map(({ id, command, source, running }) => ({ id, command, source, running: Boolean(running) })) }));
}

/** The git actions the phone can run, matching the desktop Git menu's Commit and Commit & Push. */
export const REMOTE_GIT_ACTIONS = { commit: { push: false }, "commit-push": { push: true } };

/**
 * What a phone git action will do against a fresh git status: commit every
 * changed file, then push for Commit & Push. Pushing with nothing to commit
 * still works when the branch is ahead of its upstream. Throws a short reason
 * when there is nothing to do.
 */
export function remoteGitPlan(action, status) {
  const chosen = REMOTE_GIT_ACTIONS[action];
  if (!chosen) throw new Error("Unknown git action.");
  if (!status?.ok) throw new Error(status?.code === "NOT_A_REPO" ? "This folder isn't a git repository." : status?.error || "Could not read git status.");
  const files = Array.isArray(status.files) ? status.files.map((file) => file.path).filter(Boolean) : [];
  const branch = status.branch || {};
  const canPushExisting = chosen.push && Boolean(branch.name) && !branch.detached && Number(branch.ahead) > 0;
  if (!files.length && !canPushExisting) throw new Error(chosen.push ? "There's nothing to commit or push." : "There's nothing to commit.");
  if (chosen.push && branch.detached) throw new Error("Check out a branch on your Mac before pushing.");
  return { files, push: chosen.push };
}

// Bind the review to the branch, revision and literal path as well as the patch.
export async function reviewedDiff(status, file, read) {
  const entry = status.files?.find(item => item.path === file);
  if (!entry || entry.conflicted || !file || file.trim() !== file) throw new Error("Refresh the changes on your phone.");
  const diff = remoteGitDiff(await read(entry));
  if (diff.error || diff.truncated || !diff.patch || /Binary files .* differ|Subproject commit |\uFFFD/.test(diff.patch)) return diff;
  const bytes = new TextEncoder().encode(JSON.stringify([status.branch.name,status.lastCommit?.hash,entry.path,entry.originalPath,entry.status,diff.patch]));
  const digest = await crypto.subtle.digest("SHA-256",bytes);
  return {...diff,review:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("")};
}

export async function verifyReview(status,review,read) {
  if(!status.ok || !review?.branch || review.branch!==status.branch.name || review.head!==(status.lastCommit?.hash||"") || status.branch.detached)
    throw new Error("The branch changed. Review the changes again.");
  const entries=Object.entries(review.files||{});
  for(const [path,token] of entries){
    if(!token || (await reviewedDiff(status,path,read)).review!==token)throw new Error(path+" changed. Review its diff again.");
  }
  return entries.map(([path])=>path);
}
