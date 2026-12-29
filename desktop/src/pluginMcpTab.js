function displayName(name = "") {
  return String(name || "").split(/[._-]/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

const MCP_SOURCE_ORDER = ["orbit", "composio"];

/**
 * Human-readable state for one configured MCP connector, derived from the
 * runtime verification record and its auth flags.
 */
export function mcpConnectorState(connector = {}) {
  const status = connector.runtimeStatus || connector.verification?.status || "available";
  if (status === "connected") {
    const tools = Number(connector.verification?.toolCount);
    return { id: "connected", label: Number.isFinite(tools) && tools > 0 ? `Connected · ${tools} ${tools === 1 ? "tool" : "tools"}` : "Connected" };
  }
  if (status === "unavailable") return { id: "unavailable", label: "Unavailable", detail: connector.verification?.error || "" };
  if (connector.needsOauth && !connector.authorized) return { id: "needs-auth", label: "Sign-in required" };
  return { id: "ready", label: "Ready" };
}

export function mcpConnectorEndpoint(connector = {}) {
  if (connector.command) return [connector.command, ...(connector.args || [])].join(" ");
  if (connector.url) return connector.url;
  return connector.federated ? "Agent Plugins mcp.json" : "";
}

/**
 * Group configured MCP connectors by source: chat-added Outpost connectors first,
 * then Composio toolkits, then every Agent Plugins package that ships mcp.json.
 */
export function groupMcpConnectors(plugins = [], query = "") {
  const needle = String(query || "").trim().toLowerCase();
  const groups = new Map();
  for (const plugin of plugins) {
    if (plugin?.kind !== "mcp") continue;
    const source = plugin.source || plugin.sources?.[0] || { id: "orbit", label: "Outpost" };
    const haystack = `${plugin.displayName || ""} ${plugin.name || ""} ${plugin.description || ""} ${source.label || ""} ${mcpConnectorEndpoint(plugin)}`.toLowerCase();
    if (needle && !haystack.includes(needle)) continue;
    if (!groups.has(source.id)) groups.set(source.id, { source: { id: source.id, label: source.label || source.id }, connectors: [] });
    groups.get(source.id).connectors.push({ ...plugin, source, displayName: plugin.displayName || displayName(plugin.name) });
  }
  const rank = (id) => { const index = MCP_SOURCE_ORDER.indexOf(id); return index === -1 ? MCP_SOURCE_ORDER.length : index; };
  return [...groups.values()]
    .sort((left, right) => rank(left.source.id) - rank(right.source.id) || left.source.label.localeCompare(right.source.label))
    .map((group) => ({ ...group, connectors: group.connectors.sort((left, right) => left.displayName.localeCompare(right.displayName)) }));
}
