import { modelSpeedAvailability } from "../../src/modelSpeed.js";

export const LEGACY_PROVIDER_IDS = {
  codex: "openai-codex",
  antigravity: "google",
  cursor: "openai-codex",
  "meta-ai": "meta",
};

export const FEATURED_PROVIDER_IDS = [
  "openai-codex",
  "anthropic",
  "openai",
  "google",
  "meta",
  "fireworks",
  "openrouter",
];

export const AI_PROVIDERS = [
  {
    value: "openai-codex",
    label: "OpenAI Codex",
    description: "Sign in with ChatGPT and run Codex models through your installed Codex",
    requiresApiKey: false,
    requiresConnection: true,
    apiKeyPlaceholder: "",
    baseUrl: null,
    connectionLabel: "Sign in with ChatGPT",
    connectionHint: "Opens ChatGPT sign-in and uses your Codex plan for agent runs.",
    connectionReadyLabel: "ChatGPT account connected",
    connectionPendingLabel: "Waiting for ChatGPT sign-in…",
  },
  {
    value: "anthropic",
    label: "Anthropic",
    description: "Claude models with an Anthropic API key",
    requiresApiKey: true,
    apiKeyPlaceholder: "sk-ant-…",
    baseUrl: "https://api.anthropic.com",
  },
  {
    value: "openai",
    label: "OpenAI",
    description: "OpenAI API key models",
    requiresApiKey: true,
    apiKeyPlaceholder: "sk-…",
    baseUrl: "https://api.openai.com/v1",
  },
  {
    value: "google",
    label: "Google",
    description: "Gemini with a Google AI API key",
    requiresApiKey: true,
    apiKeyPlaceholder: "AIza…",
    baseUrl: "https://generativelanguage.googleapis.com",
  },
  {
    value: "meta",
    label: "Meta",
    description: "Muse Spark with a Meta Model API key",
    requiresApiKey: true,
    apiKeyPlaceholder: "LLM|…",
    baseUrl: "https://api.meta.ai/v1",
  },
  {
    value: "fireworks",
    label: "Fireworks AI",
    description: "Fireworks serverless models through Pi",
    requiresApiKey: true,
    apiKeyPlaceholder: "fw_…",
    baseUrl: "https://api.fireworks.ai/inference/v1",
  },
  {
    value: "openrouter",
    label: "OpenRouter",
    description: "OpenRouter catalog through Pi",
    requiresApiKey: true,
    apiKeyPlaceholder: "sk-or-v1-…",
    baseUrl: "https://openrouter.ai/api/v1",
  },
];

export function migrateProviderId(providerId) {
  const id = String(providerId || "").trim();
  return LEGACY_PROVIDER_IDS[id] || id;
}

/**
 * OpenAI's own Sign in with ChatGPT (subscription sharing) once saved an OAuth
 * credential under `openai`. That route rejects hosted tools such as image
 * generation, so `openai` takes API keys only and ChatGPT sign-in is `openai-codex`
 * again. Returns null when nothing changes, else the provider runs should use
 * once that credential is deleted.
 */
export function retiredOpenAiSignIn({ credential, hasApiKey = false, providerId = "" } = {}) {
  if (credential?.type !== "oauth") return null;
  return { providerId: migrateProviderId(providerId) === "openai" && !hasApiKey ? "openai-codex" : providerId };
}

export function connectedAiProviderIds(status = {}) {
  return [...new Set((status.savedProviderIds || []).map(migrateProviderId).filter(Boolean))];
}

export function hasConnectedAiProvider(status = {}) {
  return connectedAiProviderIds(status).length > 0 || Boolean(status.configured);
}

export function providerReadyToRun(status = {}, providerId) {
  const id = migrateProviderId(providerId || status.providerId);
  if (!id) return false;
  if (connectedAiProviderIds(status).includes(id)) return true;
  return Boolean(status.configured) && migrateProviderId(status.providerId) === id;
}

