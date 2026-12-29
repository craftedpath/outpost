import { currentToolName } from "../../src/appIdentity.js";
import { EFFECT } from "../../src/toolPolicyTable.js";

export const MCP_SEARCH_TOOL = "search_mcp_tools";
export const MCP_CALL_TOOL = "call_mcp_tool";

const DEFAULT_SEARCH_LIMIT = 15;
const MAX_SEARCH_LIMIT = 30;
const MAX_SEARCH_OUTPUT_CHARS = 24_000;

/**
 * Connected MCP tools outside Outpost's own workspace server stay behind Outpost's
 * tool search bridge so large connector suites (marketing, Google, Slack, etc.)
 * do not bloat prompt tokens, hit 128-tool API caps, or trigger Antigravity's
 * customization budget eviction. The local workspace provider stays direct.
 */
export function isDeferredMcpTool(tool) {
  return tool?.policy?.source === "mcp" && tool.policy.workspaceProvider !== true;
}

function isDeferredCatalogEntry(entry) {
  return entry?.source === "mcp" && entry.workspaceProvider !== true;
}

/** Strip harness prefixes (`mcp_outpost_`, `outpost_`) when a model echoes them, and accept names from before 0.17. */
function cleanToolName(rawName) {
  let name = currentToolName(String(rawName || "").trim());
  if (name.startsWith("mcp_outpost_")) name = name.slice("mcp_outpost_".length);
  if (name.startsWith("outpost_mcp__")) name = name.slice("outpost_".length);
  return name;
}

/** Parse JSON-stringified tool arguments, or default to an empty object. */
export function normalizeMcpCallArguments(rawArgs) {
  if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) return rawArgs;
  if (typeof rawArgs === "string" && rawArgs.trim()) {
    try {
      const parsed = JSON.parse(rawArgs);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      // Leave invalid JSON to fail cleanly at schema validation.
    }
  }
  return {};
}

/** Coerce JSON-stringified arrays/objects in nested MCP tool parameters. */
function coerceMcpParameters(schema, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return args;
  const properties = schema?.properties || {};
  let changed = false;
  const next = { ...args };
  for (const [key, property] of Object.entries(properties)) {
    const value = next[key];
    if (typeof value === "string" && ["array", "object"].includes(property?.type)) {
      try {
        const parsed = JSON.parse(value);
        if (property.type === "array" ? Array.isArray(parsed) : parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          next[key] = parsed;
          changed = true;
        }
      } catch {
        // Leave non-JSON strings intact for server validation.
      }
    }
  }
  return changed ? next : args;
}

/**
 * Resolve a requested tool name against a deferred tool index or policy catalog.
 * Accepts full `mcp__<server>__<tool>` names, harness-prefixed copies, or an
 * unambiguous remote tool name.
 */
export function resolveDeferredMcpName(rawName, entries, { isDeferred = () => true, remoteNameOf = (entry) => entry?.remoteName || "" } = {}) {
  const cleaned = cleanToolName(rawName);
  if (!cleaned) return { error: `Pass the exact tool name in \`tool\`. Call ${MCP_SEARCH_TOOL} first to find available tools.` };
  if (entries?.has?.(cleaned)) {
    const entry = entries.get(cleaned);
    if (isDeferred(entry)) return { name: cleaned, entry };
    return { error: `Tool "${cleaned}" is already available directly. Call it directly instead of ${MCP_CALL_TOOL}.` };
  }
  const lower = cleaned.toLowerCase();
  const remoteMatches = [];
  if (entries?.[Symbol.iterator]) {
    for (const [name, entry] of entries) {
      if (!isDeferred(entry)) continue;
      if (name.toLowerCase() === lower) return { name, entry };
      const remote = String(remoteNameOf(entry) || "").toLowerCase();
      if (remote && remote === lower) remoteMatches.push({ name, entry });
    }
  }
  if (remoteMatches.length === 1) return remoteMatches[0];
  if (remoteMatches.length > 1) {
    const choices = remoteMatches.slice(0, 6).map(({ name }) => name).join(", ");
    return { error: `Tool name "${cleaned}" matches multiple MCP tools (${choices}). Pass the full tool name.` };
  }
  return { error: `No connected external MCP tool named "${cleaned}". Call ${MCP_SEARCH_TOOL} to find the exact tool name.` };
}

/**
 * Unwrap a `call_mcp_tool` event to the underlying MCP tool name and arguments
 * so Outpost's permission policy, user rules, scoped grants, and approval prompts
 * apply to the real tool instead of the generic bridge.
 */
export function unwrapDeferredMcpCall(event = {}, catalog = null) {
  if (event?.toolName !== MCP_CALL_TOOL) return null;
  const input = event.input && typeof event.input === "object" ? event.input : {};
  const resolved = resolveDeferredMcpName(input.tool, catalog, {
    isDeferred: isDeferredCatalogEntry,
    remoteNameOf: (entry) => entry?.remoteName,
  });
  if (resolved.error) return { error: resolved.error };
  const args = normalizeMcpCallArguments(input.arguments);
  const summary = typeof input.toolSummary === "string" && input.toolSummary.trim() ? input.toolSummary.trim() : "";
  return {
    toolName: resolved.name,
    input: args,
    ...(summary ? { toolSummary: summary } : {}),
  };
}

