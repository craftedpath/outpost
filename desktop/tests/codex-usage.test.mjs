import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import test from "node:test";
import { classifyCodexUsageError, consumeCodexResetCredit, loadCodexUsage, normalizeCodexUsage } from "../electron/ai/codex-usage.mjs";

test("Codex usage normalizes token activity, daily buckets, and rate limits", () => {
  const result = normalizeCodexUsage({
    usage: {
      summary: { lifetimeTokens: 27914915037, peakDailyTokens: 534177445, currentStreakDays: 43, longestStreakDays: 110 },
      dailyUsageBuckets: [
        { startDate: "2026-08-15", tokens: 100 },
        { startDate: "2026-08-16", tokens: 250 },
      ],
    },
    limits: {
      rateLimits: {
        primary: { usedPercent: 25, windowDurationMins: 15, resetsAt: 1730947200 },
        secondary: { used_percent: "80", window_duration_mins: 300, resets_at: 1731033600 },
        planType: "pro",
        rateLimitReachedType: null,
      },
      rateLimitResetCredits: {
        availableCount: 2,
        credits: [
          { id: "RateLimitResetCredit_1", title: "Full reset", description: "Ready to redeem", status: "available", expiresAt: 1784246400 },
          { title: "Missing id" },
        ],
      },
    },
  });

  assert.equal(result.source, "codex");
  assert.equal(result.lifetimeTokens, 27914915037);
  assert.equal(result.peakDailyTokens, 534177445);
  assert.equal(result.currentStreakDays, 43);
  assert.deepEqual(result.days.map((day) => day.date), ["2026-08-16", "2026-08-15"]);
  assert.deepEqual(result.primary, { usedPercent: 25, windowDurationMins: 15, resetsAt: 1730947200 });
  assert.deepEqual(result.secondary, { usedPercent: 80, windowDurationMins: 300, resetsAt: 1731033600 });
  assert.equal(result.resetCredits.availableCount, 2);
  assert.equal(result.resetCredits.credits.length, 1);
});

test("Codex usage keeps the credit balance, spend cap, and extra quota buckets", () => {
  const result = normalizeCodexUsage({
    limits: {
      ordinaryUsageAllowed: false,
      rateLimits: {
        limitId: "codex",
        primary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1795008564 },
        secondary: null,
        credits: { hasCredits: true, unlimited: false, balance: "61352.4379600000" },
        individualLimit: { limit: "1000", used: "250.5", remainingPercent: 75, resetsAt: 1795008564 },
        spendControlReached: false,
        planType: "pro",
        rateLimitReachedType: "rate_limit_reached",
      },
      rateLimitsByLimitId: {
        codex: { limitId: "codex", primary: { usedPercent: 100, windowDurationMins: 10080 } },
        "gpt-6.2-sol": { limitId: "gpt-6.2-sol", limitName: "GPT-6.2 Sol", primary: { usedPercent: 30, windowDurationMins: 300, resetsAt: 1795000000 } },
        empty: { limitId: "empty", primary: null, secondary: null },
      },
    },
  });

  assert.equal(result.ordinaryUsageAllowed, false);
  assert.deepEqual(result.credits, { hasCredits: true, unlimited: false, balance: 61352.43796 });
  assert.deepEqual(result.spendLimit, { limit: 1000, used: 250.5, remainingPercent: 75, resetsAt: 1795008564 });
  assert.equal(result.spendControlReached, false);
  assert.deepEqual(result.buckets, [{ id: "gpt-6.2-sol", name: "GPT-6.2 Sol", primary: { usedPercent: 30, windowDurationMins: 300, resetsAt: 1795000000 }, secondary: null, rateLimitReachedType: null }]);
});

test("Codex usage reads account/usage/read and rate limits through the app-server handshake", async () => {
  const written = [];
  const spawnImpl = () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    stdin.on("data", (chunk) => {
      for (const line of String(chunk).split("\n").filter(Boolean)) {
        const message = JSON.parse(line);
        written.push(message);
        if (message.method === "initialize") stdout.write(`${JSON.stringify({ id: message.id, result: { userAgent: "codex" } })}\n`);
        if (message.method === "account/usage/read") {
          stdout.write(`${JSON.stringify({
            id: message.id,
            result: { summary: { lifetimeTokens: 42, peakDailyTokens: 12, currentStreakDays: 3 }, dailyUsageBuckets: [{ startDate: "2026-08-16", tokens: 12 }] },
          })}\n`);
        }
        if (message.method === "account/rateLimits/read") {
          stdout.write(`${JSON.stringify({
            id: message.id,
            result: { rateLimits: { primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1730947200 } } },
          })}\n`);
        }
      }
    });
    return { stdin, stdout, stderr: new PassThrough(), kill() {}, on() {} };
  };

  const result = await loadCodexUsage({ spawnImpl, timeoutMs: 1000 });
  assert.equal(result.lifetimeTokens, 42);
  assert.equal(result.primary.usedPercent, 12);
  assert.deepEqual(written.map((message) => message.method), ["initialize", "initialized", "account/usage/read", "account/rateLimits/read"]);
});

