import { APP_NAME, APP_SLUG } from "../../src/appIdentity.js";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const DEFAULT_TIMEOUT_MS = 15_000;

function numberValue(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function optionalNumber(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeWindow(window) {
  if (!window || typeof window !== "object") return null;
  const usedPercent = window.usedPercent ?? window.used_percent;
  const windowDurationMins = window.windowDurationMins ?? window.window_duration_mins;
  const resetsAt = window.resetsAt ?? window.resets_at;
  if (usedPercent == null && windowDurationMins == null && resetsAt == null) return null;
  return {
    usedPercent: numberValue(usedPercent),
    windowDurationMins: numberValue(windowDurationMins),
    resetsAt: resetsAt == null ? null : numberValue(resetsAt, null),
  };
}

function normalizeCredit(credit) {
  if (!credit || typeof credit !== "object") return null;
  const id = credit.id || credit.creditId || credit.credit_id;
  if (!id) return null;
  return {
    id: String(id),
    title: credit.title || "Rate-limit reset",
    description: credit.description || "",
    status: credit.status || "available",
    expiresAt: credit.expiresAt ?? credit.expires_at ?? null,
  };
}

/** Codex's paid credit balance, which keeps runs going after the plan's included limits run out. */
function normalizeCredits(credits) {
  if (!credits || typeof credits !== "object") return null;
  return {
    hasCredits: Boolean(credits.hasCredits ?? credits.has_credits),
    unlimited: Boolean(credits.unlimited),
    balance: optionalNumber(credits.balance),
  };
}

/** A workspace admin's spend cap on this member, in credits. */
function normalizeSpendLimit(limit) {
  if (!limit || typeof limit !== "object") return null;
  const cap = optionalNumber(limit.limit);
  if (cap == null) return null;
  return {
    limit: cap,
    used: numberValue(limit.used),
    remainingPercent: optionalNumber(limit.remainingPercent ?? limit.remaining_percent),
    resetsAt: optionalNumber(limit.resetsAt ?? limit.resets_at),
  };
}

/** Extra metered buckets beside the main `codex` one, such as a per-model quota. */
function normalizeBuckets(byLimitId) {
  if (!byLimitId || typeof byLimitId !== "object") return [];
  return Object.entries(byLimitId)
    .filter(([id, snapshot]) => id !== "codex" && snapshot && typeof snapshot === "object")
    .map(([id, snapshot]) => ({
      id,
      name: snapshot.limitName || snapshot.limit_name || snapshot.normalModelSlug || snapshot.normal_model_slug || id,
      primary: normalizeWindow(snapshot.primary),
      secondary: normalizeWindow(snapshot.secondary),
      rateLimitReachedType: snapshot.rateLimitReachedType || snapshot.rate_limit_reached_type || null,
    }))
    .filter((bucket) => bucket.primary || bucket.secondary);
}

function normalizeDays(buckets) {
  return (Array.isArray(buckets) ? buckets : [])
    .map((bucket) => ({
      date: bucket.startDate || bucket.start_date || "",
      tokens: numberValue(bucket.tokens),
    }))
    .filter((bucket) => bucket.date)
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function normalizeCodexUsage({ usage = {}, limits = {} } = {}) {
  const summary = usage.summary || {};
  const rateLimits = limits.rateLimits || limits.rate_limits || {};
  const credits = limits.rateLimitResetCredits || limits.rate_limit_reset_credits || {};
  const list = Array.isArray(credits.credits) ? credits.credits.map(normalizeCredit).filter(Boolean) : [];
  return {
    source: "codex",
    lifetimeTokens: optionalNumber(summary.lifetimeTokens ?? summary.lifetime_tokens),
    peakDailyTokens: optionalNumber(summary.peakDailyTokens ?? summary.peak_daily_tokens),
    currentStreakDays: optionalNumber(summary.currentStreakDays ?? summary.current_streak_days),
    longestStreakDays: optionalNumber(summary.longestStreakDays ?? summary.longest_streak_days),
    days: normalizeDays(usage.dailyUsageBuckets || usage.daily_usage_buckets),
    primary: normalizeWindow(rateLimits.primary),
    secondary: normalizeWindow(rateLimits.secondary),
    planType: rateLimits.planType || rateLimits.plan_type || null,
    rateLimitReachedType: rateLimits.rateLimitReachedType || rateLimits.rate_limit_reached_type || null,
    ordinaryUsageAllowed: typeof (limits.ordinaryUsageAllowed ?? limits.ordinary_usage_allowed) === "boolean" ? (limits.ordinaryUsageAllowed ?? limits.ordinary_usage_allowed) : null,
    credits: normalizeCredits(rateLimits.credits),
    spendLimit: normalizeSpendLimit(rateLimits.individualLimit || rateLimits.individual_limit),
    spendControlReached: rateLimits.spendControlReached ?? rateLimits.spend_control_reached ?? null,
    buckets: normalizeBuckets(limits.rateLimitsByLimitId || limits.rate_limits_by_limit_id),
    resetCredits: {
      availableCount: numberValue(credits.availableCount ?? credits.available_count, list.length),
      credits: list,
    },
  };
}

function writeMessage(stdin, message) {
  stdin.write(`${JSON.stringify(message)}\n`);
}

function rpcErrorMessage(error) {
  if (!error) return "Codex usage request failed.";
  if (typeof error === "string") return error;
  return error.message || error.data?.message || "Codex usage request failed.";
}

/**
 * Codex usage comes from the user's own CLI, so most failures are setup steps
 * rather than errors. The renderer maps `codex-setup:<state>` to install,
 * sign-in, or update instructions (src/codexSetup.js).
 */
export const CODEX_SETUP_PREFIX = "codex-setup:";

export function codexSetupError(state, detail = "") {
  return new Error(`${CODEX_SETUP_PREFIX}${state}${detail ? `: ${detail}` : ""}`);
}

const SIGNED_OUT_PATTERN = /authentication required|not (?:logged|signed) in|please (?:log|sign) ?in|codex login|unauthori[sz]ed|\b401\b/i;
const OUTDATED_PATTERN = /method not found|unknown (?:method|variant)|unrecognized subcommand|unexpected argument '--listen'|no such command|invalid value .*app-server/i;

/** Turns an app-server failure into a setup state when the fix is a known step. */
export function classifyCodexUsageError(error) {
  const message = typeof error === "string" ? error : rpcErrorMessage(error);
  if (error?.code === -32601 || OUTDATED_PATTERN.test(message)) return codexSetupError("outdated", message);
  if (SIGNED_OUT_PATTERN.test(message)) return codexSetupError("signed-out", message);
  return new Error(message);
}

/**
 * Starts the user's `codex app-server`, runs the initialize handshake, and
 * hands `request(method, params)` to `work`. The process is killed when `work`
 * settles, fails, or the whole exchange passes `timeoutMs`.
 */
async function withCodexAppServer({
  spawnImpl = spawn,
  command = "codex",
  args = ["app-server", "--listen", "stdio://"],
  timeoutMs = DEFAULT_TIMEOUT_MS,
  env = process.env,
  timeoutMessage = "Codex usage did not respond in time.",
} = {}, work) {
  if (!command) throw codexSetupError("missing");
  const child = spawnImpl(command, args, {
    stdio: ["pipe", "pipe", "pipe"],
    env,
  });

  const pending = new Map();
  let settled = false;
  let bufferError = "";
  let nextId = 1;

  const finish = (error) => {
    if (settled) return;
    settled = true;
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
    try { child.kill(); } catch { /* already exited */ }
  };

  const request = (method, params) => {
    const id = nextId++;
    const response = new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
    });
    writeMessage(child.stdin, params === undefined ? { id, method } : { id, method, params });
    return response;
  };

  child.stderr?.on("data", (chunk) => {
    bufferError += String(chunk);
  });
  child.on("error", (error) => {
    finish(error.code === "ENOENT" ? codexSetupError("missing") : error);
  });
  child.on("exit", (code) => {
    if (settled) return;
    const detail = bufferError.trim().split("\n").find(Boolean);
    finish(classifyCodexUsageError(detail || (code ? `Codex app-server exited (${code}).` : "Codex app-server closed before usage arrived.")));
  });

  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.id == null || !pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(classifyCodexUsageError(message.error));
    else resolve(message.result);
  });

  const timeout = setTimeout(() => finish(new Error(timeoutMessage)), timeoutMs);

  try {
    await request("initialize", {
      clientInfo: { name: APP_SLUG, title: APP_NAME, version: "0.1.0" },
      capabilities: { experimentalApi: true },
    });
    writeMessage(child.stdin, { method: "initialized" });
    const result = await work(request);
    settled = true;
    return result;
  } finally {
    clearTimeout(timeout);
    lines.close();
    try { child.kill(); } catch { /* already exited */ }
  }
}

