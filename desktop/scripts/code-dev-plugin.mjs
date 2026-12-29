import { gitDiscardChanges, gitDiscardFile, gitCommit, gitCreateBranch, gitCreatePullRequest, gitDiff, gitListBranches, gitPush, gitStatus, gitSwitchBranch } from "../electron/code/git.mjs";
import { createThreadWorktree, mergeThreadWorktree, outpostWorktreesDir, removeThreadWorktree, sweepThreadWorktrees, threadWorktreeStatus } from "../electron/code/worktrees.mjs";
import { homedir } from "node:os";
import { listCodeDirectory, readCodeFile, readCodeImage, writeCodeFile } from "../electron/code/code-files.mjs";
import { listNodeProcesses, quitNodeProcess } from "../electron/code/node-processes.mjs";
import { chooseDevCodebaseFolder, resolveCodebaseFolder } from "../electron/code/choose-folder.mjs";
import { inspectLocalPath, listInstalledEditors, openLocalPathWithEditor } from "../electron/code/local-paths.mjs";
import { readAppIcon } from "../electron/code/app-icons.mjs";

const MAX_BODY_BYTES = 2 * 1024 * 1024;

async function readJson(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) throw new Error("Request is too large.");
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString("utf8");
  return body ? JSON.parse(body) : {};
}

function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(JSON.stringify(payload));
}

function gitPayload(promise) {
  return promise
    .then((value) => ({ ok: true, ...value }))
    .catch((error) => ({ ok: false, error: error.message || "Git command failed.", code: error.code || "GIT_FAILED" }));
}

function processPayload(promise) {
  return promise
    .then((value) => ({ ok: true, ...value }))
    .catch((error) => ({ ok: false, error: error.message || "Could not read processes.", code: error.code || "PROCESS_FAILED" }));
}

function filePayload(promise) {
  return promise
    .then((value) => ({ ok: true, ...value }))
    .catch((error) => ({ ok: false, error: error.message || "Could not read that file.", code: error.code || "CODE_FILE_FAILED" }));
}

/**
 * Vite-only code APIs so `npm run dev` can open a folder, read git, and
 * list/read/write files without the Electron preload. Production still uses IPC.
 */
export function codeDevPlugin() {
  return {
    name: "outpost-code-dev",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url || "/", "http://localhost");
        if (!url.pathname.startsWith("/api/code/")) return next();
        try {
          if (request.method === "POST" && url.pathname === "/api/code/choose-workspace") {
            const body = await readJson(request).catch(() => ({}));
            return sendJson(response, 200, await chooseDevCodebaseFolder({ defaultPath: body?.defaultPath, message: body?.message }));
          }
          if (request.method === "POST" && url.pathname === "/api/code/resolve-folder") {
            const body = await readJson(request);
            return sendJson(response, 200, { path: await resolveCodebaseFolder(body.path) });
          }
          if (request.method === "POST" && url.pathname === "/api/code/local-apps") {
            const apps = await listInstalledEditors();
            return sendJson(response, 200, { apps: await Promise.all(apps.map(async (localApp) => ({ ...localApp, icon: await readAppIcon(localApp.appPath) }))) });
          }
          if (request.method === "POST" && url.pathname === "/api/code/open-local-path-with") {
            const body = await readJson(request);
            const target = await inspectLocalPath(body.path, body.root);
            return sendJson(response, 200, { ok: target.exists ? await openLocalPathWithEditor(target.path, body.editorId) : false });
          }
          if (request.method === "POST" && url.pathname === "/api/code/node-processes") {
            const body = await readJson(request);
            return sendJson(response, 200, await processPayload(listNodeProcesses({ codebase: body.path })));
          }
          if (request.method === "POST" && url.pathname === "/api/code/quit-node-process") {
            const body = await readJson(request);
            return sendJson(response, 200, await processPayload(quitNodeProcess({ pid: body.pid, force: Boolean(body.force) })));
          }
          if (request.method === "POST" && url.pathname === "/api/code/git-status") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(gitStatus(body.path)));
          }
          if (request.method === "POST" && url.pathname === "/api/code/git-diff") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(gitDiff(body.path, { path: body.file || "", untracked: Boolean(body.untracked) })));
          }
          if (request.method === "POST" && url.pathname === "/api/code/git-discard-changes") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(gitDiscardChanges(body.path, { confirmed: body.confirmed })));
          }
          if (request.method === "POST" && url.pathname === "/api/code/git-discard-file") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(gitDiscardFile(body.path, { file: body.file, confirmed: body.confirmed })));
          }
          if (request.method === "POST" && url.pathname === "/api/code/git-commit") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(gitCommit(body.path, { message: body.message, files: body.files })));
          }
          if (request.method === "POST" && url.pathname === "/api/code/git-push") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(gitPush(body.path)));
          }
          if (request.method === "POST" && url.pathname === "/api/code/git-branches") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(gitListBranches(body.path)));
          }
          if (request.method === "POST" && url.pathname === "/api/code/git-switch-branch") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(gitSwitchBranch(body.path, { name: body.name })));
          }
          if (request.method === "POST" && url.pathname === "/api/code/git-create-branch") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(gitCreateBranch(body.path, { name: body.name })));
          }
          if (request.method === "POST" && url.pathname === "/api/code/worktree-create") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(createThreadWorktree(body.path, { title: body.title, worktreesDir: outpostWorktreesDir(homedir()) })));
          }
          if (request.method === "POST" && url.pathname === "/api/code/worktree-status") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(threadWorktreeStatus(body.worktree)));
          }
          if (request.method === "POST" && url.pathname === "/api/code/worktree-merge") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(mergeThreadWorktree(body.worktree, { message: body.message, worktreesDir: outpostWorktreesDir(homedir()) })));
          }
          if (request.method === "POST" && url.pathname === "/api/code/worktree-remove") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(removeThreadWorktree(body.worktree, { discard: body.discard === true, worktreesDir: outpostWorktreesDir(homedir()) })));
          }
          if (request.method === "POST" && url.pathname === "/api/code/worktree-sweep") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(sweepThreadWorktrees(body.path, { keepRoots: body.keepRoots, worktreesDir: outpostWorktreesDir(homedir()) })));
          }
          if (request.method === "POST" && url.pathname === "/api/code/git-create-pr") {
            const body = await readJson(request);
            return sendJson(response, 200, await gitPayload(gitCreatePullRequest(body.path, { title: body.title, body: body.body })));
          }
          if (request.method === "POST" && url.pathname === "/api/code/list") {
            const body = await readJson(request);
            return sendJson(response, 200, await filePayload(listCodeDirectory(body.path, body.dir)));
          }
          if (request.method === "POST" && url.pathname === "/api/code/read") {
            const body = await readJson(request);
            return sendJson(response, 200, await filePayload(readCodeFile(body.path, body.file)));
          }
          if (request.method === "POST" && url.pathname === "/api/code/image") {
            const body = await readJson(request);
            return sendJson(response, 200, await filePayload(readCodeImage(body.path, body.file)));
          }
          if (request.method === "POST" && url.pathname === "/api/code/write") {
            const body = await readJson(request);
            return sendJson(response, 200, await filePayload(writeCodeFile(body.path, body.file, body.contents)));
          }
          return sendJson(response, 404, { error: "Unknown code endpoint." });
        } catch (error) {
          return sendJson(response, 400, { error: error.message || "Code request failed.", code: error.code || "CODE_FAILED" });
        }
      });
    },
  };
}
