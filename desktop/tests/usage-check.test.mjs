import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CLAUDE_EXTRA_USAGE_URL, codexRateLimitBlocked, codexResetAction, codexResetMessage, codexUsageNote, loadProviderUsage, summarizeUsage, supportsUsageCheck, usageRows } from "../src/usageCheck.js";

const NOW = Date.parse("2026-09-23T12:00:00Z");

test("usage check only covers providers that report usage", () => {
  assert.equal(supportsUsageCheck("claude-code"), true);
  assert.equal(supportsUsageCheck("openrouter"), true);
  assert.equal(supportsUsageCheck("anthropic"), false);
  assert.equal(summarizeUsage("claude-code", null), null);
});

test("Claude Code shows the tightest plan window and warns near the limit", () => {
  const summary = summarizeUsage("claude-code", {
    subscriptionType: "max",
    rateLimitsAvailable: true,
    windows: [
      { id: "five_hour", label: "5-hour limit", usedPercent: 21, resetsAt: "2026-09-23T15:00:00Z" },
      { id: "seven_day", label: "Weekly limit", usedPercent: 82.4, resetsAt: "2026-09-25T12:00:00Z" },
    ],
    extraUsage: null,
  }, { now: NOW });

  assert.equal(summary.label, "Weekly 82%");
  assert.equal(summary.percent, 82);
  assert.equal(summary.tone, "warn");
  assert.equal(summary.title, "Claude Max plan");
  assert.deepEqual(summary.rows.map(({ name, percent, value, note, tone }) => ({ name, percent, value, note, tone })), [
    { name: "5-hour limit", percent: 21, value: "21% used", note: "Resets in 3h", tone: "neutral" },
    { name: "Weekly limit", percent: 82, value: "82% used", note: "Resets in 2d", tone: "warn" },
  ]);
});

test("Claude Code on an API key says plan limits do not apply", () => {
  const summary = summarizeUsage("claude-code", { rateLimitsAvailable: false, windows: [] });
  assert.equal(summary.label, "API billing");
  assert.equal(summary.percent, null);
});

test("Codex uses its rate-limit windows and flags a reached limit", () => {
  const summary = summarizeUsage("openai-codex", {
    planType: "pro",
    primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: NOW / 1000 + 1800 },
    secondary: { usedPercent: 95, windowDurationMins: 10080, resetsAt: NOW / 1000 + 86400 * 3 },
    rateLimitReachedType: "secondary",
  }, { now: NOW });

  assert.equal(summary.label, "Weekly 95%");
  assert.equal(summary.tone, "danger");
  assert.equal(summary.note, "You've hit a Codex rate limit.");
  assert.deepEqual(summary.rows.map(({ name, value, note }) => [name, value, note]), [
    ["5-hour limit", "40% used", "Resets in 30m"],
    ["Weekly limit", "95% used", "Resets in 3d"],
  ]);
});

test("Codex on a spent plan limit keeps running on credits and shows the balance", () => {
  const summary = summarizeUsage("openai-codex", {
    planType: "pro",
    primary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: NOW / 1000 + 15 * 3600 },
    secondary: null,
    rateLimitReachedType: "rate_limit_reached",
    ordinaryUsageAllowed: false,
    credits: { hasCredits: true, unlimited: false, balance: 61338.48578 },
    spendLimit: null,
    spendControlReached: false,
    buckets: [],
    resetCredits: { availableCount: 3, credits: [] },
  }, { now: NOW });

  assert.equal(summary.label, "Weekly 100%");
  assert.equal(summary.tone, "warn");
  assert.equal(summary.note, "Plan limit reached. Codex is using your credit balance.", "the Reset button carries the count");
  assert.equal(summary.resetCredits, 3);
  assert.deepEqual(summary.rows.map(({ name, value, note }) => [name, value, note]), [
    ["Weekly limit", "100% used", "Resets in 15h"],
    ["Credit balance", "61,338 credits", "Spent after plan limits run out"],
  ]);
});

