export function requiredSelectDefaults(database, source = {}) {
  const data = source && typeof source === "object" ? { ...source } : {};

  for (const property of database?.properties || []) {
    if (!property.required || data[property.key] !== undefined) continue;
    const options = Array.isArray(property.config?.options) ? property.config.options : [];
    if (property.type === "select" && options[0] !== undefined) {
      data[property.key] = String(options[0]);
    }
  }

  return data;
}
