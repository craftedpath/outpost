import { SOURCE_ID, appSource, currentAppName } from "../../src/appIdentity.js";

export function slugifyMcpName(name) {
  return String(name || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "connector";
}

export function customMcpId(name) {
  return `orbit:connector:${slugifyMcpName(name)}`;
}

export function isEditableCustomMcp(value = {}) {
  const id = String(value?.id || value || "");
  if (value?.source?.id === "composio" || String(value?.sourceId || "") === "composio") return false;
  return id.startsWith("orbit:connector:");
}

export function normalizeMcpUrl(value) {
  const url = String(value || "").trim();
  if (!url) return "";
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Enter a valid MCP server URL.");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("MCP server URLs must start with http or https.");
  return parsed.toString();
}

export function expandUserPath(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const home = typeof process !== "undefined" ? String(process.env?.HOME || process.env?.USERPROFILE || "").replace(/\/$/, "") : "";
  if (raw === "~") return home || raw;
  if (raw.startsWith("~/")) return home ? `${home}/${raw.slice(2)}` : raw;
  return raw;
}

export function tokenizeArgs(value) {
  const raw = String(value || "").trim();
  if (!raw) return [];
  const tokens = [];
  let current = "";
  let quote = "";
  for (const char of raw) {
    if (quote) {
      if (char === quote) quote = "";
      else current += char;
      continue;
    }
    if (char === "\"" || char === "'") {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) tokens.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (current) tokens.push(current);
  return tokens;
}

export function normalizeStdioArgs(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || "").trim()).filter(Boolean);
  return tokenizeArgs(value);
}

