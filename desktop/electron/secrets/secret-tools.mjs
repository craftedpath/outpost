import { EFFECT } from "../../src/toolPolicyTable.js";
import { createSecretRedactor, normalizeSecretEnv, normalizeSecretHosts, normalizeSecretName, secretHostAllowed } from "./secret-vault.mjs";

export const SECRET_PLACEHOLDER = "{{secret}}";
const MAX_RESPONSE_CHARS = 20_000;
const REQUEST_TIMEOUT_MS = 120_000;
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);
const BINARY_TYPE = /^(image|audio|video)\/|application\/(octet-stream|pdf|zip|gzip)/i;

const string = { type: "string" };

function object(properties, required = []) {
  return { type: "object", properties, required, additionalProperties: false };
}

function activity(label, detail, status = "completed") {
  return { kind: "tool", label, detail, status };
}

function result(payload, label, detail, status) {
  return { text: JSON.stringify(payload, null, 2), activity: activity(label, detail, status) };
}

export const REQUEST_SECRET_DESCRIPTION = "Ask the user for an API key, token, or password. Outpost shows a private card in this chat; the value goes straight into Outpost's encrypted local vault and never appears in the conversation or in this tool's result. Use it whenever a task needs a credential Outpost has not saved, instead of asking in chat. Saved secrets stay available in later chats: each one is set as its environment variable in every shell command, and call_api_with_secret can send it to its allowed hosts. Call list_secrets first. After calling, stop and wait; Outpost continues this chat once the user saves or declines.";

export const SECRET_TOOL_DEFINITIONS = [
  {
    type: "function",
    name: "request_secret",
    title: "Request a secret",
    description: REQUEST_SECRET_DESCRIPTION,
    parameters: object({
      name: { ...string, minLength: 1, maxLength: 64, description: "Short lowercase id for the secret, such as fal, openrouter, or elevenlabs." },
      env: { ...string, maxLength: 128, description: "Environment variable the service's SDK or docs expect, such as FAL_KEY or OPENROUTER_API_KEY. Defaults to NAME_API_KEY." },
      hosts: { type: "array", items: { ...string, maxLength: 253 }, maxItems: 12, description: "API hosts this key may be sent to, such as fal.run and queue.fal.run. Prefix *. for subdomains. The user confirms them on the card." },
      reason: { ...string, minLength: 1, maxLength: 400, description: "One sentence on what the key is for, shown on the card." },
      url: { ...string, maxLength: 500, description: "The https page where the user can create or copy the key." },
      replace: { type: "boolean", description: "Ask again even though a secret with this name is saved, for example after the API rejected it." },
    }, ["name", "reason"]),
    policy: { effect: EFFECT.WorkspaceRead },
  },
  {
    type: "function",
    name: "list_secrets",
    title: "List saved secrets",
    description: "List the secrets saved in Outpost's vault: name, environment variable, allowed hosts, and description. Values are never returned.",
    parameters: object({}),
    policy: { effect: EFFECT.WorkspaceRead },
  },
  {
    type: "function",
    name: "call_api_with_secret",
    title: "Call an API with a secret",
    description: `Send one HTTPS request that uses a saved secret without you seeing it. Put ${SECRET_PLACEHOLDER} where the key belongs in headers, url, or body, such as {"Authorization": "Key ${SECRET_PLACEHOLDER}"}. Outpost fills it in only when the URL's host is one of the secret's allowed hosts, and redacts the key from the response. Prefer this over shell commands that print or echo a key.`,
    parameters: object({
      secret: { ...string, minLength: 1, maxLength: 64, description: "The saved secret's name from list_secrets." },
      url: { ...string, minLength: 1, maxLength: 4000, description: "Full https URL." },
      method: { ...string, enum: [...METHODS], description: "Defaults to GET, or POST when a body is given." },
      headers: { type: "object", additionalProperties: { ...string, maxLength: 4000 }, description: "Request headers." },
      body: { ...string, maxLength: 200_000, description: "Raw request body. For JSON, pass the JSON text and a Content-Type header." },
    }, ["secret", "url"]),
    policy: { effect: EFFECT.External },
  },
];

