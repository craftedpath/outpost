import assert from "node:assert/strict";
import test from "node:test";
import { loadClaudeCodeUsage, normalizeClaudeCodeUsage } from "../electron/ai/claude-code-usage.mjs";
import { summarizeUsage } from "../src/usageCheck.js";

const SESSION_ROW = { kind: "session", group: "session", percent: 21, resets_at: "2026-09-23T15:50:00Z", severity: "normal", is_active: true, scope: null };
const WEEKLY_ROW = { kind: "weekly_all", group: "weekly", percent: 13, resets_at: "2026-09-25T23:00:00Z", severity: "normal", is_active: false, scope: null };
const FABLE_ROW = { kind: "weekly_scoped", group: "weekly", percent: 40, resets_at: "2026-09-25T23:00:00Z", severity: "normal", is_active: false, scope: { model: { display_name: "Fable" }, surface: null } };

/** An `SDKUsageReport`, the structured twin of `/usage`. */
function usageReport(rows, extra = null) {
  return {
    session: { total_cost_usd: 0, total_api_duration_ms: 0, total_duration_ms: 1, total_lines_added: 0, total_lines_removed: 0, model_usage: {} },
    rate_limits: { limits: rows, extra_usage: extra },
  };
}

const PLAN_REPORT = usageReport([SESSION_ROW, WEEKLY_ROW, FABLE_ROW], { is_enabled: true, monthly_limit: 10000, used_credits: 1250, utilization: 12.5, currency: "USD" });

/** A fake `Query` whose messages arrive once Outpost sends the prompt. */
function fakeRun({ prompt, commands = [{ name: "usage", builtin: true }], account = { subscriptionType: "Claude Max" }, report = PLAN_REPORT, text = "", onClose = () => {} }) {
  const seen = (async () => {
    const sent = [];
    for await (const message of prompt) {
      sent.push(message);
      break;
    }
    return sent;
  })();
  return {
    seen,
    supportedCommands: async () => commands,
    accountInfo: async () => account,
    async* [Symbol.asyncIterator]() {
      await seen;
      yield { type: "system", subtype: "init" };
      yield { type: "assistant", message: { model: "<synthetic>", content: [{ type: "text", text }] }, ...(report ? { usage_report: report } : {}) };
      yield { type: "result", subtype: "success", total_cost_usd: 0, num_turns: 0 };
    },
    close: onClose,
  };
}

test("Claude Code usage keeps plan windows, per-model limits, and extra usage", () => {
  const usage = normalizeClaudeCodeUsage(PLAN_REPORT, "Claude Max");

  assert.equal(usage.subscriptionType, "max");
  assert.equal(usage.rateLimitsAvailable, true);
  assert.deepEqual(usage.windows.map((window) => [window.id, window.label, window.usedPercent]), [
    ["five_hour", "5-hour limit", 21],
    ["seven_day", "Weekly limit", 13],
    ["model:Fable", "Weekly Fable limit", 40],
  ]);
  assert.equal("session" in usage, false);
});

test("extra usage arrives in cents and becomes dollars", () => {
  assert.deepEqual(normalizeClaudeCodeUsage(PLAN_REPORT, "Claude Max").extraUsage, { usedCredits: 12.5, monthlyLimit: 100, usedPercent: 12.5, currency: "USD" });
  const yen = normalizeClaudeCodeUsage(usageReport([WEEKLY_ROW], { is_enabled: true, monthly_limit: null, used_credits: 500, utilization: null, currency: "JPY" }), "Claude Pro");
  assert.deepEqual(yen.extraUsage, { usedCredits: 500, monthlyLimit: null, usedPercent: null, currency: "JPY" });
});

test("a Max plan with no session row is a verified Ultra account", () => {
  const usage = normalizeClaudeCodeUsage(usageReport([WEEKLY_ROW, FABLE_ROW]), "Claude Max");

  assert.equal(usage.subscriptionType, "ultra");
  assert.deepEqual(usage.windows.map((window) => window.id), ["seven_day", "model:Fable"]);
});

test("Ultra is only read from usage rows, and only on a Max plan", () => {
  assert.equal(normalizeClaudeCodeUsage(usageReport([]), "Claude Max").subscriptionType, "max", "no rows says nothing about the plan");
  assert.equal(normalizeClaudeCodeUsage(usageReport([WEEKLY_ROW]), "Claude Pro").subscriptionType, "pro");
  assert.equal(normalizeClaudeCodeUsage(usageReport([WEEKLY_ROW]), "Claude Team").subscriptionType, "team");
});

test("a plan name Claude Code starts reporting itself needs no change", () => {
  assert.equal(normalizeClaudeCodeUsage(usageReport([SESSION_ROW, WEEKLY_ROW]), "Claude Ultra").subscriptionType, "ultra");
});

test("a new server meter gets a row without an Outpost release", () => {
  const usage = normalizeClaudeCodeUsage(usageReport([
    WEEKLY_ROW,
    { kind: "monthly_all", group: "monthly", percent: 40, resets_at: null, severity: "normal", is_active: false, scope: null },
    { kind: "weekly_scoped", group: "weekly", percent: 7, resets_at: null, severity: "normal", is_active: false, scope: { model: null, surface: { display_name: "Cowork" } } },
    { kind: "weekly_all", group: "weekly", percent: 99, resets_at: null, severity: "normal", is_active: false, scope: null },
    { kind: "", group: "weekly", percent: 5 },
  ]), "Claude Max");

  assert.deepEqual(usage.windows.map((window) => [window.id, window.label, window.usedPercent]), [
    ["seven_day", "Weekly limit", 13],
    ["monthly_all", "Monthly all limit", 40],
    ["surface:Cowork", "Weekly Cowork limit", 7],
  ]);
});

