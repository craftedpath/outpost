import { PARALLEL_SEARCH_ID, parallelSearchKeys } from "./parallel-search.mjs";

function isWorkspaceSearchId(value) {
  return value === PARALLEL_SEARCH_ID;
}

export function normalizeAllowedMcpIds(value) {
  if (value == null) return null;
  if (!Array.isArray(value)) return null;
  return [...new Set(value.map((item) => String(item || "").trim()).filter((id) => id && id !== "orbit:fireworks:websearch" && id !== PARALLEL_SEARCH_ID))];
}

export function teammateMcpAccess(teammate = {}) {
  return {
    mcpEnabled: teammate.mcpEnabled !== false,
    allowedMcpIds: normalizeAllowedMcpIds(teammate.allowedMcpIds ?? teammate.allowed_mcps),
  };
}

export function conversationMcpAccess(conversation, teammates = []) {
  if (!conversation) return { mcpEnabled: true, allowedMcpIds: null };
  if (conversation.kind !== "group" && !Array.isArray(conversation.participantIds)) {
    return teammateMcpAccess(conversation);
  }
  const participants = (conversation.participantIds || [])
    .map((id) => teammates.find((bot) => bot.id === id))
    .filter(Boolean);
  const enabled = participants.filter((bot) => bot.mcpEnabled !== false);
  if (!enabled.length) return { mcpEnabled: false, allowedMcpIds: [] };
  if (enabled.some((bot) => normalizeAllowedMcpIds(bot.allowedMcpIds) == null)) {
    return { mcpEnabled: true, allowedMcpIds: null };
  }
  return {
    mcpEnabled: true,
    allowedMcpIds: [...new Set(enabled.flatMap((bot) => normalizeAllowedMcpIds(bot.allowedMcpIds) || []))],
  };
}

export function mcpAccessKeys(plugin = {}) {
  return [...new Set([
    plugin.id,
    plugin.name,
    plugin.displayName,
    plugin.source?.id,
    plugin.source?.id && (plugin.name || plugin.displayName) ? `${plugin.source.id}:${plugin.name || plugin.displayName}` : "",
    ...(plugin.id === PARALLEL_SEARCH_ID ? parallelSearchKeys() : []),
  ].map((item) => String(item || "").trim()).filter(Boolean))];
}

export function mcpDefinitionKeys(definition = {}) {
  return [...new Set([
    definition.id,
    definition.name,
    definition.pluginId,
    definition.source?.id,
    definition.source?.id && definition.name ? `${definition.source.id}:${definition.name}` : "",
    definition.pluginId && definition.name ? `${definition.pluginId}:mcp:${definition.name}` : "",
  ].map((item) => String(item || "").trim()).filter(Boolean))];
}

export function teammateAllowsMcp(access, keys = []) {
  const policy = teammateMcpAccess(access);
  if (!policy.mcpEnabled) return false;
  if (!policy.allowedMcpIds) return true;
  const allowed = new Set(policy.allowedMcpIds);
  return keys.some((key) => allowed.has(key));
}

function pluginHasSkills(plugin = {}) {
  return Boolean((plugin.skills || plugin.skillInstructions || []).length);
}

function isMcpCatalogPlugin(plugin) {
  return Boolean(plugin && plugin.enabled !== false && (plugin.kind === "mcp" || plugin.mcp?.supported));
}

function isMcpOnlyPlugin(plugin) {
  return Boolean(plugin && (plugin.kind === "mcp" || (plugin.mcp?.supported && !pluginHasSkills(plugin))));
}

export function catalogMcpEntries(plugins = []) {
  return plugins.filter(isMcpCatalogPlugin).map((plugin) => ({
    id: plugin.id,
    name: plugin.displayName || plugin.name,
    description: plugin.description || "",
    pluginId: plugin.id,
    pluginName: plugin.displayName || plugin.name,
    sourceLabel: plugin.source?.label || plugin.sources?.[0]?.label || "Outpost",
    sourceId: plugin.source?.id || plugin.sources?.[0]?.id || "",
    keys: mcpAccessKeys(plugin),
    ...(plugin.url ? { url: plugin.url } : {}),
    ...(plugin.command ? {
      transport: "stdio",
      command: plugin.command,
      args: Array.isArray(plugin.args) ? plugin.args : [],
      ...(plugin.cwd ? { cwd: plugin.cwd } : {}),
    } : {}),
    ...(plugin.editable ? { editable: true } : {}),
    ...(plugin.needsOauth ? { needsOauth: true, authorized: Boolean(plugin.authorized) } : {}),
  }));
}

