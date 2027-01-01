export const USAGE_CHECK_PROVIDERS = ["claude-code", "openai-codex", "openrouter", "fireworks", "google-antigravity", "grok-build"];
export const USAGE_CHECK_TTL_MS = 2 * 60 * 1000;

export const USAGE_PROVIDER_LABELS = {
  "google-antigravity": "Antigravity",
  "grok-build": "Grok Build",
  "claude-code": "Claude Code",
  "openai-codex": "Codex",
  openrouter: "OpenRouter",
  fireworks: "Fireworks",
};

export function updatedAgo(loadedAt, now = Date.now()) {
  if (!loadedAt) return "";
  const minutes = Math.floor((now - loadedAt) / 60_000);
  if (minutes < 1) return "Updated just now";
  if (minutes < 60) return `Updated ${minutes}m ago`;
  return `Updated ${Math.floor(minutes / 60)}h ago`;
}

const WARN_PERCENT = 75;
const DANGER_PERCENT = 90;

/**
 * How many skeleton rows the popover draws while a provider's first check
 * runs: the number of rows that provider usually reports, so the result lands
 * in place.
 */
export function expectedUsageRowCount(providerId) {
  return { "claude-code": 3, "openai-codex": 2, openrouter: 2, fireworks: 1 }[providerId] || 2;
}

export function supportsUsageCheck(providerId) {
  return USAGE_CHECK_PROVIDERS.includes(providerId);
}

function money(value) {
  const amount = Number(value || 0);
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: amount > 0 && amount < 0.01 ? 4 : 2 }).format(amount);
}

/** Codex credits are their own unit, not dollars. */
function creditAmount(value) {
  const amount = Number(value || 0);
  return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: amount < 100 ? 2 : 0 }).format(amount)} credits`;
}

/** Codex keeps running on credits once the plan's included usage is spent. */
export function codexCreditsCoverUsage(data) {
  if (!data?.credits || data.spendControlReached) return false;
  return Boolean(data.credits.unlimited || data.credits.balance > 0 || (data.credits.hasCredits && data.credits.balance == null));
}

const CODEX_REACHED_NOTES = {
  workspace_owner_credits_depleted: "Your workspace is out of Codex credits.",
  workspace_member_credits_depleted: "Your workspace is out of Codex credits. Ask an admin to add more.",
  workspace_owner_usage_limit_reached: "Your workspace hit its Codex usage limit.",
  workspace_member_usage_limit_reached: "You hit the Codex usage limit your workspace admin set.",
};

/**
 * Whether a Codex rate limit is stopping included usage right now. Codex says
 * clients must not infer this from percentages, so only the reached type and
 * `ordinaryUsageAllowed` count. Workspace credit or spend caps are not rate
 * limits, so a reset cannot clear them.
 */
export function codexRateLimitBlocked(data) {
  if (!data || data.spendControlReached === true || CODEX_REACHED_NOTES[data.rateLimitReachedType]) return false;
  return Boolean(data.rateLimitReachedType) || data.ordinaryUsageAllowed === false;
}

/** Banked Codex resets: how many there are, and whether one would clear a limit now. */
export function codexResetAction(data) {
  const available = Math.max(0, Number(data?.resetCredits?.availableCount || 0));
  return { available, canUse: available > 0 && codexRateLimitBlocked(data) };
}

function resetCount(count) {
  return `${count} ${count === 1 ? "reset" : "resets"}`;
}

/**
 * One line on whether Codex can still run. A spent plan limit is not a stop when the
 * account has credits: Codex bills the credit balance instead. `mentionResets`
 * appends the banked reset count; the popover leaves it off because its Reset
 * button shows the count. `limitName` ("5-hour limit") names the full window
 * when one is known.
 */
export function codexUsageNote(data, { mentionResets = true, limitName = "" } = {}) {
  if (!data) return "";
  const blocked = Boolean(data.rateLimitReachedType) || data.ordinaryUsageAllowed === false || data.spendControlReached === true;
  if (!blocked) return "";
  const resets = Number(data.resetCredits?.availableCount || 0);
  const resetNote = mentionResets && resets > 0 ? ` ${resets} free ${resets === 1 ? "reset" : "resets"} available.` : "";
  if (CODEX_REACHED_NOTES[data.rateLimitReachedType]) return `${CODEX_REACHED_NOTES[data.rateLimitReachedType]}${resetNote}`;
  if (data.spendControlReached) return `You hit your workspace spend cap.${resetNote}`;
  if (codexCreditsCoverUsage(data)) return `Plan limit reached. Codex is using your credit balance.${resetNote}`;
  return `${limitName ? `You've hit your ${limitName}.` : "You've hit a Codex rate limit."}${resetNote}`;
}

/**
 * What the popover says after a reset attempt. `usage` is Codex's own re-read
 * after the attempt; a "reset" only counts as cleared when that re-read no
 * longer reports the limit, because a spent reset has been seen to leave it in place.
 */
export function codexResetMessage(outcome, usage) {
  const left = codexResetAction(usage).available;
  if (outcome === "reset" || outcome === "alreadyRedeemed") {
    if (!usage || codexRateLimitBlocked(usage)) {
      return { tone: "danger", text: "OpenAI used a reset but your limit didn't clear. Refresh in a minute, and contact OpenAI if it stays." };
    }
    return { tone: "success", text: left ? `Limit cleared. ${resetCount(left)} left.` : "Limit cleared." };
  }
  if (outcome === "nothingToReset") return { tone: "neutral", text: "Your limit had already reset. No reset was used." };
  if (outcome === "noCredit") return { tone: "danger", text: "No resets left." };
  return { tone: "danger", text: "Codex didn't say whether the reset worked. Refresh to check." };
}

/** Anthropic's page where a Claude plan turns on extra usage and sets its monthly cap. */
export const CLAUDE_EXTRA_USAGE_URL = "https://claude.ai/settings/usage";

function clampPercent(value) {
  if (value == null || !Number.isFinite(Number(value))) return null;
  return Math.min(100, Math.max(0, Math.round(Number(value))));
}

export function usageTone(percent) {
  if (percent == null) return "neutral";
  if (percent >= DANGER_PERCENT) return "danger";
  if (percent >= WARN_PERCENT) return "warn";
  return "neutral";
}

export function resetText(resetsAt, now = Date.now()) {
  if (resetsAt == null || resetsAt === "") return "";
  const date = typeof resetsAt === "number" || /^\d+$/u.test(String(resetsAt)) ? new Date(Number(resetsAt) * 1000) : new Date(resetsAt);
  const ms = date.getTime() - now;
  if (!Number.isFinite(ms)) return "";
  if (ms <= 0) return "Resets now";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `Resets in ${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `Resets in ${hours}h`;
  return `Resets in ${Math.round(hours / 24)}d`;
}

