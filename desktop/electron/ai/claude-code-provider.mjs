/**
 * Claude Code runs as its own runtime beside Pi. Outpost drives the user's own
 * installed `claude` program, which the user signs in to through Anthropic's
 * `claude auth login`; Outpost never offers a Claude sign-in, reads Claude
 * credentials, or bills for Claude usage.
 */
export const CLAUDE_CODE_PROVIDER_ID = "claude-code";
export const CLAUDE_CODE_DEFAULT_MODEL = "default";
export const CLAUDE_CODE_LOGIN_COMMAND = "claude auth login";
export const CLAUDE_CODE_INSTALL_URL = "https://code.claude.com/docs/en/setup";

const THREAD_PREFIX = "claude-code:";

export const CLAUDE_CODE_PROVIDER = {
  value: CLAUDE_CODE_PROVIDER_ID,
  label: "Claude Code",
  description: "Runs your installed Claude Code, signed in with your own Claude account",
  requiresApiKey: false,
  requiresConnection: false,
  baseUrl: null,
};

/** Aliases the `claude` program resolves to the latest model in each family. */
export const CLAUDE_CODE_MODELS = [
  { value: CLAUDE_CODE_DEFAULT_MODEL, label: "Claude Code default", description: "The model set in Claude Code", supportsImageInput: true },
  { value: "fable", label: "Fable", description: "Claude Code alias · Vision + tools", supportsImageInput: true },
  { value: "opus", label: "Opus", description: "Claude Code alias · Vision + tools", supportsImageInput: true },
  { value: "sonnet", label: "Sonnet", description: "Claude Code alias · Vision + tools", supportsImageInput: true },
  { value: "haiku", label: "Haiku", description: "Claude Code alias · Vision + tools", supportsImageInput: true },
];

/**
 * The model choices with the versions the user's `claude` resolves them to:
 * "Fable 5.2 (default)", "Opus 5.5". `name` is the default row's model without
 * the "(default)" mark, for places with room for a model and nothing else.
 * Until `claude` has reported its models the plain alias labels stand.
 */
export function claudeCodeModels(claudeCode = {}) {
  const names = claudeCode?.modelNames || {};
  return CLAUDE_CODE_MODELS.map((option) => {
    const name = String(names[option.value] || "").trim();
    if (!name) return option;
    return option.value === CLAUDE_CODE_DEFAULT_MODEL
      ? { ...option, label: `${name} (default)`, name }
      : { ...option, label: name };
  });
}

const EFFORT_BY_REASONING = {
  off: "low",
  minimal: "low",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  max: "max",
};

export function isClaudeCodeProvider(providerId) {
  return String(providerId || "").trim() === CLAUDE_CODE_PROVIDER_ID;
}

/** `undefined` leaves the choice to Claude Code's own model setting. */
export function claudeCodeModel(model) {
  const value = String(model || "").trim();
  return !value || value === CLAUDE_CODE_DEFAULT_MODEL ? undefined : value;
}

export function claudeCodeEffort(reasoningEffort) {
  return EFFORT_BY_REASONING[String(reasoningEffort || "").trim()];
}

/**
 * Outpost threads store one resumable id. Claude Code sessions are tagged so a
 * thread that moves between Pi and Claude Code never hands one runtime the
 * other's session.
 */
export function claudeCodeThreadId(sessionId) {
  const id = String(sessionId || "").trim();
  return id ? `${THREAD_PREFIX}${id}` : "";
}

export function claudeCodeSessionId(threadId) {
  const value = String(threadId || "").trim();
  return value.startsWith(THREAD_PREFIX) ? value.slice(THREAD_PREFIX.length) : "";
}

/**
 * Side jobs (titles, commit messages, learning review) run on Pi, never on the
 * user's Claude plan. After a Claude Code run they move to the default Pi
 * provider, or the first other connected one; "" when none is connected.
 */
export function sideJobProviderId(providerId, status = {}) {
  if (!isClaudeCodeProvider(providerId) && providerId !== "grok-build") return providerId;
  return [status.providerId, ...(status.savedProviderIds || [])].find((id) => id && id !== "grok-build" && !isClaudeCodeProvider(id)) || "";
}

