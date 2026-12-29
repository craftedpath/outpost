/**
 * Outpost's local secret vault: named API keys the user saved once so agents can
 * use them later without the value entering a chat.
 *
 * The vault keeps metadata (name, env var, allowed hosts, description, dates)
 * apart from values. The caller supplies the storage: packaged Outpost encrypts
 * values with Electron safeStorage, and the dev server keeps them in macOS
 * Keychain. Values never leave the main process except as an agent shell's
 * environment, an Outpost tool's outgoing request, or a redaction pattern.
 */

const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ENV_PATTERN = /^[A-Z_][A-Z0-9_]{0,127}$/;
const HOST_PATTERN = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const MAX_VALUE_LENGTH = 16_384;
const MAX_DESCRIPTION_LENGTH = 400;
const MAX_HOSTS = 12;
/** Shorter values are too likely to appear by chance, so they are not redacted. */
const MIN_REDACT_LENGTH = 8;

/** Variables that change how a shell, runtime, or agent CLI behaves, so a saved secret may never set them. */
const RESERVED_ENV_NAMES = new Set([
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "PWD", "OLDPWD", "TMPDIR", "TERM", "LANG", "LC_ALL",
  "ENV", "BASH_ENV", "ZDOTDIR", "IFS", "PS4", "PROMPT_COMMAND", "EDITOR", "VISUAL", "PAGER",
  "NODE_OPTIONS", "NODE_PATH", "NODE_EXTRA_CA_CERTS", "NPM_CONFIG_PREFIX",
  "PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP", "PERL5LIB", "RUBYOPT", "RUBYLIB",
  "SSL_CERT_FILE", "SSL_CERT_DIR", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY",
  "http_proxy", "https_proxy", "all_proxy", "no_proxy",
]);
const RESERVED_ENV_PREFIXES = ["LD_", "DYLD_", "ANTHROPIC_", "CLAUDE_", "ORBIT_", "GIT_", "SSH_", "PI_"];

export class SecretVaultError extends Error {}

/** A lowercase id such as `fal` or `openrouter-work`. */
export function normalizeSecretName(value) {
  const name = String(value || "").trim().toLowerCase().replace(/[\s.]+/g, "-");
  if (!NAME_PATTERN.test(name)) {
    throw new SecretVaultError("Name the secret with letters, numbers, dashes, or underscores, such as fal or openrouter.");
  }
  return name;
}

/** The env var a secret sets, such as FAL_KEY. Defaults to NAME_API_KEY. */
export function normalizeSecretEnv(value, name = "") {
  const env = String(value || "").trim() || `${String(name).toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_API_KEY`;
  if (!ENV_PATTERN.test(env)) throw new SecretVaultError("Use an environment variable name in capitals, such as FAL_KEY.");
  if (RESERVED_ENV_NAMES.has(env) || RESERVED_ENV_PREFIXES.some((prefix) => env.startsWith(prefix))) {
    throw new SecretVaultError(`${env} is reserved. Choose another environment variable name.`);
  }
  return env;
}

/** Hosts a secret may be sent to, such as `fal.run` or `*.fal.run`. Accepts URLs too. */
export function normalizeSecretHosts(value) {
  const items = Array.isArray(value) ? value : String(value || "").split(/[\s,]+/);
  const hosts = [];
  for (const item of items) {
    let host = String(item || "").trim().toLowerCase();
    if (!host) continue;
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(host)) {
      try {
        host = new URL(host).hostname;
      } catch {
        throw new SecretVaultError(`“${item}” is not a valid host.`);
      }
    }
    host = host.replace(/\/.*$/, "").replace(/:\d+$/, "").replace(/\.$/, "");
    if (!HOST_PATTERN.test(host) || host === "*" || !host.includes(".") && host !== "localhost") {
      throw new SecretVaultError(`“${item}” is not a valid host. Use a domain such as api.example.com.`);
    }
    if (!hosts.includes(host)) hosts.push(host);
  }
  if (hosts.length > MAX_HOSTS) throw new SecretVaultError(`Allow at most ${MAX_HOSTS} hosts per secret.`);
  return hosts;
}