test("Codex with no credits left, a workspace cap, or a model quota says so", () => {
  const empty = summarizeUsage("openai-codex", {
    primary: { usedPercent: 100, windowDurationMins: 10080 },
    rateLimitReachedType: "rate_limit_reached",
    credits: { hasCredits: false, unlimited: false, balance: 0 },
    resetCredits: { availableCount: 0 },
  }, { now: NOW });
  assert.equal(empty.tone, "danger");
  assert.equal(empty.note, "You've hit your weekly limit.");
  assert.equal(empty.resetCredits, 0);
  assert.deepEqual(empty.rows.map((row) => row.id), ["primary"]);

  const workspace = summarizeUsage("openai-codex", {
    primary: { usedPercent: 60, windowDurationMins: 300 },
    rateLimitReachedType: "workspace_member_credits_depleted",
    credits: { hasCredits: true, balance: 10 },
    spendLimit: { limit: 500, used: 500, remainingPercent: 0, resetsAt: NOW / 1000 + 86400 * 2 },
    spendControlReached: true,
  }, { now: NOW });
  assert.equal(workspace.tone, "danger");
  assert.equal(workspace.note, "Your workspace is out of Codex credits. Ask an admin to add more.");
  assert.deepEqual(workspace.rows.find((row) => row.id === "spend-limit"), { id: "spend-limit", name: "Workspace spend cap", short: "Cap", percent: 100, value: "500 credits of 500 credits", note: "Resets in 2d", tone: "danger" });

  const quota = summarizeUsage("openai-codex", {
    primary: { usedPercent: 10, windowDurationMins: 10080 },
    buckets: [{ id: "gpt-6.2-sol", name: "GPT-6.2 Sol", primary: { usedPercent: 70, windowDurationMins: 300 }, secondary: null }],
  }, { now: NOW });
  assert.equal(quota.note, "");
  assert.equal(quota.label, "GPT-6.2 Sol 70%");
  assert.equal(quota.rows[1].name, "GPT-6.2 Sol 5-hour limit");
});

test("OpenRouter prefers the key limit, then credits, then today's spend", () => {
  const base = { usage: { day: 1.5, month: 20 }, limit: null, limitRemaining: null, credits: null };
  const limited = summarizeUsage("openrouter", { ...base, limit: 50, limitRemaining: 4 });
  assert.equal(limited.label, "$4.00 left");
  assert.equal(limited.percent, 92);
  assert.equal(limited.tone, "danger");

  const credits = summarizeUsage("openrouter", { ...base, credits: { total: 100, used: 30, remaining: 70 } });
  assert.equal(credits.label, "$70.00 left");
  assert.equal(credits.tone, "neutral");

  const spend = summarizeUsage("openrouter", base);
  assert.equal(spend.label, "$1.50 today");
  assert.equal(spend.percent, null);
});

test("Fireworks shows billed cost for the last day, or tokens when cost is missing", () => {
  assert.equal(summarizeUsage("fireworks", { costUsd: 2.25, totalTokens: 12000 }).label, "$2.25 today");
  assert.equal(summarizeUsage("fireworks", { costUsd: null, totalTokens: 12000 }).label, "12K tokens today");
});

test("usage check loads through Electron first and asks Fireworks for the last day", async () => {
  const calls = [];
  const outpost = {
    claudeCodeUsage: async () => { calls.push("claude"); return {}; },
    fireworksUsage: async (range) => { calls.push(range); return {}; },
  };
  await loadProviderUsage("claude-code", { outpost });
  await loadProviderUsage("fireworks", { outpost, now: NOW });
  assert.equal(calls[0], "claude");
  assert.deepEqual(calls[1], { startTime: "2026-09-22T12:00:00.000Z", endTime: "2026-09-23T12:00:00.000Z" });

  const browserClient = { openRouterUsage: async () => "browser" };
  assert.equal(await loadProviderUsage("openrouter", { outpost: null, browserClient }), "browser");
  assert.equal(await loadProviderUsage("anthropic", { outpost }), null);
});