/**
 * Resolve a `call_mcp_tool` or `search_mcp_tools` call for transcript activity
 * display so the UI shows the real server, tool title, and summary.
 */
export function resolveMcpBridgeActivity(toolName, args = {}, toolInfo = () => null) {
  if (toolName === MCP_SEARCH_TOOL) {
    const server = String(args?.server || "").trim();
    const query = String(args?.query || "").trim();
    const detail = [server, query].filter(Boolean).join(" · ") || "Connected MCP servers";
    return { activity: { kind: "tool", label: "Searched MCP tools", detail: detail.slice(0, 180) } };
  }
  if (toolName !== MCP_CALL_TOOL) return null;
  const rawName = cleanToolName(args?.tool);
  if (!rawName) return null;
  const parsedArgs = normalizeMcpCallArguments(args?.arguments);
  const mergedArgs = {
    ...parsedArgs,
    ...(typeof args?.toolSummary === "string" && args.toolSummary.trim() && !parsedArgs.toolSummary ? { toolSummary: args.toolSummary.trim() } : {}),
  };
  const info = toolInfo(rawName);
  const resolvedName = info?.name || rawName;
  return { toolName: resolvedName, args: mergedArgs, info };
}

function tokenize(text) {
  return String(text || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function serverMatchesFilter(tool, filter) {
  if (!filter) return true;
  const needle = filter.toLowerCase();
  const candidates = [tool.policy?.server, tool.policy?.serverLabel, tool.policy?.serverId, tool.policy?.pluginId]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase());
  return candidates.some((value) => value === needle || value.includes(needle));
}

function scoreTool(tool, rawQuery, tokens) {
  const fullName = String(tool.name || "").toLowerCase();
  const remoteName = String(tool.policy?.remoteName || "").toLowerCase();
  const title = String(tool.title || "").toLowerCase();
  const server = String(tool.policy?.server || "").toLowerCase();
  const serverLabel = String(tool.policy?.serverLabel || "").toLowerCase();
  const description = String(tool.description || "").toLowerCase();
  const propNames = Object.keys(tool.parameters?.properties || {}).join(" ").toLowerCase();
  const normalized = cleanToolName(rawQuery).toLowerCase();

  if (normalized && (fullName === normalized || remoteName === normalized)) return { score: 1000, matchedAll: true };

  let score = 0;
  let matchedCount = 0;
  for (const token of tokens) {
    let tokenScore = 0;
    if (remoteName === token) tokenScore = Math.max(tokenScore, 60);
    else if (remoteName.includes(token)) tokenScore = Math.max(tokenScore, 35);
    if (fullName.includes(token)) tokenScore = Math.max(tokenScore, 25);
    if (server === token || serverLabel === token) tokenScore = Math.max(tokenScore, 20);
    else if (server.includes(token) || serverLabel.includes(token)) tokenScore = Math.max(tokenScore, 12);
    if (title.includes(token)) tokenScore = Math.max(tokenScore, 20);
    if (description.includes(token)) tokenScore = Math.max(tokenScore, 10);
    if (propNames.includes(token)) tokenScore = Math.max(tokenScore, 6);
    if (tokenScore > 0) {
      matchedCount += 1;
      score += tokenScore;
    }
  }
  return { score, matchedAll: matchedCount === tokens.length };
}

function formatSearchResponse(payload) {
  const text = JSON.stringify(payload, null, 2);
  if (text.length <= MAX_SEARCH_OUTPUT_CHARS) return text;
  const trimmed = { ...payload, tools: [...(payload.tools || [])], truncated: true };
  while (trimmed.tools.length > 1 && JSON.stringify(trimmed, null, 2).length > MAX_SEARCH_OUTPUT_CHARS) {
    trimmed.tools.pop();
  }
  trimmed.returned = trimmed.tools.length;
  return JSON.stringify(trimmed, null, 2);
}

function searchDeferredTools(deferredTools, { query = "", server = "", limit } = {}) {
  const serverFilter = String(server || "").trim();
  const rawQuery = String(query || "").trim();
  const cap = Math.max(1, Math.min(MAX_SEARCH_LIMIT, Number.isFinite(Number(limit)) ? Math.trunc(Number(limit)) : DEFAULT_SEARCH_LIMIT));
  const pool = deferredTools.filter((tool) => serverMatchesFilter(tool, serverFilter));

  if (!rawQuery && !serverFilter) {
    const byServer = new Map();
    for (const tool of deferredTools) {
      const key = tool.policy?.server || "mcp";
      const entry = byServer.get(key) || { server: key, label: tool.policy?.serverLabel || key, toolCount: 0, sampleTools: [] };
      entry.toolCount += 1;
      if (entry.sampleTools.length < 5) entry.sampleTools.push(tool.policy?.remoteName || tool.name);
      byServer.set(key, entry);
    }
    return formatSearchResponse({
      servers: [...byServer.values()],
      hint: `Pass server or query to ${MCP_SEARCH_TOOL} to get full tool names and JSON parameter schemas, then invoke with ${MCP_CALL_TOOL}.`,
    });
  }

  let matches;
  if (!rawQuery) {
    matches = pool;
  } else {
    const tokens = tokenize(rawQuery);
    const scored = pool
      .map((tool) => ({ tool, ...scoreTool(tool, rawQuery, tokens) }))
      .filter((item) => item.score > 0);
    const exactAll = scored.filter((item) => item.matchedAll);
    matches = (exactAll.length ? exactAll : scored)
      .sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name))
      .map((item) => item.tool);
  }

  const shown = matches.slice(0, cap).map((tool) => ({
    name: tool.name,
    server: tool.policy?.server || "",
    description: tool.description || tool.name,
    parameters: tool.parameters || { type: "object", properties: {} },
  }));

  return formatSearchResponse({
    totalMatches: matches.length,
    returned: shown.length,
    ...(serverFilter ? { server: serverFilter } : {}),
    ...(rawQuery ? { query: rawQuery } : {}),
    tools: shown,
  });
}