function codexWindow(mins) {
  const minutes = Number(mins || 0);
  if (minutes === 7 * 24 * 60) return { name: "Weekly limit", short: "Weekly" };
  if (minutes && minutes % (24 * 60) === 0) return { name: `${minutes / (24 * 60)}-day limit`, short: `${minutes / (24 * 60)}-day` };
  if (minutes && minutes % 60 === 0) return { name: `${minutes / 60}-hour limit`, short: `${minutes / 60}-hour` };
  if (minutes) return { name: `${minutes}-minute limit`, short: `${minutes}-min` };
  return { name: "Rate limit", short: "Limit" };
}

function claudeWindowShort(window) {
  if (window.id === "five_hour") return "5-hour";
  if (/^(?:model|surface):/u.test(window.id)) return window.id.slice(window.id.indexOf(":") + 1);
  return window.id.startsWith("seven_day") ? "Weekly" : window.label.replace(/ limit$/u, "");
}

function limitRow({ id, name, short, usedPercent, resetsAt, resetLabel, now }) {
  const percent = clampPercent(usedPercent);
  return {
    id,
    name,
    short,
    percent,
    value: percent == null ? "Unknown" : `${percent}% used`,
    note: resetLabel ? `Resets ${resetLabel}` : resetText(resetsAt, now),
    tone: usageTone(percent),
  };
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * Whether a usage row limits the selected model. A model-scoped row such as
 * Claude's "Weekly Fable limit" only counts for models whose id or label names
 * that model; account-wide rows always count. With no model known, every row counts.
 */
export function usageRowAppliesToModel(row, model) {
  if (!model || !String(row?.id || "").startsWith("model:")) return true;
  const scope = row.id.slice("model:".length).trim();
  const text = `${model.value || ""} ${model.label || ""}`.trim();
  if (!scope || !text) return true;
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(scope)}($|[^a-z0-9])`, "iu").test(text);
}

function modelName(model) {
  return String(model?.label || model?.value || "").replace(/\s*\(default\)$/iu, "").trim();
}

/**
 * Turns provider usage into rows a person can read at a glance: each row has a
 * plain name, how much is used, an optional 0-100 bar, and when it resets.
 */
export function usageRows(providerId, data, { now = Date.now() } = {}) {
  if (!data) return [];

  if (providerId === "google-antigravity" || providerId === "grok-build") return data.windows.map((window) => limitRow({ ...window, short: window.name, now }));

  if (providerId === "claude-code") {
    if (!data.rateLimitsAvailable) return [];
    const rows = (data.windows || []).map((window) => limitRow({ ...window, name: window.label, short: claudeWindowShort(window), now }));
    const extra = data.extraUsage;
    if (extra?.usedCredits != null) {
      const percent = extra.monthlyLimit ? clampPercent(extra.usedPercent ?? (extra.usedCredits / extra.monthlyLimit) * 100) : null;
      rows.push({
        id: "extra",
        name: "Extra usage this month",
        short: "Extra",
        percent,
        value: money(extra.usedCredits),
        note: extra.monthlyLimit ? `of ${money(extra.monthlyLimit)} monthly cap` : "No monthly cap",
        tone: usageTone(percent),
      });
    }
    return rows;
  }

  if (providerId === "openai-codex") {
    const rows = [data.primary, data.secondary].filter(Boolean).map((window, index) => {
      const { name, short } = codexWindow(window.windowDurationMins);
      return limitRow({ id: index ? "secondary" : "primary", name, short, usedPercent: window.usedPercent, resetsAt: window.resetsAt, now });
    });
    if (data.rateLimitReachedType) {
      for (const row of rows) if (row.percent >= 100) row.tone = "danger";
    }
    for (const bucket of data.buckets || []) {
      [bucket.primary, bucket.secondary].filter(Boolean).forEach((window, index) => {
        const { name } = codexWindow(window.windowDurationMins);
        rows.push(limitRow({ id: `${bucket.id}:${index ? "secondary" : "primary"}`, name: `${bucket.name} ${name.charAt(0).toLowerCase()}${name.slice(1)}`, short: bucket.name, usedPercent: window.usedPercent, resetsAt: window.resetsAt, now }));
      });
    }
    const spend = data.spendLimit;
    if (spend) {
      const percent = spend.remainingPercent == null ? (spend.limit > 0 ? clampPercent((spend.used / spend.limit) * 100) : null) : clampPercent(100 - spend.remainingPercent);
      rows.push({ id: "spend-limit", name: "Workspace spend cap", short: "Cap", percent, value: `${creditAmount(spend.used)} of ${creditAmount(spend.limit)}`, note: resetText(spend.resetsAt, now), tone: data.spendControlReached ? "danger" : usageTone(percent) });
    }
    const credits = data.credits;
    if (credits?.unlimited) {
      rows.push({ id: "credits", name: "Credits", short: "Credits", percent: null, value: "Unlimited", note: "", tone: "neutral" });
    } else if (credits && (credits.hasCredits || credits.balance > 0)) {
      const empty = !(credits.balance > 0);
      rows.push({ id: "credits", name: "Credit balance", short: "Credits", percent: null, value: credits.balance == null ? "Available" : creditAmount(credits.balance), note: "Spent after plan limits run out", tone: empty && data.rateLimitReachedType ? "danger" : "neutral" });
    }
    return rows;
  }

  if (providerId === "openrouter") {
    const rows = [];
    if (data.limit != null && data.limitRemaining != null) {
      const spent = Math.max(0, data.limit - data.limitRemaining);
      const percent = data.limit > 0 ? clampPercent((spent / data.limit) * 100) : 100;
      const reset = { daily: "Resets daily", weekly: "Resets weekly", monthly: "Resets monthly" }[data.limitReset] || "";
      rows.push({ id: "key-limit", name: "Key spending limit", short: "Key", percent, value: `${money(data.limitRemaining)} left`, note: [`${money(spent)} of ${money(data.limit)} spent`, reset].filter(Boolean).join(" · "), tone: usageTone(percent) });
    }
    if (data.credits?.remaining != null) {
      const percent = data.credits.total > 0 ? clampPercent(((data.credits.used ?? 0) / data.credits.total) * 100) : null;
      rows.push({ id: "credits", name: "Account credits", short: "Credits", percent, value: `${money(data.credits.remaining)} left`, note: `${money(data.credits.used ?? 0)} of ${money(data.credits.total)} used`, tone: data.credits.remaining <= 1 ? "danger" : usageTone(percent) });
    }
    rows.push({ id: "today", name: "Spent today (UTC)", short: "Today", percent: null, value: money(data.usage?.day), note: `${money(data.usage?.month)} this month`, tone: "neutral" });
    return rows;
  }

  if (providerId === "fireworks") {
    const tokens = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(Number(data.totalTokens || 0));
    return [{ id: "day", name: "Last 24 hours", short: "Today", percent: null, value: data.costUsd == null ? `${tokens} tokens` : money(data.costUsd), note: data.costUsd == null ? "" : `${tokens} tokens`, tone: "neutral" }];
  }

  return [];
}

/** "max" becomes "Max": the plan pill beside the provider name in the usage popover. */
export function planLabel(providerId, data) {
  const plan = providerId === "claude-code" ? data?.subscriptionType : providerId === "openai-codex" ? data?.planType : "";
  return plan ? String(plan).charAt(0).toUpperCase() + String(plan).slice(1) : "";
}

/**
 * Picks the one row that matters most for the chip: the fullest limit bar
 * that applies to the selected model, otherwise the first money row. Limits
 * for other models stay listed but neutral, so a spent Fable limit does not
 * turn the gauge red while Opus is selected.
 */
export function summarizeUsage(providerId, data, { now = Date.now(), model = null } = {}) {
  if (!data) return null;

  if (providerId === "claude-code" && !data.rateLimitsAvailable) {
    return { label: "API billing", percent: null, tone: "neutral", title: data.subscriptionType ? `Claude ${data.subscriptionType}` : "Claude", plan: "API", rows: [], note: "Claude Code is billed by API key, so there are no plan limits." };
  }

  const name = modelName(model);
  const rows = usageRows(providerId, data, { now }).map((row) => (usageRowAppliesToModel(row, model)
    ? row
    : { ...row, tone: "neutral", otherModel: true, note: [row.note, name ? `Not used by ${name}` : ""].filter(Boolean).join(". ") }));
  if (!rows.length) return null;
  const applicable = rows.filter((row) => !row.otherModel);
  const barRows = applicable.filter((row) => row.percent != null);
  const headline = barRows.length
    ? barRows.reduce((max, row) => (row.percent > max.percent ? row : max), barRows[0])
    : applicable[0] || rows[0];
  const title = {
    "google-antigravity": "Antigravity quota",
    "grok-build": "Grok Build usage",
    "claude-code": data.subscriptionType ? `Claude ${planLabel(providerId, data)} plan` : "Claude plan",
    "openai-codex": data.planType ? `Codex ${data.planType} plan` : "Codex plan",
    openrouter: "OpenRouter",
    fireworks: "Fireworks",
  }[providerId];
  const fullRow = applicable.find((row) => row.percent != null && row.percent >= 100 && !["extra", "spend-limit", "credits", "key-limit"].includes(row.id));
  const limitName = fullRow ? `${fullRow.name.charAt(0).toLowerCase()}${fullRow.name.slice(1)}` : "";
  const reset = providerId === "openai-codex" ? codexResetAction(data) : null;
  const codexNote = providerId === "openai-codex" ? codexUsageNote(data, { mentionResets: !reset.canUse, limitName }) : "";
  const claudeLimit = providerId === "claude-code" ? fullRow : null;
  const note = codexNote
    || (reset?.available && !codexUsageNote(data) ? `${resetCount(reset.available)} saved for when you hit a limit.` : "")
    || (claudeLimit ? `You've hit your ${limitName}.` : "");
  const tone = codexNote ? (codexCreditsCoverUsage(data) && !CODEX_REACHED_NOTES[data.rateLimitReachedType] ? "warn" : "danger") : (headline.otherModel ? "neutral" : headline.tone);
  const label = headline.percent == null
    ? (headline.id === "today" || headline.id === "day" ? `${headline.value} today` : headline.value)
    : headline.id === "key-limit" || headline.id === "credits" ? headline.value : `${headline.short} ${headline.percent}%`;
  return {
    label,
    percent: headline.percent,
    tone,
    title,
    plan: planLabel(providerId, data),
    rows,
    note,
    noteTone: codexNote ? tone : claudeLimit ? "danger" : "neutral",
    resetCredits: reset?.canUse ? reset.available : 0,
    extraUsageUrl: claudeLimit && !data.extraUsage ? CLAUDE_EXTRA_USAGE_URL : "",
  };
}