test("the composer ring gets the connected usage providers and opens Usage settings from its popover", () => {
  const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /const usageProviders = USAGE_CHECK_PROVIDERS\s+\.filter\(usageProviderConnected\)/);
  assert.match(app, /const composerUsage = useProviderUsage\(selectedRunModel\.providerId,/);
  assert.match(app, /<div className="composer-below__end">\s+<ComposerModelPicker[\s\S]*?<ComposerPermissionsPicker[\s\S]*?<ComposerUsageCheck usage=\{composerUsage\} providers=\{usageProviders\} refreshKey=\{usageRefreshKey\} onOpenDetails=\{openUsageSettings\} \/>/, "model, permissions and usage sit under the composer");
  assert.match(app, /function openUsageSettings\(source\) \{\s+openAppSettings\("usage"\);\s+if \(source\) setUsageSource\(source\);/);
});

test("the ring popover has a provider icon rail like the model picker and bars for the chosen provider", () => {
  const gauge = readFileSync(new URL("../src/ComposerUsageCheck.jsx", import.meta.url), "utf8");
  assert.match(gauge, /<ComposerToolbarButton[\s\S]*?className="composer-usage__trigger"[\s\S]*?onClick=\{toggle\}/);
  assert.match(gauge, /<MotionTabs className="usage-popover__rail" role="tablist" aria-label="Provider">/);
  assert.match(gauge, /<ProviderIcon providerId=\{provider\.id\}/);
  assert.match(gauge, /useProviderUsage\(activeTab,/);
  assert.match(gauge, /<UsageMeterList rows=\{tabUsage\.summary\.rows\} compact \/>/);
  assert.match(gauge, /tabUsage\.refresh\(\{ force: true \}\)/);
  assert.match(gauge, /onOpenDetails\?\.\(activeTab\); setOpen\(false\);/);
  const picker = readFileSync(new URL("../src/ComposerModelPicker.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(picker, /usage/i);
});

test("updatedAgo reads as plain time since the last load", async () => {
  const { updatedAgo } = await import("../src/usageCheck.js");
  assert.equal(updatedAgo(0), "");
  assert.equal(updatedAgo(NOW - 20_000, NOW), "Updated just now");
  assert.equal(updatedAgo(NOW - 5 * 60_000, NOW), "Updated 5m ago");
  assert.equal(updatedAgo(NOW - 3 * 3_600_000, NOW), "Updated 3h ago");
});

test("OpenRouter rows show a spending bar for the key limit and plain spend for today", () => {
  const rows = usageRows("openrouter", { usage: { day: 1.5, month: 20 }, limit: 50, limitRemaining: 10, limitReset: "monthly", credits: { total: 100, used: 30, remaining: 70 } });
  assert.deepEqual(rows.map(({ id, percent, value, note }) => ({ id, percent, value, note })), [
    { id: "key-limit", percent: 80, value: "$10.00 left", note: "$40.00 of $50.00 spent · Resets monthly" },
    { id: "credits", percent: 30, value: "$70.00 left", note: "$30.00 of $100.00 used" },
    { id: "today", percent: null, value: "$1.50", note: "$20.00 this month" },
  ]);
  assert.equal(rows[0].tone, "warn");
});

test("Claude extra usage becomes a bar against the monthly cap", () => {
  const rows = usageRows("claude-code", { rateLimitsAvailable: true, windows: [], extraUsage: { usedCredits: 45, monthlyLimit: 50, usedPercent: 90, currency: "USD" } });
  assert.deepEqual(rows.map(({ name, percent, value, note, tone }) => ({ name, percent, value, note, tone })), [
    { name: "Extra usage this month", percent: 90, value: "$45.00", note: "of $50.00 monthly cap", tone: "danger" },
  ]);
});

test("the usage meter renders a labeled accessible bar only when there is a percent", () => {
  const meter = readFileSync(new URL("../src/UsageMeter.jsx", import.meta.url), "utf8");
  assert.match(meter, /role="meter"/);
  assert.match(meter, /aria-valuenow=\{row\.percent\}/);
  assert.match(meter, /\{hasBar && \(/);
  const settings = readFileSync(new URL("../src/AppSettingsModal.jsx", import.meta.url), "utf8");
  for (const source of ["claude-code", "openrouter", "openai-codex"]) assert.match(settings, new RegExp(`usageRows\\("${source}"`));
});

test("opening the usage popover cannot loop renders: summary is memoized and positioning ignores unchanged layouts", () => {
  const hook = readFileSync(new URL("../src/useProviderUsage.js", import.meta.url), "utf8");
  assert.match(hook, /const usageModel = useMemo\([^\n]*\[modelValue, modelLabel\]\);/, "the model is memoized on its strings, so a fresh object each render does not recompute");
  assert.match(hook, /const summary = useMemo\(\(\) => \(currentData \? summarizeUsage\(providerId, currentData, \{ model: usageModel \}\) : null\), \[providerId, currentData, usageModel\]\);/);
  const gauge = readFileSync(new URL("../src/ComposerUsageCheck.jsx", import.meta.url), "utf8");
  const positionEffect = gauge.match(/function positionPopover\(\)[\s\S]*?\}, \[([^\]]*)\]\);/);
  assert.ok(positionEffect, "popover positioning effect exists");
  assert.doesNotMatch(positionEffect[1], /summary/);
  assert.match(gauge, /setPosition\(\(current\) => \(samePosition\(current, next\) \? current : next\)\);/);
});

test("a failure inside the usage gauge is contained instead of blanking the app", () => {
  const gauge = readFileSync(new URL("../src/ComposerUsageCheck.jsx", import.meta.url), "utf8");
  assert.match(gauge, /class UsageGaugeBoundary extends Component/);
  assert.match(gauge, /static getDerivedStateFromError\(\)/);
  assert.match(gauge, /export function ComposerUsageCheck\(props\) \{\s+return <UsageGaugeBoundary><ComposerUsageGauge \{\.\.\.props\} \/><\/UsageGaugeBoundary>;/);
});

test("the usage popover rail is semi-transparent like the model picker rail", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.popup-surface\.usage-popover \{ background: transparent; \}/);
  assert.match(css, /\.usage-popover__rail\.outpost-motion-tabs \{[^}]*background: color-mix\(in srgb, var\(--surface-popup\) 42%, transparent\);[^}]*backdrop-filter: blur\(16px\) saturate\(140%\);/);
  assert.match(css, /\.usage-popover__content \{[^}]*background: var\(--surface-popup\);/);
  assert.match(css, /\.usage-popover \{[^}]*height: 292px;[^}]*max-height: 60vh;/, "a fixed height so switching providers does not resize the popover");
  assert.match(css, /\.usage-popover__footer \{[^}]*margin-top: auto;/, "the footer stays at the bottom of the fixed height");
});

