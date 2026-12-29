import assert from "node:assert/strict";
import test from "node:test";
import {
  createToolPermissionGate,
  isRequestPermissionMode,
  normalizeToolMode,
  permissionAllowedFromChoice,
} from "../src/toolMode.js";

test("saved chat and safe modes migrate onto ChatGPT-style approval", () => {
  assert.equal(normalizeToolMode("chat"), "request");
  assert.equal(normalizeToolMode("request"), "request");
  assert.equal(normalizeToolMode("safe"), "review");
  assert.equal(normalizeToolMode("review"), "review");
  assert.equal(normalizeToolMode("full"), "full");
  assert.equal(normalizeToolMode(""), "review");
  assert.equal(isRequestPermissionMode("chat"), true);
  assert.equal(isRequestPermissionMode("safe"), false);
  assert.equal(isRequestPermissionMode("full"), false);
});

test("Allow answers a live permission and dismissals deny it", () => {
  assert.equal(permissionAllowedFromChoice({ status: "answered", answer: "Allow" }), true);
  assert.equal(permissionAllowedFromChoice({ status: "answered", answer: "Deny" }), false);
  assert.equal(permissionAllowedFromChoice({ status: "dismissed", answer: "Allow" }), false);
});

test("the permission gate waits for an answer and replaces a stale waiter", async () => {
  const gate = createToolPermissionGate();
  const first = gate.wait("run-1");
  const second = gate.wait("run-1");
  assert.equal(await first, false);
  assert.equal(gate.answer("run-1", true), true);
  assert.equal(await second, true);
  assert.equal(gate.answer("run-1", true), false);
});