export function claudeCodeReady(status = {}) {
  return Boolean(status?.installed && status?.signedIn);
}

/**
 * Refreshes the Pi snapshot and Claude Code's status side by side. Claude Code
 * does not need Pi, so a Pi host that fails to start must not leave a run
 * reading Claude Code's initial signed-out status. Pi errors still throw once
 * Claude Code's check has finished.
 */
export async function refreshProviderStatus({ readPiSnapshot, claudeCodeStatus, force = false }) {
  const [pi] = await Promise.allSettled([readPiSnapshot(), claudeCodeStatus.refresh({ force })]);
  if (pi.status === "rejected") throw pi.reason;
  return pi.value;
}

/** Why a run cannot start on `providerId`, in words the user can act on. */
export function providerNotReadyMessage(providerId, label, claudeCode = {}) {
  if (!isClaudeCodeProvider(providerId)) return `Connect ${label || "a model provider"} in Settings, then try again.`;
  if (!claudeCode.installed) return "Outpost couldn't find Claude Code on this Mac. Install it, then try again.";
  return `Claude Code isn't signed in. Run \`${CLAUDE_CODE_LOGIN_COMMAND}\` in Terminal, then try again.`;
}

/** The Claude Code model group when the user's `claude` is ready; otherwise none. */
export function claudeCodeProviderGroups(claudeCode = {}) {
  return claudeCodeReady(claudeCode)
    ? [{ id: CLAUDE_CODE_PROVIDER_ID, label: CLAUDE_CODE_PROVIDER.label, models: claudeCodeModels(claudeCode) }]
    : [];
}

/**
 * The Work default when Claude Code is the saved provider. A saved Claude Code
 * default whose `claude` is signed out falls back to the first connected Pi
 * provider, so Settings still has a default to show and change.
 */
function withClaudeCodeDefault(status, groups, ready, selection) {
  if (!isClaudeCodeProvider(selection.providerId)) return status;
  if (ready) {
    const models = claudeCodeModels(status.claudeCode);
    const model = models.some((option) => option.value === selection.model)
      ? selection.model
      : CLAUDE_CODE_DEFAULT_MODEL;
    return {
      ...status,
      providerId: CLAUDE_CODE_PROVIDER_ID,
      providerLabel: CLAUDE_CODE_PROVIDER.label,
      configured: true,
      model,
      modelLabel: models.find((option) => option.value === model).label,
      models,
      catalog: models,
      source: "claude-code",
    };
  }
  const fallback = groups.find((group) => (status.savedProviderIds || []).includes(group.id) && group.models?.length);
  if (!fallback) return { ...status, configured: false };
  return {
    ...status,
    providerId: fallback.id,
    providerLabel: fallback.label || status.providerLabel,
    configured: true,
    model: fallback.models[0].value,
    modelLabel: fallback.models[0].label || null,
    models: fallback.models,
    catalog: fallback.models,
  };
}

/**
 * Adds Claude Code to Outpost's provider status when the user's own `claude` is
 * installed and signed in, so the composer can pick it and runs can route to it.
 * `selection` is the saved Work default, which may name Claude Code.
 */
export function withClaudeCodeStatus(status = {}, claudeCode = {}, selection = {}) {
  const summary = {
    installed: Boolean(claudeCode.installed),
    signedIn: Boolean(claudeCode.signedIn),
    version: claudeCode.version || "",
    authMethod: claudeCode.authMethod || "",
    modelNames: claudeCode.modelNames || {},
    error: claudeCode.error || "",
    update: claudeCode.update || null,
  };
  const groups = (status.providerGroups || []).filter((group) => group.id !== CLAUDE_CODE_PROVIDER_ID);
  const saved = (status.savedProviderIds || []).filter((id) => id !== CLAUDE_CODE_PROVIDER_ID);
  const ready = claudeCodeReady(summary);
  const next = ready
    ? {
      ...status,
      providerGroups: [...groups, ...claudeCodeProviderGroups(summary)],
      savedProviderIds: [...saved, CLAUDE_CODE_PROVIDER_ID],
      claudeCode: summary,
    }
    : { ...status, providerGroups: groups, savedProviderIds: saved, claudeCode: summary };
  return withClaudeCodeDefault(next, groups, ready, selection);
}