test("a first check shows skeleton rows shaped like the provider's real rows", async () => {
  const { expectedUsageRowCount } = await import("../src/usageCheck.js");
  assert.equal(expectedUsageRowCount("claude-code"), 3);
  assert.equal(expectedUsageRowCount("openai-codex"), 2);
  assert.equal(expectedUsageRowCount("openrouter"), 2);
  assert.equal(expectedUsageRowCount("fireworks"), 1);
  assert.equal(expectedUsageRowCount("unknown"), 2);
  const gauge = readFileSync(new URL("../src/ComposerUsageCheck.jsx", import.meta.url), "utf8");
  assert.match(gauge, /const firstCheck = !tabUsage\.summary && !tabUsage\.error && \(tabUsage\.loading \|\| !tabUsage\.loadedAt\);/);
  assert.match(gauge, /\{firstCheck && <UsageMeterSkeleton count=\{expectedUsageRowCount\(activeTab\)\} \/>\}/);
  assert.doesNotMatch(gauge, /Checking usage…|Refreshing…/, "no loading text stands in for the numbers");
  assert.match(gauge, /className=\{tabUsage\.loading \? "is-spinning" : ""\}/, "a refresh keeps the numbers and spins the refresh icon");
  const meter = readFileSync(new URL("../src/UsageMeter.jsx", import.meta.url), "utf8");
  assert.match(meter, /export function UsageMeterSkeleton\(\{ count = 2 \}\)/);
  assert.match(meter, /className="usage-meter-list is-compact is-skeleton" aria-hidden="true"/);
});

test("popover rows get more room between limits without loosening Settings lists", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.usage-popover__content \.usage-meter-list\.is-compact \{ gap: 18px; \}/);
  assert.match(css, /\.usage-meter-list\.is-compact \{ gap: 10px; \}/);
  assert.match(css, /\.usage-skeleton \{[^}]*animation: usage-skeleton-sweep/);
  assert.match(css, /\.composer-usage\.is-loading \.composer-usage__ring-track[^{]*\{ animation: usage-pulse/, "the ring pulses while a check runs");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s+\.composer-usage\.is-loading[^}]*animation: none; opacity: \.55; \}/);
});

