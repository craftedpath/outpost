import assert from "node:assert/strict";
import test from "node:test";
import { loadOpenRouterUsage, normalizeOpenRouterUsage } from "../electron/ai/openrouter-usage.mjs";

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

test("OpenRouter usage reads key spend and account credits with the saved key", async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, authorization: options.headers.Authorization });
    if (url.endsWith("/key")) {
      return jsonResponse(200, { data: { label: "sk-or-v1-abc...1234", usage: 42.5, usage_daily: 1.25, usage_weekly: 8, usage_monthly: 20, byok_usage: 0, limit: 50, limit_remaining: 7.5, limit_reset: "monthly", is_free_tier: false } });
    }
    return jsonResponse(200, { data: { total_credits: 100, total_usage: 60.25 } });
  };

  const usage = await loadOpenRouterUsage({ apiKey: " sk-or-test ", fetchImpl });

  assert.deepEqual(requests.map((request) => request.url), ["https://openrouter.ai/api/v1/key", "https://openrouter.ai/api/v1/credits"]);
  assert.ok(requests.every((request) => request.authorization === "Bearer sk-or-test"));
  assert.deepEqual(usage.usage, { day: 1.25, week: 8, month: 20, total: 42.5 });
  assert.equal(usage.limit, 50);
  assert.equal(usage.limitRemaining, 7.5);
  assert.equal(usage.limitReset, "monthly");
  assert.deepEqual(usage.credits, { total: 100, used: 60.25, remaining: 39.75 });
});

test("OpenRouter usage still loads key spend when credits need a management key", async () => {
  const fetchImpl = async (url) => (url.endsWith("/key")
    ? jsonResponse(200, { data: { usage: 3, usage_daily: 0, usage_weekly: 1, usage_monthly: 3, limit: null, limit_remaining: null, is_free_tier: true } })
    : jsonResponse(403, { error: { message: "Management key required" } }));

  const usage = await loadOpenRouterUsage({ apiKey: "sk-or-test", fetchImpl });

  assert.equal(usage.credits, null);
  assert.equal(usage.limit, null);
  assert.equal(usage.isFreeTier, true);
  assert.equal(usage.usage.month, 3);
});

test("OpenRouter usage reports key errors and requires a saved key", async () => {
  await assert.rejects(loadOpenRouterUsage({ apiKey: "", fetchImpl: async () => jsonResponse(200, {}) }), /Connect OpenRouter/);
  await assert.rejects(
    loadOpenRouterUsage({ apiKey: "bad", fetchImpl: async () => jsonResponse(401, { error: { message: "User not found." } }) }),
    /User not found/,
  );
});

test("OpenRouter usage normalizes missing values to null", () => {
  const usage = normalizeOpenRouterUsage({});
  assert.deepEqual(usage.usage, { day: null, week: null, month: null, total: null });
  assert.equal(usage.credits, null);
});
