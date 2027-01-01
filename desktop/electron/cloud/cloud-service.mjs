import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import { posixShQuote } from "../code/terminal-session.mjs";
import { createCloudStore } from "./cloud-store.mjs";
import { openPreview } from "./cloud-preview.mjs";
import { codexPlaceholder } from "./codex-placeholder.mjs";
import { CloudError, HOME, MAX_RUN_MS, TEMPLATE, cloudError, createE2bProvider, isMissingMachine } from "./e2b-provider.mjs";
import { readProjectSetup, setupHash } from "./project-setup.mjs";
import { forgetState, ignoredFiles, markStart, placeRepository, pullState, pushState } from "./repo-sync.mjs";

const IDLE_MS = 10 * 60_000;
const SETUP_TIMEOUT_MS = 20 * 60_000;
const IMAGE_MAX_AGE_MS = 72 * 60 * 60_000;
const SIGN_IN_MS = 30 * 60_000;
const REMOTE_DIR = `${HOME}/.outpost`;
const ENV_FILE = `${HOME}/.outpost-claude-env`;
/** Codex asks ChatGPT which of its servers to use, so the subdomains count too. */
const CHATGPT_HOSTS = ["chatgpt.com", "*.chatgpt.com"];
export const E2B_SECRET = "e2b";
/** What runs a turn, by its name on the machine. */
const RUNNER_FILES = { "runner.mjs": "./machine-runner.mjs", "codex-goals.mjs": "./codex-goals.mjs", "pi-extension.mjs": "./pi-extension.mjs", "pi-tool-values.mjs": "../ai/pi-tool-values.mjs" };

const source = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const keyOf = (root) => createHash("sha256").update(root).digest("hex").slice(0, 12);

function stopIfAborted(signal) {
  if (signal?.aborted) throw new Error("Run stopped");
}

/**
 * Owns the machines behind cloud threads. Each thread's worktree has one
 * machine, on the user's own E2B account. It sleeps when idle and is deleted
 * with the worktree.
 */
