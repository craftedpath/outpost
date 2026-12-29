import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Conf from "conf";
import { cacheStoreReads } from "../electron/cached-store.mjs";

test("settings reads parse a large workspace once and observe persisted changes", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "orbit-store-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const options = { cwd, projectName: "orbit", configName: "state" };
  const backing = new Conf(options);
  backing.set({ workspace: { image: "x".repeat(20_000_000) }, ai: { provider: "openai-codex" } });
  let parses = 0;
  backing._deserialize = (value) => { parses++; return JSON.parse(value); };
  const store = cacheStoreReads(backing);
  for (let i = 0; i < 350; i++) assert.equal(store.get("ai.provider"), "openai-codex");
  assert.equal(parses, 1);
  assert.equal(store.get("missing", "fallback"), "fallback");
  store.set("ai.provider", "anthropic");
  assert.equal(store.get("ai.provider"), "anthropic");
  assert.equal(new Conf(options).get("ai.provider"), "anthropic");
  const other = new Conf(options);
  other.set("ai.model", "external-model");
  assert.equal(store.get("ai.model"), "external-model");
  store.delete("ai.model");
  assert.equal(store.get("ai.model"), undefined);
  assert.equal(store.get("workspace.image").length, 20_000_000);
  store.clear();
  assert.equal(store.get("workspace"), undefined);
});

test("failed writes discard mutated cache and retain the saved state", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "orbit-store-failure-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const store = cacheStoreReads(new Conf({ cwd, projectName: "orbit" }));
  store.set("ai.provider", "openai-codex");
  assert.equal(store.get("ai.provider"), "openai-codex");
  store._write = () => { throw new Error("Disk unavailable"); };
  assert.throws(() => store.set("ai.provider", "anthropic"), /Disk unavailable/);
  assert.equal(store.get("ai.provider"), "openai-codex");
});
