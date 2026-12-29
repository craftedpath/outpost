export const APP_NAME = "Outpost";
/** The app's name before December 2026. Saved data and the packaged profile still use it. */
export const FORMER_APP_NAME = "Orbit";
export const APP_SLUG = "outpost";

// Saved identities must keep resolving existing profiles, credentials and connectors.
export const APP_ID = "com.orbit.desktop";
export const SOURCE_ID = "orbit";
export const WORKSPACE_STORAGE_KEY = "orbit-workspace";
export const STORE_NAME = "orbit-state";
export const COMPOSIO_USER_ID = "orbit";
export const CONNECTOR_ID_PREFIX = "orbit:connector:";
export const LEGACY_STORE_NAMES = ["orbitwork-state", "openwork-state"];
export const LEGACY_SUPPORT_DIR_NAMES = ["OrbitWork", "orbitwork", "OpenWork", "openwork"];
export const LEGACY_WORKSPACE_STORAGE_KEYS = ["orbitwork-workspace", "openwork-workspace"];
export const SUPPORT_FILE_NAMES = [
  "ai-provider-config.json",
  "connectors.json",
  "catalog-provider.json",
  "search-provider.json",
];
export const KEYCHAIN_SERVICES = [
  "com.orbit.orgo-api-key",
  "com.orbit.orgo-computer-id",
  "com.orbit.orgo-connection-enabled",
  "com.orbit.ai-provider-config",
  "com.orbit.composio-api-key",
  "com.orbit.fireworks-api-key",
  "com.orbit.meta-ai-api-key",
  "com.orbit.openrouter-api-key",
  "com.orbit.parallel-api-key",
  "com.orbit.canvas-publish-endpoint",
  "com.orbit.canvas-publish-token",
  "com.orbit.account-endpoint",
  "com.orbit.dev.publisher-account-oauth",
];

/** The server that carries the workspace's own tools, such as `outpost-records`. */
export const WORKSPACE_MCP_NAME = "outpost_data";
const FORMER_SKILL = /(^|[^\w/-])orbit-(browser-harness|browser|coding|connectors|routines|skill-authoring)(?![\w-])/g;
const FORMER_TOOL_PREFIXES = [
  [/^mcp_orbit_/, "mcp_outpost_"],
  [/^orbit_(?=mcp)/, "outpost_"],
  [/^mcp__orbit__/, "mcp__outpost__"],
  [/^mcp__orbit_workspace__/, "mcp__outpost_workspace__"],
];

/** The current name of a tool, server or built-in skill saved under its name before 0.17. Other names pass through. */
export function currentToolName(name) {
  let value = String(name ?? "");
  if (value === "orbitos") return WORKSPACE_MCP_NAME;
  for (const [former, current] of FORMER_TOOL_PREFIXES) value = value.replace(former, current);
  return value
    .replace(/(^|_)mcp__orbitos__/, `$1mcp__${WORKSPACE_MCP_NAME}__`)
    .replace(/(^|__|:)orbitos-/, "$1outpost-")
    .replace(FORMER_SKILL, "$1outpost-$2");
}

/** Renames the former tools, built-in skills and home folder inside a document, and nothing else. */
export function currentToolText(text) {
  return String(text ?? "")
    .replace(/\bmcp__orbitos__/g, `mcp__${WORKSPACE_MCP_NAME}__`)
    .replace(/\bmcp__orbit__/g, "mcp__outpost__")
    .replace(/(?<![A-Za-z0-9-])orbitos-(?=(?:status|describe-workspace|query-records|records|relations|actions|memory)\b)/g, "outpost-")
    .replace(FORMER_SKILL, "$1outpost-$2")
    .replace(/(~|\/Users\/[^/\s]+)\/\.orbit(?=\/plugins\b)/g, "$1/.outpost");
}

export function isCustomConnectorId(value = {}) {
  const id = String(value?.id || value || "");
  return id.startsWith(CONNECTOR_ID_PREFIX);
}

/** Shows the app's current name for a name saved under the former one. */
export function currentAppName(name) {
  return name === FORMER_APP_NAME ? APP_NAME : name;
}

export function appSource(scope = "registered") {
  return { id: SOURCE_ID, label: APP_NAME, scope };
}

function rewriteSlugs(value) {
  return value.replaceAll("orbitwork", "orbit").replaceAll("openwork", "orbit");
}