export function looksLikeLocalCommand(value) {
  const raw = String(value || "").trim();
  if (!raw) return false;
  if (/^https?:\/\//i.test(raw)) return false;
  return raw.startsWith("/") || raw.startsWith("~/") || raw === "~";
}

export function parseStdioLaunch(record = {}) {
  const type = String(record.type || record.transport || "").trim().toLowerCase();
  const explicitCommand = String(record.command || "").trim();
  const url = String(record.url || "").trim();
  const launch = explicitCommand || (looksLikeLocalCommand(url) ? url : "");
  if (!launch && type !== "stdio") return null;
  const tokens = tokenizeArgs(launch);
  const extraArgs = normalizeStdioArgs(record.args);
  const command = expandUserPath(tokens[0] || "");
  const args = tokens.length > 1 && !extraArgs.length ? tokens.slice(1) : extraArgs;
  const cwd = expandUserPath(record.cwd || record.working_directory || "");
  return {
    transport: "stdio",
    command,
    args,
    ...(cwd ? { cwd } : {}),
  };
}

export function matchMcpCatalog(catalog = [], query = "") {
  const raw = String(query || "").trim();
  if (!raw) return null;
  const needle = raw.toLowerCase();
  const items = Array.isArray(catalog) ? catalog : [];
  const exact = items.find((item) => (
    item.id === raw
    || String(item.name || "").toLowerCase() === needle
    || String(item.displayName || "").toLowerCase() === needle
    || (item.keys || []).some((key) => String(key).toLowerCase() === needle)
  ));
  if (exact) return exact;
  const contains = items.filter((item) => {
    const name = String(item.name || item.displayName || "").toLowerCase();
    return name && (name.includes(needle) || needle.includes(name));
  });
  return contains.length === 1 ? contains[0] : null;
}

/** Where a connector came from, under the app's current name for one saved before the rename. */
function connectorSource(source) {
  if (!source) return appSource("workspace");
  return source.id === SOURCE_ID ? { ...source, label: currentAppName(source.label) } : source;
}

export function publicCustomMcpPlugin(record = {}) {
  const name = String(record.displayName || record.name || "Connector").trim() || "Connector";
  return {
    id: record.id,
    name: record.name || slugifyMcpName(name),
    displayName: name,
    description: record.description || (record.source?.id === "composio" ? "Verified Composio toolkit" : "MCP connector added in chat"),
    enabled: true,
    managed: true,
    federated: false,
    kind: "mcp",
    skills: [],
    source: connectorSource(record.source),
    mcp: { present: true, valid: true, supported: true, serverCount: 1 },
    issues: [],
    configured: true,
    hasApiKey: Boolean(record.hasApiKey),
    ...(isEditableCustomMcp(record) && record.url ? { url: record.url, editable: true } : {}),
    ...(isEditableCustomMcp(record) && record.command ? {
      transport: "stdio",
      command: record.command,
      args: Array.isArray(record.args) ? record.args : [],
      ...(record.cwd ? { cwd: record.cwd } : {}),
      editable: true,
    } : {}),
    ...(record.needsOauth || record.authorized ? { needsOauth: true, authorized: Boolean(record.authorized) } : {}),
  };
}

/** Ids of the servers Outpost attaches from the Outpost account. They sign in with the account, never as a connector. */
export function isOutpostAccountMcpId(id) {
  return /^orbitos:/i.test(String(id || ""));
}

export function storedCustomMcp(record = {}) {
  if (isOutpostAccountMcpId(record.id)) throw new Error("Outpost workspace tools use your Outpost account. Sign in to Outpost instead of adding a connector.");
  const name = String(record.displayName || record.name || "").trim();
  if (!name) throw new Error("Enter a connector name.");
  const stdio = parseStdioLaunch(record);
  if (stdio?.command) {
    return {
      id: record.id || customMcpId(name),
      name: slugifyMcpName(name),
      displayName: name,
      transport: "stdio",
      command: stdio.command,
      args: stdio.args,
      ...(stdio.cwd ? { cwd: stdio.cwd } : {}),
      createdAt: record.createdAt || new Date().toISOString(),
      ...(record.source ? { source: record.source } : {}),
    };
  }
  const url = normalizeMcpUrl(record.url);
  if (!url) throw new Error("Enter the MCP server URL or a local command.");
  return {
    id: record.id || customMcpId(name),
    name: slugifyMcpName(name),
    displayName: name,
    url,
    transport: record.transport === "sse" ? "sse" : "http",
    createdAt: record.createdAt || new Date().toISOString(),
    ...(record.source ? { source: record.source } : {}),
    ...(record.toolkit ? { toolkit: String(record.toolkit) } : {}),
    ...(record.sessionId ? { sessionId: String(record.sessionId) } : {}),
    ...(record.connectedAccountId ? { connectedAccountId: String(record.connectedAccountId) } : {}),
    ...(Array.isArray(record.connectedAccountIds) ? {
      connectedAccountIds: [...new Set(record.connectedAccountIds.map((item) => String(item || "").trim()).filter(Boolean))],
    } : {}),
    ...(Array.isArray(record.disabledToolSlugs) ? { disabledToolSlugs: record.disabledToolSlugs.map((item) => String(item || "").trim()).filter(Boolean) } : {}),
    ...(record.needsOauth ? { needsOauth: true } : {}),
  };
}

export function customMcpDefinition(record = {}, apiKey = "", oauth = null) {
  const stored = storedCustomMcp(record);
  const source = connectorSource(stored.source || record.source);
  if (stored.transport === "stdio") {
    return {
      id: stored.id,
      name: stored.name,
      displayName: stored.displayName,
      source,
      pluginId: stored.id,
      transport: "stdio",
      command: stored.command,
      args: stored.args || [],
      cwd: stored.cwd,
      env: apiKey ? { API_KEY: apiKey } : {},
    };
  }
  const headers = {};
  if (apiKey && stored.source?.id === "composio") headers["x-api-key"] = apiKey;
  else if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  return {
    id: stored.id,
    name: stored.name,
    displayName: stored.displayName,
    source,
    pluginId: stored.id,
    transport: stored.transport,
    url: stored.url,
    headers,
    needsOauth: Boolean(stored.needsOauth || oauth?.tokens?.access_token),
    oauth: oauth || null,
  };
}

/** Google and Slack connect through the user's own Composio account, not an Outpost server. Toolkit slugs are Composio's. */
const COMPOSIO_ACCOUNT_TOOLKITS = [
  { displayName: "Google Drive", toolkit: "googledrive", names: ["google drive", "drive"] },
  { displayName: "Google Docs", toolkit: "googledocs", names: ["google docs", "docs"] },
  { displayName: "Google Sheets", toolkit: "googlesheets", names: ["google sheets", "sheets"] },
  { displayName: "Google Slides", toolkit: "googleslides", names: ["google slides", "slides"] },
  { displayName: "Google Calendar", toolkit: "googlecalendar", names: ["google calendar", "calendar"] },
  { displayName: "Gmail", toolkit: "gmail", names: ["gmail", "google mail"] },
  { displayName: "Slack", toolkit: "slack", names: ["slack"] },
];

/** The Composio toolkit a request_mcp name refers to, or null. "Google Ads" and similar names never match. */
export function composioAccountToolkit(name = "") {
  const needle = String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
  return COMPOSIO_ACCOUNT_TOOLKITS.find((item) => item.names.includes(needle)) || null;
}

export function normalizeRequestMcp(args = {}, catalog = [], options = {}) {
  const name = String(args.name || "").trim();
  if (!name) throw new Error("Enter a connector name.");
  if (name.length > 80) throw new Error("Keep the connector name under 80 characters.");
  const reason = String(args.reason || "").trim();
  if (reason.length > 400) throw new Error("Keep the reason under 400 characters.");
  const rawUrl = String(args.url || "").trim();
  const stdio = parseStdioLaunch(args);
  const url = !stdio && rawUrl ? normalizeMcpUrl(rawUrl) : "";
  const match = matchMcpCatalog(catalog, name) || (url ? matchMcpCatalog(catalog, url) : null);
  const toolkit = !match && !url && !stdio ? composioAccountToolkit(name) : null;
  if (toolkit) {
    throw new Error(`${toolkit.displayName} connects through the user's Composio account, not request_mcp. Tell the user to open Plugins, choose Composio, enable the ${toolkit.toolkit} toolkit and sign in to ${toolkit.displayName} there, then start a new message so its tools attach.`);
  }
  if (match && url && !isEditableCustomMcp(match)) {
    throw new Error("Outpost can enable that connector but cannot change its URL. Only connectors added in chat can be edited.");
  }
  const updating = Boolean(match && isEditableCustomMcp(match) && (url || stdio?.command));
  const needsOauth = !stdio && (args.needs_oauth === true || args.needsOauth === true);
  return {
    name,
    displayName: match?.name || name,
    reason,
    url,
    transport: stdio ? "stdio" : "",
    command: stdio?.command || "",
    args: stdio?.args || [],
    cwd: stdio?.cwd || "",
    needsApiKey: !needsOauth && (args.needs_api_key === true || args.needsApiKey === true || Boolean(args.api_key_hint || args.apiKeyHint)),
    apiKeyHint: needsOauth ? "" : String(args.api_key_hint || args.apiKeyHint || "").trim(),
    needsOauth,
    found: Boolean(match),
    mcpId: match?.id || customMcpId(name),
    sourceLabel: match?.sourceLabel || "Outpost",
    needsUrl: !match && !url && !stdio,
    needsCommand: Boolean(stdio && !stdio.command && !match),
    mode: updating ? "update" : "add",
  };
}

export function normalizeUpdateMcp(args = {}, catalog = []) {
  const name = String(args.name || args.mcp_id || args.mcpId || "").trim();
  if (!name) throw new Error("Enter a connector name.");
  const match = matchMcpCatalog(catalog, name) || matchMcpCatalog(catalog, args.mcp_id || args.mcpId);
  if (!match) throw new Error("That connector is not installed. Use request_mcp to add it.");
  if (!isEditableCustomMcp(match)) {
    throw new Error("Only connectors added in chat can be edited. Plugin and Composio connectors keep their own URLs.");
  }
  const rawUrl = String(args.url || "").trim();
  if (!rawUrl) throw new Error("Enter the new full MCP server URL, including https:// and host.");
  const url = normalizeMcpUrl(rawUrl);
  const needsOauth = args.needs_oauth === true || args.needsOauth === true;
  const reason = String(args.reason || "").trim();
  if (reason.length > 400) throw new Error("Keep the reason under 400 characters.");
  return {
    name: match.name || name,
    displayName: match.displayName || match.name || name,
    reason: reason || `Update ${match.displayName || match.name || name} to ${url}`,
    url,
    needsApiKey: !needsOauth && (args.needs_api_key === true || args.needsApiKey === true || Boolean(args.api_key_hint || args.apiKeyHint)),
    apiKeyHint: needsOauth ? "" : String(args.api_key_hint || args.apiKeyHint || "").trim(),
    needsOauth,
    found: true,
    mcpId: match.id,
    sourceLabel: match.sourceLabel || "Outpost",
    needsUrl: false,
    mode: "update",
  };
}
