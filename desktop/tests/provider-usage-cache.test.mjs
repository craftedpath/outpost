import assert from "node:assert/strict";
import test from "node:test";
import { createProviderUsageCache } from "../src/providerUsageCache.js";

test("the ring and popover share one request and the same refresh result", async () => {
  let calls = 0;
  const cache = createProviderUsageCache(async () => ++calls);
  const changes = [];
  const unsubscribe = cache.subscribe(() => changes.push(cache.get("claude-code")));
  await Promise.all([cache.refresh("claude-code"), cache.refresh("claude-code", { force: true })]);
  await cache.refresh("claude-code");
  assert.equal(calls, 1);
  assert.deepEqual(changes.map(entry => entry.loading), [true, false]);
  assert.equal(changes.at(-1).data, 1);
  unsubscribe();
  await cache.refresh("claude-code", { force: true });
  assert.equal(cache.get("claude-code").data, 2);
  assert.equal(changes.length, 2);
});

test("a failed refresh preserves the reading and its age and allows retry on reopen", async () => {
  let fail = true;
  const cache = createProviderUsageCache(async () => {
    if (fail) throw new Error("No plan limits returned.");
    return "new";
  });
  await cache.refresh("claude-code");
  assert.equal(cache.get("claude-code").loadedAt, undefined);
  cache.applyData("claude-code", "previous");
  const before = cache.get("claude-code");
  await cache.refresh("claude-code", { force: true });
  assert.deepEqual(cache.get("claude-code"), { ...before, error: "No plan limits returned." });
  fail = false;
  await cache.refresh("claude-code");
  assert.equal(cache.get("claude-code").data, "new");
  assert.equal(cache.get("claude-code").error, "");
});

test("a late check cannot overwrite a reset or another provider", async () => {
  const cache = createProviderUsageCache(async id => id);
  const checking = cache.refresh("openai-codex");
  cache.applyData("openai-codex", "reset");
  await cache.refresh("claude-code");
  await checking;
  assert.equal(cache.get("openai-codex").data, "reset");
  assert.equal(cache.get("claude-code").data, "claude-code");
});