function normalizeValue(value) {
  const text = String(value ?? "").trim();
  if (!text) throw new SecretVaultError("Enter the secret value.");
  if (text.length > MAX_VALUE_LENGTH) throw new SecretVaultError("That value is too long for a secret.");
  if (/[\r\n]/.test(text)) throw new SecretVaultError("Paste a single-line secret.");
  return text;
}

function normalizeDescription(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, MAX_DESCRIPTION_LENGTH);
}

/** Whether a URL's host is one of the allowed hosts. `*.example.com` also covers example.com. HTTPS only, except localhost. */
export function secretHostAllowed(url, hosts = []) {
  let parsed;
  try {
    parsed = new URL(String(url || ""));
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const local = host === "localhost" || host === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(local && parsed.protocol === "http:")) return false;
  if (parsed.username || parsed.password) return false;
  return hosts.some((allowed) => {
    if (allowed.startsWith("*.")) {
      const base = allowed.slice(2);
      return host === base || host.endsWith(`.${base}`);
    }
    return host === allowed;
  });
}

/** The last four characters, for lists that must not show the value. */
export function maskSecret(value) {
  const text = String(value || "");
  return text.length >= 12 ? `…${text.slice(-4)}` : "…";
}

function publicEntry(entry, value) {
  return {
    name: entry.name,
    env: entry.env,
    hosts: [...entry.hosts],
    description: entry.description,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    lastUsedAt: entry.lastUsedAt || null,
    masked: maskSecret(value),
  };
}

function readEntry(raw = {}) {
  try {
    const name = normalizeSecretName(raw.name);
    return {
      name,
      env: normalizeSecretEnv(raw.env, name),
      hosts: normalizeSecretHosts(raw.hosts || []),
      description: normalizeDescription(raw.description),
      createdAt: String(raw.createdAt || ""),
      updatedAt: String(raw.updatedAt || raw.createdAt || ""),
      lastUsedAt: raw.lastUsedAt ? String(raw.lastUsedAt) : null,
    };
  } catch {
    return null;
  }
}

/**
 * Replaces every saved value in text with `[secret: name]`. Longer values go
 * first so one that contains another is replaced whole.
 */
export function createSecretRedactor(secrets = []) {
  const items = secrets
    .filter((secret) => String(secret?.value || "").length >= MIN_REDACT_LENGTH)
    .map((secret) => ({ value: String(secret.value), label: `[secret: ${secret.name}]` }))
    .sort((a, b) => b.value.length - a.value.length);
  const text = (value) => {
    if (typeof value !== "string" || !items.length) return value;
    let next = value;
    for (const item of items) {
      if (next.includes(item.value)) next = next.split(item.value).join(item.label);
    }
    return next;
  };
  const deep = (value, depth = 0) => {
    if (!items.length || depth > 12) return value;
    if (typeof value === "string") return text(value);
    if (Array.isArray(value)) {
      let changed = false;
      const next = value.map((item) => {
        const redacted = deep(item, depth + 1);
        if (redacted !== item) changed = true;
        return redacted;
      });
      return changed ? next : value;
    }
    if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
      let changed = false;
      const next = {};
      for (const [key, item] of Object.entries(value)) {
        const redacted = deep(item, depth + 1);
        if (redacted !== item) changed = true;
        next[key] = redacted;
      }
      return changed ? next : value;
    }
    return value;
  };
  return { text, deep, active: items.length > 0 };
}

/**
 * @param {{
 *   readIndex: () => unknown[] | Promise<unknown[]>,
 *   writeIndex: (entries: object[]) => void | Promise<void>,
 *   readValue: (name: string) => string | null | Promise<string | null>,
 *   writeValue: (name: string, value: string) => void | Promise<void>,
 *   deleteValue: (name: string) => void | Promise<void>,
 *   now?: () => Date,
 * }} storage
 */
