const FIREWORKS_API_BASE = "https://api.fireworks.ai/v1";
const MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1000;

function numberValue(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) ? number : 0;
}

function modelLabel(name) {
  return String(name || "Unknown model")
    .split("/")
    .pop()
    .replaceAll("-", " ")
    .replace(/\b\w/gu, (letter) => letter.toUpperCase());
}

function rowModelName(row) {
  return row.modelName || row.model_name || row.group?.model_name || row.group?.modelName || "unknown";
}

export function moneyToUsd(money) {
  if (money == null) return null;
  if (typeof money === "number") return Number.isFinite(money) ? money : null;
  if (typeof money !== "object") return null;
  const units = Number(money.units ?? 0);
  const nanos = Number(money.nanos ?? 0);
  if (!Number.isFinite(units) || !Number.isFinite(nanos)) return null;
  return units + nanos / 1_000_000_000;
}

async function checkedJson(url, apiKey, signal, fetchImpl, options = {}) {
  const response = await fetchImpl(url, {
    method: options.method || "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: options.body,
    signal,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload?.error?.message || payload?.error || `Fireworks usage request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

function aggregateRows(rows) {
  const models = new Map();
  let promptTokens = 0;
  let completionTokens = 0;
  let cachedPromptTokens = 0;
  let costNanoUsd = 0;
  let hasCostData = false;

  for (const row of rows) {
    const modelName = rowModelName(row);
    const prompt = numberValue(row.promptTokens ?? row.prompt_tokens);
    const completion = numberValue(row.completionTokens ?? row.completion_tokens);
    const cached = numberValue(row.cachedPromptTokens ?? row.cached_prompt_tokens);
    const rawCost = row.costNanoUsd ?? row.cost_nano_usd;
    const cost = numberValue(rawCost);
    const rowHasCost = rawCost != null && Number(rawCost) !== 0;
    const current = models.get(modelName) || { model: modelName, label: modelLabel(modelName), promptTokens: 0, completionTokens: 0, costNanoUsd: 0, hasCostData: false };
    current.promptTokens += prompt;
    current.completionTokens += completion;
    current.costNanoUsd += cost;
    current.hasCostData ||= rowHasCost;
    models.set(modelName, current);
    promptTokens += prompt;
    completionTokens += completion;
    cachedPromptTokens += cached;
    costNanoUsd += cost;
    hasCostData ||= rowHasCost;
  }

  return {
    promptTokens,
    completionTokens,
    cachedPromptTokens,
    totalTokens: promptTokens + completionTokens,
    costUsd: hasCostData ? costNanoUsd / 1_000_000_000 : null,
    models: [...models.values()]
      .map(({ costNanoUsd: modelCost, hasCostData: modelHasCostData, ...model }) => ({ ...model, totalTokens: model.promptTokens + model.completionTokens, costUsd: modelHasCostData ? modelCost / 1_000_000_000 : null }))
      .sort((a, b) => b.totalTokens - a.totalTokens || a.label.localeCompare(b.label)),
  };
}

function modelCostKey(name) {
  return String(name || "").split("/").pop();
}

export function mergeRatedCosts(usage, { totalUsd = null, models = [] } = {}) {
  const byName = new Map();
  for (const row of models) {
    const name = row.model || row.dimensions?.model || "";
    const usd = moneyToUsd(row.subtotal ?? row.costUsd ?? row.totalCost);
    if (!name || usd == null) continue;
    const key = modelCostKey(name);
    byName.set(name, (byName.get(name) || 0) + usd);
    if (key && key !== name) byName.set(key, (byName.get(key) || 0) + usd);
  }

  return {
    ...usage,
    costUsd: totalUsd ?? usage.costUsd,
    models: usage.models.map((model) => {
      const usd = byName.get(model.model) ?? byName.get(modelCostKey(model.model));
      return { ...model, costUsd: usd ?? model.costUsd };
    }),
  };
}

function sumLineItems(items) {
  let total = 0;
  let hasCost = false;
  for (const item of items) {
    const usd = moneyToUsd(item.totalCost || item.total_cost);
    if (usd == null) continue;
    total += usd;
    hasCost = true;
  }
  return hasCost ? total : null;
}

async function loadAccountCosts(accountName, start, end, apiKey, signal, fetchImpl) {
  const params = new URLSearchParams({
    startTime: start.toISOString(),
    endTime: end.toISOString(),
  });
  const summary = await checkedJson(`${FIREWORKS_API_BASE}/${accountName}/billing/summary?${params}`, apiKey, signal, fetchImpl).catch(() => null);

  let query = null;
  for (const scope of ["ACCOUNT", "SELF"]) {
    try {
      query = await checkedJson(`${FIREWORKS_API_BASE}/${accountName}/usageCosts:query`, apiKey, signal, fetchImpl, {
        method: "POST",
        body: JSON.stringify({
          startTime: start.toISOString(),
          endTime: end.toISOString(),
          scope,
          groupBy: ["MODEL"],
        }),
      });
      break;
    } catch (error) {
      if (error.status === 403 || error.status === 401) continue;
      break;
    }
  }

  return {
    totalUsd: moneyToUsd(query?.subtotal) ?? sumLineItems(summary?.lineItems || summary?.line_items || []),
    models: query?.rows || [],
  };
}

export async function loadFireworksUsage({ apiKey, startTime, endTime, signal, fetchImpl = fetch }) {
  if (!apiKey?.trim()) throw new Error("Connect Fireworks before loading usage.");
  const start = new Date(startTime);
  const end = new Date(endTime);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start >= end) throw new Error("Choose a valid usage period.");
  if (end - start > MAX_RANGE_MS) throw new Error("Fireworks usage periods cannot exceed 31 days.");

  const accountPayload = await checkedJson(`${FIREWORKS_API_BASE}/accounts?pageSize=200&readMask=name`, apiKey.trim(), signal, fetchImpl);
  const accountNames = (accountPayload.accounts || []).map((account) => account.name).filter(Boolean);
  if (!accountNames.length) throw new Error("Fireworks did not return an account for this API key.");

  const results = await Promise.allSettled(accountNames.map(async (name) => {
    const params = new URLSearchParams({
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      usageType: "SERVERLESS",
      timezone: "UTC",
    });
    const payload = await checkedJson(`${FIREWORKS_API_BASE}/${name}/billingUsage?${params}`, apiKey.trim(), signal, fetchImpl);
    const costs = await loadAccountCosts(name, start, end, apiKey.trim(), signal, fetchImpl);
    return {
      rows: payload.serverlessCosts || payload.serverless_costs || [],
      costs,
    };
  }));
  const successes = results.filter((result) => result.status === "fulfilled").map((result) => result.value);
  const failures = results.filter((result) => result.status === "rejected");
  if (!successes.length) throw failures[0].reason;

  const usage = aggregateRows(successes.flatMap((result) => result.rows));
  const rated = successes.reduce((current, result) => ({
    totalUsd: result.costs.totalUsd == null ? current.totalUsd : (current.totalUsd || 0) + result.costs.totalUsd,
    models: [...current.models, ...result.costs.models],
  }), { totalUsd: null, models: [] });

  return {
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    accountCount: successes.length,
    ...mergeRatedCosts(usage, rated),
  };
}

export { aggregateRows };
