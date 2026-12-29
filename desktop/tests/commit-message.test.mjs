import assert from "node:assert/strict";
import test from "node:test";
import { generateCommitMessage } from "../electron/ai/commit-message.mjs";
import {
  commitMessagePrompt,
  fallbackCommitMessage,
  resolveCommitMessageRuntime,
  sanitizeCommitMessage,
} from "../src/commitMessage.js";

test("commit message helpers summarize files and clip a subject", () => {
  assert.equal(fallbackCommitMessage([{ path: "README.md" }]), "Update README.md");
  assert.equal(fallbackCommitMessage([{ path: "a.js" }, { path: "b.js" }]), "Update a.js and 1 other files");
  assert.equal(sanitizeCommitMessage('"Add login redirect."\nDetails'), "Add login redirect");
  assert.equal(resolveCommitMessageRuntime({ providerId: "codex", model: "gpt-5.6-sol" })?.model, "gpt-5.6-sol");
  assert.equal(resolveCommitMessageRuntime({ providerId: "openai-codex", model: "gpt-5.6-sol" })?.providerId, "openai-codex");
  assert.equal(resolveCommitMessageRuntime({ providerId: "google", model: "gemini" })?.providerId, "google");
  assert.equal(resolveCommitMessageRuntime({ providerId: "anthropic", model: "claude-sonnet" })?.providerId, "anthropic");
  assert.match(commitMessagePrompt({ files: [{ path: "src/app.js", status: "modified" }], patch: "+console.log(1)" }), /modified src\/app\.js/);
  assert.match(commitMessagePrompt({ files: [{ path: "src/app.js", status: "modified" }], patch: "+console.log(1)" }), /\+console\.log\(1\)/);
});

test("generateCommitMessage uses the default model and falls back on failure", async () => {
  const files = [{ path: "src/app.js", status: "modified" }];
  const named = await generateCommitMessage({
    files,
    patch: "+ok",
    providerId: "fireworks",
    model: "accounts/fireworks/models/kimi-k2p6",
    complete: async () => "Fix the login redirect.",
  });
  assert.equal(named.message, "Fix the login redirect");
  assert.equal(named.source, "model");

  const failed = await generateCommitMessage({
    files,
    providerId: "fireworks",
    model: "accounts/fireworks/models/kimi-k2p6",
    complete: async () => { throw new Error("offline"); },
  });
  assert.equal(failed.message, "Update src/app.js");
  assert.equal(failed.source, "fallback");
});
