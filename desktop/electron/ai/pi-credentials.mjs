/**
 * App-owned Pi credential store. Secrets stay in Outpost's encrypted electron-store
 * (or a test double), never in ~/.pi/agent/auth.json.
 */
export function createOutpostCredentialStore({
  readSecret = () => null,
  writeSecret = () => {},
  deleteSecret = () => {},
} = {}) {
  const chains = new Map();

  function enqueue(providerId, task) {
    const previous = chains.get(providerId) || Promise.resolve();
    const next = previous.then(task, task);
    chains.set(providerId, next.catch(() => {}));
    return next;
  }

  async function readRaw(providerId) {
    const raw = await readSecret(providerId);
    if (!raw) return undefined;
    if (typeof raw === "object") return raw;
    const text = String(raw || "").trim();
    if (!text) return undefined;
    if (text.startsWith("{")) {
      try {
        return JSON.parse(text);
      } catch {
        return { type: "api_key", key: text };
      }
    }
    return { type: "api_key", key: text };
  }

  return {
    async read(providerId) {
      return readRaw(providerId);
    },
    async list() {
      const ids = await Promise.resolve(typeof this.listIds === "function" ? this.listIds() : []);
      const listed = [];
      for (const providerId of ids) {
        const credential = await readRaw(providerId);
        if (credential?.type) listed.push({ providerId, type: credential.type });
      }
      return listed;
    },
    async modify(providerId, fn) {
      return enqueue(providerId, async () => {
        const current = await readRaw(providerId);
        const next = await fn(current);
        if (next === undefined) return current;
        await writeSecret(providerId, next);
        return next;
      });
    },
    async delete(providerId) {
      return enqueue(providerId, async () => {
        await deleteSecret(providerId);
      });
    },
    listIds: undefined,
  };
}

export function serializePiCredential(credential) {
  if (!credential || typeof credential !== "object") return "";
  if (credential.type === "api_key" && credential.key && !credential.env) return credential.key;
  return JSON.stringify(credential);
}
