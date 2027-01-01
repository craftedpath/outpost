import { AI_PROVIDERS } from "../electron/ai/provider-registry.mjs";
import { CLAUDE_CODE_PROVIDER } from "../electron/ai/claude-code-provider.mjs";

const MODEL_HOST_PROVIDER_IDS = new Set(["fireworks", "openrouter"]);

/**
 * Providers are grouped by how the user pays for them: an existing plan, a
 * lab's own API key, or a host that serves many labs' models. Settings >
 * Providers and first-run setup both read this, so they always match.
 */
export const PROVIDER_SECTIONS = [
  { id: "subscriptions", label: "Subscriptions", choice: "A plan I already have", question: "Which plan do you have?" },
  { id: "api-keys", label: "API keys", choice: "My own API key", question: "Whose API key?" },
  { id: "model-hosts", label: "Model hosts", choice: "A model host", question: "Which host?" },
];

export function providerSectionId(provider) {
  if (provider?.value === CLAUDE_CODE_PROVIDER.value || provider?.requiresConnection) return "subscriptions";
  if (MODEL_HOST_PROVIDER_IDS.has(provider?.value)) return "model-hosts";
  return "api-keys";
}

/**
 * The short line beside a plan in setup: how Outpost reaches it. Claude Code is
 * the user's own `claude` CLI; Outpost never signs anyone in to Claude. API keys need none.
 */
export function providerConnectHint(provider) {
  if (provider?.value === CLAUDE_CODE_PROVIDER.value) return "Uses your Claude Code CLI";
  if (provider?.value === "openai-codex") return "Sign in with ChatGPT";
  if (provider?.value === "grok-build") return "Sign in with Grok Build";
  if (provider?.requiresConnection) return "Sign in";
  return "";
}

function listOf(labels) {
  if (labels.length < 2) return labels.join("");
  return `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}`;
}

/**
 * Setup asks how someone pays for AI first, then shows only that group's
 * providers. Subscriptions put Claude Code beside the Pi sign-in providers.
 * Each section carries its own `options`; the section choice's hint names them.
 */
export function setupProviderSections(providers = AI_PROVIDERS) {
  // Outpost comes with the Outpost account itself, so it is never one of the accounts to add.
  const addable = providers.filter((provider) => provider.value !== "orbit");
  const all = [...addable.filter((provider) => provider.requiresConnection), CLAUDE_CODE_PROVIDER, ...addable.filter((provider) => !provider.requiresConnection)];
  return PROVIDER_SECTIONS.map((section) => {
    const options = all
      .filter((provider) => providerSectionId(provider) === section.id)
      .map((provider) => ({ value: provider.value, label: provider.label, hint: providerConnectHint(provider) }));
    return { ...section, value: section.id, hint: listOf(options.map((option) => option.label)), options };
  }).filter((section) => section.options.length > 0);
}

/** The setup section a provider belongs to, defaulting to subscriptions. */
export function setupSectionFor(providerId, sections = setupProviderSections()) {
  return sections.find((section) => section.options.some((option) => option.value === providerId)) || sections[0];
}

/**
 * The accounts Add an account offers, besides Outpost itself. Outpost is for people
 * with a plan, not API keys: ChatGPT and Claude Code sign in with a plan the
 * user already pays for, and OpenRouter is one account for every model and
 * image model. Antigravity signs in with its own CLI.
 */
export const DESKTOP_ACCOUNT_IDS = ["openai-codex", "claude-code", "google-antigravity", "grok-build", "openrouter"];

export function addableAccountIds() {
  return DESKTOP_ACCOUNT_IDS;
}
