import { existsSync } from "node:fs";
import { cloudPreviewRuntime } from "./cloud-preview.mjs";
import { E2B_SECRET, createCloudService } from "./cloud-service.mjs";
import { cloudError } from "./e2b-provider.mjs";
import { readProjectSetup } from "./project-setup.mjs";

export const CLOUD_PROVIDER_MESSAGE = "Google Antigravity cannot run in the cloud yet. Pick another model for this thread, then send your message again.";

/** The thread's worktree when the run belongs on a cloud machine, otherwise null. */
export function cloudWorktree(request) {
  const worktree = request?.codebase?.worktree;
  return worktree?.cloud === true && worktree.root ? worktree : null;
}

/**
 * Connects cloud threads to the main process: its IPC, the turns to pick up
 * after a restart, and what a cloud run gets instead of the local tools.
 */
export function createCloudMain({ ipcMain, dir, vault, terminals, log, notify }) {
  const service = createCloudService({
    dir, log,
    readKey: async () => (await vault.resolved()).find((secret) => secret.name === E2B_SECRET)?.value || "",
    onChange: () => notify("outpost:cloud-changed"),
  });
  const { runs } = service.store;

  const handle = (channel, task) => ipcMain.handle(channel, async (event, request = {}) => {
    try { return { ok: true, ...await task(request, event) }; } catch (error) { return { ok: false, error: cloudError(error).message, code: error?.code || "CLOUD_FAILED" }; }
  });
  handle("outpost:cloud-status", (request) => service.status(request));
  handle("outpost:cloud-set-limit", ({ usd }) => service.setLimit(usd));
  handle("outpost:cloud-set-codex", ({ on }) => service.setCodex(on));
  handle("outpost:cloud-set-pi", ({ on }) => service.setPi(on));
  handle("outpost:cloud-set-pi-limit", ({ usd }) => service.setPiLimit(usd));
  handle("outpost:cloud-sign-out", () => service.signOut());
  handle("outpost:cloud-ignored-files", async ({ root }) => ({ files: await service.ignoredFiles(root) }));
  handle("outpost:cloud-delete-machine", async ({ root }) => {
    await service.fetchFiles(root);
    await service.remove(root);
  });
  handle("outpost:cloud-sign-in", async ({ id, cols, rows }, event) => {
    const session = await service.startSignIn({ cols, rows, onPhase: (phase) => notify("outpost:cloud-sign-in-phase", { phase }) });
    session.finished.catch((error) => log("cloud.sign-in-failed", { error: error.message }));
    terminals.startRemote({ id, sender: event.sender, pty: session.pty });
  });

  return {
    service,
    /** Turns that were still working on a machine when Outpost last closed. */
    unfinishedRuns: () => runs.list(),
    forgetRun: (runId) => runs.remove(runId),
    /** What a cloud run uses in place of the Mac's preview server and shell environment. */
    async runOptions(worktree, { runId, request, onPreview }) {
      const wanted = new Set(readProjectSetup(worktree.root).secrets);
      const secrets = wanted.size ? (await vault.resolved()).filter((secret) => wanted.has(secret.name)) : [];
      return {
        service, worktree,
        previewRuntime: cloudPreviewRuntime({ open: (port) => service.previewPort(worktree.root, port), onVerified: onPreview }),
        secretEnv: Object.fromEntries(secrets.map((secret) => [secret.env, secret.value])),
        onLaunched: ({ turnDir }) => runs.save({ runId, turnDir, request }),
      };
    },
    /** Merges and removals of a thread's branch, with its machine's last files fetched first and the machine deleted after. */
    async beforeMerge(worktree) {
      if (worktree?.root) await service.fetchFiles(worktree.root);
    },
    afterRemoval() {
      for (const root of Object.keys(service.store.state.machines)) {
        if (!existsSync(root)) void service.remove(root).catch((error) => log("cloud.remove-failed", { error: error.message }));
      }
    },
  };
}