/**
 * Loads usage for one provider through Electron IPC, or through the dev server
 * when Outpost runs in a browser tab.
 */
export async function loadProviderUsage(providerId, { outpost = globalThis.window?.outpost, browserClient, now = Date.now() } = {}) {
  if (providerId === "grok-build") return outpost ? outpost.grokUsage() : browserClient.grokUsage();
  if (providerId === "google-antigravity") return outpost ? outpost.antigravityUsage() : browserClient.antigravityUsage();
  if (providerId === "claude-code") return outpost ? outpost.claudeCodeUsage() : browserClient.claudeCodeUsage();
  if (providerId === "openai-codex") return outpost ? outpost.codexUsage() : browserClient.codexUsage();
  if (providerId === "openrouter") return outpost ? outpost.openRouterUsage() : browserClient.openRouterUsage();
  if (providerId === "fireworks") {
    const endTime = new Date(now).toISOString();
    const startTime = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    return outpost ? outpost.fireworksUsage({ startTime, endTime }) : browserClient.fireworksUsage(startTime, endTime);
  }
  return null;
}

/** Spends one banked Codex reset; resolves to `{ outcome, usage }` with Codex's re-read usage. */
export function consumeCodexReset(idempotencyKey, { outpost = globalThis.window?.outpost, browserClient } = {}) {
  return outpost ? outpost.codexConsumeResetCredit({ idempotencyKey }) : browserClient.codexConsumeResetCredit({ idempotencyKey });
}
