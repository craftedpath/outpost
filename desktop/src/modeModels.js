export const MODEL_EFFORTS = [
  { value: "minimal", label: "Minimal", detail: "Less reasoning for routine actions" },
  { value: "low", label: "Low", detail: "Fast answers for straightforward work" },
  { value: "medium", label: "Medium", detail: "Balanced reasoning for everyday tasks" },
  { value: "high", label: "High", detail: "More time for difficult, multi-step work" },
  { value: "xhigh", label: "Max", detail: "Maximum reasoning for the hardest tasks" },
];

export function grokEffortValue(choices = [], effort) {
  return choices.find(value => value.toLowerCase() === effort)
    || (effort === "xhigh" ? choices.find(value => value.toLowerCase() === "max") : undefined);
}

export function modelEffortOptions(model) {
  if (model?.providerId !== "grok-build") return MODEL_EFFORTS;
  return MODEL_EFFORTS.filter(option => grokEffortValue(model.efforts, option.value));
}

export function storedModeModel(providerId, model) {
  const nextProviderId = String(providerId || "").trim();
  const nextModel = String(model || "").trim();
  if (!nextProviderId || !nextModel) return { providerId: "", model: "" };
  return { providerId: nextProviderId, model: nextModel };
}

export function listedModeModel(selection = {}, groups = []) {
  const stored = storedModeModel(selection.providerId, selection.model);
  if (!stored.model || !Array.isArray(groups) || !groups.length) return stored;
  const group = groups.find((item) => item.id === stored.providerId);
  const found = (group?.models || []).some((item) => item.value === stored.model || item.id === stored.model);
  return found ? stored : { providerId: "", model: "" };
}

export function resolveWorkDefaultModel(connection = {}) {
  return storedModeModel(connection.providerId, connection.model);
}

export function resolveCodeDefaultModel(preferences = {}, work = {}, groups = []) {
  const listed = listedModeModel({
    providerId: preferences.codeProviderId,
    model: preferences.codeModel,
  }, groups);
  if (listed.model) return listed;
  const stored = storedModeModel(preferences.codeProviderId, preferences.codeModel);
  if (stored.model && !groups.length) return stored;
  return storedModeModel(work.providerId, work.model);
}

export function resolveConversationRunModel(conversation, modeDefault = {}) {
  if (conversation?.model) {
    return storedModeModel(conversation.providerId || modeDefault.providerId, conversation.model);
  }
  return storedModeModel(modeDefault.providerId, modeDefault.model);
}
