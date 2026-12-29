import { createHash } from "node:crypto";
import { join } from "node:path";
import { modelSpeedAvailability } from "../../src/modelSpeed.js";

/**
 * ChatGPT sign-in runs on the user's installed Codex through its app server,
 * not through Pi. Codex lists the account's models itself, so a model OpenAI
 * ships today shows up as soon as Codex reports it. The provider id stays
 * `openai-codex` so saved defaults, thread models, and fallbacks keep working.
 */
export const CODEX_PROVIDER_ID = "openai-codex";
export const CODEX_PROVIDER_LABEL = "OpenAI Codex";
const THREAD_PREFIX = "codex:";
const SIGNATURE_MARK = "#";

const NO_CODEX = { installed: false, signedIn: false, executable: "", version: "", account: null, models: [], error: "" };

export function isCodexProvider(providerId) {
  return String(providerId || "").trim() === CODEX_PROVIDER_ID;
}

/** Codex's home inside Outpost's app data: its sign-in, sessions, and config, apart from `~/.codex`. */
export function codexHomeDir(userDataPath) {
  return join(String(userDataPath || "").trim(), "codex");
}

/** A short hash of the tool names a Codex thread started with. Codex fixes a thread's tools at start. */
export function codexToolSignature(toolNames = []) {
  const names = [...new Set((toolNames || []).map((name) => String(name || "")).filter(Boolean))].sort();
  return createHash("sha256").update(names.join("\n")).digest("hex").slice(0, 12);
}

/**
 * Outpost threads store one resumable id. Codex threads are tagged so a thread
 * that moves between runtimes never hands one the other's session, and carry
 * the tool signature so a run with different tools starts a fresh Codex thread.
 */
export function codexThreadId(sessionId, toolSignature = "") {
  const id = String(sessionId || "").trim();
  if (!id) return "";
  return `${THREAD_PREFIX}${id}${toolSignature ? `${SIGNATURE_MARK}${toolSignature}` : ""}`;
}

/** `{ sessionId, toolSignature }` from an Outpost thread id, or empty strings when it is not a Codex thread. */
export function parseCodexThreadId(threadId) {
  const value = String(threadId || "").trim();
  if (!value.startsWith(THREAD_PREFIX)) return { sessionId: "", toolSignature: "" };
  const [sessionId, toolSignature = ""] = value.slice(THREAD_PREFIX.length).split(SIGNATURE_MARK);
  return { sessionId, toolSignature };
}

/** "GPT-6.2-Sol" and "GPT-6.1 Terra" both read "GPT-6.2 Sol" style. */
export function codexModelLabel(model = {}) {
  const name = String(model.displayName || model.id || model.model || "").trim();
  return name.replace(/^(GPT-[\d.]+)-(?=[A-Za-z])/i, "$1 ");
}

function tierIds(model = {}) {
  const tiers = Array.isArray(model.serviceTiers) && model.serviceTiers.length ? model.serviceTiers : model.additionalSpeedTiers;
  return (Array.isArray(tiers) ? tiers : []).map((tier) => (typeof tier === "string" ? tier : tier?.id)).filter(Boolean);
}

function effortIds(model = {}) {
  return (Array.isArray(model.supportedReasoningEfforts) ? model.supportedReasoningEfforts : [])
    .map((effort) => (typeof effort === "string" ? effort : effort?.reasoningEffort || effort?.effort))
    .filter(Boolean);
}

/** One composer model choice from a Codex `model/list` entry. */
export function codexModelOption(model = {}) {
  const id = String(model.id || model.model || "");
  const supportsImageInput = (Array.isArray(model.inputModalities) ? model.inputModalities : []).includes("image");
  const speedAvailability = modelSpeedAvailability({ provider: CODEX_PROVIDER_ID, id, serviceTiers: tierIds(model) });
  return {
    value: id,
    label: codexModelLabel(model),
    description: supportsImageInput ? "Vision + tools" : "Tools",
    supportsImageInput,
    supportsFast: speedAvailability.status === "supported",
    speedAvailability,
    efforts: effortIds(model),
    ...(model.isDefault ? { isDefault: true } : {}),
  };
}