test("the popover header has no headline, since it only repeated the tightest limit", () => {
  const gauge = readFileSync(new URL("../src/ComposerUsageCheck.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(gauge, /usage-popover__headline/);
  assert.match(gauge, /aria-label=\{`\$\{ringSummary\?\.title \|\| "Usage"\}: \$\{ringLabel\}\. Show usage\.`\}/, "the ring still announces the tightest limit");
});

test("a verified Ultra plan headlines its weekly limits and shows no 5-hour row", () => {
  const summary = summarizeUsage("claude-code", {
    subscriptionType: "ultra",
    rateLimitsAvailable: true,
    windows: [
      { id: "seven_day", label: "Weekly limit", usedPercent: 21, resetsAt: "2026-09-25T12:00:00Z" },
      { id: "model:Fable", label: "Weekly Fable limit", usedPercent: 64, resetsAt: "2026-09-25T12:00:00Z" },
    ],
  }, { now: Date.parse("2026-09-23T12:00:00Z") });

  assert.equal(summary.plan, "Ultra");
  assert.equal(summary.title, "Claude Ultra plan");
  assert.equal(summary.label, "Fable 64%");
  assert.deepEqual(summary.rows.map((row) => row.name), ["Weekly limit", "Weekly Fable limit"]);
});

test("server meters Outpost has no name for still get a short label", () => {
  const rows = usageRows("claude-code", {
    rateLimitsAvailable: true,
    windows: [
      { id: "surface:Cowork", label: "Weekly Cowork limit", usedPercent: 7 },
      { id: "monthly_all", label: "Monthly all limit", usedPercent: 40 },
      { id: "seven_day_opus", label: "Weekly Opus limit", usedPercent: 2 },
    ],
  });

  assert.deepEqual(rows.map((row) => row.short), ["Cowork", "Monthly all", "Weekly"]);
});

test("the popover header is the provider name with its plan as a pill, and no lines divide the panel", async () => {
  const { planLabel } = await import("../src/usageCheck.js");
  assert.equal(planLabel("claude-code", { subscriptionType: "max" }), "Max");
  assert.equal(planLabel("openai-codex", { planType: "pro" }), "Pro");
  assert.equal(planLabel("openrouter", {}), "");
  assert.equal(planLabel("claude-code", {}), "");
  assert.equal(summarizeUsage("claude-code", { rateLimitsAvailable: true, subscriptionType: "max", windows: [{ id: "five_hour", label: "5-hour limit", usedPercent: 5 }] }).plan, "Max");
  assert.equal(summarizeUsage("claude-code", { rateLimitsAvailable: false, windows: [] }).plan, "API");
  const gauge = readFileSync(new URL("../src/ComposerUsageCheck.jsx", import.meta.url), "utf8");
  assert.match(gauge, /\{tabUsage\.summary\?\.plan && <span className="usage-popover__plan">\{tabUsage\.summary\.plan\}<\/span>\}/);
  assert.match(gauge, /\{activeTab === usage\?\.providerId && <small>In use<\/small>\}/);
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.usage-popover__header strong \{[^}]*font-size: var\(--text-body\);/, "the provider name is 13px");
  assert.match(css, /\.usage-popover__content \.usage-meter\.is-compact \.usage-meter__name \{ font-size: var\(--text-body\); \}/, "limits are 13px");
  assert.doesNotMatch(css.match(/\.usage-popover__footer \{[^}]*\}/)[0], /border-top/, "no line above the footer");
});

test("a model-scoped limit only drives the gauge when that model is selected", () => {
  const data = {
    subscriptionType: "ultra",
    rateLimitsAvailable: true,
    windows: [
      { id: "seven_day", label: "Weekly limit", usedPercent: 62, resetsAt: "2026-09-26T12:00:00Z" },
      { id: "model:Fable", label: "Weekly Fable limit", usedPercent: 99, resetsAt: "2026-09-26T12:00:00Z" },
    ],
  };

  const opus = summarizeUsage("claude-code", data, { now: NOW, model: { value: "default", label: "Opus 5.5 (default)" } });
  assert.equal(opus.label, "Weekly 62%");
  assert.equal(opus.percent, 62);
  assert.equal(opus.tone, "neutral");
  const fableRow = opus.rows.find((row) => row.id === "model:Fable");
  assert.equal(fableRow.percent, 99, "the Fable limit stays listed");
  assert.equal(fableRow.tone, "neutral");
  assert.equal(fableRow.note, "Resets in 3d. Not used by Opus 5.5");

  for (const model of [{ value: "fable", label: "Fable 5.2" }, { value: "claude-fable-5-2", label: "" }]) {
    const fable = summarizeUsage("claude-code", data, { now: NOW, model });
    assert.equal(fable.label, "Fable 99%");
    assert.equal(fable.tone, "danger");
  }

  assert.equal(summarizeUsage("claude-code", data, { now: NOW }).tone, "danger", "with no model known every limit counts");
});

