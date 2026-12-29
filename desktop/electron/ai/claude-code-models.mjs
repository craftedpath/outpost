import { CLAUDE_CODE_DEFAULT_MODEL, CLAUDE_CODE_MODELS } from "./claude-code-provider.mjs";
import { claudeCodeInfoOptions } from "./claude-code-usage.mjs";

const DEFAULT_TIMEOUT_MS = 8_000;
const NAMES_TTL_MS = 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;

function text(value) {
  return String(value || "").trim();
}

/**
 * The `default` row is named "Default (recommended)", so its model comes from
 * the alias row that resolves to the same model id. Older `claude` versions
 * without `resolvedModel` name the model in a short description instead.
 */
function defaultModelName(row, models) {
  const twin = row.resolvedModel
    ? models.find((model) => model?.value !== CLAUDE_CODE_DEFAULT_MODEL && model?.resolvedModel === row.resolvedModel)
    : null;
  const description = text(row.description);
  return text(twin?.displayName) || (description.length <= 32 && !/[·(,]/u.test(description) ? description : "");
}

/**
 * Maps each model choice Outpost offers to the version `claude` resolves it to,
 * from the Agent SDK's `supportedModels()`: `{ default: "Fable 5.2", opus:
 * "Opus 5.5" }`. A choice `claude` does not list is left out.
 */
export function claudeCodeModelNames(models = []) {
  const rows = Array.isArray(models) ? models : [];
  const names = {};
  for (const { value } of CLAUDE_CODE_MODELS) {
    const row = rows.find((model) => model?.value === value);
    const name = row ? (value === CLAUDE_CODE_DEFAULT_MODEL ? defaultModelName(row, rows) : text(row.displayName)) : "";
    if (name) names[value] = name;
  }
  return names;
}

/**
 * Asks the user's own `claude` which models its choices resolve to. No prompt
 * is sent, so no model runs and nothing is billed.
 */
export async function loadClaudeCodeModelNames({
  executablePath,
  query,
  env = process.env,
  appVersion = "",
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  if (!executablePath) return {};
  const runQuery = query || (await import("@anthropic-ai/claude-agent-sdk")).query;
  let release = null;
  const closed = new Promise((resolve) => { release = resolve; });
  const prompt = { async* [Symbol.asyncIterator]() { await closed; } };
  const abortController = new AbortController();
  const run = runQuery({ prompt, options: claudeCodeInfoOptions({ executablePath, env, appVersion, abortController }) });
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Claude Code did not list its models in time.")), timeoutMs);
  });
  try {
    return claudeCodeModelNames(await Promise.race([run.supportedModels(), timeout]));
  } finally {
    clearTimeout(timer);
    release();
    try {
      run.close?.();
    } catch { /* The process may already be gone. */ }
    abortController.abort();
  }
}

/**
 * Reads the names once per `claude` version and sign-in, then again every hour
 * in case the plan's default changed. A failed read keeps the last names and
 * retries after five minutes, so a status check never waits on it twice in a row.
 */
export function createClaudeCodeModelNamesReader({
  load = loadClaudeCodeModelNames,
  appVersion = "",
  ttlMs = NAMES_TTL_MS,
  retryMs = RETRY_MS,
  now = Date.now,
} = {}) {
  let cached = { key: "", names: {}, readAt: 0, ttl: 0 };
  return async function readModelNames(status = {}) {
    if (!status.executable || !status.installed || !status.signedIn) return {};
    const key = [status.executable, status.version, status.authMethod].join("|");
    if (cached.key === key && now() - cached.readAt < cached.ttl) return cached.names;
    const fresh = await Promise.resolve(load({ executablePath: status.executable, appVersion })).catch(() => null);
    const known = fresh && Object.keys(fresh).length > 0;
    cached = {
      key,
      names: known ? fresh : (cached.key === key ? cached.names : {}),
      readAt: now(),
      ttl: known ? ttlMs : retryMs,
    };
    return cached.names;
  };
}
