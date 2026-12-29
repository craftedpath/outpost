import assert from "node:assert/strict";
import test from "node:test";
import { keepUnchangedPluginCatalog } from "../src/agentPluginClient.js";

test("a refreshed plugin catalog keeps the current array when nothing changed", () => {
  const current = [
    { id: "orbit:skill:writing", kind: "skill", name: "writing", enabled: true },
    { id: "orbit:custom:linear", kind: "mcp", name: "linear", runtimeStatus: "connected" },
  ];
  const refreshed = structuredClone(current);

  assert.equal(keepUnchangedPluginCatalog(current, refreshed), current);
  assert.equal(keepUnchangedPluginCatalog(current, current), current);
});

test("a refreshed plugin catalog replaces the current array when a plugin changed", () => {
  const current = [{ id: "orbit:custom:linear", kind: "mcp", name: "linear", runtimeStatus: "connected" }];
  const refreshed = [{ id: "orbit:custom:linear", kind: "mcp", name: "linear", runtimeStatus: "unavailable" }];

  assert.equal(keepUnchangedPluginCatalog(current, refreshed), refreshed);
  assert.deepEqual(keepUnchangedPluginCatalog(current, [...current, { id: "orbit:skill:new", kind: "skill" }]).length, 2);
});

test("a missing or failed catalog refresh becomes an empty catalog", () => {
  const empty = [];

  assert.deepEqual(keepUnchangedPluginCatalog([{ id: "a" }], undefined), []);
  assert.equal(keepUnchangedPluginCatalog(empty, undefined), empty);
  assert.equal(keepUnchangedPluginCatalog(empty, []), empty);
});
