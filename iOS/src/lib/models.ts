import type { Catalog, ModelChoice } from "./types";

/** Drops the "GPT-" prefix, as the desktop composer does, so model names fit the toolbar. */
export function compactModelLabel(label = "") {
  return label.replace(/^GPT-/i, "");
}

export function effortLabel(choice: ModelChoice, catalog: Catalog | null) {
  return catalog?.efforts.find((option) => option.value === choice.effort)?.label || "Medium";
}

/** Fast applies only to models the desktop marks as fast-capable. */
export function supportsFast(choice: ModelChoice, catalog: Catalog | null) {
  const model = catalog?.groups.find((group) => group.id === choice.providerId)?.models.find((option) => option.value === choice.model);
  return Boolean(model?.supportsFast) && Boolean(catalog?.speeds?.length);
}
