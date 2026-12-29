import assert from "node:assert/strict";
import test from "node:test";
import {
  listedModeModel,
  resolveCodeDefaultModel,
  resolveConversationRunModel,
  resolveWorkDefaultModel,
  storedModeModel,
} from "../src/modeModels.js";

const groups = [
  { id: "openai-codex", models: [{ value: "gpt-5.6-sol" }, { value: "gpt-5.6-terra" }] },
  { id: "anthropic", models: [{ value: "claude-sonnet" }] },
];

test("stored mode models require both a provider and a model", () => {
  assert.deepEqual(storedModeModel("openai-codex", "gpt-5.6-sol"), { providerId: "openai-codex", model: "gpt-5.6-sol" });
  assert.deepEqual(storedModeModel("openai-codex", ""), { providerId: "", model: "" });
  assert.deepEqual(storedModeModel("", "gpt-5.6-sol"), { providerId: "", model: "" });
});

test("listed mode models drop ids that are not in the connected catalog", () => {
  assert.deepEqual(listedModeModel({ providerId: "openai-codex", model: "gpt-5.6-sol" }, groups), {
    providerId: "openai-codex",
    model: "gpt-5.6-sol",
  });
  assert.deepEqual(listedModeModel({ providerId: "openai-codex", model: "missing" }, groups), { providerId: "", model: "" });
  assert.deepEqual(listedModeModel({ providerId: "openai-codex", model: "gpt-5.6-sol" }, []), {
    providerId: "openai-codex",
    model: "gpt-5.6-sol",
  });
});

test("Code inherits the Work agent until a Code model is saved", () => {
  const work = resolveWorkDefaultModel({ providerId: "openai-codex", model: "gpt-5.6-sol" });
  assert.deepEqual(work, { providerId: "openai-codex", model: "gpt-5.6-sol" });
  assert.deepEqual(resolveCodeDefaultModel({}, work, groups), work);
  assert.deepEqual(
    resolveCodeDefaultModel({ codeProviderId: "anthropic", codeModel: "claude-sonnet" }, work, groups),
    { providerId: "anthropic", model: "claude-sonnet" },
  );
  assert.deepEqual(
    resolveCodeDefaultModel({ codeProviderId: "anthropic", codeModel: "gone" }, work, groups),
    work,
    "an unavailable Code model falls back to the Work agent",
  );
});

test("a conversation override wins over the mode default", () => {
  const modeDefault = { providerId: "openai-codex", model: "gpt-5.6-sol" };
  assert.deepEqual(resolveConversationRunModel({ model: "" }, modeDefault), modeDefault);
  assert.deepEqual(
    resolveConversationRunModel({ providerId: "anthropic", model: "claude-sonnet" }, modeDefault),
    { providerId: "anthropic", model: "claude-sonnet" },
  );
  assert.deepEqual(
    resolveConversationRunModel({ model: "claude-sonnet" }, modeDefault),
    { providerId: "openai-codex", model: "claude-sonnet" },
  );
});
