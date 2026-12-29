export function modelSupportsVision(model) {
  return model?.supportsImageInput === true;
}

export function enabledCatalog(models = [], disabledValues = []) {
  const disabled = new Set(disabledValues.filter(Boolean));
  return models.filter((model) => model?.value && !disabled.has(model.value));
}

export function visionCatalog(models = []) {
  return models.filter(modelSupportsVision);
}

const SPECIAL_PURPOSE = /(^|[-_/])(audio|realtime|tts|transcribe|whisper|embedding|embed|image|imagen|veo|moderation|search|computer-use|deep-research|robotics|live)([-_/]|$)/i;
const UNSTABLE = /(^|[-_/])(preview|exp|experimental|beta|alpha)([-_/]|$)/i;
const LIGHT = /(^|[-_/])(mini|nano|lite|flash|haiku|spark|small|tiny|instant)([-_/]|$)/i;

/**
 * The version a model id carries, as numbers to compare: `gpt-6.1-sol` is [6, 1],
 * `claude-opus-5-5` is [5, 5], `gemma-4-31b-it` is [4]. Reading stops at the first
 * word, size such as `31b`, or date, so a snapshot date never counts as a version.
 */
export function modelVersion(id) {
  const version = [];
  for (const token of String(id || "").toLowerCase().split(/[-_/:]/)) {
    if (/^\d+(\.\d+)*$/.test(token)) {
      if (token.length >= 4 && !token.includes(".")) break;
      version.push(...token.split(".").map(Number));
      continue;
    }
    if (version.length) break;
    const leading = token.match(/^[a-z]+(\d+(?:\.\d+)*)$/);
    if (leading) version.push(...leading[1].split(".").map(Number));
  }
  return version;
}

function compareVersions(a, b) {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (b[index] ?? -1) - (a[index] ?? -1);
    if (difference) return difference;
  }
  return 0;
}

/**
 * Provider catalogs arrive in alphabetical order, which puts the oldest models
 * first (gpt-4 before gpt-6). Sort newest version first; within a version, full
 * models before light ones; push previews, dated snapshots, and special-purpose
 * models (audio, image, search) to the end. Version numbers only compare within
 * a family, so free models (open weights such as Gemma) sit below paid ones when
 * the provider has both. The first model is then a sensible default for someone
 * who has not picked one. Takes Pi catalog entries (`id`, `cost`) or options (`value`).
 */
export function rankModelsNewestFirst(models = []) {
  const priced = models.some((model) => Number(model?.cost?.input) > 0);
  const keyed = models.map((model, index) => {
    const id = String(model?.value || model?.id || "");
    return {
      model,
      index,
      special: SPECIAL_PURPOSE.test(id) ? 1 : 0,
      free: priced && model?.cost && Number(model.cost.input) === 0 ? 1 : 0,
      unstable: UNSTABLE.test(id) || /(^|[-_])\d{6,8}([-_]|$)|(^|[-_])\d{2}-20\d{2}([-_]|$)/.test(id) ? 1 : 0,
      light: LIGHT.test(id) ? 1 : 0,
      version: modelVersion(id),
    };
  });
  keyed.sort((a, b) => (a.special - b.special)
    || (a.unstable - b.unstable)
    || (a.free - b.free)
    || compareVersions(a.version, b.version)
    || (a.light - b.light)
    || (a.index - b.index));
  return keyed.map((entry) => entry.model);
}

export function resolveListedModel(models = [], stored, fallback = null) {
  if (stored && models.some((model) => model.value === stored)) return stored;
  return models[0]?.value || fallback || null;
}

export function resolveHandoffModel(visionModels = [], stored) {
  return resolveListedModel(visionModels, stored);
}

export function nextDisabledModels(disabledValues = [], modelValue, enabled) {
  const next = new Set(disabledValues.filter(Boolean));
  if (enabled) next.delete(modelValue);
  else next.add(modelValue);
  return [...next];
}

export function modelNeedsComputerHandoff(model) {
  return Boolean(model) && model.supportsImageInput === false;
}

export const PROVIDER_CATALOG_TTL_MS = 6 * 60 * 60 * 1000;

export function providerCatalogNeedsRefresh(providerId, models, fallbackValues = [], fetchedAt = null, now = Date.now(), { force = false } = {}) {
  if (force) return true;
  if (!Array.isArray(models) || models.length === 0) return true;
  if (providerId === "fireworks" && models.some((model) => typeof model.supportsImageInput !== "boolean")) return true;
  if (providerId === "openrouter" && models.some((model) => model?.description === "Vision + tool calling · compatibility preview")) return true;
  if (!Number.isFinite(Number(fetchedAt)) || now - Number(fetchedAt) >= PROVIDER_CATALOG_TTL_MS) return true;
  return models.length === fallbackValues.length && models.every((model, index) => model.value === fallbackValues[index]);
}
