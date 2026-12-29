import assert from "node:assert/strict";
import test from "node:test";
import { runFailureConversationState } from "../src/runFailure.js";

test("ordinary run failures pause queued messages while releasing the conversation", () => {
  assert.deepEqual(runFailureConversationState({
    error: "This model requires 18+ age confirmation.",
  }, { id: "message-1" }), {
    status: "idle",
    queuePaused: true,
    requiresRecovery: false,
  });
});

test("rejected Fast requests pause the queue for an explicit Standard retry", () => {
  assert.deepEqual(runFailureConversationState({ error: "Unsupported service_tier: priority" }, { id: "message-1" }), {
    status: "needs-input",
    queuePaused: true,
    requiresRecovery: true,
    recovery: "speed-unavailable",
  });
  assert.equal(runFailureConversationState({ error: "Unsupported service_tier: priority" }).requiresRecovery, false);
});

test("recoverable run limits keep the conversation paused for a user decision", () => {
  assert.deepEqual(runFailureConversationState({
    reason: "run-limit",
    recoverable: true,
  }, { id: "message-1" }), {
    status: "needs-input",
    queuePaused: true,
    requiresRecovery: true,
    recovery: "run-limit",
  });
});

test("run limits without a retryable message do not trap the composer", () => {
  assert.deepEqual(runFailureConversationState({
    reason: "run-limit",
    recoverable: true,
  }), {
    status: "idle",
    queuePaused: false,
    requiresRecovery: false,
  });
});

test("connection failures read as a network problem instead of fetch failed", async () => {
  const { isNetworkError, runErrorMessage } = await import("../electron/ai/run-error.mjs");
  const offline = new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo ENOTFOUND example.com"), { code: "ENOTFOUND" }) });
  assert.equal(isNetworkError(offline), true);
  assert.equal(runErrorMessage(offline), "Outpost could not reach the network (ENOTFOUND). Check your connection and try again.");
  assert.equal(runErrorMessage(new TypeError("fetch failed")), "Outpost could not reach the network. Check your connection and try again.");
  assert.equal(runErrorMessage(Object.assign(new Error("aborted"), { name: "AbortError" })), "Run stopped");
  assert.equal(isNetworkError(new Error("This model requires 18+ age confirmation.")), false);
  assert.equal(runErrorMessage(new Error("This model requires 18+ age confirmation.")), "This model requires 18+ age confirmation.");
});

test("provider connection errors count as network failures, other errors do not", async () => {
  const { isNetworkError } = await import("../electron/ai/run-error.mjs");
  assert.equal(isNetworkError(new Error("API Error: Connection error.")), true);
  assert.equal(isNetworkError(new Error("getaddrinfo ENOTFOUND api.openai.com")), true);
  assert.equal(isNetworkError(new Error("Unable to connect to API (ConnectionRefused)")), true);
  assert.equal(isNetworkError(Object.assign(new Error("fetch failed"), { name: "AbortError" })), false);
  assert.equal(isNetworkError(new Error("Rate limit reached for requests")), false);
});

test("only agent output, tools, and questions count as run progress", async () => {
  const { isRunProgressEvent } = await import("../electron/ai/run-error.mjs");
  assert.equal(isRunProgressEvent({ type: "run.started" }), false);
  assert.equal(isRunProgressEvent({ type: "run.phase", phase: "Thinking" }), false);
  assert.equal(isRunProgressEvent({ type: "thread.started", threadId: "t" }), false);
  assert.equal(isRunProgressEvent({ type: "agent.message", text: "" }), false);
  assert.equal(isRunProgressEvent({ type: "activity", activity: { id: "skill-audit-content-loop" } }), false);
  assert.equal(isRunProgressEvent({ type: "agent.message", text: "Drafting the guide" }), true);
  assert.equal(isRunProgressEvent({ type: "activity", activity: { id: "tool-1" } }), true);
  assert.equal(isRunProgressEvent({ type: "run.item", item: { type: "message" } }), true);
  assert.equal(isRunProgressEvent({ type: "tool.permission" }), true);
});

test("scheduled run retries back off, then wait for the network", async () => {
  const { waitToRetryScheduledRun } = await import("../electron/ai/run-error.mjs");
  const slept = [];
  const sleep = async (ms) => { slept.push(ms); };
  let checks = 0;
  const comesBack = () => ++checks > 2;
  assert.equal(await waitToRetryScheduledRun({ attempt: 1, sleep, isOnline: comesBack, delays: [30, 120], pollMs: 5, maxOfflineMs: 100 }), true);
  assert.deepEqual(slept, [30, 5, 5]);

  slept.length = 0;
  assert.equal(await waitToRetryScheduledRun({ attempt: 2, sleep, isOnline: () => false, delays: [30, 120], pollMs: 50, maxOfflineMs: 100 }), false);
  assert.deepEqual(slept, [120, 50, 50]);

  const controller = new AbortController();
  controller.abort();
  assert.equal(await waitToRetryScheduledRun({ attempt: 1, sleep, signal: controller.signal, isOnline: () => true }), false);
});

test("an aborted retry wait ends immediately", async () => {
  const { waitToRetryScheduledRun } = await import("../electron/ai/run-error.mjs");
  const controller = new AbortController();
  const started = Date.now();
  setTimeout(() => controller.abort(), 10);
  assert.equal(await waitToRetryScheduledRun({ attempt: 1, signal: controller.signal, delays: [60_000] }), false);
  assert.ok(Date.now() - started < 1000);
});
