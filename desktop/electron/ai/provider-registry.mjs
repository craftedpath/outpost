import { CLAUDE_CODE_PROVIDER, isClaudeCodeProvider } from "./claude-code-provider.mjs";
import { AI_PROVIDERS as PI_PROVIDERS, providerDefinition as piProviderDefinition } from "./pi-providers.mjs";

export {
  CODEX_MODELS,
  CURSOR_MODELS,
  FEATURED_PROVIDER_IDS,
  FIREWORKS_MODELS,
  LEGACY_PROVIDER_IDS,
  RETIRED_SEEDED_PROVIDER_IDS,
  defaultModels,
  featuredAndConnectedProviders,
  hasConnectedAiProvider,
  maskedApiKey,
  migrateProviderId,
  connectedAiProviderIds,
  providerReadyToRun,
  retiredOpenAiSignIn,
  piModelOption,
  piProviderGroup,
} from "./pi-providers.mjs";

export const GROK_PROVIDER = {
  value: "grok-build",
  label: "Grok Build",
  description: "Sign in or use a personal API key",
  requiresConnection: true,
  connectionLabel: "Sign in with Grok Build",
  connectionHint: "Browser sign-in creates a personal API key for Outpost. Your account’s usage limits and charges apply.",
  connectionPendingLabel: "Connecting to Grok Build…",
  connectionReadyLabel: "Grok Build connected",
  apiKeyPlaceholder: "Personal API key",
};

export const AI_PROVIDERS = [...PI_PROVIDERS, GROK_PROVIDER];

export const ANTIGRAVITY_PROVIDER = {
  value: "google-antigravity",
  label: "Google Antigravity",
  description: "Use your Google account with the Antigravity CLI",
  requiresConnection: true,
  requiresApiKey: false,
  connectionLabel: "Sign in with Google",
  connectionHint: "Requires the current Antigravity CLI. Opens Google sign-in in your browser.",
  connectionPendingLabel: "Waiting for Google sign-in…",
  connectionReadyLabel: "Google account connected",
  baseUrl: null,
};

export function isAntigravityProvider(id) {
  return id === ANTIGRAVITY_PROVIDER.value;
}
export function providerDefinition(providerId) {
  if (providerId === GROK_PROVIDER.value) return GROK_PROVIDER;
  if (isAntigravityProvider(providerId)) return ANTIGRAVITY_PROVIDER;
  return isClaudeCodeProvider(providerId) ? CLAUDE_CODE_PROVIDER : piProviderDefinition(providerId);
}
