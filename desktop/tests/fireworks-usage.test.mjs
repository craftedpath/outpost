import assert from "node:assert/strict";
import test from "node:test";
import { aggregateRows, loadFireworksUsage, mergeRatedCosts, moneyToUsd } from "../electron/ai/fireworks-usage.mjs";

test("Fireworks usage aggregates input, output, cached tokens, cost, and models", () => {
  const result = aggregateRows([
    { modelName: "accounts/fireworks/models/deepseek-v3", promptTokens: "1000", completionTokens: "250", cachedPromptTokens: "400", costNanoUsd: "12500000" },
    { modelName: "accounts/fireworks/models/deepseek-v3", promptTokens: 300, completionTokens: 50, cachedPromptTokens: 100, costNanoUsd: 2500000 },
    { model_name: "accounts/fireworks/models/kimi-k2", prompt_tokens: 200, completion_tokens: 100, cost_nano_usd: 5000000 },
  ]);

  assert.equal(result.promptTokens, 1500);
  assert.equal(result.completionTokens, 400);
  assert.equal(result.cachedPromptTokens, 500);
  assert.equal(result.totalTokens, 1900);
  assert.equal(result.costUsd, 0.02);
  assert.deepEqual(result.models.map((model) => model.label), ["Deepseek V3", "Kimi K2"]);
  assert.equal(result.models[0].costUsd, 0.015);
});

test("Fireworks usage does not present an omitted or zero costNanoUsd as billed cost", () => {
  const omitted = aggregateRows([{ modelName: "accounts/fireworks/models/kimi-k2", promptTokens: 10, completionTokens: 2 }]);
  assert.equal(omitted.costUsd, null);
  assert.equal(omitted.models[0].costUsd, null);

  const zeroed = aggregateRows([{ group: { model_name: "accounts/fireworks/models/kimi-k2" }, promptTokens: 10, completionTokens: 2, costNanoUsd: 0 }]);
  assert.equal(zeroed.costUsd, null);
  assert.equal(zeroed.models[0].label, "Kimi K2");
});

test("Fireworks usage converts billing Money values and merges rated model costs", () => {
  assert.equal(moneyToUsd({ units: "1", nanos: 750000000 }), 1.75);
  const merged = mergeRatedCosts(
    aggregateRows([{ group: { model_name: "accounts/fireworks/models/kimi-k2" }, promptTokens: 10, completionTokens: 2 }]),
    {
      totalUsd: 1.75,
      models: [{ dimensions: { model: "accounts/fireworks/models/kimi-k2" }, subtotal: { units: "1", nanos: 750000000 } }],
    },
  );
  assert.equal(merged.costUsd, 1.75);
  assert.equal(merged.models[0].costUsd, 1.75);
});

test("Fireworks usage resolves the API key account and requests serverless billing data", async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    if (url.includes("/v1/accounts?")) return new Response(JSON.stringify({ accounts: [{ name: "accounts/acme" }] }), { status: 200 });
    if (url.includes("/billing/summary")) return new Response(JSON.stringify({ lineItems: [{ totalCost: { units: "0", nanos: 2500000 } }] }), { status: 200 });
    if (url.includes("/usageCosts:query")) return new Response(JSON.stringify({
      subtotal: { units: "0", nanos: 2500000 },
      rows: [{ dimensions: { model: "accounts/fireworks/models/kimi-k2" }, subtotal: { units: "0", nanos: 2500000 } }],
    }), { status: 200 });
    return new Response(JSON.stringify({ serverlessCosts: [{ group: { model_name: "accounts/fireworks/models/kimi-k2" }, promptTokens: "42", completionTokens: "8" }] }), { status: 200 });
  };

  const result = await loadFireworksUsage({
    apiKey: "fw-test",
    startTime: "2026-08-01T00:00:00.000Z",
    endTime: "2026-08-08T00:00:00.000Z",
    fetchImpl,
  });

  assert.equal(result.totalTokens, 50);
  assert.equal(result.costUsd, 0.0025);
  assert.equal(result.models[0].costUsd, 0.0025);
  assert.equal(requests[0].options.headers.Authorization, "Bearer fw-test");
  assert.equal(new URL(requests.find((request) => request.url.includes("/billingUsage")).url).pathname, "/v1/accounts/acme/billingUsage");
  assert.equal(requests.some((request) => request.url.includes("/billing/summary")), true);
  assert.equal(requests.some((request) => request.url.includes("/usageCosts:query")), true);
});

test("Fireworks usage rejects periods longer than the supported billing window", async () => {
  await assert.rejects(() => loadFireworksUsage({
    apiKey: "fw-test",
    startTime: "2026-06-01T00:00:00.000Z",
    endTime: "2026-08-01T00:00:00.000Z",
    fetchImpl: async () => new Response("{}", { status: 200 }),
  }), /cannot exceed 31 days/);
});
