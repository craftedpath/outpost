export function selectTone(value) {
  const key = String(value || "").toLowerCase();
  if (["done", "solved", "resolved", "published", "active"].includes(key)) return "success";
  if (["blocked", "urgent", "paused"].includes(key)) return "danger";
  if (["in progress", "review", "high", "waiting on customer"].includes(key)) return "accent";
  if (["ready", "open", "normal"].includes(key)) return "ready";
  if (!key) return "empty";
  return "muted";
}

function propertyText(property) {
  return `${property?.key || ""} ${property?.name || ""} ${property?.description || ""}`;
}

function findProperty(database, pattern, fallbackTypes = []) {
  const properties = database?.properties || [];
  return properties.find((property) => pattern.test(propertyText(property)))
    || properties.find((property) => fallbackTypes.includes(String(property?.type || "").toLowerCase()))
    || null;
}

function databasesMatch(left, right) {
  return Boolean(left && right && ((left.id && left.id === right.id) || (left.slug && left.slug === right.slug)));
}

function databaseText(database) {
  return [database?.slug, database?.name, database?.pluralName, database?.templateKey].filter(Boolean).join(" ");
}

function relatedDatabaseLabel(database, pattern, fallbackKey) {
  const relations = [...(database?.relations || []), ...(database?.incomingRelations || [])];
  for (const relation of relations) {
    const candidates = [relation?.relatedDatabase, relation?.targetDatabase, relation?.sourceDatabase]
      .filter((candidate) => candidate && !databasesMatch(candidate, database));
    const semanticDatabase = candidates.find((candidate) => pattern.test(databaseText(candidate)));
    if (semanticDatabase?.name) return semanticDatabase.name;
  }
  const namedRelation = relations.find((relation) => pattern.test([
    relation?.slug,
    relation?.name,
    relation?.inverseName,
  ].filter(Boolean).join(" ")));
  const relatedDatabase = [namedRelation?.relatedDatabase, namedRelation?.targetDatabase, namedRelation?.sourceDatabase]
    .find((candidate) => candidate && !databasesMatch(candidate, database));
  return relatedDatabase?.name || namedRelation?.name || humanizeKey(fallbackKey);
}

function humanizeKey(value) {
  return String(value || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .trim();
}

export function workColumnLabels(database, { titleLabel = "" } = {}) {
  const priorityProperty = findProperty(database, /\b(priority|urgency)\b/i);
  const statusProperty = findProperty(database, /\b(status|state|stage|workflow)\b/i);
  const dueProperty = findProperty(database, /\b(due|deadline|target date)\b/i, ["date", "datetime"]);

  return {
    project: relatedDatabaseLabel(database, /\b(project|client|account)\b/i, "project"),
    title: titleLabel || database?.pluralName || database?.name || humanizeKey("work"),
    priority: priorityProperty?.name || humanizeKey("priority"),
    status: statusProperty?.name || humanizeKey("status"),
    due: dueProperty?.name || humanizeKey("due"),
  };
}

export function recordStatusValue(record) {
  const statusProperty = findProperty(record?.database, /\b(status|state|stage|workflow)\b/i);
  const persistentValue = statusProperty ? record?.data?.[statusProperty.key] : null;
  const value = persistentValue || record?.status || record?.state || "";
  const configuredValue = (statusProperty?.config?.options || []).find((option) => (
    String(option).toLowerCase() === String(value).toLowerCase()
  ));
  const displayValue = configuredValue || value;
  const canonicalLabels = {
    "in progress": "In Progress",
    "waiting on customer": "Waiting on Customer",
  };
  return canonicalLabels[String(displayValue).toLowerCase()] || displayValue;
}

export function recordPriorityValue(record) {
  const priorityProperty = findProperty(record?.database, /\b(priority|urgency)\b/i);
  const inferredEntry = Object.entries(record?.data || {}).find(([key]) => /priority/i.test(key));
  const persistentValue = priorityProperty ? record?.data?.[priorityProperty.key] : inferredEntry?.[1];
  const value = persistentValue || record?.priorityValue || record?.priorityLabel || "";
  const configuredValue = (priorityProperty?.config?.options || []).find((option) => (
    String(option).toLowerCase() === String(value).toLowerCase()
  ));
  return configuredValue || value;
}
