import { formatResetTime, normalizeModelFallbacks } from "../../src/modelFallback.js";

export const USAGE_LIMIT_CODE = "USAGE_LIMIT_REACHED";

/** How long a limit with no reset time keeps runs off its model before Outpost tries it again. */
export const UNKNOWN_RESET_MS = 60 * 60_000;

/** A cached fallback is used from the outset; only a fresh failure switches the run. */
export function modelFallbackEvent({ runId, from, to, resetsAt, retryAt, knownLimit = false }) {
  return { runId, type: "run.model_fallback", from, to, resetsAt: resetsAt || null, retryAt: retryAt || null, fallbackAction: knownLimit ? "used" : "switched" };
}

/**
 * Plan limits and spent credits, as each runtime reports them. A plain 429 or
 * "rate limit" is left out on purpose: Pi and Claude Code retry those, and only
 * an exhausted plan or balance means the model cannot answer until it resets.
 */
const USAGE_LIMIT_TEXT = [
  /usage limit/i,
  /hit your (?!rate)(?:\w+[ -])?limit/i,
  /(?:5-hour|five-hour|weekly|session|opus|sonnet|fable) limit reached/i,
  /out of (?:credits|budget|extra usage)/i,
  /insufficient[ _](?:credits|balance|funds|quota)/i,
  /quota exceeded|exceeded your (?:current )?quota/i,
  /credit balance is too low|available balance|requires more credits/i,
  /spending limit/i,
  /GoUsageLimitError|FreeUsageLimitError/,
];

/** Claude Code limit windows that block one model family rather than the whole plan. `seven_day_overage_included` is the weekly Fable limit. */
const MODEL_SCOPED_WINDOWS = new Set(["seven_day_opus", "seven_day_sonnet", "seven_day_overage_included"]);

export function usageLimitError(message, { providerId = "", model = "", scope = "provider", resetsAt = null } = {}) {
  return Object.assign(new Error(message || "This model hit its usage limit."), {
    code: USAGE_LIMIT_CODE,
    usageLimit: { providerId, model, scope, resetsAt: Number.isFinite(Number(resetsAt)) && resetsAt ? Number(resetsAt) : null },
  });
}

/** Claude Code reports `rate_limit_event` windows in seconds; a scope and a reset in milliseconds come out. */
export function claudeCodeUsageLimit(info) {
  if (!info || info.status !== "rejected") return null;
  // With extra usage turned on, Claude keeps answering and bills it, so the plan limit is not a stop.
  if (["allowed", "allowed_warning"].includes(info.overageStatus)) return null;
  const resetsAt = Number(info.resetsAt);
  return {
    scope: MODEL_SCOPED_WINDOWS.has(info.rateLimitType) ? "model" : "provider",
    resetsAt: Number.isFinite(resetsAt) && resetsAt > 0 ? resetsAt * 1000 : null,
    window: info.rateLimitType || "",
  };
}

function resetFromText(text, now) {
  const minutes = text.match(/try again in ~?(\d+)\s*min/i);
  if (minutes) return now + Number(minutes[1]) * 60_000;
  const epoch = text.match(/\|(\d{10})\b/);
  if (epoch) return Number(epoch[1]) * 1000;
  return null;
}

/**
 * The usage limit a failed run hit, or null when the failure is something else.
 * `providerId` and `model` name the model the run used.
 */
export function usageLimitFromError(error, { providerId = "", model = "", now = Date.now() } = {}) {
  if (!error || error.name === "AbortError") return null;
  const message = String(error.message || error || "");
  if (error.code === USAGE_LIMIT_CODE && error.usageLimit) {
    return { ...error.usageLimit, providerId: error.usageLimit.providerId || providerId, model: error.usageLimit.model || model, message };
  }
  if (!USAGE_LIMIT_TEXT.some((pattern) => pattern.test(message))) return null;
  return { providerId, model, scope: "provider", resetsAt: resetFromText(message, now), message };
}

function limitKeys(providerId, model) {
  return [`provider:${providerId}`, `model:${providerId}/${model}`];
}

/**
 * Which models are out of usage right now, kept in memory for this app session.
 * A limit lasts until its reset time, or an hour when the provider gave none,
 * and a run that finishes on the model clears it early.
 */
export function createModelLimitStore({ now = () => Date.now(), unknownResetMs = UNKNOWN_RESET_MS } = {}) {
  const limits = new Map();
  return {
    record(limit) {
      if (!limit?.providerId) return null;
      const entry = {
        providerId: limit.providerId,
        model: limit.model || "",
        scope: limit.scope === "model" ? "model" : "provider",
        reportedResetsAt: limit.resetsAt && limit.resetsAt > now() ? limit.resetsAt : null,
        resetsAt: limit.resetsAt && limit.resetsAt > now() ? limit.resetsAt : now() + unknownResetMs,
      };
      limits.set(entry.scope === "model" ? `model:${entry.providerId}/${entry.model}` : `provider:${entry.providerId}`, entry);
      return entry;
    },
    /** The active limit that blocks this model, or null. */
    limited(providerId, model) {
      for (const key of limitKeys(providerId, model)) {
        const entry = limits.get(key);
        if (!entry) continue;
        if (entry.resetsAt > now()) return entry;
        limits.delete(key);
      }
      return null;
    },
    clear(providerId, model) {
      for (const key of limitKeys(providerId, model)) limits.delete(key);
    },
  };
}

/**
 * The first model in the user's fallback list that can take this run: not the
 * model that hit the limit, not already tried in this run, not limited itself,
 * and runnable (`isRunnable` checks the provider is connected and the model can
 * read any attached images).
 */
export function pickFallbackModel({ chain = [], current = null, tried = [], isLimited = () => null, isRunnable = () => true } = {}) {
  const skip = new Set([...tried, current].filter(Boolean).map((entry) => `${entry.providerId}/${entry.model}`));
  return normalizeModelFallbacks(chain).find((entry) => !skip.has(`${entry.providerId}/${entry.model}`)
    && !isLimited(entry.providerId, entry.model)
    && isRunnable(entry)) || null;
}

/** The failure shown when a run stops at a usage limit. */
export function usageLimitFailureMessage({ fromLabel = "This model", resetsAt = null, progressed = false, fallbackLabel = "", hasFallbacks = false } = {}, now = Date.now()) {
  const reset = formatResetTime(resetsAt, now);
  const resets = reset ? ` It resets at ${reset}.` : "";
  if (fallbackLabel) return `${fromLabel} hit its usage limit${progressed ? " partway through this reply" : ""}.${resets}`;
  if (hasFallbacks) return `${fromLabel} hit its usage limit, and your fallback models are out of usage too.${resets}`;
  return `${fromLabel} hit its usage limit.${resets} Add a fallback model in Settings > Models to keep working when this happens.`;
}
