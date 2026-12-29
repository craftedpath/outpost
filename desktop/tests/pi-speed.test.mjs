import assert from "node:assert/strict";
import test from "node:test";
import { zstdDecompressSync } from "node:zlib";
import { streamSimple as streamOpenAI } from "@earendil-works/pi-ai/api/openai-responses";
import { streamSimple as streamCodex } from "@earendil-works/pi-ai/api/openai-codex-responses";
import { piSpeedTier, withPiSpeedMode } from "../electron/ai/pi-speed.mjs";

const model = { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", provider: "openai", api: "openai-responses", baseUrl: "https://api.openai.com/v1", reasoning: true, input: ["text"], contextWindow: 500000, maxTokens: 128000, cost: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 } };
const codex = { ...model, provider: "openai-codex", api: "openai-codex-responses", baseUrl: "https://chatgpt.com/backend-api" };

test("speed maps to a verified Fast tier or Standard and refuses unverified Fast", () => {
  assert.equal(piSpeedTier(model, "fast"), "priority");
  assert.equal(piSpeedTier(model, "standard"), "default");
  assert.equal(piSpeedTier({ provider: "anthropic" }, "standard"), null);
  assert.throws(() => piSpeedTier({ ...model, id: "unknown-model" }, "fast"), /Choose Standard/);
  assert.equal(piSpeedTier(model, undefined), null);
});

test("run wrappers isolate simultaneous speeds, preserve hooks and reasoning, and bind runtime methods", async () => {
  const seen = [];
  const runtime = {
    marker: "original",
    getModel() { assert.equal(this, runtime); return model; },
    async streamSimple(requestModel, context, options) {
      assert.equal(this, runtime);
      const payload = await options.onPayload?.({ model: requestModel.id, reasoning: { effort: options.reasoning }, input: context.messages }, requestModel);
      seen.push(payload);
      return payload;
    },
  };
  const fast = withPiSpeedMode(runtime, "fast");
  const standard = withPiSpeedMode(runtime, "standard");
  const original = runtime.streamSimple;
  assert.equal(fast.getModel(), model);
  assert.equal(withPiSpeedMode(runtime, undefined), runtime);
  const options = { reasoning: "high", sessionId: "same-cache-key", onPayload: (payload) => ({ ...payload, prompt_cache_key: "same-cache-key", custom: true }) };
  await Promise.all([fast.streamSimple(model, { messages: [] }, options), standard.streamSimple(model, { messages: [] }, options)]);
  assert.deepEqual(seen.map((request) => request.service_tier), ["priority", "default"]);
  assert.ok(seen.every((request) => request.reasoning.effort === "high" && request.prompt_cache_key === "same-cache-key" && request.custom));
  await fast.streamSimple(model, { messages: [{ role: "tool" }] }, options);
  assert.equal(seen[2].service_tier, "priority", "tool rounds retain the run's chosen speed");
  assert.equal(runtime.streamSimple, original);
});

test("Codex Standard removes any previous tier instead of inheriting Fast", async () => {
  const runtime = { streamSimple: (_model, _context, options) => options.onPayload({ service_tier: "priority" }, codex) };
  const payload = await withPiSpeedMode(runtime, "standard").streamSimple(codex, {}, {});
  assert.equal("service_tier" in payload, false);
});

test("provider-confirmed downgrade is reported once, preserves observers, and never resends", async () => {
  const events = [];
  let observed = 0;
  let requests = 0;
  const runtime = { async streamSimple(_model, _context, options) {
    requests += 1;
    await options.onProviderStreamEvent({ type: "response.completed", response: { service_tier: "default" } }, model);
  } };
  const fast = withPiSpeedMode(runtime, "fast", { onEvent: (event) => events.push(event) });
  await fast.streamSimple(model, {}, { onProviderStreamEvent: () => { observed += 1; } });
  await fast.streamSimple(model, {}, { onProviderStreamEvent: () => { observed += 1; } });
  assert.equal(requests, 2);
  assert.equal(observed, 2);
  assert.equal(events.length, 1);
  assert.equal(events[0].actual, "standard");
});

for (const [name, requestModel, stream, apiKey] of [
  ["OpenAI", model, streamOpenAI, "test-not-a-real-key"],
  ["Codex", codex, streamCodex, `test.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "test-account" } })).toString("base64url")}.test`],
]) test(`${name}'s installed Pi adapter receives Fast on its final payload without a paid request`, async () => {
  let payload;
  let fetches = 0;
  const runtime = { streamSimple: (m, context, options) => stream(m, context, { ...options, apiKey, transport: "sse", fetch: async () => { fetches += 1; throw new Error("Network forbidden in this test"); } }) };
  const result = await withPiSpeedMode(runtime, "fast").streamSimple(requestModel, { messages: [{ role: "user", content: [{ type: "text", text: "Hi" }], timestamp: Date.now() }] }, {
    reasoning: "high",
    sessionId: "speed-test",
    onPayload(body) { payload = body; throw new Error("Captured before network"); },
  }).result();
  assert.equal(result.stopReason, "error");
  // The preserved caller hook runs first; assert the final payload separately below.
  assert.equal(payload.reasoning.effort, "high");
  assert.equal(fetches, 0);
  let sent;
  let servedTier = "priority";
  const capturingRuntime = { streamSimple: (m, context, options) => stream(m, context, { ...options, apiKey, transport: "sse", maxRetries: 0, fetch: async (_url, init) => {
    sent = JSON.parse(init.headers.get("content-encoding") === "zstd" ? zstdDecompressSync(init.body).toString("utf8") : init.body);
    return new Response(`data: ${JSON.stringify({ type: "response.completed", response: { id: "r", status: "completed", output: [], service_tier: servedTier, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } })}\n\n`, { headers: { "Content-Type": "text/event-stream" } });
  } }) };
  const events = [];
  const fast = withPiSpeedMode(capturingRuntime, "fast", { onEvent: (event) => events.push(event) });
  const context = { messages: [{ role: "user", content: [{ type: "text", text: "Hi" }], timestamp: Date.now() }] };
  const options = { reasoning: "high", sessionId: "speed-test" };
  await fast.streamSimple(requestModel, context, options).result();
  assert.equal(sent.service_tier, "priority");
  assert.equal(sent.reasoning.effort, "high");
  assert.equal(sent.model, model.id);
  assert.deepEqual(events, []);
  servedTier = "default";
  await fast.streamSimple(requestModel, context, options).result();
  assert.equal(events.length, 1, "the real adapter preserves the provider's downgrade observation");
  assert.equal(events[0].actual, "standard");
  await withPiSpeedMode(capturingRuntime, "standard").streamSimple(requestModel, context, options).result();
  assert.equal(sent.service_tier, name === "Codex" ? undefined : "default");
});
