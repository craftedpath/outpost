import assert from "node:assert/strict";
import test from "node:test";
import { FEATURED_PROVIDER_IDS, hasConnectedAiProvider, maskedApiKey, migrateProviderId, piModelOption, providerDefinition, providerReadyToRun, retiredOpenAiSignIn } from "../electron/ai/provider-registry.mjs";

test("saved provider keys expose only a conventional masked hint", () => {
  assert.equal(maskedApiKey("fireworks", "fw_live_abcdefghijklmnopqrstuvwxyz1234"), "fw_••••••••1234");
  assert.equal(maskedApiKey("openrouter", "sk-or-v1-abcdefghijklmnopqrstuvwxyz9876"), "sk-or-••••••••9876");
  assert.equal(maskedApiKey("anthropic", "sk-ant-abcdefghijklmnopqrstuvwxyz1234"), "sk-ant-••••••••1234");
  assert.equal(maskedApiKey("meta", "LLM|abcdefghijklmnopqrstuvwxyz1234"), "LLM|••••••••1234");
  assert.equal(maskedApiKey("fireworks", ""), null);
});

test("a connected non-default provider is ready to run", () => {
  const status = {
    providerId: "openai-codex",
    configured: false,
    savedProviderIds: ["meta", "fireworks"],
  };
  assert.equal(hasConnectedAiProvider(status), true);
  assert.equal(providerReadyToRun(status, "meta"), true);
  assert.equal(providerReadyToRun(status, "fireworks"), true);
  assert.equal(providerReadyToRun(status, "openai-codex"), false);
  assert.equal(providerReadyToRun({ providerId: "openai-codex", configured: false, savedProviderIds: [] }, "meta"), false);
});

test("featured providers are Pi runtimes, not Cursor or Antigravity", () => {
  assert.deepEqual(FEATURED_PROVIDER_IDS, ["openai-codex", "anthropic", "openai", "google", "meta", "fireworks", "openrouter"]);
  assert.equal(migrateProviderId("codex"), "openai-codex");
  assert.equal(migrateProviderId("cursor"), "openai-codex");
  assert.equal(migrateProviderId("antigravity"), "google");
  assert.equal(migrateProviderId("meta-ai"), "meta");
  assert.equal(providerDefinition("codex").value, "openai-codex");
  assert.equal(providerDefinition("google").requiresApiKey, true);
  assert.equal(providerDefinition("meta").baseUrl, "https://api.meta.ai/v1");
  assert.equal(providerDefinition("openai-codex").requiresConnection, true);
});

test("a Sign in with ChatGPT token saved under openai moves runs back to the legacy Codex sign-in", () => {
  const oauth = { type: "oauth", access: "token", refresh: "refresh", expires: 1 };
  assert.deepEqual(retiredOpenAiSignIn({ credential: oauth, providerId: "openai" }), { providerId: "openai-codex" });
  assert.deepEqual(retiredOpenAiSignIn({ credential: oauth, hasApiKey: true, providerId: "openai" }), { providerId: "openai" }, "an OpenAI API key keeps runs on openai");
  assert.deepEqual(retiredOpenAiSignIn({ credential: oauth, providerId: "anthropic" }), { providerId: "anthropic" });
  assert.equal(retiredOpenAiSignIn({ credential: { type: "api_key", key: "sk-test" }, providerId: "openai" }), null);
  assert.equal(retiredOpenAiSignIn({ credential: null, providerId: "openai" }), null);
});

test("Pi model options tag vision from input modalities", () => {
  assert.deepEqual(piModelOption({
    id: "claude-sonnet",
    name: "Claude Sonnet",
    input: ["text", "image"],
    contextWindow: 200000,
  }), {
    value: "claude-sonnet",
    label: "Claude Sonnet",
    description: "Vision + tools · 200K context",
    supportsImageInput: true,
    supportsFast: false,
    speedAvailability: { status: "unsupported", detail: "Fast isn't available for this provider connection in Outpost." },
  });
  assert.equal(piModelOption({ id: "text-only", name: "Text", input: ["text"] }).description, "Tools");
});
