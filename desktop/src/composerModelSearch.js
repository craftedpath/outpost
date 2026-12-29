export function filterComposerModelGroups(groups = [], query = "", providerId = "") {
  const scoped = providerId ? groups.filter((group) => group.id === providerId) : groups;
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) {
    return scoped;
  }

  return scoped.flatMap((group) => {
    const providerMatches = [group.id, group.label].some((part) => String(part || "").toLowerCase().includes(needle));
    const models = providerMatches
      ? group.models
      : group.models.filter((model) => [model.value, model.label, model.description].some((part) => String(part || "").toLowerCase().includes(needle)));

    return models.length ? [{ ...group, models }] : [];
  });
}