export const SECRET_TOOL_NAMES = new Set(SECRET_TOOL_DEFINITIONS.map((tool) => tool.name));

/** The run prompt's note on saved secrets. Names and env vars only. */
export function secretInstructions(saved = [], { cloud = false } = {}) {
  const base = "Never ask the user to paste an API key, token, or password into chat. Call request_secret instead; Outpost stores it in its local vault and the value never enters this conversation. Never print, echo, log, or write a saved secret's value into files, commits, or replies.";
  if (!saved.length) return base;
  const list = saved.map((secret) => `${secret.name} (${secret.env}${secret.hosts.length ? `, hosts ${secret.hosts.join(", ")}` : ""})`).join("; ");
  if (cloud) return `${base} Saved secrets: ${list}. They are not set on this cloud machine unless the project's .outpost/cloud.json lists them under "secrets". Use call_api_with_secret for an HTTPS request.`;
  return `${base} Saved secrets, already set as environment variables in every shell command: ${list}. Reference them as $VAR in commands, or use call_api_with_secret for one HTTPS request.`;
}

function pendingRequestText({ name, env, hosts }) {
  return {
    pending_answer: true,
    name,
    env,
    hosts,
    message: "A private secret card is now waiting in this chat. Stop and wait. Do not ask for the value in chat. Outpost continues this chat after the user saves or declines.",
  };
}