export function createSecretVault(storage, { now = () => new Date() } = {}) {
  let cache = null;
  let queue = Promise.resolve();

  /** Writes run one at a time so two saves never lose an index entry. */
  const serialized = (work) => {
    const next = queue.then(work, work);
    queue = next.catch(() => {});
    return next;
  };

  async function load() {
    if (cache) return cache;
    const raw = await storage.readIndex();
    const entries = (Array.isArray(raw) ? raw : []).map(readEntry).filter(Boolean);
    const values = new Map();
    for (const entry of entries) {
      const value = await storage.readValue(entry.name);
      if (value) values.set(entry.name, value);
    }
    cache = { entries: entries.filter((entry) => values.has(entry.name)), values };
    return cache;
  }

  async function persistIndex(entries) {
    await storage.writeIndex(entries.map((entry) => ({ ...entry, hosts: [...entry.hosts] })));
  }

  return {
    /** Saved secrets without their values. */
    async list() {
      const { entries, values } = await load();
      return entries.map((entry) => publicEntry(entry, values.get(entry.name))).sort((a, b) => a.name.localeCompare(b.name));
    },

    async get(name) {
      const { entries, values } = await load();
      const key = normalizeSecretName(name);
      const entry = entries.find((item) => item.name === key);
      return entry ? publicEntry(entry, values.get(key)) : null;
    },

    /**
     * Creates or replaces a secret. Leave `value` out to change only the env
     * var, hosts, or description of an existing one.
     */
    save({ name, value, env, hosts, description } = {}) {
      return serialized(async () => {
        const { entries, values } = await load();
        const key = normalizeSecretName(name);
        const existing = entries.find((item) => item.name === key) || null;
        const hasValue = value !== undefined && value !== null && String(value).trim() !== "";
        if (!existing && !hasValue) throw new SecretVaultError("Enter the secret value.");
        const nextEnv = normalizeSecretEnv(env === undefined ? existing?.env : env, key);
        const clash = entries.find((item) => item.name !== key && item.env === nextEnv);
        if (clash) throw new SecretVaultError(`${nextEnv} is already set by the “${clash.name}” secret.`);
        const stamp = now().toISOString();
        const entry = {
          name: key,
          env: nextEnv,
          hosts: hosts === undefined ? (existing?.hosts || []) : normalizeSecretHosts(hosts),
          description: description === undefined ? (existing?.description || "") : normalizeDescription(description),
          createdAt: existing?.createdAt || stamp,
          updatedAt: stamp,
          lastUsedAt: existing?.lastUsedAt || null,
        };
        if (hasValue) {
          const secretValue = normalizeValue(value);
          await storage.writeValue(key, secretValue);
          values.set(key, secretValue);
        }
        const next = [...entries.filter((item) => item.name !== key), entry];
        await persistIndex(next);
        cache = { entries: next, values };
        return publicEntry(entry, values.get(key));
      });
    },

    remove(name) {
      return serialized(async () => {
        const { entries, values } = await load();
        const key = normalizeSecretName(name);
        if (!entries.some((item) => item.name === key)) return false;
        await storage.deleteValue(key);
        values.delete(key);
        const next = entries.filter((item) => item.name !== key);
        await persistIndex(next);
        cache = { entries: next, values };
        return true;
      });
    },

    /** Records that an agent run used the secret. */
    touch(name) {
      return serialized(async () => {
        const { entries, values } = await load();
        const key = normalizeSecretName(name);
        const entry = entries.find((item) => item.name === key);
        if (!entry) return;
        entry.lastUsedAt = now().toISOString();
        await persistIndex(entries);
        cache = { entries, values };
      });
    },

    /** Name, env, hosts, and value of each secret. Main-process use only. */
    async resolved() {
      const { entries, values } = await load();
      return entries.map((entry) => ({ name: entry.name, env: entry.env, hosts: [...entry.hosts], value: values.get(entry.name) }));
    },

    /** One secret with its value, or null. Main-process use only. */
    async resolve(name) {
      const { entries, values } = await load();
      const key = normalizeSecretName(name);
      const entry = entries.find((item) => item.name === key);
      return entry ? { name: key, env: entry.env, hosts: [...entry.hosts], value: values.get(key) } : null;
    },

    /** Drops the in-memory copy so the next read goes back to storage. */
    reload() {
      cache = null;
    },
  };
}

/** `{ FAL_KEY: "..." }` for every saved secret, for an agent shell's environment. */
export function secretEnvironment(resolved = []) {
  return Object.fromEntries(resolved.filter((secret) => secret.value).map((secret) => [secret.env, secret.value]));
}