/** Codex's visible models in the order it lists them. */
export function codexModelOptions(models = []) {
  return (Array.isArray(models) ? models : []).filter((model) => model && !model.hidden && (model.id || model.model)).map(codexModelOption);
}

/** The model Codex marks as its default, else its first. */
export function codexDefaultModel(options = []) {
  return (options.find((option) => option.isDefault) || options[0])?.value || null;
}

const EFFORT_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

/**
 * Outpost's effort for Codex. Max means the strongest effort the model takes up
 * to Codex's `max`, as Pi did; any other level moves to the nearest one the
 * model supports. `undefined` leaves the model's own default.
 */
export function codexEffort(effort, option = {}) {
  const wanted = String(effort || "").trim();
  if (!wanted || wanted === "off") return wanted === "off" ? nearestEffort("low", option) : undefined;
  if (wanted === "xhigh") return nearestEffort(option.efforts?.includes("max") ? "max" : "xhigh", option);
  return nearestEffort(wanted === "minimal" ? "low" : wanted, option);
}

function nearestEffort(wanted, option = {}) {
  const supported = Array.isArray(option.efforts) ? option.efforts : [];
  if (!supported.length || supported.includes(wanted)) return wanted;
  const target = EFFORT_ORDER.indexOf(wanted);
  return [...supported].sort((a, b) => Math.abs(EFFORT_ORDER.indexOf(a) - target) - Math.abs(EFFORT_ORDER.indexOf(b) - target))[0];
}

/** The service tier for a turn: Fast is `priority`, Standard is `default`, and no choice leaves Codex's own. */
export function codexServiceTier(speedMode, option = {}) {
  if (speedMode === "fast") {
    const availability = option.speedAvailability || { status: "unknown" };
    if (availability.status !== "supported") {
      throw Object.assign(new Error(`Fast isn't available for ${option.label || option.value || "this model"}. Choose Standard and retry.`), { code: "SPEED_UNAVAILABLE" });
    }
    return availability.tier || "priority";
  }
  return speedMode === "standard" ? "default" : undefined;
}

export function codexReady(codex = {}) {
  return Boolean(codex?.installed && codex?.signedIn);
}

export function codexNotReadyMessage(codex = {}) {
  if (!codex.installed) return "Outpost couldn't find Codex on this Mac. Install the Codex CLI, then try again.";
  return "Sign in with ChatGPT in Settings > Models, then try again.";
}

/** The Codex model group when Codex is signed in; otherwise none. */
export function codexProviderGroups(codex = {}) {
  return codexReady(codex)
    ? [{ id: CODEX_PROVIDER_ID, label: CODEX_PROVIDER_LABEL, models: codexModelOptions(codex.models) }]
    : [];
}

function withCodexDefault(status, groups, ready, selection, codex) {
  if (!isCodexProvider(selection.providerId)) return status;
  if (ready) {
    const models = codexModelOptions(codex.models);
    const model = models.some((option) => option.value === selection.model) ? selection.model : codexDefaultModel(models);
    return {
      ...status,
      providerId: CODEX_PROVIDER_ID,
      providerLabel: CODEX_PROVIDER_LABEL,
      configured: true,
      model,
      modelLabel: models.find((option) => option.value === model)?.label || null,
      models,
      catalog: models,
      source: "codex",
    };
  }
  const fallback = groups.find((group) => (status.savedProviderIds || []).includes(group.id) && group.models?.length);
  if (!fallback) return { ...status, configured: false, models: [], catalog: [], model: null, modelLabel: null };
  return {
    ...status,
    providerId: fallback.id,
    providerLabel: fallback.label || status.providerLabel,
    configured: true,
    model: fallback.models[0].value,
    modelLabel: fallback.models[0].label || null,
    models: fallback.models,
    catalog: fallback.models,
  };
}