/** Account usage plus the rate-limit snapshot; a failed limits read leaves limits empty. */
async function readCodexUsage(request) {
  const usage = await request("account/usage/read");
  let limits = {};
  try {
    limits = await request("account/rateLimits/read");
  } catch {
    limits = {};
  }
  return normalizeCodexUsage({ usage, limits });
}

export async function loadCodexUsage(options = {}) {
  return withCodexAppServer(options, readCodexUsage);
}

/** The outcomes Codex reports for a reset attempt (ConsumeAccountRateLimitResetCreditOutcome). */
export const CODEX_RESET_OUTCOMES = ["reset", "nothingToReset", "noCredit", "alreadyRedeemed"];

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9-]{8,128}$/u;

/**
 * Spends one banked Codex rate-limit reset through the app-server's
 * `account/rateLimitResetCredit/consume`, then reads usage again so the caller
 * can check the limit really cleared. `idempotencyKey` names one attempt:
 * retrying with the same key never spends a second reset. Codex picks the
 * credit when `creditId` is left out.
 */
export async function consumeCodexResetCredit({ idempotencyKey, creditId = null, ...options } = {}) {
  const key = String(idempotencyKey || "");
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) throw new Error("A reset needs a request ID.");
  const params = { idempotencyKey: key, ...(creditId ? { creditId: String(creditId) } : {}) };
  return withCodexAppServer({ timeoutMessage: "Codex did not answer the reset in time.", ...options }, async (request) => {
    const result = await request("account/rateLimitResetCredit/consume", params);
    const outcome = CODEX_RESET_OUTCOMES.includes(result?.outcome) ? result.outcome : "unknown";
    let usage = null;
    try {
      usage = await readCodexUsage(request);
    } catch {
      usage = null;
    }
    return { outcome, usage };
  });
}
