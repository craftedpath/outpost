import { migrateProviderId } from "./pi-providers.mjs";

function textFromAssistant(message) {
  if (!message) return "";
  if (typeof message.content === "string") return message.content;
  return (Array.isArray(message.content) ? message.content : [])
    .filter((item) => item?.type === "text")
    .map((item) => item.text || "")
    .join("");
}

export async function completeWithPi({
  modelRuntime,
  providerId,
  model,
  instructions = "",
  prompt,
  signal,
  reasoning,
  maxTokens,
} = {}) {
  if (!modelRuntime) throw new Error("A Pi model runtime is required.");
  const id = migrateProviderId(providerId);
  const resolved = modelRuntime.getModel(id, model)
    || (modelRuntime.getModels(id) || []).find((item) => item.id === model)
    || (modelRuntime.getAvailableSnapshot?.() || []).find((item) => item.provider === id)
    || null;
  if (!resolved) throw new Error("Connect a Pi provider in Settings first.");
  const result = await modelRuntime.completeSimple(resolved, {
    systemPrompt: instructions,
    messages: [{ role: "user", content: [{ type: "text", text: String(prompt || "") }], timestamp: Date.now() }],
  }, {
    signal,
    ...(reasoning ? { reasoning } : {}),
    ...(maxTokens ? { maxTokens } : {}),
  });
  if (result?.errorMessage) throw new Error(result.errorMessage);
  return textFromAssistant(result);
}