test("Codex usage surfaces ChatGPT authentication errors from the app-server", async () => {
  const spawnImpl = () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    stdin.on("data", (chunk) => {
      for (const line of String(chunk).split("\n").filter(Boolean)) {
        const message = JSON.parse(line);
        if (message.method === "initialize") stdout.write(`${JSON.stringify({ id: message.id, result: {} })}\n`);
        if (message.method === "account/usage/read") {
          stdout.write(`${JSON.stringify({ id: message.id, error: { message: "chatgpt authentication required to read usage" } })}\n`);
        }
      }
    });
    return { stdin, stdout, stderr: new PassThrough(), kill() {}, on() {} };
  };

  await assert.rejects(() => loadCodexUsage({ spawnImpl, timeoutMs: 1000 }), /codex-setup:signed-out: chatgpt authentication required/i);
});

test("Codex usage reports setup states the renderer can turn into a fix", async () => {
  await assert.rejects(() => loadCodexUsage({ command: "" }), /^Error: codex-setup:missing$/);
  const enoent = () => {
    const handlers = {};
    queueMicrotask(() => handlers.error?.(Object.assign(new Error("spawn codex ENOENT"), { code: "ENOENT" })));
    return { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill() {}, on(event, handler) { handlers[event] = handler; } };
  };
  await assert.rejects(() => loadCodexUsage({ spawnImpl: enoent, timeoutMs: 1000 }), /codex-setup:missing/);
  assert.match(classifyCodexUsageError({ code: -32601, message: "Method not found" }).message, /^codex-setup:outdated/);
  assert.match(classifyCodexUsageError("error: unrecognized subcommand 'app-server'").message, /^codex-setup:outdated/);
  assert.match(classifyCodexUsageError("Not logged in. Run codex login.").message, /^codex-setup:signed-out/);
  assert.equal(classifyCodexUsageError("rate limit service unavailable").message, "rate limit service unavailable");
});

/** A fake `codex app-server` that answers each method from `answers` and records what Outpost sent. */
function fakeAppServer(answers, written) {
  return () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    stdin.on("data", (chunk) => {
      for (const line of String(chunk).split("\n").filter(Boolean)) {
        const message = JSON.parse(line);
        written.push(message);
        if (message.id == null) continue;
        const answer = message.method === "initialize" ? { result: { userAgent: "codex" } } : answers[message.method];
        if (answer) stdout.write(`${JSON.stringify({ id: message.id, ...answer })}\n`);
      }
    });
    return { stdin, stdout, stderr: new PassThrough(), kill() {}, on() {} };
  };
}

test("A Codex reset sends the attempt key, then reads usage again", async () => {
  const written = [];
  const spawnImpl = fakeAppServer({
    "account/rateLimitResetCredit/consume": { result: { outcome: "reset" } },
    "account/usage/read": { result: { summary: {} } },
    "account/rateLimits/read": { result: { rateLimits: { primary: { usedPercent: 0, windowDurationMins: 300 } }, ordinaryUsageAllowed: true, rateLimitResetCredits: { availableCount: 1, credits: null } } },
  }, written);

  const result = await consumeCodexResetCredit({ idempotencyKey: "6f1c1f3e-2a51-4f4e-9d0e-6e1f6f2b7a10", spawnImpl, timeoutMs: 1000 });
  assert.equal(result.outcome, "reset");
  assert.equal(result.usage.primary.usedPercent, 0);
  assert.equal(result.usage.resetCredits.availableCount, 1);
  assert.deepEqual(written.map((message) => message.method), ["initialize", "initialized", "account/rateLimitResetCredit/consume", "account/usage/read", "account/rateLimits/read"]);
  assert.deepEqual(written.find((message) => message.method === "account/rateLimitResetCredit/consume").params, { idempotencyKey: "6f1c1f3e-2a51-4f4e-9d0e-6e1f6f2b7a10" });
});

test("A Codex reset needs a request ID and passes unknown outcomes through as unknown", async () => {
  await assert.rejects(() => consumeCodexResetCredit({ idempotencyKey: "", spawnImpl: fakeAppServer({}, []) }), /request ID/);
  const spawnImpl = fakeAppServer({
    "account/rateLimitResetCredit/consume": { result: { outcome: "somethingNew" } },
    "account/usage/read": { error: { message: "usage read failed" } },
  }, []);
  const result = await consumeCodexResetCredit({ idempotencyKey: "attempt-0001", spawnImpl, timeoutMs: 1000 });
  assert.deepEqual(result, { outcome: "unknown", usage: null });
});
