const OPENROUTER_API_BASE = "https://openrouter.ai/api/v1";

function optionalNumber(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

async function checkedJson(url, apiKey, signal, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload?.error?.message || `OpenRouter usage request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return payload?.data || {};
}

/**
 * Shapes OpenRouter `/key` spend for the saved key, plus account credits when
 * `/credits` answers. Amounts are OpenRouter credits, which are US dollars.
 */
export function normalizeOpenRouterUsage(key = {}, credits = null) {
  const totalCredits = optionalNumber(credits?.total_credits);
  const totalUsage = optionalNumber(credits?.total_usage);
  return {
    source: "openrouter",
    label: key.label || "",
    isFreeTier: Boolean(key.is_free_tier),
    usage: {
      day: optionalNumber(key.usage_daily),
      week: optionalNumber(key.usage_weekly),
      month: optionalNumber(key.usage_monthly),
      total: optionalNumber(key.usage),
    },
    byokUsage: {
      day: optionalNumber(key.byok_usage_daily),
      week: optionalNumber(key.byok_usage_weekly),
      month: optionalNumber(key.byok_usage_monthly),
      total: optionalNumber(key.byok_usage),
    },
    limit: optionalNumber(key.limit),
    limitRemaining: optionalNumber(key.limit_remaining),
    limitReset: key.limit_reset || null,
    credits: totalCredits == null
      ? null
      : { total: totalCredits, used: totalUsage, remaining: totalUsage == null ? null : totalCredits - totalUsage },
  };
}

export async function loadOpenRouterUsage({ apiKey, signal, fetchImpl = fetch }) {
  const key = String(apiKey || "").trim();
  if (!key) throw new Error("Connect OpenRouter before loading usage.");
  const [keyInfo, credits] = await Promise.all([
    checkedJson(`${OPENROUTER_API_BASE}/key`, key, signal, fetchImpl),
    checkedJson(`${OPENROUTER_API_BASE}/credits`, key, signal, fetchImpl).catch(() => null),
  ]);
  return normalizeOpenRouterUsage(keyInfo, credits);
}