export function setTeammateMcpAllowed(current, mcpId, allowed, catalogIds = []) {
  const currentIds = teammateMcpAccess(current).allowedMcpIds == null ? catalogIds : teammateMcpAccess(current).allowedMcpIds;
  const next = new Set(currentIds);
  if (allowed) next.add(mcpId);
  else next.delete(mcpId);
  const allOn = catalogIds.length > 0 && catalogIds.every((id) => next.has(id));
  return {
    mcpEnabled: true,
    allowedMcpIds: allOn ? null : [...next],
  };
}

export function setAllTeammateMcpsAllowed(current, allowed, catalogIds = []) {
  return {
    mcpEnabled: true,
    allowedMcpIds: allowed ? null : [],
  };
}

export function filterCapabilitiesForMcpAccess(capabilities = [], plugins = [], access) {
  const policy = teammateMcpAccess(access);
  return (Array.isArray(capabilities) ? capabilities : []).filter((item) => {
    if (!item || (item.type !== "mcp" && item.type !== "plugin")) return true;
    if (item.type === "mcp") return teammateAllowsMcp(policy, [item.id, item.name]);
    const plugin = plugins.find((candidate) => candidate.id === item.id || candidate.name === item.name);
    if (!plugin) return teammateAllowsMcp(policy, [item.id, item.name]);
    if (!isMcpOnlyPlugin(plugin)) return true;
    return teammateAllowsMcp(policy, mcpAccessKeys(plugin));
  });
}

function isWorkspaceManagedDefinition(definition) {
  return isWorkspaceSearchId(definition?.id) || definition?.workspaceProvider === true;
}

export function filterMcpDefinitionsForAccess(definitions = [], access) {
  const list = Array.isArray(definitions) ? definitions : [];
  const workspaceManaged = list.filter((definition) => isWorkspaceManagedDefinition(definition));
  const rest = list.filter((definition) => !isWorkspaceManagedDefinition(definition));
  const policy = teammateMcpAccess(access);
  if (!policy.mcpEnabled) return workspaceManaged;
  if (!policy.allowedMcpIds) return list;
  return [...rest.filter((definition) => teammateAllowsMcp(policy, mcpDefinitionKeys(definition))), ...workspaceManaged];
}

export function filterMcpCatalogForAccess(entries = [], access) {
  const policy = teammateMcpAccess(access);
  if (!policy.mcpEnabled) return [];
  if (!policy.allowedMcpIds) return Array.isArray(entries) ? entries : [];
  return (Array.isArray(entries) ? entries : []).filter((entry) => teammateAllowsMcp(policy, entry.keys || mcpAccessKeys(entry)));
}

function skippedMcpIds(access) {
  return new Set(normalizeAllowedMcpIds(access?.skippedMcpIds) || []);
}

export function boundMcpCapabilities(plugins = [], access) {
  const policy = teammateMcpAccess(access);
  if (!policy.mcpEnabled || !policy.allowedMcpIds?.length) return [];
  const skipped = skippedMcpIds(access);
  const catalog = catalogMcpEntries(plugins);
  const entries = catalog.length ? catalog : (Array.isArray(plugins) ? plugins : []).filter((item) => item?.id);
  return entries
    .filter((server) => teammateAllowsMcp(policy, server.keys || mcpAccessKeys(server)))
    .filter((server) => !(server.keys || mcpAccessKeys(server)).some((key) => skipped.has(key)))
    .map((server) => ({ type: "mcp", id: server.id, name: server.name || server.displayName || server.id }));
}

/**
 * MCP servers installed into Outpost itself (the Outpost plugin folder, and
 * connectors added in chat) that Work and Code runs attach without a composer chip
 * while the agent's policy is "all allowed". Servers merely discovered from
 * other tools (Codex, Claude Code, Cursor) and Composio toolkits stay opt-in:
 * attaching everything discoverable would start many processes and flood the
 * tool list. A server that still needs sign-in would only fail to connect.
 * An explicit allow-list is bound as written and is never widened here.
 */
export function defaultMcpCapabilities(plugins = [], access) {
  const policy = teammateMcpAccess(access);
  if (!policy.mcpEnabled || policy.allowedMcpIds) return [];
  const skipped = skippedMcpIds(access);
  const seen = new Set();
  return catalogMcpEntries(Array.isArray(plugins) ? plugins : [])
    .filter((entry) => entry.sourceId === "orbit")
    .filter((entry) => !(entry.needsOauth && !entry.authorized))
    .filter((entry) => !entry.keys.some((key) => skipped.has(key)))
    .filter((entry) => !seen.has(entry.id) && seen.add(entry.id))
    .map((entry) => ({ type: "mcp", id: entry.id, name: entry.name }));
}

export function resolveRunMcpCapabilities(capabilities = [], plugins = [], access) {
  const existing = Array.isArray(capabilities) ? capabilities : [];
  if (existing.some((item) => item?.type === "mcp")) return existing;
  return [...existing, ...boundMcpCapabilities(plugins, access)];
}

