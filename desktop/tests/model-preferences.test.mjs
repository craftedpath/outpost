import assert from "node:assert/strict";
import test from "node:test";
import {
  enabledCatalog,
  modelNeedsComputerHandoff,
  nextDisabledModels,
  PROVIDER_CATALOG_TTL_MS,
  providerCatalogNeedsRefresh,
  resolveHandoffModel,
  visionCatalog,
} from "../electron/ai/model-preferences.mjs";

const catalog = [
  { value: "vision-a", label: "Vision A", supportsImageInput: true },
  { value: "text-a", label: "Text A", supportsImageInput: false },
  { value: "vision-b", label: "Vision B", supportsImageInput: true },
];

test("enabled catalog hides disabled Fireworks models", () => {
  assert.deepEqual(enabledCatalog(catalog, ["text-a"]).map((model) => model.value), ["vision-a", "vision-b"]);
});

test("vision catalog keeps only image-capable models", () => {
  assert.deepEqual(visionCatalog(catalog).map((model) => model.value), ["vision-a", "vision-b"]);
});

test("handoff model falls back to the first enabled vision model", () => {
  assert.equal(resolveHandoffModel(visionCatalog(enabledCatalog(catalog, ["vision-a"])), "vision-a"), "vision-b");
});

test("disabling a model cannot empty the enabled list in the helper", () => {
  const disabled = nextDisabledModels([], "text-a", false);
  assert.deepEqual(enabledCatalog(catalog, disabled).map((model) => model.value), ["vision-a", "vision-b"]);
});

test("text models need a computer handoff", () => {
  assert.equal(modelNeedsComputerHandoff(catalog[1]), true);
  assert.equal(modelNeedsComputerHandoff(catalog[0]), false);
});

test("Fireworks catalogs without vision tags need a refresh", () => {
  assert.equal(providerCatalogNeedsRefresh("fireworks", [{ value: "accounts/fireworks/models/kimi-k2p6", label: "Kimi K2.6" }], ["accounts/fireworks/models/kimi-k2p6"], Date.now()), true);
  assert.equal(providerCatalogNeedsRefresh("fireworks", catalog, [], Date.now()), false);
});

test("Fireworks catalogs refresh after the live window or when forced", () => {
  const now = Date.now();
  assert.equal(providerCatalogNeedsRefresh("fireworks", catalog, [], now - PROVIDER_CATALOG_TTL_MS - 1, now), true);
  assert.equal(providerCatalogNeedsRefresh("fireworks", catalog, [], now, now, { force: true }), true);
  assert.equal(providerCatalogNeedsRefresh("fireworks", catalog, [], now, now), false);
});

test("OpenRouter catalogs from the old vision slice need a refresh", () => {
  const truncated = Array.from({ length: 60 }, (_, index) => ({
    value: `provider/model-${index}`,
    label: `Model ${index}`,
    description: "Vision + tool calling · compatibility preview",
    supportsImageInput: true,
  }));
  assert.equal(providerCatalogNeedsRefresh("openrouter", truncated, [], Date.now()), true);
  assert.equal(providerCatalogNeedsRefresh("openrouter", [
    { value: "provider/gpt", label: "GPT", description: "Tools · Compatibility preview", supportsImageInput: false },
  ], [], Date.now()), false);
});

test("Codex is eligible for catalog refresh instead of being permanently skipped", () => {
  assert.equal(providerCatalogNeedsRefresh("codex", [], [], null), true);
  assert.equal(providerCatalogNeedsRefresh("codex", catalog, [], Date.now(), Date.now(), { force: true }), true);
});

test("model versions read numbers, not sizes or snapshot dates", async () => {
  const { modelVersion } = await import("../electron/ai/model-preferences.mjs");
  assert.deepEqual(modelVersion("gpt-6.1-sol"), [6, 1]);
  assert.deepEqual(modelVersion("claude-opus-5-5"), [5, 5]);
  assert.deepEqual(modelVersion("claude-haiku-4-5-20251001"), [4, 5]);
  assert.deepEqual(modelVersion("gemma-4-31b-it"), [4]);
  assert.deepEqual(modelVersion("o4-mini"), [4]);
  assert.deepEqual(modelVersion("openai/gpt-6-astra"), [6]);
  assert.deepEqual(modelVersion("gemini-flash-latest"), []);
});

test("catalogs rank newest first so the default is the latest real model", async () => {
  const { rankModelsNewestFirst } = await import("../electron/ai/model-preferences.mjs");
  const ids = (models) => rankModelsNewestFirst(models.map((id) => (typeof id === "string" ? { id, cost: { input: 1 } } : id))).map((model) => model.id);

  // ChatGPT / Codex as pi.dev lists it: alphabetical, so the oldest came first.
  const codex = ids(["gpt-5.3-codex-spark", "gpt-5.5", "gpt-5.6-luna", "gpt-5.6-sol", "gpt-6-astra", "gpt-6-sol", "gpt-6.1-sol"]);
  assert.equal(codex[0], "gpt-6.1-sol");
  assert.equal(codex.at(-1), "gpt-5.3-codex-spark");

  assert.equal(ids(["gpt-4", "gpt-4.1", "gpt-6.1-sol", "gpt-realtime-2.1", "o4-mini"])[0], "gpt-6.1-sol");
  assert.equal(ids(["gpt-4", "gpt-realtime-2.1"]).at(-1), "gpt-realtime-2.1", "special-purpose models go last");
  assert.equal(ids(["claude-fable-5", "claude-opus-5-5", "claude-haiku-4-5", "claude-opus-4-5-20251101"])[0], "claude-opus-5-5");
  assert.equal(ids(["claude-opus-4-5-20251101", "claude-opus-4-5"])[0], "claude-opus-4-5", "the alias beats its dated snapshot");
  assert.equal(ids(["gemini-3.8-flash", "gemini-3.1-pro-preview", "deep-research-preview-04-2026"])[0], "gemini-3.8-flash", "previews go after stable models");
  assert.deepEqual(ids(["gpt-6-sol-mini", "gpt-6-sol"]), ["gpt-6-sol", "gpt-6-sol-mini"], "full models before light ones of the same version");

  const google = rankModelsNewestFirst([
    { id: "gemma-4-31b-it", cost: { input: 0 } },
    { id: "gemini-3.8-flash", cost: { input: 0.75 } },
  ]).map((model) => model.id);
  assert.equal(google[0], "gemini-3.8-flash", "free open-weights models sit below paid ones");

  const options = rankModelsNewestFirst([{ value: "gpt-5.5" }, { value: "gpt-6.1-sol" }]);
  assert.equal(options[0].value, "gpt-6.1-sol", "works on picker options too");
});

test("Outpost's provider list ranks each catalog before building options", async () => {
  const { readFile } = await import("node:fs/promises");
  const session = await readFile(new URL("../electron/ai/pi-session.mjs", import.meta.url), "utf8");
  assert.match(session, /models: rankModelsNewestFirst\(byProvider\.get\(provider\.id\) \|\| modelRuntime\.getModels\(provider\.id\) \|\| \[\]\)\.map\(piModelOption\)/);
});