/**
 * Puts Codex in Outpost's provider status in place of anything Pi reported for
 * `openai-codex`. `selection` is the saved Work default, which may name Codex.
 */
export function withCodexStatus(status = {}, codex = {}, selection = {}) {
  const summary = {
    installed: Boolean(codex.installed),
    signedIn: Boolean(codex.signedIn),
    version: codex.version || "",
    email: codex.account?.email || "",
    planType: codex.account?.planType || "",
    error: codex.error || "",
    update: codex.update || null,
  };
  const groups = (status.providerGroups || []).filter((group) => group.id !== CODEX_PROVIDER_ID);
  const saved = (status.savedProviderIds || []).filter((id) => id !== CODEX_PROVIDER_ID);
  const ready = codexReady(codex);
  const next = ready
    ? { ...status, providerGroups: [...codexProviderGroups(codex), ...groups], savedProviderIds: [CODEX_PROVIDER_ID, ...saved], codex: summary }
    : { ...status, providerGroups: groups, savedProviderIds: saved, codex: summary };
  return withCodexDefault(next, groups, ready, selection, codex);
}

/** Every page of Codex's visible models. */
export async function listCodexModels(client, { limit = 100 } = {}) {
  const models = [];
  let cursor = null;
  for (let page = 0; page < 10; page += 1) {
    const result = await client.request("model/list", { limit, ...(cursor ? { cursor } : {}) });
    models.push(...(Array.isArray(result?.data) ? result.data : []));
    cursor = result?.nextCursor || null;
    if (!cursor) break;
  }
  return models;
}

/**
 * Codex's install and sign-in state and its live model list, read through the
 * app server, which first moves to a newer Codex installed since it started. Only the account's email and plan are kept for Settings.
 */
export async function readCodexStatus({ client, executable = "", readVersion = async () => "" } = {}) {
  if (!executable) return { ...NO_CODEX };
  try {
    const installedVersion = await readVersion({ executable });
    client.useVersion?.(installedVersion);
    const started = await client.start();
    const version = installedVersion || String(started?.userAgent || "").match(/\/(\d+\.\d+\.\d+)/)?.[1] || "";
    const accountResult = await client.request("account/read", {});
    const account = accountResult?.account || null;
    const signedIn = Boolean(account);
    let models = [];
    let error = "";
    if (signedIn) {
      // Offline, the sign-in still reads but the list does not; the cache keeps the last list.
      try {
        models = await listCodexModels(client);
      } catch (failure) {
        error = String(failure?.message || failure).slice(0, 300);
      }
    }
    return {
      installed: true,
      signedIn,
      executable,
      version,
      account: account ? { type: account.type || "", email: account.email || "", planType: account.planType || "" } : null,
      models,
      error,
    };
  } catch (error) {
    return { ...NO_CODEX, installed: error?.code !== "CODEX_MISSING", executable, error: String(error?.message || error).slice(0, 300) };
  }
}

/**
 * Shares one status read across callers, refreshing at most every `ttlMs`. The
 * last model list Codex returned is kept (`retained`) so the picker still
 * lists models when Codex is briefly unreachable.
 */
export function createCodexStatusCache({ read, ttlMs = 30_000, now = Date.now, retained = { load: () => [], save: () => {} } } = {}) {
  let value = { ...NO_CODEX, models: retained.load() || [] };
  let checkedAt = 0;
  let pending = null;
  return {
    current() {
      return value;
    },
    async refresh({ force = false } = {}) {
      if (!force && checkedAt && now() - checkedAt < ttlMs) return value;
      if (!pending) {
        pending = Promise.resolve(read())
          .then((next) => {
            const models = next.models?.length ? next.models : (next.signedIn ? value.models : []);
            value = { ...next, models: models || [] };
            if (next.signedIn && next.models?.length) retained.save(next.models);
            checkedAt = now();
            return value;
          })
          .catch(() => value)
          .finally(() => { pending = null; });
      }
      return pending;
    },
    /** Marks the status stale so the next refresh asks Codex again. */
    invalidate() {
      checkedAt = 0;
    },
  };
}