export function boundMcpInstruction(runCapabilities = [], selectedCapabilities = []) {
  const selected = new Set((selectedCapabilities || []).filter((item) => item?.type === "mcp").map((item) => item.id));
  const bound = (runCapabilities || []).filter((item) => item?.type === "mcp" && !selected.has(item.id));
  if (!bound.length) return "";
  if (bound.length === 1) return `Use the enabled "${bound[0].name}" MCP server for this request.`;
  return `Use the enabled MCP servers for this request: ${bound.map((item) => item.name).join(", ")}.`;
}

const MCP_STATE_LIST_LIMIT = 8;
const MCP_STATE_ERROR_LIMIT = 140;

function oneLine(value, limit) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}

function serverMatchesEntry(server, entry) {
  return Boolean(server?.id) && (server.id === entry.id || server.pluginId === entry.id);
}

/**
 * The run's MCP state, in words the agent can act on: which user-installed
 * servers are attached (and how their tools are named), which failed to start
 * and why, and which are installed but not attached. Workspace and search
 * servers are infrastructure the agent already has instructions for, so a
 * server only appears when it matches a catalog entry. Empty when there is
 * nothing to say. The operating guidance lives in the outpost-connectors skill.
 */
export function mcpStateInstruction({ attached = [], unavailable = [], catalog = [] } = {}) {
  const entries = Array.isArray(catalog) ? catalog : [];
  const known = (server) => entries.some((entry) => serverMatchesEntry(server, entry)) || server?.deferred === true;
  const connected = (Array.isArray(attached) ? attached : []).filter(known);
  const failed = (Array.isArray(unavailable) ? unavailable : []).filter(known);
  const present = [...connected, ...failed];
  const parents = new Set(entries.map((entry) => String(entry.id || "")).filter((id) => id.includes(":mcp:")).map((id) => id.slice(0, id.indexOf(":mcp:"))));
  const missing = entries
    .filter((entry) => !present.some((server) => serverMatchesEntry(server, entry)))
    .filter((entry) => !parents.has(entry.id));
  if (!connected.length && !failed.length && !missing.length) return "";

  const lines = ["MCP servers:"];
  const hasDeferred = connected.some((server) => server.deferred === true);
  const hasDirect = connected.some((server) => server.deferred !== true);
  for (const server of connected) {
    const count = Number.isFinite(server.toolCount) ? `, ${server.toolCount} ${server.toolCount === 1 ? "tool" : "tools"}` : "";
    const parts = [server.toolPrefix ? `${server.toolPrefix}*` : "", server.deferred === true ? "on-demand" : ""].filter(Boolean);
    const suffix = parts.length ? ` (${parts.join(", ")})` : "";
    lines.push(`- ${oneLine(server.name, 60)}: connected${count}${suffix}.`);
  }
  for (const server of failed) {
    lines.push(`- ${oneLine(server.name, 60)}: unavailable this run (${oneLine(server.error, MCP_STATE_ERROR_LIMIT) || "it did not start"}).`);
  }
  if (missing.length) {
    const shown = missing.slice(0, MCP_STATE_LIST_LIMIT).map((entry) => `${oneLine(entry.name, 60)}${entry.needsOauth && !entry.authorized ? " (needs sign-in)" : ""}`);
    const rest = missing.length - shown.length;
    lines.push(`- Installed but not attached: ${shown.join("; ")}${rest > 0 ? `; and ${rest} more` : ""}.`);
  }
  if (hasDeferred && !hasDirect) {
    lines.push("For on-demand MCP servers, call search_mcp_tools with a server name or keywords to inspect exact tool names and parameter schemas, then call call_mcp_tool with the tool name and JSON arguments (check their list or context tools before asking the user for IDs or credentials). Never say you lack access to a service until you have checked this list; if a needed server is unavailable or not attached, say so plainly and call load_skill outpost-connectors.");
  } else if (hasDeferred) {
    lines.push("Use direct servers' tools directly; for on-demand MCP servers, call search_mcp_tools first to inspect tool names and parameter schemas, then call call_mcp_tool with the tool name and JSON arguments. Check servers' own list or context tools before asking the user for IDs or credentials. Never say you lack access to a service until you have checked this list; if a needed server is unavailable or not attached, say so plainly and call load_skill outpost-connectors.");
  } else {
    lines.push("Use attached servers' tools directly for the data and actions they cover, and their own list or context tools before asking the user for IDs or credentials. Never say you lack access to a service until you have checked this list; if a needed server is unavailable or not attached, say so plainly and call load_skill outpost-connectors.");
  }
  return lines.join("\n");
}
