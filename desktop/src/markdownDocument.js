function capabilityName(capability) {
  return String(capability?.name || capability || "").trim();
}

export function markdownDocumentCapability(database) {
  return (database?.capabilities || []).find((capability) => capabilityName(capability) === "rich_document") || null;
}

export function isMarkdownDocumentDatabase(database) {
  return Boolean(markdownDocumentCapability(database));
}

function propertyText(property) {
  return `${property?.key || ""} ${property?.name || ""} ${property?.description || ""}`.toLowerCase();
}

function configuredProperty(database, configKey) {
  const capability = markdownDocumentCapability(database);
  const key = String(capability?.config?.[configKey] || "").trim();
  return key ? (database?.properties || []).find((property) => property.key === key) || null : null;
}

function matchingProperty(database, match) {
  return (database?.properties || []).find(match) || null;
}

export function markdownContentProperty(database) {
  return configuredProperty(database, "content_property")
    || matchingProperty(database, (property) => property.type === "long_text" && /\b(body|content|markdown|document)\b/i.test(propertyText(property)))
    || matchingProperty(database, (property) => property.type === "long_text");
}

export function documentInitialData(database, source = {}) {
  const data = source && typeof source === "object" ? { ...source } : {};
  for (const property of database?.properties || []) {
    if (!property.required || data[property.key] !== undefined) continue;
    const options = Array.isArray(property.config?.options) ? property.config.options : [];
    if (property.type === "select" && options[0] !== undefined) data[property.key] = String(options[0]);
  }
  return data;
}

/** Documents list newest first by last update; rows without a valid date sink to the bottom. */
export function newestDocumentsFirst(items = []) {
  const time = (item) => {
    const value = new Date(item?.updatedAt || "").getTime();
    return Number.isNaN(value) ? -Infinity : value;
  };
  return [...items].sort((a, b) => time(b) - time(a));
}

export function formatDocumentDate(value, now = new Date()) {
  const date = new Date(value || "");
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, date.getFullYear() === now.getFullYear()
    ? { month: "short", day: "numeric" }
    : { month: "short", day: "numeric", year: "numeric" });
}
