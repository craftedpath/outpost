export function workDatabase(detail, catalog) {
  return detail?.tasks?.[0]?.database || catalog?.taskDatabase || null;
}

export function isServiceDatabase(database) {
  return database?.templateKey === "agency.service" || database?.slug === "service";
}

export function isProjectDatabase(database, catalog = null) {
  const project = catalog?.projectDatabase;
  return database?.templateKey === "agency.client"
    || database?.slug === "client"
    || Boolean(project && (database?.id === project.id || database?.slug === project.slug));
}

export function isWorkDatabase(database, catalog = null) {
  const work = catalog?.taskDatabase;
  return database?.templateKey === "agency.work"
    || database?.slug === "work"
    || Boolean(work && (database?.id === work.id || database?.slug === work.slug));
}

export function nestableProjectDatabases(catalog = null) {
  const work = catalog?.taskDatabase || null;
  const databases = [...(catalog?.databases || [])];
  if (work && !databases.some((database) => database.id === work.id || database.slug === work.slug)) {
    databases.unshift(work);
  }
  return databases.filter((database) => database && !isServiceDatabase(database) && !isProjectDatabase(database, catalog));
}

function hasFormBuilder(database) {
  return (database?.capabilities || []).some((capability) => (capability?.name || capability) === "form_builder");
}

export function persistentSpaceKind(database) {
  if (!database) return "";
  if (isWorkDatabase(database) || database.slug === "work" || database.templateKey === "agency.work") return "todos";
  if (database.slug === "document" || database.templateKey === "agency.document") return "documents";
  if (database.slug === "form" || database.templateKey === "agency.form" || hasFormBuilder(database)) return "forms";
  return "";
}

export function isPersistentProjectSpace(space) {
  if (!space || space.kind === "work") return false;
  return Boolean(space.kind === "canvases" || space.persistent || persistentSpaceKind(space.database));
}

export function persistentSpaceTitle(database) {
  if (persistentSpaceKind(database) === "todos") return "Todos";
  return database?.pluralName || database?.name || "";
}

export function defaultSpaceIcon(space) {
  if (space?.kind === "work") return "briefcase";
  if (space?.kind === "canvases") return "stack";
  const kind = persistentSpaceKind(space?.database);
  if (kind === "todos") return "check";
  if (kind === "documents") return "file";
  if (kind === "forms") return "clipboard";
  const slug = space?.database?.slug || "";
  if (slug === "support-request" || slug === "support") return "mail";
  if (slug === "sop") return "note";
  if (slug.includes("test")) return "puzzle";
  return "folder";
}

function withSpaceDefaults(space) {
  return {
    ...space,
    persistent: space.kind !== "work" && Boolean(space.persistent || persistentSpaceKind(space.database)),
    icon: space.icon || defaultSpaceIcon(space),
  };
}

export function databaseSpace(database, records = []) {
  return withSpaceDefaults({
    id: `database:${database.id}`,
    kind: "database",
    title: persistentSpaceTitle(database) || database.pluralName || database.name,
    count: records.length,
    items: records,
    database,
    icon: "",
    color: "",
  });
}

export function isPublishedCanvasRecord(record) {
  const kind = String(record?.kind || record?.data?.document_type || "").trim().toLowerCase();
  const url = String(record?.url || record?.data?.published_url || "").trim();
  return kind === "published canvas" && Boolean(url);
}

export function canvasSpace(database, records = []) {
  return withSpaceDefaults({
    id: `canvases:${database.id}`,
    kind: "canvases",
    title: "Canvases",
    count: records.length,
    items: records,
    database,
    icon: "stack",
    color: "",
    persistent: true,
  });
}

export function normalizeSpacePin(value) {
  if (!value || typeof value !== "object") return null;
  const id = String(value.id || "").trim();
  if (!id || value.kind === "work" || id.startsWith("work:")) return null;
  return {
    id,
    kind: value.kind === "canvases" || id.startsWith("canvases:") ? "canvases" : "database",
    title: String(value.title || "").trim(),
    icon: String(value.icon || "").trim(),
    color: String(value.color || "").trim(),
    archived: Boolean(value.archived),
    hidden: Boolean(value.hidden),
    database: value.database || null,
    count: Number(value.count) || 0,
    items: Array.isArray(value.items) ? value.items : [],
  };
}

export function normalizePinnedProjectSpaces(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([key, spaces]) => {
    const normalized = (Array.isArray(spaces) ? spaces : []).map(normalizeSpacePin).filter(Boolean);
    return key ? [[key, normalized]] : [];
  }));
}

export function spacePinsMatch(left, right) {
  if (!left || !right) return false;
  if (left.id && right.id && left.id === right.id) return true;
  return false;
}

export function projectSpacePin(pinnedProjectSpaces, projectKey, space) {
  return (pinnedProjectSpaces?.[projectKey] || []).find((item) => spacePinsMatch(item, space)) || null;
}

