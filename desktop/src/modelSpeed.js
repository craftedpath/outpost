/**
 * Pi's model catalog (checked through 1.5.2) does not retain OpenAI service tiers. These exact
 * model IDs supplement it with documented Fast support, without admitting
 * future models by family name. Explicit catalog metadata takes precedence.
 * Sources: developers.openai.com/codex/speed and /api/docs/guides/fast-mode.
 */
const OPENAI_FAST_MODELS = new Set([
  "gpt-5.4", "gpt-5.5", "gpt-5.6-luna", "gpt-5.6-sol", "gpt-5.6-terra",
  "gpt-6-astra", "gpt-6-luna", "gpt-6-sol", "gpt-6.1-sol", "gpt-6.1-terra",
]);

export function supportsSpeedTransport(model = {}) {
  const provider = model.provider || model.providerId;
  if (provider === "openai-codex" || provider === "codex") return !model.api || model.api === "openai-codex-responses";
  return provider === "openai" && (!model.api || model.api === "openai-responses");
}

export function modelSpeedAvailability(model = {}) {
  if (!supportsSpeedTransport(model)) {
    return { status: "unsupported", detail: "Fast isn't available for this provider connection in Outpost." };
  }
  const tiers = model.service_tiers ?? model.serviceTiers ?? model.additional_speed_tiers;
  if (Array.isArray(tiers)) {
    const fast = tiers.map((tier) => typeof tier === "string" ? tier : tier?.id).find((tier) => tier === "priority" || tier === "fast");
    return fast
      ? { status: "supported", tier: "priority", detail: "" }
      : { status: "unsupported", detail: "Fast isn't available for this model." };
  }
  if (model.supportsFast === false) return { status: "unsupported", detail: "Fast isn't available for this model." };
  if (OPENAI_FAST_MODELS.has(model.id || model.value)) return { status: "supported", tier: "priority", detail: "" };
  return { status: "unknown", detail: "Fast availability has not been verified for this model. Standard still works." };
}

export function withModelSpeedOption(model, providerId) {
  const speedAvailability = model.speedAvailability || modelSpeedAvailability({ ...model, provider: providerId });
  return { ...model, supportsFast: speedAvailability.status === "supported", speedAvailability };
}

export function isSpeedUnavailableError(error) {
  const text = String(error?.message || error || "");
  return /Fast (?:isn't|is not) available/i.test(text)
    || (/(?:service[_\s-]?tier|priority (?:processing|tier)|fast mode)/i.test(text)
      && /unsupported|not supported|not available|unavailable|invalid|not allowed|not authorized|not eligible|permission|access denied/i.test(text));
}

export function appendSpeedFallbackNotice(conversation, event) {
  const id = `speed-fallback-${event.runId}`;
  const messages = conversation.messages || [];
  if (messages.some((message) => message.id === id)) return conversation;
  const notice = { id, author: "speed-fallback", runId: event.runId, text: "Fast was requested, but the provider served Standard speed for this reply.", time: "Now" };
  const index = messages.findIndex((message) => message.runId === event.runId && message.author === "bot");
  return { ...conversation, messages: index < 0 ? [...messages, notice] : [...messages.slice(0, index), notice, ...messages.slice(index)] };
}