test("Claude Code usage reports no plan limits for API key sign-ins", () => {
  const usage = normalizeClaudeCodeUsage(null);
  assert.equal(usage.rateLimitsAvailable, false);
  assert.deepEqual(usage.windows, []);
  assert.equal(usage.extraUsage, null);
});

test("Claude Code usage sends only the built-in /usage to the user's claude and closes it", async () => {
  let options = null;
  let run = null;
  let closed = false;
  const query = ({ prompt, options: queryOptions }) => {
    options = queryOptions;
    run = fakeRun({ prompt, onClose: () => { closed = true; } });
    return run;
  };

  const usage = await loadClaudeCodeUsage({ executablePath: "/usr/local/bin/claude", query, env: {}, appVersion: "1.2.3" });

  assert.equal(options.pathToClaudeCodeExecutable, "/usr/local/bin/claude");
  assert.deepEqual(options.tools, []);
  assert.deepEqual(options.settingSources, []);
  assert.equal(options.permissionMode, "default");
  assert.equal(options.persistSession, false);
  assert.equal(options.env.CLAUDE_AGENT_SDK_CLIENT_APP, "outpost/1.2.3");
  assert.deepEqual((await run.seen).map((message) => message.message.content), ["/usage"]);
  assert.equal(closed, true);
  assert.equal(usage.windows.length, 3);
  assert.equal(usage.subscriptionType, "max");
});

for (const [name, commands] of [["is missing", []], ["is someone else's skill", [{ name: "usage", builtin: false }]]]) {
  test(`nothing reaches the model when /usage ${name}`, async () => {
    let run = null;
    const query = ({ prompt }) => {
      run = fakeRun({ prompt, commands });
      return run;
    };

    await assert.rejects(loadClaudeCodeUsage({ executablePath: "/bin/claude", query, env: {} }), /Update Claude Code/);
    assert.deepEqual(await run.seen, []);
  });
}

test("a subscriber without a report is told to update, and an API key session is not", async () => {
  const load = (runOptions) => loadClaudeCodeUsage({ executablePath: "/bin/claude", env: {}, query: ({ prompt }) => fakeRun({ prompt, ...runOptions }) });

  await assert.rejects(load({ report: null }), /Update Claude Code/);
  await assert.rejects(load({ report: { session: {}, rate_limits: null } }), /Update Claude Code/);
  const apiKey = await load({ account: { apiKeySource: "ANTHROPIC_API_KEY" }, report: null });
  assert.equal(apiKey.rateLimitsAvailable, false);
  assert.equal(apiKey.subscriptionType, null);
});

const usageText = `Current session: 0% used · 31m of 5h · resets Dec 22 at 10:20pm (America/New_York)
Current week (all models): 34% used · day 4 of 7 · resets Dec 25 at 6pm (America/New_York)
Current week (Fable): 96% used · resets Dec 25 at 6pm (America/New_York)

What's contributing to your usage?
  99%  Start fresh when you switch tasks`;

function loadReport(report, text = "") {
  return loadClaudeCodeUsage({ executablePath: "/bin/claude", env: {}, query: ({ prompt }) => fakeRun({ prompt, report, text }) });
}

test("a null meter list can still have usable limits in the same /usage response", async () => {
  const usage = await loadReport(usageReport(null), usageText);
  assert.equal(usage.fromPrintedLimits, true);
  const summary = summarizeUsage("claude-code", usage, { model: { value: "opus" } });
  assert.equal(summary.plan, "Max");
  assert.equal(summary.percent, 34);
  assert.deepEqual(summary.rows.map(row => [row.id, row.percent]), [["five_hour", 0], ["seven_day", 34], ["model:Fable", 96]]);
  assert.match(summary.rows[0].note, /Dec 22 at 10:20pm/);
  assert.equal(summary.rows[2].otherModel, true);
  assert.doesNotMatch(JSON.stringify(usage), /Start fresh/);
});

test("structured meters take priority over text and extra usage alone is still useful", async () => {
  const structured = await loadReport(PLAN_REPORT, usageText);
  assert.equal(structured.windows[0].usedPercent, 21);
  assert.ok(!structured.fromPrintedLimits);
  const extra = await loadReport(usageReport([], PLAN_REPORT.rate_limits.extra_usage));
  assert.equal(extra.extraUsage.usedCredits, 12.5);
});

test("subscription text can recover missing rate_limits without inferring Ultra from a partial report", async () => {
  const usage = await loadReport({ rate_limits: null }, "Current week (all models): 34% used");
  assert.equal(usage.subscriptionType, "max");
  assert.equal(usage.rateLimitsAvailable, true);
  assert.equal(usage.windows[0].usedPercent, 34);
});

test("an empty or unreadable plan report fails instead of replacing good meters", async () => {
  for (const rows of [null, [], [{}]]) {
    await assert.rejects(loadReport(usageReport(rows), "Last 24h: 100% used"), /try again/i);
  }
});

test("Claude Code usage fails clearly without claude or when it stalls", async () => {
  await assert.rejects(loadClaudeCodeUsage({ executablePath: "" }), /Install Claude Code/);
  let closed = false;
  const query = () => ({
    supportedCommands: () => new Promise(() => {}),
    accountInfo: () => new Promise(() => {}),
    close: () => { closed = true; },
  });
  await assert.rejects(loadClaudeCodeUsage({ executablePath: "/bin/claude", query, env: {}, timeoutMs: 10 }), /did not report usage in time/);
  assert.equal(closed, true);
});
