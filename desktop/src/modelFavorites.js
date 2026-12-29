/**
 * Saved favorite models: an ordered list of distinct provider + model pairs
 * pinned to the top of the model picker across providers.
 */

export const FAVORITES_PROVIDER_ID = "__favorites__";

export function favoriteModelKey(providerId, model) {
  const provider = String(providerId || "").trim();
  const id = String(model || "").trim();
  return provider && id ? `${provider}/${id}` : "";
}

export function normalizeFavoriteModels(value) {
  const seen = new Set();
  const favorites = [];
  for (const entry of Array.isArray(value) ? value : []) {
    const providerId = String(entry?.providerId || "").trim();
    const model = String(entry?.model || "").trim();
    const key = favoriteModelKey(providerId, model);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    favorites.push({ providerId, model });
  }
  return favorites;
}

export function isFavoriteModel(favorites, providerId, model) {
  const target = favoriteModelKey(providerId, model);
  if (!target) return false;
  return normalizeFavoriteModels(favorites).some(
    (entry) => favoriteModelKey(entry.providerId, entry.model) === target,
  );
}

export function toggleFavoriteModel(favorites, providerId, model) {
  const provider = String(providerId || "").trim();
  const id = String(model || "").trim();
  const target = favoriteModelKey(provider, id);
  const current = normalizeFavoriteModels(favorites);
  if (!target) return current;
  const exists = current.some((entry) => favoriteModelKey(entry.providerId, entry.model) === target);
  if (exists) {
    return current.filter((entry) => favoriteModelKey(entry.providerId, entry.model) !== target);
  }
  return [...current, { providerId: provider, model: id }];
}

export function moveFavoriteModel(favorites, providerId, model, direction, visibleKeys = null) {
  const current = normalizeFavoriteModels(favorites);
  const targetKey = favoriteModelKey(providerId, model);
  const index = current.findIndex((entry) => favoriteModelKey(entry.providerId, entry.model) === targetKey);
  if (index === -1 || (direction !== -1 && direction !== 1)) return current;
  let destination = index + direction;
  while (
    destination >= 0
    && destination < current.length
    && visibleKeys
    && !visibleKeys.has(favoriteModelKey(current[destination].providerId, current[destination].model))
  ) {
    destination += direction;
  }
  if (destination < 0 || destination >= current.length) return current;
  const next = [...current];
  const [moved] = next.splice(index, 1);
  next.splice(destination, 0, moved);
  return next;
}

export function resolveFavoriteModelItems(groups = [], favorites = []) {
  const byKey = new Map();
  for (const group of Array.isArray(groups) ? groups : []) {
    for (const model of group?.models || []) {
      const key = favoriteModelKey(group.id, model.value);
      if (key && !byKey.has(key)) {
        byKey.set(key, { providerId: group.id, providerLabel: group.label, model });
      }
    }
  }
  return normalizeFavoriteModels(favorites)
    .map((entry) => byKey.get(favoriteModelKey(entry.providerId, entry.model)) || null)
    .filter(Boolean);
}