function normalizeUrl(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  try {
    const url = new URL(text);
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function fill(value, secret) {
  return typeof value === "string" ? value.split(SECRET_PLACEHOLDER).join(secret) : value;
}

/**
 * Everything one agent run needs from the vault: the tools, the shell
 * environment, the redactor for tool output and transcript events, and the
 * prompt note. A vault that cannot be read leaves the run without secrets
 * rather than failing it.
 */
export async function prepareRunSecrets({ vault, onEvent = () => {}, request = {}, fetchImpl, cloud = false } = {}) {
  let resolved = [];
  try {
    resolved = vault ? await vault.resolved() : [];
  } catch (error) {
    console.warn("Outpost could not read saved secrets:", error?.message || error);
  }
  const redactor = createSecretRedactor(resolved);
  const forward = (event) => onEvent(redactor.active ? redactor.deep(event) : event);
  const runtime = vault
    ? createSecretToolRuntime({ vault, onEvent: forward, scheduled: Boolean(request?.scheduledRun), fetchImpl })
    : null;
  return {
    runtime,
    env: secretEnvironmentFrom(resolved),
    redactor,
    instructions: secretInstructions(resolved, { cloud }),
    /** Wraps a run's event sink so no saved value reaches the transcript. */
    redactEvents: (sink) => (redactor.active ? (event) => sink(redactor.deep(event)) : sink),
  };
}

function secretEnvironmentFrom(resolved) {
  return Object.fromEntries(resolved.filter((secret) => secret.value).map((secret) => [secret.env, secret.value]));
}

/**
 * Outpost's secret tools for one run.
 *
 * @param {{
 *   vault: ReturnType<import("./secret-vault.mjs").createSecretVault>,
 *   onEvent?: (event: object) => void,
 *   scheduled?: boolean,
 *   fetchImpl?: typeof fetch,
 * }} options
 */
export function createSecretToolRuntime({ vault, onEvent = () => {}, scheduled = false, fetchImpl = fetch } = {}) {
  let requested = false;

  async function requestSecret(args = {}) {
    const name = normalizeSecretName(args.name);
    const existing = await vault.get(name);
    if (existing && args.replace !== true) {
      return result({
        saved: true,
        name,
        env: existing.env,
        hosts: existing.hosts,
        message: `“${name}” is already saved. Use $${existing.env} in shell commands or call_api_with_secret. Pass replace=true only if the service rejected it.`,
      }, "Checked saved secret", name);
    }
    if (scheduled) {
      return result({
        saved: false,
        name,
        message: "Nobody is watching this scheduled run, so Outpost cannot ask for a secret. Say in the report which secret is missing and how to add it in Settings › Secrets.",
      }, "Secret needed", name, "failed");
    }
    const env = normalizeSecretEnv(args.env || existing?.env, name);
    const hosts = normalizeSecretHosts(args.hosts?.length ? args.hosts : (existing?.hosts || []));
    if (requested) {
      return result({ pending_answer: true, message: "A secret card is already waiting. Wait for the user before asking for another." }, "Requested a secret", "Already waiting");
    }
    requested = true;
    onEvent({
      type: "prompt.secret",
      name,
      env,
      hosts,
      reason: String(args.reason || "").replace(/\s+/g, " ").trim().slice(0, 400),
      url: normalizeUrl(args.url),
      replacing: Boolean(existing),
    });
    return result(pendingRequestText({ name, env, hosts }), "Requested a secret", name);
  }

  async function listSecrets() {
    const secrets = await vault.list();
    return result({
      secrets: secrets.map(({ name, env, hosts, description, lastUsedAt }) => ({ name, env, hosts, description, last_used_at: lastUsedAt })),
    }, "Listed secrets", `${secrets.length} saved`);
  }

  async function callApi(args = {}, meta = {}) {
    const secret = await vault.resolve(args.secret);
    if (!secret?.value) throw new Error(`No secret named “${args.secret}” is saved. Call request_secret first.`);
    if (!secret.hosts.length) {
      throw new Error(`“${secret.name}” has no allowed hosts, so Outpost will not send it anywhere. Ask the user to add hosts in Settings › Secrets, or call request_secret with hosts and replace=true.`);
    }
    const url = fill(String(args.url || ""), secret.value);
    if (!secretHostAllowed(url, secret.hosts)) {
      let host = "";
      try { host = new URL(String(args.url)).hostname; } catch { host = String(args.url || ""); }
      throw new Error(`“${secret.name}” may only be sent over HTTPS to ${secret.hosts.join(", ")}, not ${host}.`);
    }
    const method = String(args.method || (args.body ? "POST" : "GET")).toUpperCase();
    if (!METHODS.has(method)) throw new Error(`Unsupported method ${method}.`);
    const headers = {};
    for (const [key, value] of Object.entries(args.headers && typeof args.headers === "object" ? args.headers : {})) {
      if (/[\r\n]/.test(key) || /[\r\n]/.test(String(value))) throw new Error("Header names and values must be single lines.");
      headers[key] = fill(String(value), secret.value);
    }
    const body = method === "GET" || method === "HEAD" ? undefined : fill(args.body === undefined ? undefined : String(args.body), secret.value);
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const signal = meta.signal ? AbortSignal.any([meta.signal, timeout]) : timeout;
    // Redirects are followed by hand so the key never follows one to another host.
    const response = await fetchImpl(url, { method, headers, body, signal, redirect: "manual" });
    void vault.touch(secret.name).catch(() => {});
    const redactor = createSecretRedactor([secret]);
    const contentType = response.headers.get("content-type") || "";
    const location = response.headers.get("location") || "";
    let text = "";
    let truncated = false;
    if (method !== "HEAD" && !BINARY_TYPE.test(contentType)) {
      text = await response.text();
      if (text.length > MAX_RESPONSE_CHARS) {
        text = text.slice(0, MAX_RESPONSE_CHARS);
        truncated = true;
      }
    } else if (method !== "HEAD") {
      const bytes = (await response.arrayBuffer()).byteLength;
      text = `[${bytes} bytes of ${contentType || "binary data"} not shown]`;
    }
    const payload = {
      status: response.status,
      ok: response.ok,
      content_type: contentType,
      ...(location ? { redirect_location: redactor.text(location), note: "Outpost does not follow redirects with a secret. Call again with this URL if its host is allowed." } : {}),
      body: redactor.text(text),
      ...(truncated ? { truncated: true } : {}),
    };
    let host = "";
    try { host = new URL(url).hostname; } catch { host = ""; }
    return result(payload, "Called API with secret", `${method} ${host} · ${secret.name}`, response.ok ? "completed" : "failed");
  }

  return {
    tools: SECRET_TOOL_DEFINITIONS,
    async executeTool(name, args = {}, meta = {}) {
      if (name === "request_secret") return requestSecret(args);
      if (name === "list_secrets") return listSecrets();
      if (name === "call_api_with_secret") return callApi(args, meta);
      throw new Error(`Connected tool “${name}” is unavailable.`);
    },
  };
}
