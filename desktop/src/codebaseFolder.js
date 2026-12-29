/**
 * Pointing a folder entry (a codebase) at another folder on disk. Only
 * Outpost's record changes: the id stays, so threads, routines, the Project
 * link, pins, groups and sidebar order all carry over. Nothing on disk moves.
 *
 * This module has no imports so the renderer and the main process (the
 * update_codebase tool) share one rule.
 */

export function normalizeFolderPath(path = "") {
  return String(path || "").trim().replace(/[\\/]+$/, "");
}

export function folderBaseName(path = "") {
  const trimmed = normalizeFolderPath(path);
  const segments = trimmed.split(/[\\/]/).filter(Boolean);
  return segments.at(-1) || trimmed || "Codebase";
}

export function defaultCodebaseRole(name) {
  return `Coding agent for the ${name} repository.`;
}

/** The parent folder, where the folder picker opens. */
export function parentFolder(path = "") {
  const folder = normalizeFolderPath(path);
  const index = Math.max(folder.lastIndexOf("/"), folder.lastIndexOf("\\"));
  if (index <= 0) return folder.startsWith("/") ? "/" : "";
  return folder.slice(0, index);
}

/** Another folder entry that already uses `folder`, or null. */
export function codebaseFolderConflict(codebases = [], codebaseId = "", folder = "") {
  const wanted = normalizeFolderPath(folder);
  if (!wanted) return null;
  return (Array.isArray(codebases) ? codebases : []).find((codebase) => (
    codebase?.id !== codebaseId
    && typeof codebase?.workspace === "string"
    && normalizeFolderPath(codebase.workspace) === wanted
  )) || null;
}

export function codebaseFolderConflictMessage(conflict, folder) {
  return `${normalizeFolderPath(folder)} is already open in Outpost as “${conflict?.name || folderBaseName(folder)}”.`;
}

function movedPath(path, from, to) {
  if (typeof path !== "string" || !from) return path;
  if (path === from) return to;
  if (path.startsWith(`${from}/`)) return `${to}${path.slice(from.length)}`;
  return path;
}

/** A thread's branch keeps its worktree; only the repository it merges back into moves. */
function moveWorktreeRepo(thread, from, to) {
  const worktree = thread?.worktree;
  if (!worktree || typeof worktree !== "object" || typeof worktree.repo !== "string") return thread;
  const repo = movedPath(worktree.repo, from, to);
  return repo === worktree.repo ? thread : { ...thread, worktree: { ...worktree, repo } };
}

/**
 * The same folder entry pointed at `folder`. The name follows the new folder
 * unless the user had named the entry something other than the old folder's
 * name; the default role follows the name. Old transcripts are untouched.
 */
export function changeCodebaseFolder(codebase, folder) {
  const next = normalizeFolderPath(folder);
  if (!next) throw new Error("Choose a folder.");
  const previous = normalizeFolderPath(codebase?.workspace);
  if (previous === next) return codebase;
  const oldBase = folderBaseName(previous);
  const customName = Boolean(codebase?.name) && codebase.name !== oldBase;
  const name = customName ? codebase.name : folderBaseName(next);
  const role = codebase?.role === defaultCodebaseRole(codebase?.name) ? defaultCodebaseRole(name) : codebase?.role;
  const moved = moveWorktreeRepo(codebase, previous, next);
  return {
    ...moved,
    workspace: next,
    name,
    role,
    ...(Array.isArray(codebase?.previousChats)
      ? { previousChats: codebase.previousChats.map((thread) => moveWorktreeRepo(thread, previous, next)) }
      : {}),
  };
}