export function migratePersistedId(value) {
  if (typeof value !== "string" || !value) return value;
  if (value === "openwork" || value === "orbitwork") return "orbit";
  if (
    value.includes("openwork:")
    || value.includes("orbitwork:")
    || value.startsWith("com.openwork.")
    || value.startsWith("com.orbitwork.")
    || value.startsWith("mcp__openwork_")
    || value.startsWith("mcp__orbitwork_")
    || value.startsWith("openwork_")
    || value.startsWith("orbitwork_")
    || value.startsWith("openwork-")
    || value.startsWith("orbitwork-")
  ) {
    return rewriteSlugs(value);
  }
  return value;
}

export function migratePersistedValue(value) {
  if (Array.isArray(value)) return value.map((item) => migratePersistedValue(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, nested]) => [
      migratePersistedId(key),
      migratePersistedValue(nested),
    ]));
  }
  return migratePersistedId(value);
}

export function legacyKeychainServices(service) {
  if (typeof service !== "string" || !service.startsWith("com.orbit.")) return [];
  const suffix = service.slice("com.orbit.".length);
  const names = new Set([
    `com.orbitwork.${suffix}`,
    `com.openwork.${suffix}`,
    `com.orbitwork.${suffix.replaceAll("orbit-", "orbitwork-").replaceAll("orbit_", "orbitwork_")}`,
    `com.openwork.${suffix.replaceAll("orbit-", "openwork-").replaceAll("orbit_", "openwork_")}`,
  ]);
  names.delete(service);
  return [...names];
}

export function workspaceBotCount(data) {
  const bots = data?.workspace?.bots ?? data?.bots;
  return Array.isArray(bots) ? bots.filter((bot) => bot?.id).length : 0;
}

export function storeHasLiveWorkspace(data) {
  return workspaceBotCount(data) > 0;
}

export function adoptLocalSettings(current, legacyCandidates = []) {
  const currentMigrated = current == null ? null : migratePersistedValue(current);
  if (storeHasLiveWorkspace(currentMigrated)) {
    return { data: currentMigrated, adopted: false, source: "current" };
  }
  for (const candidate of legacyCandidates) {
    if (!candidate?.data) continue;
    const migrated = migratePersistedValue(candidate.data);
    if (storeHasLiveWorkspace(migrated)) {
      return { data: migrated, adopted: true, source: candidate.name };
    }
  }
  return { data: currentMigrated, adopted: false, source: currentMigrated ? "current" : null };
}

export function readBrowserWorkspace(storage) {
  if (!storage) return null;
  let current = null;
  const currentRaw = storage.getItem(WORKSPACE_STORAGE_KEY);
  if (currentRaw) {
    try { current = JSON.parse(currentRaw); } catch { current = null; }
  }
  const candidates = [];
  for (const key of LEGACY_WORKSPACE_STORAGE_KEYS) {
    const raw = storage.getItem(key);
    if (!raw) continue;
    try { candidates.push({ name: key, data: JSON.parse(raw) }); } catch { /* ignore incomplete browser state */ }
  }
  const result = adoptLocalSettings(current, candidates);
  if (result.data) storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(result.data));
  return result.data;
}

export function isEmptySupportFile(fileName, value) {
  if (value == null) return true;
  if (fileName === "connectors.json") return !Array.isArray(value) || value.length === 0;
  if (fileName === "ai-provider-config.json") {
    return !value.providerId && !value.provider && !value.model;
  }
  if (fileName === "catalog-provider.json") return !value.provider || value.provider === "none";
  if (fileName === "search-provider.json") return !value.provider;
  return false;
}

export function mcpKeychainServiceName(id) {
  return `com.orbit.mcp.${String(id || "").replace(/[^a-zA-Z0-9._-]+/g, "-")}`;
}

export function mcpOauthKeychainServiceName(id) {
  return `com.orbit.mcp.oauth.${String(id || "").replace(/[^a-zA-Z0-9._-]+/g, "-")}`;
}

export function connectorIdsFromSettings(storeData = {}, connectorRecords = []) {
  const ids = new Set();
  const connectors = storeData?.connectors;
  if (connectors && typeof connectors === "object") {
    for (const key of Object.keys(connectors)) {
      if (key !== "custom") ids.add(key);
    }
    for (const record of connectors.custom || []) {
      if (record?.id) ids.add(record.id);
    }
  }
  for (const record of connectorRecords) {
    if (record?.id) ids.add(record.id);
  }
  return [...ids];
}

export function keychainTargetsFromSettings(storeData = {}, connectorRecords = []) {
  return [
    ...KEYCHAIN_SERVICES,
    ...connectorIdsFromSettings(storeData, connectorRecords).flatMap((id) => [
      mcpKeychainServiceName(id),
      mcpOauthKeychainServiceName(id),
    ]),
  ];
}
