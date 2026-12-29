import { createHash } from "node:crypto";

/**
 * Rented Linux machines for cloud threads, from E2B on the user's own account.
 * This is the only file that knows about E2B; another provider would export
 * the same functions.
 */

export const MACHINE = { cpuCount: 4, memoryMB: 8192 };
/** E2B's list price for one MACHINE, in dollars an hour. */
export const MACHINE_HOURLY_USD = (MACHINE.cpuCount * 0.000014 + (MACHINE.memoryMB / 1024) * 0.0000045) * 3600;
export const HOME = "/home/user";
/** The free plan's longest run without a pause. A pause and resume starts it again. */
export const MAX_RUN_MS = 60 * 60_000;

const APT_PACKAGES = "git ripgrep python3 python3-venv build-essential sqlite3 jq unzip sudo ca-certificates curl php-cli php-sqlite3 php-mbstring php-xml php-curl php-zip php-intl php-bcmath php-gd php-mysql php-pgsql composer";
const BASE_IMAGE = "node:24-trixie";
const INSTALL_CLAUDE = "curl -fsSL https://claude.ai/install.sh | bash";
/** Changes with the recipe, so an edited recipe builds a new image instead of reusing the old one. */
export const TEMPLATE = `outpost-thread-${createHash("sha256").update([BASE_IMAGE, APT_PACKAGES, INSTALL_CLAUDE, JSON.stringify(MACHINE)].join("\n")).digest("hex").slice(0, 10)}`;

export class CloudError extends Error {
  constructor(message, code = "CLOUD_FAILED") {
    super(message);
    this.name = "CloudError";
    this.code = code;
  }
}

/** Plain wording for the failures a user can act on. */
export function cloudError(error) {
  if (error instanceof CloudError) return error;
  const text = String(error?.message || error || "");
  const name = String(error?.name || "");
  if (/Authentication/i.test(name) || /401|invalid api key|unauthorized/i.test(text)) return new CloudError("E2B rejected the saved key. Replace it in Settings › Cloud.", "BAD_KEY");
  if (/RateLimit/i.test(name) || /concurrent|429/i.test(text)) return new CloudError("Your E2B plan is running as many machines as it allows. Wait for a cloud thread to finish, then try again.", "NO_CAPACITY");
  if (/402|payment|credit|billing|blocked/i.test(text)) return new CloudError("E2B says this account is out of credit.", "NO_CREDIT");
  return new CloudError(text || "The cloud machine did not respond.");
}

/** True when a machine no longer exists, as opposed to a connection that failed. */
export function isMissingMachine(error) {
  return /NotFound/i.test(String(error?.name || "")) || /not found|doesn't exist|does not exist/i.test(String(error?.message || ""));
}

