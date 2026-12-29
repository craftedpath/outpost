import { APP_SLUG } from "../../src/appIdentity.js";
const DEFAULT_TIMEOUT_MS = 20_000;
const NO_REPORT_MESSAGE = "Claude Code did not report plan usage. Update Claude Code and try again.";

function optionalNumber(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** Names one usage row from its `kind` and scope. A kind Outpost has not seen still gets a row. */
function rowIdentity(row) {
  const kind = String(row?.kind || "").trim();
  if (kind === "session") return { id: "five_hour", label: "5-hour limit" };
  if (kind === "weekly_all") return { id: "seven_day", label: "Weekly limit" };
  const model = String(row?.scope?.model?.display_name || "").trim();
  const scope = model || String(row?.scope?.surface?.display_name || "").trim();
  if (scope) return { id: `${model ? "model" : "surface"}:${scope}`, label: `${row?.group === "weekly" ? "Weekly " : ""}${scope} limit` };
  const name = kind.replaceAll("_", " ");
  return name ? { id: kind, label: `${name.charAt(0).toUpperCase()}${name.slice(1)} limit` } : null;
}

/** The report's rows, in the server's order: which meters apply to a plan is its call, not Outpost's. */
function usageWindows(rows) {
  const windows = new Map();
  for (const row of rows) {
    const identity = rowIdentity(row);
    const usedPercent = optionalNumber(row?.percent);
    if (!identity || windows.has(identity.id) || (usedPercent == null && !row?.resets_at)) continue;
    windows.set(identity.id, { ...identity, usedPercent, resetsAt: row?.resets_at || null });
  }
  return [...windows.values()];
}

// Claude can omit the server rows while still printing its last known limits.
// Keep only meter lines. The rest of /usage includes unrelated local activity.
function printedWindows(content) {
  if (!Array.isArray(content)) return [];
  const localZone = ` (${Intl.DateTimeFormat().resolvedOptions().timeZone})`;
  const windows = new Map();
  for (const block of content) {
    if (block?.type !== "text" || typeof block.text !== "string") continue;
    for (const line of block.text.split(/\r?\n/u)) {
      const match = /^Current (session|week(?: \(([^()]{1,60})\))?):\s*(\d{1,3}(?:\.\d+)?)% used\b/iu.exec(line.trim());
      if (!match || Number(match[3]) > 100) continue;
      const scope = match[2]?.trim();
      const row = match[1].toLowerCase() === "session" ? { kind: "session" }
        : !scope || /^all models$/iu.test(scope) ? { kind: "weekly_all" }
          : { kind: "weekly_scoped", group: "weekly", scope: { model: { display_name: scope } } };
      const identity = rowIdentity(row);
      // The CLI gives a local date without a year. Don't invent an absolute time.
      const resetLabel = /\bresets\s+([^·\r\n]{1,70})$/iu.exec(line)?.[1]?.trim().replace(localZone, "");
      windows.set(identity.id, { ...identity, usedPercent: Number(match[3]), resetsAt: null, resetLabel });
    }
  }
  return [...windows.values()];
}

/** `accountInfo` gives a display name, so "Claude Max" becomes "max" and a future "Claude Ultra" needs no change. */
function subscriptionSlug(name) {
  return String(name || "").trim().replace(/^Claude\s+/iu, "").toLowerCase() || null;
}

/**
 * Claude Code reports `max` for both Max and Ultra and keeps the tier behind
 * credentials Outpost must not read. Only a verified Ultra account has no session
 * limit, so that is the one way to tell them apart. An Ultra account Anthropic
 * has not verified yet still reads as Max.
 */
function planName(plan, rows) {
  return plan === "max" && rows.length && !rows.some((row) => row?.kind === "session") ? "ultra" : plan;
}

/** The report's money is in minor units of its currency: cents for USD. */
function majorUnits(amount, currency) {
  const value = optionalNumber(amount);
  if (value == null) return null;
  return value / 10 ** new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits;
}

/**
 * Keeps only the plan limit rows, plan name, and extra-usage spend from the
 * Agent SDK's documented `SDKUsageReport`. `report` is null for a session with
 * no plan limits, such as an API key.
 */
export function normalizeClaudeCodeUsage(report, subscriptionName = null) {
  const limits = report?.rate_limits || null;
  const rows = Array.isArray(limits?.limits) ? limits.limits : [];
  const extra = limits?.extra_usage;
  const currency = extra?.currency || "USD";
  return {
    source: "claude-code",
    subscriptionType: planName(subscriptionSlug(subscriptionName), rows),
    rateLimitsAvailable: Boolean(limits),
    windows: usageWindows(rows),
    extraUsage: extra && typeof extra === "object" && extra.is_enabled
      ? {
        usedCredits: majorUnits(extra.used_credits, currency),
        monthlyLimit: majorUnits(extra.monthly_limit, currency),
        usedPercent: optionalNumber(extra.utilization),
        currency,
      }
      : null,
  };
}

/**
 * Options for a `claude` that only answers questions about itself: no tools,
 * settings, skills, MCP servers, or saved session. Runs also start with no
 * setting sources, so what this `claude` reports matches what a run gets.
 */
export function claudeCodeInfoOptions({ executablePath, env = process.env, appVersion = "", abortController }) {
  return {
    pathToClaudeCodeExecutable: executablePath,
    settingSources: [],
    skills: [],
    tools: [],
    strictMcpConfig: true,
    mcpServers: {},
    // Since Agent SDK 0.3.286 an omitted mode is Claude Code's to pick, which can be auto.
    permissionMode: "default",
    persistSession: false,
    abortController,
    env: { ...env, CLAUDE_AGENT_SDK_CLIENT_APP: `${APP_SLUG}/${appVersion || "desktop"}`, CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1" },
  };
}

/** Holds the prompt back until Outpost has confirmed `/usage` is Claude Code's built-in command. */
function usagePrompt() {
  let decide = null;
  let release = null;
  const sending = new Promise((resolve) => { decide = resolve; });
  const closed = new Promise((resolve) => { release = resolve; });
  return {
    send: () => decide(true),
    close: () => {
      decide(false);
      release();
    },
    async* [Symbol.asyncIterator]() {
      if (await sending) yield { type: "user", message: { role: "user", content: "/usage" }, parent_tool_use_id: null, session_id: "" };
      await closed;
    },
  };
}

async function readUsageReport(run, prompt) {
  const [commands, account] = await Promise.all([run.supportedCommands(), run.accountInfo()]);
  // Anything but the built-in would reach the model as a real prompt and spend the user's plan.
  const hasUsageCommand = commands?.some((command) => command?.name === "usage" && command.builtin);
  let reply = null;
  if (hasUsageCommand) {
    prompt.send();
    for await (const message of run) {
      if (message.usage_report) reply = message;
      if (message.type === "result") break;
    }
  }
  const report = reply?.usage_report;
  const usage = normalizeClaudeCodeUsage(report, account?.subscriptionType);
  if (usage.windows.length || (!usage.rateLimitsAvailable && !account?.subscriptionType)) return usage;
  const windows = printedWindows(reply?.message?.content);
  if (windows.length) return { ...usage, windows, rateLimitsAvailable: true, fromPrintedLimits: true };
  if (usage.extraUsage?.usedCredits != null) return usage;
  if (!report?.rate_limits) throw new Error(NO_REPORT_MESSAGE);
  throw new Error("No plan limits returned. Try again shortly.");
}

/**
 * Reads Claude plan limits through the user's own `claude` with the documented
 * Agent SDK route: `accountInfo()` for the plan and the `usage_report` on a
 * headless `/usage`. `/usage` is a local command, so no model runs and no turn
 * is billed, and Outpost never reads Claude Code's credentials itself.
 */
export async function loadClaudeCodeUsage({
  executablePath,
  query,
  env = process.env,
  appVersion = "",
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  if (!executablePath) throw new Error("Install Claude Code and run `claude auth login` in Terminal to see Claude usage.");
  const runQuery = query || (await import("@anthropic-ai/claude-agent-sdk")).query;
  const prompt = usagePrompt();
  const abortController = new AbortController();
  const run = runQuery({
    prompt,
    options: claudeCodeInfoOptions({ executablePath, env, appVersion, abortController }),
  });
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Claude Code did not report usage in time.")), timeoutMs);
  });
  try {
    return await Promise.race([readUsageReport(run, prompt), timeout]);
  } catch (error) {
    const message = String(error?.message || error || "").trim();
    throw new Error(message ? `Claude Code usage failed: ${message}` : "Claude Code usage failed.");
  } finally {
    clearTimeout(timer);
    prompt.close();
    try {
      run.close?.();
    } catch { /* The process may already be gone. */ }
    abortController.abort();
  }
}
