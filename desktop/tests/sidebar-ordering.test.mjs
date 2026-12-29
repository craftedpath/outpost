import assert from "node:assert/strict";
import test from "node:test";
import { normalizeItemOrder, orderItemsById, reorderItemOrder } from "../src/sidebarOrdering.js";

test("sidebar ordering keeps saved items first and appends new items", () => {
  const items = [{ id: "new" }, { id: "first" }, { id: "second" }];

  assert.deepEqual(normalizeItemOrder(["first", "first", "", null, "second"]), ["first", "second"]);
  assert.deepEqual(orderItemsById(items, ["second", "first"]).map((item) => item.id), ["second", "first", "new"]);
});

test("sidebar ordering moves an item before or after its target", () => {
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }];

  assert.deepEqual(reorderItemOrder(items, ["a", "b", "c"], "c", "a"), ["c", "a", "b"]);
  assert.deepEqual(reorderItemOrder(items, ["a", "b", "c"], "a", "c", "after"), ["b", "c", "a"]);
  assert.deepEqual(reorderItemOrder(items, ["a", "b", "c"], "a", null), ["b", "c", "a"]);
});

test("sidebar ordering supports composite project identities", () => {
  const projects = [
    { providerId: "local", id: "one" },
    { providerId: "remote", id: "one" },
    { providerId: "local", id: "two" },
  ];
  const key = (project) => `${project.providerId}:${project.id}`;

  assert.deepEqual(
    orderItemsById(projects, ["local:two", "remote:one"], key).map(key),
    ["local:two", "remote:one", "local:one"],
  );
  assert.deepEqual(
    reorderItemOrder(projects, ["local:two", "remote:one", "local:one"], "local:one", "local:two", "before", key),
    ["local:one", "local:two", "remote:one"],
  );
});