test("Codex offers a reset only when a rate limit is stopping it and a reset is banked", () => {
  const limited = { primary: { usedPercent: 100, windowDurationMins: 300 }, rateLimitReachedType: "rate_limit_reached", ordinaryUsageAllowed: false, resetCredits: { availableCount: 2 } };
  assert.deepEqual(codexResetAction(limited), { available: 2, canUse: true });
  const summary = summarizeUsage("openai-codex", limited, { now: NOW });
  assert.equal(summary.note, "You've hit your 5-hour limit.");
  assert.equal(summary.noteTone, "danger");
  assert.equal(summary.resetCredits, 2);
  assert.equal(codexUsageNote(limited), "You've hit a Codex rate limit. 2 free resets available.", "Settings still names the count");

  const notLimited = { primary: { usedPercent: 99, windowDurationMins: 300 }, ordinaryUsageAllowed: true, resetCredits: { availableCount: 2 } };
  assert.equal(codexRateLimitBlocked(notLimited), false, "percentages alone never count as a limit");
  const saved = summarizeUsage("openai-codex", notLimited, { now: NOW });
  assert.equal(saved.resetCredits, 0);
  assert.equal(saved.note, "2 resets saved for when you hit a limit.");
  assert.equal(saved.noteTone, "neutral");

  for (const workspace of [{ rateLimitReachedType: "workspace_owner_credits_depleted" }, { rateLimitReachedType: "rate_limit_reached", spendControlReached: true }]) {
    assert.equal(codexResetAction({ ...workspace, resetCredits: { availableCount: 2 } }).canUse, false, "a reset cannot clear a workspace cap");
  }
});

test("A reset only reads as cleared when Codex's re-read no longer reports the limit", () => {
  const cleared = { ordinaryUsageAllowed: true, resetCredits: { availableCount: 1 } };
  const stillLimited = { rateLimitReachedType: "rate_limit_reached", ordinaryUsageAllowed: false, resetCredits: { availableCount: 1 } };
  assert.deepEqual(codexResetMessage("reset", cleared), { tone: "success", text: "Limit cleared. 1 reset left." });
  assert.deepEqual(codexResetMessage("reset", { ...cleared, resetCredits: { availableCount: 0 } }), { tone: "success", text: "Limit cleared." });
  assert.equal(codexResetMessage("reset", stillLimited).tone, "danger");
  assert.equal(codexResetMessage("reset", null).tone, "danger", "no re-read is not proof it cleared");
  assert.equal(codexResetMessage("nothingToReset", cleared).text, "Your limit had already reset. No reset was used.");
  assert.equal(codexResetMessage("noCredit", stillLimited).text, "No resets left.");
  assert.equal(codexResetMessage("unknown", cleared).tone, "danger");
});

test("Claude Code at a full limit says which one and links to extra usage unless it is already on", () => {
  const data = { rateLimitsAvailable: true, subscriptionType: "max", windows: [
    { id: "five_hour", label: "5-hour limit", usedPercent: 100, resetsAt: null },
    { id: "seven_day", label: "Weekly limit", usedPercent: 40, resetsAt: null },
  ] };
  const limited = summarizeUsage("claude-code", data, { now: NOW });
  assert.equal(limited.note, "You've hit your 5-hour limit.");
  assert.equal(limited.noteTone, "danger");
  assert.equal(limited.extraUsageUrl, CLAUDE_EXTRA_USAGE_URL);

  const onExtra = summarizeUsage("claude-code", { ...data, extraUsage: { usedCredits: 4, monthlyLimit: 50, usedPercent: 8 } }, { now: NOW });
  assert.equal(onExtra.extraUsageUrl, "");

  const fine = summarizeUsage("claude-code", { ...data, windows: [{ ...data.windows[0], usedPercent: 60 }] }, { now: NOW });
  assert.equal(fine.note, "");
  assert.equal(fine.extraUsageUrl, "");
});