export function upsertProjectSpacePin(pinnedProjectSpaces, projectKey, space, patch = {}) {
  if (!projectKey || projectKey === ":") return pinnedProjectSpaces;
  const existing = pinnedProjectSpaces?.[projectKey] || [];
  const next = normalizeSpacePin({
    ...(existing.find((item) => spacePinsMatch(item, space)) || space),
    ...space,
    ...patch,
  });
  if (!next) return pinnedProjectSpaces;
  const pins = existing.filter((item) => !spacePinsMatch(item, space) && !spacePinsMatch(item, next));
  return { ...(pinnedProjectSpaces || {}), [projectKey]: [...pins, next] };
}

export function restoreProjectSpacePin(pinnedProjectSpaces, projectKey, space, previousPin = null) {
  if (!projectKey || projectKey === ":") return pinnedProjectSpaces;
  const existing = pinnedProjectSpaces?.[projectKey] || [];
  const pins = existing.filter((item) => !spacePinsMatch(item, space));
  if (previousPin) pins.push(previousPin);
  if (pins.length) return { ...(pinnedProjectSpaces || {}), [projectKey]: pins };
  const next = { ...(pinnedProjectSpaces || {}) };
  delete next[projectKey];
  return next;
}

export function applySpacePin(space, pin) {
  if (!pin) return space;
  const persistent = isPersistentProjectSpace(space);
  return {
    ...space,
    title: pin.title || space.title,
    icon: pin.icon || space.icon || defaultSpaceIcon(space),
    color: pin.color || space.color || "",
    archived: persistent ? false : Boolean(pin.archived),
    hidden: persistent ? false : Boolean(pin.hidden),
    persistent,
  };
}

export function mergeProjectSpaces(spaces, pinned = []) {
  const used = new Set();
  const merged = [];
  for (const space of spaces) {
    if (space.kind === "work" || space.id?.startsWith("work:")) continue;
    const pin = pinned.find((item) => spacePinsMatch(item, space));
    if (pin) used.add(pin);
    merged.push(withSpaceDefaults(applySpacePin(space, pin)));
  }
  for (const pin of pinned) {
    if (used.has(pin)) continue;
    const normalized = normalizeSpacePin(pin);
    if (normalized) merged.push(withSpaceDefaults(applySpacePin(normalized, normalized)));
  }
  return merged.filter((space) => isPersistentProjectSpace(space) || (!space.archived && !space.hidden));
}

export function projectWorkSections(tasks, workPlural) {
  return tasks?.length ? [{ title: workPlural, items: tasks }] : [];
}

function persistentDatabasesFrom(detail, catalog) {
  const work = workDatabase(detail, catalog);
  const databases = [...(catalog?.databases || [])];
  if (work && !databases.some((item) => item.id === work.id || item.slug === work.slug)) {
    databases.unshift(work);
  }
  const found = { todos: work || null, documents: null, forms: null };
  for (const database of databases) {
    const kind = persistentSpaceKind(database);
    if (kind && !found[kind]) found[kind] = database;
  }
  for (const module of detail?.modules || []) {
    const kind = persistentSpaceKind(module.database);
    if (kind && !found[kind]) found[kind] = module.database;
  }
  return ["todos", "documents", "canvases", "forms"].flatMap((kind) => {
    const database = kind === "canvases" ? found.documents : found[kind];
    return database ? [{ kind, database }] : [];
  });
}

function recordsForPersistentSpace(detail, database, kind) {
  if (!detail) return [];
  if (kind === "todos") return detail.tasks || [];
  const module = (detail.modules || []).find((item) => (
    item.database
    && (item.database.id === database.id || item.database.slug === database.slug)
  ));
  const records = module?.records || [];
  if (kind === "canvases") return records.filter(isPublishedCanvasRecord);
  if (kind === "documents") return records.filter((record) => !isPublishedCanvasRecord(record));
  return records;
}

export function projectSpaces(detail, catalog = null) {
  if (!detail && !catalog) return [];
  const spaces = [];
  const usedDatabaseIds = new Set();

  for (const { kind, database } of persistentDatabasesFrom(detail, catalog)) {
    const records = recordsForPersistentSpace(detail, database, kind);
    spaces.push(kind === "canvases" ? canvasSpace(database, records) : databaseSpace(database, records));
    usedDatabaseIds.add(database.id);
    if (database.slug) usedDatabaseIds.add(database.slug);
  }

  for (const module of (detail?.modules || []).filter((item) => !isServiceDatabase(item.database) && item.records?.length)) {
    if (usedDatabaseIds.has(module.database?.id) || usedDatabaseIds.has(module.database?.slug) || persistentSpaceKind(module.database)) continue;
    spaces.push(databaseSpace(module.database, module.records));
  }

  return spaces;
}