export function createE2bProvider({ apiKey, load = () => import("e2b") } = {}) {
  const auth = { apiKey };

  function wrap(box, sdk) {
    return {
      id: box.sandboxId,
      /** Runs a shell command to its end. A failing command is a result, not an error. */
      async run(command, { cwd = HOME, timeoutMs = 60_000, env, requestTimeoutMs } = {}) {
        try {
          const { exitCode, stdout, stderr } = await box.commands.run(command, { cwd, timeoutMs, envs: env, ...(requestTimeoutMs ? { requestTimeoutMs } : {}) });
          return { exitCode, stdout, stderr };
        } catch (error) {
          if (error instanceof sdk.CommandExitError) return { exitCode: error.exitCode, stdout: error.stdout, stderr: error.stderr };
          throw error;
        }
      },
      /** Follows a command's output. `done` settles when it ends or the connection drops. */
      async stream(command, onOutput) {
        const handle = await box.commands.run(command, { background: true, timeoutMs: 0, onStdout: onOutput });
        return { done: handle.wait(), stop: () => handle.kill().catch(() => {}), drop: () => handle.disconnect().catch(() => {}) };
      },
      async write(path, data, { requestTimeoutMs = 60_000 } = {}) {
        await box.files.write(path, Buffer.isBuffer(data) ? new Blob([data]) : String(data), { requestTimeoutMs });
      },
      async read(path) {
        return Buffer.from(await box.files.read(path, { format: "bytes", requestTimeoutMs: 180_000 }));
      },
      async terminal({ cols, rows, onData }) {
        const handle = await box.pty.create({ cols, rows, timeoutMs: 0, onData });
        const input = new TextEncoder();
        return {
          done: handle.wait().then(() => {}, () => {}),
          write: (text) => box.pty.sendInput(handle.pid, input.encode(text)),
          resize: (size) => box.pty.resize(handle.pid, size),
          close: () => handle.kill().catch(() => {}),
        };
      },
      /** Where a port on the machine answers, and the header that lets a request in. */
      preview(port) {
        return { host: box.getHost(port), headers: box.trafficAccessToken ? { "e2b-traffic-access-token": box.trafficAccessToken } : {} };
      },
      /** E2B pauses the machine this long from now, whether or not the Mac is awake. */
      keepFor: (ms) => box.setTimeout(ms),
      /**
       * Has E2B put a stored secret in a header of the machine's requests to these
       * hosts, so the machine never holds the value. An empty list ends it. The
       * machine can still reach every other host.
       */
      signRequests(hosts, secretName, header = "Authorization") {
        if (!hosts.length) return box.updateNetwork({});
        const headers = { [header]: `${header === "Authorization" ? "Bearer " : ""}${sdk.Secret.fill(secretName)}` };
        return box.updateNetwork({ rules: Object.fromEntries(hosts.map((host) => [host, [{ transform: { headers } }]])) });
      },
      pause: () => box.pause(),
      /** Saves files only, so threads made from it start clean with no running programs. */
      snapshot: async () => (await box.createSnapshot({ mode: "filesystem", requestTimeoutMs: 300_000 })).snapshotId,
    };
  }

  return {
    /** Builds the shared machine image on the user's account. E2B reuses it afterwards. */
    async ensureTemplate({ onBuild = () => {} } = {}) {
      const { Template } = await load();
      if (await Template.exists(TEMPLATE, auth)) return;
      onBuild();
      const recipe = Template()
        .fromImage(BASE_IMAGE)
        .setUser("root")
        .runCmd(`apt-get update && apt-get install -y --no-install-recommends ${APT_PACKAGES} && rm -rf /var/lib/apt/lists/*`)
        .setUser("user")
        .runCmd(INSTALL_CLAUDE)
        .setWorkdir(HOME);
      await Template.build(recipe, TEMPLATE, { ...auth, ...MACHINE });
    },
    async create({ from = TEMPLATE, metadata = {}, keepMs = MAX_RUN_MS } = {}) {
      const sdk = await load();
      const box = await sdk.Sandbox.create(from, {
        ...auth,
        timeoutMs: keepMs,
        // Pausing keeps files and running programs, so nothing is lost when the time runs out.
        lifecycle: { onTimeout: "pause" },
        // Previews need a token only Outpost holds, and dev servers see the host name they expect.
        network: { allowPublicTraffic: false, maskRequestHost: "localhost:${PORT}" },
        metadata: { app: "outpost", ...metadata },
      });
      return wrap(box, sdk);
    },
    /** Reaches a machine, waking it when it is paused. */
    async connect(id, { keepMs = MAX_RUN_MS } = {}) {
      const sdk = await load();
      return wrap(await sdk.Sandbox.connect(id, { ...auth, timeoutMs: keepMs }), sdk);
    },
    async kill(id) {
      const { Sandbox } = await load();
      await Sandbox.kill(id, auth);
    },
    async deleteSnapshot(id) {
      const { Sandbox } = await load();
      await Sandbox.deleteSnapshot(id, auth);
    },
    /** Stores a value that E2B can use but never shows again. Machines already using the name get the new value. */
    async saveSecret(name, value) {
      const { Secret, SecretNotFoundError } = await load();
      try { await Secret.update(name, value, auth); } catch (error) {
        if (!(error instanceof SecretNotFoundError)) throw error;
        await Secret.create(name, value, { ...auth, metadata: { app: "outpost" } });
      }
    },
    async deleteSecret(name) {
      const { Secret } = await load();
      await Secret.destroy(name, auth);
    },
    /** Every machine this app started, running or paused. */
    async list(metadata = {}) {
      const { Sandbox } = await load();
      const pages = Sandbox.list({ ...auth, query: { metadata: { app: "outpost", ...metadata }, state: ["running", "paused"] } });
      const machines = [];
      while (pages.hasNext) machines.push(...await pages.nextItems());
      return machines.map(({ sandboxId, metadata: labels, state, startedAt }) => ({ id: sandboxId, metadata: labels || {}, state, startedAt }));
    },
  };
}
