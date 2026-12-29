import assert from "node:assert/strict";
import test from "node:test";
import { appendSpeedFallbackNotice, isSpeedUnavailableError, modelSpeedAvailability, withModelSpeedOption } from "../src/modelSpeed.js";
import { piModelOption } from "../electron/ai/pi-providers.mjs";
import { updateRunThread } from "../src/runThreads.js";
import { readFileSync } from "node:fs";

const codex = { provider: "openai-codex", api: "openai-codex-responses", id: "gpt-6.1-sol" };

test("documented native OpenAI models expose Fast without freezing the model catalog", () => {
  for (const id of ["gpt-6.1-sol", "gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-sol", "gpt-5.5"]) {
    assert.deepEqual(modelSpeedAvailability({ ...codex, id }), { status: "supported", tier: "priority", detail: "" });
    assert.equal(piModelOption({ ...codex, id }).supportsFast, true);
  }
  assert.equal(modelSpeedAvailability({ ...codex, id: "gpt-99-sol" }).status, "unknown");
  assert.equal(modelSpeedAvailability({ ...codex, id: "gpt-5.3-codex-spark" }).status, "unknown", "a fast model name is not Fast mode");
  assert.equal(modelSpeedAvailability({ provider: "openai", api: "openai-responses", id: codex.id }).status, "supported");
});

test("explicit live service tiers override documented fallbacks", () => {
  assert.equal(modelSpeedAvailability({ ...codex, service_tiers: [] }).status, "unsupported");
  assert.equal(modelSpeedAvailability({ ...codex, supportsFast: false }).status, "unsupported");
  assert.equal(modelSpeedAvailability({ ...codex, service_tiers: [{ id: "ultrafast" }] }).status, "unsupported");
  assert.equal(modelSpeedAvailability({ ...codex, id: "new-model", service_tiers: [{ id: "priority", name: "Fast" }] }).status, "supported");
  assert.equal(modelSpeedAvailability({ ...codex, additional_speed_tiers: ["fast"] }).tier, "priority");
  assert.equal(modelSpeedAvailability({ ...codex, serviceTiers: ["default", "fast"] }).status, "supported");
});

test("other providers and incompatible transports never borrow OpenAI Fast support", () => {
  for (const provider of ["openrouter", "fireworks", "claude-code", "anthropic"]) {
    assert.equal(modelSpeedAvailability({ ...codex, provider, service_tiers: ["fast"] }).status, "unsupported");
  }
  assert.equal(modelSpeedAvailability({ ...codex, api: "openai-completions" }).status, "unsupported");
});

test("retained picker entries and live Pi entries use the same capability resolution", () => {
  const retained = withModelSpeedOption({ value: codex.id, label: "GPT-6.1 Sol" }, codex.provider);
  const live = piModelOption(codex);
  assert.deepEqual(retained.speedAvailability, live.speedAvailability);
  assert.equal(retained.supportsFast, true);
  const explicit = { status: "unknown", detail: "Check availability" };
  assert.deepEqual(withModelSpeedOption({ value: codex.id, speedAvailability: explicit }, codex.provider).speedAvailability, explicit);
});

test("speed rejection detection does not turn rate limits or general network errors into a speed downgrade", () => {
  for (const message of ["Unsupported service_tier: priority", "Fast isn't available for this model", "Priority processing is not available", "service tier access denied"]) {
    assert.equal(isSpeedUnavailableError(message), true, message);
  }
  for (const message of ["Rate limit reached", "Network error", "No credits remaining", "Invalid model ID"]) assert.equal(isSpeedUnavailableError(message), false);
});

test("a provider downgrade gets one notice above its own reply without changing the preferred model, effort, or speed", () => {
  const bot = { model: codex.id, reasoningEffort: "high", speedMode: "fast", messages: [{ id: "u", author: "user" }, { id: "reply", author: "bot", runId: "run-1" }] };
  const event = { type: "run.speed_fallback", runId: "run-1" };
  const next = appendSpeedFallbackNotice(bot, event);
  assert.equal(next.messages[1].author, "speed-fallback");
  assert.equal(next.messages[2].id, "reply");
  assert.equal(next.speedMode, "fast");
  assert.equal(next.reasoningEffort, "high");
  assert.equal(next.model, codex.id);
  assert.equal(appendSpeedFallbackNotice(next, event), next);
});

test("a speed notice stays on its originating thread after switching chats", () => {
  const live = { id: "b", threadId: "live", speedMode: "standard", messages: [{ id: "live-reply", author: "bot" }], previousChats: [{ id: "parked", threadId: "old", runId: "run-old", speedMode: "fast", messages: [{ id: "old-reply", runId: "run-old", author: "bot" }] }] };
  const next = updateRunThread(live, "run-old", (thread) => appendSpeedFallbackNotice(thread, { runId: "run-old" }));
  assert.equal(next.messages, live.messages);
  assert.equal(next.speedMode, "standard");
  assert.equal(next.previousChats[0].speedMode, "fast");
  assert.equal(next.previousChats[0].messages[0].author, "speed-fallback");
});

test("live App wires speed metadata, run-scoped downgrade notices, and an explicit same-thread Standard retry", () => {
  const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /withModelSpeedOption\(model, group\.id\)/);
  assert.match(app, /updateBotForRun\([^\n]*appendSpeedFallbackNotice/);
  assert.match(app, /recovery === "speed-unavailable"[\s\S]*?onClick=\{\(\) => retryWithStandardSpeed\(message\)\}>Retry with Standard/);
  assert.match(app, /conversationForStartedRun\(latest, null, origin\), speedMode: "standard"/);
  assert.match(app, /speedMode: requestBot\.speedMode \|\| preferences\.speedMode/);
});
