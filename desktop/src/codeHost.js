async function jsonRequest(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Code request failed (${response.status}).`);
  return payload;
}

function desktop() {
  return globalThis.window?.outpost;
}

/**
 * Electron uses the native dialog. Vite `npm run dev` asks the local server to
 * open a macOS folder picker, then falls back to a typed path.
 */
export async function pickCodebaseFolder({ defaultPath = "", message = "" } = {}) {
  const options = { ...(defaultPath ? { defaultPath } : {}), ...(message ? { message } : {}) };
  if (desktop()?.chooseWorkspace) {
    const path = await desktop().chooseWorkspace(options);
    return { path: path || "" };
  }
  try {
    const result = await jsonRequest("/api/code/choose-workspace", { method: "POST", body: JSON.stringify(options) });
    if (result?.path) return { path: result.path };
    return { needsPath: true, error: result?.error || "" };
  } catch (error) {
    return { needsPath: true, error: error.message || "" };
  }
}

export async function resolveTypedCodebaseFolder(path) {
  if (desktop()?.resolveCodebaseFolder) return desktop().resolveCodebaseFolder({ path });
  return jsonRequest("/api/code/resolve-folder", { method: "POST", body: JSON.stringify({ path }) });
}

export function gitStatus(request) {
  if (desktop()?.gitStatus) return desktop().gitStatus(request);
  return jsonRequest("/api/code/git-status", { method: "POST", body: JSON.stringify(request || {}) });
}

export function gitDiff(request) {
  if (desktop()?.gitDiff) return desktop().gitDiff(request);
  return jsonRequest("/api/code/git-diff", { method: "POST", body: JSON.stringify(request || {}) });
}

export function gitCommit(request) {
  if (desktop()?.gitCommit) return desktop().gitCommit(request);
  return jsonRequest("/api/code/git-commit", { method: "POST", body: JSON.stringify(request || {}) });
}

export function gitPush(request) {
  if (desktop()?.gitPush) return desktop().gitPush(request);
  return jsonRequest("/api/code/git-push", { method: "POST", body: JSON.stringify(request || {}) });
}

export function gitCreateBranch(request) {
  if (desktop()?.gitCreateBranch) return desktop().gitCreateBranch(request);
  return jsonRequest("/api/code/git-create-branch", { method: "POST", body: JSON.stringify(request || {}) });
}

export function gitCreatePullRequest(request) {
  if (desktop()?.gitCreatePullRequest) return desktop().gitCreatePullRequest(request);
  return jsonRequest("/api/code/git-create-pr", { method: "POST", body: JSON.stringify(request || {}) });
}

/** Node, Bun, and Deno processes with CPU, GPU, and memory. `{ path }` marks the codebase's own. */
export function listNodeProcesses(request) {
  return codeFileRequest("listNodeProcesses", "/api/code/node-processes", request);
}

/** Quits a Node process and its children. `{ pid, force }`. */
export function quitNodeProcess(request) {
  return codeFileRequest("quitNodeProcess", "/api/code/quit-node-process", request);
}

async function codeFileRequest(desktopKey, url, request) {
  try {
    if (desktop()?.[desktopKey]) return await desktop()[desktopKey](request);
    return await jsonRequest(url, { method: "POST", body: JSON.stringify(request || {}) });
  } catch (error) {
    return { ok: false, error: error.message || "Could not read that file." };
  }
}

export function listCodeDirectory(request) {
  return codeFileRequest("listCodeDirectory", "/api/code/list", request);
}

export function readCodeFile(request) {
  return codeFileRequest("readCodeFile", "/api/code/read", request);
}

export function readCodeImage(request) {
  return codeFileRequest("readCodeImage", "/api/code/image", request);
}

export function writeCodeFile(request) {
  return codeFileRequest("writeCodeFile", "/api/code/write", request);
}

export function nameCommit(request) {
  if (desktop()?.nameCommit) return desktop().nameCommit(request);
  return jsonRequest("/api/ai/name-commit", { method: "POST", body: JSON.stringify(request || {}) });
}

export function canWatchGit() {
  return Boolean(desktop()?.watchGit && desktop()?.onGitStatusChanged);
}

export function watchGit(request) {
  return desktop()?.watchGit?.(request);
}

export function onGitStatusChanged(callback) {
  return desktop()?.onGitStatusChanged?.(callback);
}

/** Local branches for the Changes panel switcher. `{ path }`. */
export function gitListBranches(request) {
  return codeFileRequest("gitListBranches", "/api/code/git-branches", request);
}

/** Switch to an existing local branch; refuses while there are uncommitted changes. `{ path, name }`. */
export function gitSwitchBranch(request) {
  return codeFileRequest("gitSwitchBranch", "/api/code/git-switch-branch", request);
}

/** Start a branch and worktree for one thread. `{ path, title }` returns `{ path, root, repo, branch, base }`. */
export function createThreadWorktree(request) {
  return codeFileRequest("createThreadWorktree", "/api/code/worktree-create", request);
}

/** Where a thread's branch stands against its base. `{ worktree }`. */
export function threadWorktreeStatus(request) {
  return codeFileRequest("threadWorktreeStatus", "/api/code/worktree-status", request);
}

/** Merge a thread's branch into its base and remove the worktree. `{ worktree, message }`. */
export function mergeThreadWorktree(request) {
  return codeFileRequest("mergeThreadWorktree", "/api/code/worktree-merge", request);
}

/** Remove a thread's worktree and branch without merging. `{ worktree, discard }`. */
export function removeThreadWorktree(request) {
  return codeFileRequest("removeThreadWorktree", "/api/code/worktree-remove", request);
}

/** Remove branches no thread owns that have nothing to merge. `{ path, keepRoots }`. */
export function sweepThreadWorktrees(request) {
  return codeFileRequest("sweepThreadWorktrees", "/api/code/worktree-sweep", request);
}

export function gitDiscardChanges(request) {
  return codeFileRequest("gitDiscardChanges", "/api/code/git-discard-changes", request);
}

/** Restores one changed file to HEAD. `{ path, file, confirmed }`. */
export function gitDiscardFile(request) {
  return codeFileRequest("gitDiscardFile", "/api/code/git-discard-file", request);
}

/**
 * Files the runs an edit replaces changed, from their Git checkpoints.
 * `{ path, checkpoints }`. Only the Electron host keeps checkpoints.
 */
export async function checkpointChanges(request) {
  if (!desktop()?.checkpointChanges) return { ok: false, available: false, files: [] };
  return desktop().checkpointChanges(request).catch((error) => ({ ok: false, error: error.message, files: [] }));
}

/** Undoes those changes, skipping files changed again since. `{ path, checkpoints }`. */
export async function restoreCheckpoint(request) {
  if (!desktop()?.restoreCheckpoint) return { ok: false, error: "Undoing file changes needs the Outpost app." };
  return desktop().restoreCheckpoint(request).catch((error) => ({ ok: false, error: error.message }));
}

/**
 * Local path actions for paths in chat replies. They need the Electron host;
 * in Vite `npm run dev` the path is unknown and only copy actions remain.
 */
export async function inspectLocalPath(request) {
  if (!desktop()?.inspectLocalPath) return { path: "", exists: false, kind: "" };
  return desktop().inspectLocalPath(request).catch(() => ({ path: "", exists: false, kind: "" }));
}

/** True when the host can show paths in Finder, which needs the Electron app. */
export function canRevealLocalPaths() {
  return Boolean(desktop()?.revealLocalPath);
}

export function revealLocalPath(request) {
  return desktop()?.revealLocalPath?.(request).catch(() => false) || Promise.resolve(false);
}

const NO_DESKTOP = { ok: false, error: "Saving images needs the Outpost desktop app." };

/** Saves chat images with a save dialog. `{ path, files }`: chat folder and image paths. */
export function saveChatImages(request) {
  return desktop()?.saveChatImages?.(request).catch((error) => ({ ok: false, error: error.message })) || Promise.resolve(NO_DESKTOP);
}

/** Puts one chat image on the clipboard. `{ path, file }`: chat folder and image path. */
export function copyChatImage(request) {
  return desktop()?.copyChatImage?.(request).catch((error) => ({ ok: false, error: error.message })) || Promise.resolve(NO_DESKTOP);
}

let localEditors = null;

/** Lists installed apps for Open in once per session. The Vite dev server lists them when there is no Electron. */
export function listLocalEditors() {
  if (desktop()?.listLocalEditors) {
    localEditors ||= desktop().listLocalEditors().catch(() => []);
    return localEditors;
  }
  if (!import.meta.env?.DEV) return Promise.resolve([]);
  localEditors ||= jsonRequest("/api/code/local-apps", { method: "POST", body: "{}" }).then((result) => result.apps || [], () => []);
  return localEditors;
}

export function openLocalPathWith(request) {
  if (desktop()?.openLocalPathWith) return desktop().openLocalPathWith(request).catch(() => false);
  if (!import.meta.env?.DEV) return Promise.resolve(false);
  return jsonRequest("/api/code/open-local-path-with", { method: "POST", body: JSON.stringify(request || {}) }).then((result) => Boolean(result.ok), () => false);
}