export function providerDefinition(providerId) {
  const id = migrateProviderId(providerId);
  return AI_PROVIDERS.find((provider) => provider.value === id) || AI_PROVIDERS[0];
}

/**
 * Featured providers keep Outpost's label. Pi renames providers between
 * releases (1.x calls `openai-codex` "OpenAI Codex (legacy)"), and that
 * wording should not leak into Settings or the model picker.
 */
export function providerLabel(providerId, liveName = "") {
  const id = migrateProviderId(providerId);
  return AI_PROVIDERS.find((provider) => provider.value === id)?.label || liveName || id;
}

export function defaultModels(_providerId) {
  return [];
}

export function maskedApiKey(providerId, apiKey) {
  const value = String(apiKey || "").trim();
  if (!value) return null;
  const id = migrateProviderId(providerId);
  const prefix = id === "fireworks"
    ? "fw_"
    : id === "openrouter"
      ? "sk-or-"
      : id === "anthropic"
        ? "sk-ant-"
        : id === "meta"
          ? (value.startsWith("LLM|") ? "LLM|" : "key_")
          : "key_";
  return `${prefix}••••••••${value.slice(-4)}`;
}

/**
 * Providers Outpost once seeded into `models.json` and removes on startup:
 * `meta-ai`, which Pi now ships built in as `meta`, and `orbit`, the retired
 * hosted Outpost AI gateway.
 */
export const RETIRED_SEEDED_PROVIDER_IDS = ["meta-ai", "orbit"];

const PI_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

/**
 * Outpost's composer tops out at one "Max" option, sent as `xhigh`. Pi treats
 * `xhigh` and `max` as separate opt-in levels, so a model that opts into `max`
 * gets it; Pi clamps every other level to what the model supports.
 */
export function piThinkingLevel(model, effort) {
  if (!PI_THINKING_LEVELS.includes(effort)) return undefined;
  if (effort === "xhigh" && model?.thinkingLevelMap?.max) return "max";
  return effort;
}

export function piModelOption(model = {}) {
  const inputs = Array.isArray(model.input) ? model.input : [];
  const supportsImageInput = inputs.includes("image");
  const speedAvailability = modelSpeedAvailability(model);
  const contextLength = Number(model.contextWindow || model.contextLength || 0);
  const context = Number.isFinite(contextLength) && contextLength >= 1_000
    ? `${Math.round(contextLength / 1_000)}K context`
    : "";
  return {
    value: model.id,
    label: model.name || String(model.id || "").split("/").pop() || model.id,
    description: [supportsImageInput ? "Vision + tools" : "Tools", context].filter(Boolean).join(" · "),
    supportsImageInput,
    supportsFast: speedAvailability.status === "supported",
    speedAvailability,
  };
}

export function piProviderGroup(provider, models = []) {
  return {
    id: provider.id || provider.value,
    label: providerLabel(provider.id || provider.value, provider.name || provider.label),
    models: models.map(piModelOption),
  };
}

export function featuredAndConnectedProviders(piProviders = [], connectedIds = []) {
  const connected = new Set((connectedIds || []).map(migrateProviderId));
  const byId = new Map((piProviders || []).map((provider) => [provider.id, provider]));
  const ids = [...FEATURED_PROVIDER_IDS];
  for (const id of connected) {
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids.map((id) => {
    const live = byId.get(id);
    const featured = AI_PROVIDERS.find((provider) => provider.value === id);
    if (featured) {
      return {
        ...featured,
        auth: live?.auth || null,
      };
    }
    if (!live) return null;
    return {
      value: live.id,
      label: live.name || live.id,
      description: "Pi provider",
      requiresApiKey: Boolean(live.auth?.apiKey),
      requiresConnection: Boolean(live.auth?.oauth) && !live.auth?.apiKey,
      apiKeyPlaceholder: "key_…",
      baseUrl: null,
      auth: live.auth,
    };
  }).filter(Boolean);
}

export const CODEX_MODELS = [];
export const FIREWORKS_MODELS = [];
export const CURSOR_MODELS = [];