const SEARCH_TOOL_DEFINITION = {
  type: "function",
  name: MCP_SEARCH_TOOL,
  title: "Search MCP tools",
  description: "Search connected on-demand MCP servers (Google, Slack, and installed connectors) by server name, keywords, or exact tool name. Returns exact tool names, descriptions, and parameter schemas for call_mcp_tool.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Keywords, exact tool name, or omit to list tools on a server." },
      server: { type: "string", description: "Optional MCP server name to filter by." },
      limit: { type: "integer", description: "Max results to return (default 15, max 30)." },
    },
  },
  strict: false,
  policy: { source: "workspace", effect: EFFECT.WorkspaceRead },
};

const CALL_TOOL_DEFINITION = {
  type: "function",
  name: MCP_CALL_TOOL,
  title: "Call MCP tool",
  description: "Call a connected on-demand MCP tool discovered with search_mcp_tools (or named by a skill). Pass the exact tool name and its JSON arguments.",
  parameters: {
    type: "object",
    required: ["tool"],
    properties: {
      tool: { type: "string", description: "Exact MCP tool name (e.g. mcp__marketing_tool__google_ads_query)." },
      arguments: { type: "object", description: "JSON arguments matching the tool's parameter schema." },
      toolSummary: { type: "string", description: "Optional 2-5 word summary of this call." },
    },
  },
  strict: false,
};

/**
 * Wrap an MCP runtime so Outpost-managed servers stay directly exposed while
 * external MCP servers are accessed on demand through `search_mcp_tools` and
 * `call_mcp_tool`. Keeps `allTools` intact for policy, permissions, and UI.
 */
export function wrapMcpToolSearchRuntime(mcpRuntime) {
  if (!mcpRuntime || !Array.isArray(mcpRuntime.tools) || !mcpRuntime.tools.length) return mcpRuntime;
  const directTools = [];
  const deferredTools = [];
  for (const tool of mcpRuntime.tools) {
    if (isDeferredMcpTool(tool)) deferredTools.push(tool);
    else directTools.push(tool);
  }
  if (!deferredTools.length) return mcpRuntime;

  const deferredByName = new Map(deferredTools.map((tool) => [tool.name, tool]));
  const deferredServerIds = new Set(deferredTools.map((tool) => tool.policy?.serverId).filter(Boolean));
  const deferredServerNames = new Set(deferredTools.map((tool) => tool.policy?.server).filter(Boolean));
  const servers = (Array.isArray(mcpRuntime.servers) ? mcpRuntime.servers : []).map((server) => (
    (server?.id && deferredServerIds.has(server.id)) || (server?.name && deferredServerNames.has(server.name))
      ? { ...server, deferred: true }
      : server
  ));

  return {
    ...mcpRuntime,
    tools: [...directTools, SEARCH_TOOL_DEFINITION, CALL_TOOL_DEFINITION],
    allTools: mcpRuntime.tools,
    servers,
    async executeTool(name, args = {}, options = {}) {
      if (name === MCP_SEARCH_TOOL) {
        return { text: searchDeferredTools(deferredTools, args || {}) };
      }
      if (name === MCP_CALL_TOOL) {
        const resolved = resolveDeferredMcpName(args?.tool, deferredByName, {
          isDeferred: () => true,
          remoteNameOf: (tool) => tool?.policy?.remoteName,
        });
        if (resolved.error) {
          return { text: resolved.error, activity: { status: "failed" } };
        }
        const parsedArgs = normalizeMcpCallArguments(args?.arguments);
        const coercedArgs = coerceMcpParameters(resolved.entry.parameters, parsedArgs);
        return mcpRuntime.executeTool(resolved.name, coercedArgs, options);
      }
      return mcpRuntime.executeTool(name, args, options);
    },
  };
}
