export const DEFAULT_OPENROUTER_IMAGE_MODEL = "openai/gpt-image-1-mini";

export function normalizeOpenRouterImageModel(value) {
  return typeof value === "string" && /^[\w.-]+\/[\w.-]+$/.test(value) ? value : DEFAULT_OPENROUTER_IMAGE_MODEL;
}

/**
 * Who makes images. Automatic uses the chat's own ChatGPT or Antigravity
 * account. OpenRouter runs on the user's own key, so it is used only when chosen.
 */
export const IMAGE_PROVIDERS = [
  { value: "auto", label: "Automatic" },
  { value: "openai-codex", label: "Codex" },
  { value: "google-antigravity", label: "Google Antigravity" },
  { value: "openrouter", label: "OpenRouter", explicitOnly: true },
];

export function normalizeImageProvider(value) {
  return IMAGE_PROVIDERS.some((provider) => provider.value === value) ? value : "auto";
}