export function createCloudService({ dir, readKey, createProvider = createE2bProvider, log = () => {}, onChange = () => {}, now = Date.now }) {
  const store = createCloudStore({ dir, now });
  const { state } = store;
  const locks = new Map();
  const live = new Map();
  const previews = new Map();
  let signIn = null;
  const codexSecret = `outpost-codex-${state.installId}`;
  /** Hashes of what each secret on E2B holds, so an unchanged value is not sent again. */
  const stored = new Map();
  let secretQueue = Promise.resolve();

  async function provider() {
    const apiKey = await readKey();
    if (!apiKey) throw new CloudError("Add your E2B key in Settings › Cloud first.", "NO_KEY");
    return createProvider({ apiKey });
  }

  /** One thing at a time per thread, so a new message waits for the last turn's files to arrive. */
  function exclusive(root, task) {
    const run = (locks.get(root) || Promise.resolve()).then(task);
    const settled = run.catch(() => {});
    locks.set(root, settled);
    void settled.then(() => { if (locks.get(root) === settled) locks.delete(root); });
    return run;
  }

  async function keep(root, machine, ms) {
    try {
      await machine.keepFor(ms);
      store.runsUntil(root, now() + ms);
    } catch (error) {
      log("cloud.keep-failed", { error: error.message });
    }
  }

  async function connect(root) {
    const record = store.machine(root);
    const machine = await (await provider()).connect(record.id, { keepMs: MAX_RUN_MS });
    store.runsUntil(root, now() + MAX_RUN_MS);
    live.set(root, machine);
    return machine;
  }

  /** Deletes a machine now, or at the next start when E2B cannot be reached. */
  async function killMachine(id) {
    try { await (await provider()).kill(id); } catch (error) {
      if (!isMissingMachine(error)) { state.trash.machines.push(id); store.save(); }
    }
  }

  async function deleteSnapshot(id) {
    try { await (await provider()).deleteSnapshot(id); } catch (error) {
      if (!isMissingMachine(error)) { state.trash.snapshots.push(id); store.save(); }
    }
  }

  /** Saving and deleting secrets take turns, so a turn that is starting cannot bring back one the user just removed. */
  function withSecrets(task) {
    const run = secretQueue.then(task);
    secretQueue = run.catch(() => {});
    return run;
  }

  async function storeSecret(name, value) {
    const hash = createHash("sha256").update(`${await readKey()}\n${value}`).digest("hex");
    if (stored.get(name) === hash) return;
    await (await provider()).saveSecret(name, value);
    stored.set(name, hash);
  }

  /** False when E2B could not be reached. The next start tries again. */
  async function deleteSecret(name) {
    stored.delete(name);
    try {
      await (await provider()).deleteSecret(name);
      return true;
    } catch (error) {
      if (isMissingMachine(error)) return true;
      log("cloud.secret-kept", { error: error.message });
      return false;
    }
  }

  const deleteCodexSecret = () => withSecrets(async () => {
    if (state.codexAt) return;
    state.trash.codex = !await deleteSecret(codexSecret);
    store.save();
  });

  const piSecret = (id) => `outpost-key-${id}-${state.installId}`;

  /** Deletes the API keys on E2B that are no longer wanted. `state.piSecrets` maps each provider with one there to whether its key is still in Outpost. */
  const deletePiSecrets = () => withSecrets(async () => {
    for (const [id, wanted] of Object.entries(state.piSecrets)) {
      if (state.piAt && wanted) continue;
      if (await deleteSecret(piSecret(id))) delete state.piSecrets[id];
    }
    store.save();
  });

  function closePreviews(root) {
    for (const [name, preview] of previews) {
      if (!name.startsWith(`${root}\n`)) continue;
      previews.delete(name);
      void preview.then((item) => item.close(), () => {});
    }
  }

  async function forget(root) {
    const record = store.machine(root);
    if (!record) return;
    closePreviews(root);
    live.delete(root);
    store.setMachine(root, null);
    await killMachine(record.id);
    await forgetState(record.repo, record.key);
    onChange();
  }

  async function createMachine(worktree, { engine, onPhase, signal }) {
    const { root, repo, branch } = worktree;
    const api = await provider();
    const plan = readProjectSetup(root);
    // Machines start from the image signed in to Claude, or the plain one while only Codex is set up.
    const base = state.base?.snapshotId || "";
    const hash = setupHash(root, plan, `${TEMPLATE} ${base}`);
    let image = state.projects[repo];
    if (image && image.base !== base) image = null;
    let prepared = Boolean(image && image.hash === hash && now() - image.at < IMAGE_MAX_AGE_MS);
    const options = { metadata: { install: state.installId, purpose: "thread" }, keepMs: MAX_RUN_MS };

    let machine;
    if (!base) await api.ensureTemplate({ onBuild: () => onPhase("Building the machine image, once") });
    onPhase("Starting a cloud machine");
    if (image) {
      machine = await api.create({ ...options, from: image.snapshotId }).catch((error) => {
        if (!isMissingMachine(error)) throw error;
        delete state.projects[repo];
        prepared = false;
        return null;
      });
    }
    machine ||= await api.create({ ...options, from: base || TEMPLATE }).catch((error) => {
      if (!base || !isMissingMachine(error)) throw error;
      state.base = null;
      store.save();
      onChange();
      throw new CloudError("The saved Claude sign-in for cloud threads is gone. Sign in again in Settings › Cloud.", "NOT_SIGNED_IN");
    });
    const record = { id: machine.id, key: keyOf(root), repo, branch, base, remoteRoot: `${HOME}/work/${basename(repo).replace(/[^\w.-]/g, "-")}`, createdAt: now(), previews: {} };
    store.setMachine(root, record);
    store.runsUntil(root, now() + MAX_RUN_MS);
    live.set(root, machine);
    onChange();
    try {
      stopIfAborted(signal);
      onPhase("Copying the project");
      record.state = await placeRepository(machine, { root, remoteRoot: record.remoteRoot, key: record.key });
      for (const path of plan.files) {
        await machine.write(`${record.remoteRoot}/${path}`, await readFile(join(root, path)));
      }
      stopIfAborted(signal);
      // Before the image is saved, so later machines start with it.
      await engine.install(machine, { onPhase });
      if (!prepared && plan.setup) {
        onPhase("Setting up the project");
        const setup = machine.run(plan.setup, { cwd: record.remoteRoot, timeoutMs: SETUP_TIMEOUT_MS });
        const stopped = new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(new Error("Run stopped")), { once: true }));
        setup.catch(() => {});
        const result = await Promise.race([setup, stopped]);
        if (result.exitCode === 0) {
          const snapshotId = await machine.snapshot();
          const old = state.projects[repo];
          state.projects[repo] = { hash, base, snapshotId, at: now() };
          store.save();
          if (old) void deleteSnapshot(old.snapshotId);
        } else {
          record.setupProblem = `The project's setup command failed on this machine, so finish setup yourself if the task needs it. Command: ${plan.setup}\nEnd of its output:\n${`${result.stdout}\n${result.stderr}`.trim().slice(-2_000)}`;
        }
      }
      await markStart(machine, record.remoteRoot);
      store.save();
      return machine;
    } catch (error) {
      await forget(root);
      throw error;
    }
  }

  /** Stops E2B adding a sign-in or key to this machine's requests. */
  async function endSigning(machine, record) {
    if (!record.usesChatgpt && !record.usesKey) return;
    try {
      await machine.signRequests([]);
      Object.assign(record, { usesChatgpt: false, usesKey: false });
      store.save();
    } catch (error) {
      log("cloud.signing-kept", { error: error.message });
    }
  }

  const stopLeftovers = (machine) => machine.run(`pkill -f '[.]outpost/runner.mjs'; pkill -x claude; pkill -x codex; pkill -x pi; true`);

  /** Brings the machine's files to the Mac. A change that has not arrived yet stays marked `dirty`. */
  async function pull(worktree, machine) {
    const record = store.machine(worktree.root);
    const result = await pullState(machine, { root: worktree.root, remoteRoot: record.remoteRoot, key: record.key, last: record.state });
    record.state = result.state;
    record.dirty = false;
    store.save();
    return result;
  }

  /** The thread's machine, awake, with the Mac's latest files and the turn's agent installed. */
  async function open(worktree, { engine, onPhase = () => {}, signal } = {}) {
    const { root } = worktree;
    const claude = engine.id === "claude";
    if (engine.id === "codex" && !state.codexAt) throw new CloudError("Turn on Codex for cloud threads in Settings › Cloud first.", "NOT_SIGNED_IN");
    if (engine.id === "pi" && !state.piAt) throw new CloudError("Turn on API keys for cloud threads in Settings › Cloud first.", "NOT_SIGNED_IN");
    if (claude && !state.base) throw new CloudError("Sign in to Claude for cloud threads in Settings › Cloud first.", "NOT_SIGNED_IN");
    if (store.monthUsd() >= state.limitUsd) throw new CloudError(`Cloud threads reached this month's $${state.limitUsd} limit. Raise it in Settings › Cloud to continue.`, "OVER_LIMIT");
    let record = store.machine(root);
    let machine = null;
    if (record) {
      onPhase("Waking the cloud machine");
      try { machine = await connect(root); } catch (error) {
        if (!isMissingMachine(error)) throw error;
        await forget(root);
      }
    }
    if (machine && record.dirty) {
      // A turn was cut off before its files arrived. End anything it left running, then fetch them.
      await stopLeftovers(machine);
      await pull(worktree, machine);
    }
    if (machine && claude) await endSigning(machine, record);
    if (machine && claude && record.base !== state.base.snapshotId) {
      // The user signed in to Claude since, and this machine has no sign-in or an old one.
      await forget(root);
      machine = null;
    }
    const isNew = !machine;
    machine ||= await createMachine(worktree, { engine, onPhase, signal });
    record = store.machine(root);
    if (!isNew) {
      record.state = await pushState(machine, { root, remoteRoot: record.remoteRoot, key: record.key, last: record.state });
      store.save();
      await engine.install(machine, { onPhase });
    }
    stopIfAborted(signal);
    return { machine, record, remoteCwd: join(record.remoteRoot, relative(root, worktree.path)) };
  }

  async function previewPort(root, port) {
    const name = `${root}\n${port}`;
    if (!previews.has(name)) {
      const saved = store.machine(root)?.previews?.[port] || 0;
      const opening = openPreview({
        localPort: saved,
        resolveTarget: async ({ wake }) => {
          const record = store.machine(root);
          if (!record) return null;
          store.settle();
          if (!record.running || !live.has(root)) {
            if (!wake) return null;
            await connect(root);
          }
          // Looking at a preview keeps the machine up a little longer; a running turn already does.
          if (wake && !record.dirty) await keep(root, live.get(root), IDLE_MS);
          return live.get(root).preview(port);
        },
      });
      previews.set(name, opening);
      opening.catch(() => previews.delete(name));
    }
    const preview = await previews.get(name);
    const record = store.machine(root);
    if (record && record.previews[port] !== preview.port) { record.previews[port] = preview.port; store.save(); }
    return { port: preview.port };
  }

  return {
    store,
    exclusive,
    connect,
    open,
    pull,
    previewPort,
    has: (root) => Boolean(store.machine(root)),
    keepWorking: (root, machine) => keep(root, machine, MAX_RUN_MS),
    async idle(root) {
      const machine = live.get(root);
      if (machine && store.machine(root)) await keep(root, machine, IDLE_MS);
      onChange();
    },
    /** Copies the turn runner and what it loads to the machine when it does not have this version. */
    async installRunner(machine, record) {
      const files = Object.entries(RUNNER_FILES).map(([name, from]) => [name, source(from)]);
      const version = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 12);
      if (record.runner === version) return;
      for (const [name, text] of files) await machine.write(`${REMOTE_DIR}/${name}`, text);
      record.runner = version;
      store.save();
    },
    /** Starts a turn that outlives this connection. Files on the machine count as not yet fetched from here on. */
    async launch(machine, record, turnDir, start) {
      record.dirty = true;
      store.save();
      const quoted = posixShQuote(turnDir);
      await machine.run(`mkdir -p ${quoted}/inbox && touch ${quoted}/heartbeat ${quoted}/events.ndjson`);
      await machine.write(`${turnDir}/start.json`, JSON.stringify(start), { requestTimeoutMs: 180_000 });
      const { exitCode } = await machine.run(`${start.engine === "claude" ? `. ${ENV_FILE}; ` : ""}(nohup setsid node ${REMOTE_DIR}/runner.mjs ${quoted} </dev/null >${quoted}/runner.log 2>&1 &); for i in $(seq 100); do [ -s ${quoted}/pid ] && exit 0; sleep 0.1; done; exit 1`);
      if (exitCode !== 0) throw new CloudError("The agent did not start on the cloud machine.", "LAUNCH_FAILED");
    },
    /**
     * Stores the Mac's ChatGPT token on E2B, which adds it to this machine's
     * requests to ChatGPT. Returns the stand-in the machine signs in with.
     */
    shareCodexSignIn: (machine, record, signIn) => withSecrets(async () => {
      if (!state.codexAt) throw new CloudError("Codex was turned off for cloud threads in Settings › Cloud.", "NOT_SIGNED_IN");
      await storeSecret(codexSecret, signIn.accessToken);
      record.usesChatgpt = true;
      store.save();
      await machine.signRequests(CHATGPT_HOSTS, codexSecret);
      return codexPlaceholder(signIn);
    }),
    /** Stores the user's API key on E2B, which adds it to this machine's requests to `host` until `endSigning`. */
    sharePiKey: (machine, record, { provider: id, key, host, header }) => withSecrets(async () => {
      if (!state.piAt) throw new CloudError("API keys were turned off for cloud threads in Settings › Cloud.", "NOT_SIGNED_IN");
      // Listed first, so a key that only just arrived is still deleted later.
      state.piSecrets[id] = true;
      record.usesKey = true;
      store.save();
      await storeSecret(piSecret(id), key);
      await machine.signRequests([host], piSecret(id), header);
    }),
    endSigning,
    /** Deletes the copy of a provider's API key after the user removes that key from Outpost. */
    async forgetPiKey(id) {
      if (!state.piSecrets[id]) return;
      state.piSecrets[id] = false;
      await deletePiSecrets();
    },
    /** Brings files a cut-off turn left on the machine to the Mac, before something that needs them all here. */
    async fetchFiles(root) {
      const record = store.machine(root);
      if (!record) return;
      if (locks.has(root)) throw new CloudError("This thread is still working. Wait for it to finish or stop it first.", "BUSY");
      if (!record.dirty) return;
      await exclusive(root, async () => {
        try {
          const machine = await connect(root);
          await stopLeftovers(machine);
          await pull({ root }, machine);
          await keep(root, machine, IDLE_MS);
        } catch (error) {
          if (!isMissingMachine(error)) throw error;
        }
      });
    },
    /** Files Git ignores that would be lost with the thread's machine. */
    async ignoredFiles(root) {
      if (!store.machine(root)) return [];
      if (locks.has(root)) throw new CloudError("This thread is still working. Wait for it to finish or stop it first.", "BUSY");
      return exclusive(root, async () => {
        try {
          const machine = await connect(root);
          const files = await ignoredFiles(machine, store.machine(root).remoteRoot);
          await keep(root, machine, IDLE_MS);
          return files;
        } catch (error) {
          if (isMissingMachine(error)) return [];
          throw error;
        }
      });
    },
    async remove(root) {
      if (store.machine(root)) await exclusive(root, () => forget(root));
    },
    async status({ refresh = false } = {}) {
      const hasKey = Boolean(await readKey());
      let states = null;
      let problem = "";
      if (refresh && hasKey) {
        try { states = new Map((await (await provider()).list({ install: state.installId })).map((item) => [item.id, item.state])); }
        catch (error) { problem = cloudError(error).message; }
      }
      const monthUsd = store.monthUsd();
      return {
        hasKey,
        signedInAt: state.base?.at || null,
        codexAt: state.codexAt,
        piAt: state.piAt,
        piLimitUsd: state.piLimitUsd,
        signingIn: Boolean(signIn),
        limitUsd: state.limitUsd,
        monthUsd,
        problem,
        machines: Object.entries(state.machines).map(([root, record]) => ({
          root, branch: record.branch, project: basename(record.repo), createdAt: record.createdAt,
          state: states ? states.get(record.id) || "missing" : record.running ? "running" : "paused",
        })),
      };
    },
    setLimit(usd) {
      const value = Number(usd);
      if (!Number.isFinite(value) || value < 0) throw new CloudError("Choose a monthly limit in dollars.");
      state.limitUsd = value;
      store.save();
      onChange();
    },
    /** The user's say on storing a temporary ChatGPT token in their E2B account. Without it Codex never runs there. */
    async setCodex(on) {
      state.codexAt = on === true ? now() : null;
      store.save();
      onChange();
      if (!on) await deleteCodexSecret();
    },
    /** The user's say on storing their API keys in their E2B account. Without it no key goes there. */
    async setPi(on) {
      state.piAt = on === true ? now() : null;
      store.save();
      onChange();
      if (!on) await deletePiSecrets();
    },
    setPiLimit(usd) {
      const value = Number(usd);
      if (!Number.isFinite(value) || value <= 0) throw new CloudError("Choose a limit in dollars.");
      state.piLimitUsd = value;
      store.save();
      onChange();
    },
    /** Opens a terminal on a new machine where the user signs in to Claude. The saved image starts every later machine signed in. */
    async startSignIn({ cols = 100, rows = 24, onPhase = () => {} } = {}) {
      if (signIn) await signIn.cancel();
      try {
        const api = await provider();
        await api.ensureTemplate({ onBuild: () => onPhase("Building the machine image. This happens once and takes a minute or two.") });
        onPhase("Starting a cloud machine");
        const machine = await api.create({ metadata: { install: state.installId, purpose: "sign-in" }, keepMs: SIGN_IN_MS });
        const listeners = { data: () => {}, exit: () => {} };
        const waiting = [];
        await machine.write(`${REMOTE_DIR}/sign-in.sh`, source("./sign-in.sh"));
        const text = new TextDecoder();
        const terminal = await machine.terminal({ cols, rows, onData: (bytes) => {
          const chunk = typeof bytes === "string" ? bytes : text.decode(bytes, { stream: true });
          if (listeners.ready) listeners.data(chunk); else waiting.push(chunk);
        } });
        let cancelled = false;
        const session = {
          async cancel() {
            cancelled = true;
            if (signIn === session) signIn = null;
            await terminal.close();
            await killMachine(machine.id);
            onChange();
          },
        };
        signIn = session;
        onChange();
        const finished = terminal.done.then(async () => {
          if (cancelled) return { signedIn: false };
          try {
            const { exitCode } = await machine.run(`test -s ${ENV_FILE} && rm -f ${REMOTE_DIR}/sign-in.sh ~/.bash_history`);
            if (exitCode !== 0) return { signedIn: false };
            const old = state.base;
            state.base = { snapshotId: await machine.snapshot(), at: now() };
            store.save();
            if (old) void deleteSnapshot(old.snapshotId);
            return { signedIn: true };
          } finally {
            if (signIn === session) signIn = null;
            await killMachine(machine.id);
            onChange();
          }
        });
        await terminal.write(`exec bash ${REMOTE_DIR}/sign-in.sh\n`);
        return {
          finished,
          cancel: session.cancel,
          /** The shape `terminal-session.mjs` expects from a local shell. */
          pty: {
            onData(listener) { listeners.data = listener; listeners.ready = true; for (const chunk of waiting.splice(0)) listener(chunk); },
            onExit: (listener) => { void finished.then(listener, listener); },
            write: (data) => { terminal.write(data).catch(() => {}); },
            resize: (width, height) => { terminal.resize({ cols: width, rows: height }).catch(() => {}); },
            kill: () => { if (signIn === session) void session.cancel(); },
          },
        };
      } catch (error) {
        throw cloudError(error);
      }
    },
    async signOut() {
      const old = state.base;
      const images = Object.values(state.projects);
      for (const root of Object.keys(state.machines)) {
        try {
          const machine = await connect(root);
          await machine.run(`rm -f ${ENV_FILE}`);
          await machine.pause();
          store.runsUntil(root, now());
        } catch (error) { log("cloud.sign-out-machine", { error: error.message }); }
      }
      state.base = null;
      state.projects = {};
      store.save();
      onChange();
      for (const id of [old?.snapshotId, ...images.map((image) => image.snapshotId)].filter(Boolean)) await deleteSnapshot(id);
    },
    /** Deletes machines and images this Mac left behind, and reopens saved preview addresses. */
    async startUp() {
      for (const [root, record] of Object.entries(state.machines)) {
        if (!existsSync(root)) { await forget(root); continue; }
        for (const port of Object.keys(record.previews || {})) void previewPort(root, Number(port)).catch(() => {});
      }
      if (!await readKey()) return;
      const { machines, snapshots } = state.trash;
      state.trash = { ...state.trash, machines: [], snapshots: [] };
      store.save();
      if (state.trash.codex) await deleteCodexSecret();
      await deletePiSecrets();
      const known = new Set(Object.values(state.machines).map((record) => record.id));
      const listed = await (await provider()).list({ install: state.installId }).catch(() => []);
      const orphans = new Set([...machines, ...listed.map((item) => item.id)].filter((id) => !known.has(id)));
      for (const id of orphans) await killMachine(id);
      for (const id of snapshots) await deleteSnapshot(id);
      if (orphans.size) log("cloud.swept", { machines: orphans.size });
    },
    async dispose() {
      if (signIn) await signIn.cancel().catch(() => {});
      for (const root of Object.keys(state.machines)) closePreviews(root);
    },
  };
}
