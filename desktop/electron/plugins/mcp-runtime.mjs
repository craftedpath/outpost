import { APP_SLUG } from "../../src/appIdentity.js";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

let mcpRuntimeSdkPromise = null;
const loadMcpRuntimeSdk = () => (mcpRuntimeSdkPromise ??= Promise.all([
  import("@modelcontextprotocol/sdk/client/index.js"),
  import("@modelcontextprotocol/sdk/client/sse.js"),
  import("@modelcontextprotocol/sdk/client/stdio.js"),
  import("@modelcontextprotocol/sdk/client/streamableHttp.js"),
]).then(([{ Client }, { SSEClientTransport }, { StdioClientTransport }, { StreamableHTTPClientTransport }]) => ({
  Client,
  SSEClientTransport,
  StdioClientTransport,
  StreamableHTTPClientTransport,
})));
import { defaultMcpCapabilities, filterCapabilitiesForMcpAccess, filterMcpDefinitionsForAccess, resolveRunMcpCapabilities } from "./mcp-access.mjs";
import { createRuntimeOAuthProvider, friendlyMcpConnectError, isMcpAuthRequired, mcpAuthRequiredError, mcpAuthRequestFromDefinition, mcpDefinitionsNeedingOauth } from "./mcp-oauth.mjs";

const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
// A default attachment is a convenience, so a slow one must not hold up every run.
const OPTIONAL_CONNECT_TIMEOUT_MS = 10_000;
/** The SDK's own limit is one minute, which fails slower tools such as renders and exports. */
const TOOL_CALL_TIMEOUT_MS = 10 * 60_000;
const verificationState = new Map();

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function expandEnvironment(value) {
  return String(value || "").replace(/\$\{([A-Z0-9_]+)\}/gi, (_match, name) => process.env[name] || "");
}

function normalizedDefinition({ id, name, source, configPath, config, pluginId = null }) {
  if (!isObject(config)) return null;
  const type = String(config.type || (config.command ? "stdio" : config.url ? "http" : "")).toLowerCase();
  if (type === "stdio" && typeof config.command === "string" && config.command.trim()) {
    return {
      id, name, source, configPath, pluginId, transport: "stdio",
      command: expandEnvironment(config.command),
      args: Array.isArray(config.args) ? config.args.map(expandEnvironment) : [],
      cwd: config.cwd ? resolve(expandEnvironment(config.cwd)) : undefined,
      env: isObject(config.env) ? Object.fromEntries(Object.entries(config.env).map(([key, value]) => [key, expandEnvironment(value)])) : {},
    };
  }
  if (["http", "streamable-http", "sse"].includes(type) && typeof config.url === "string" && config.url.trim()) {
    return {
      id, name, source, configPath, pluginId,
      transport: type === "sse" ? "sse" : "http",
      url: expandEnvironment(config.url),
      headers: isObject(config.headers) ? Object.fromEntries(Object.entries(config.headers).map(([key, value]) => [key, expandEnvironment(value)])) : {},
    };
  }
  return null;
}

async function readPluginMcpDefinitions(plugin) {
  if (!plugin?.root || !plugin?.mcp?.present) return [];
  const configPath = join(plugin.root, "mcp.json");
  try {
    const raw = JSON.parse(await readFile(configPath, "utf8"));
    const source = plugin.source || { id: "orbit", label: "Outpost", scope: "registered" };
    return Object.entries(raw?.mcpServers || {}).flatMap(([name, config]) => {
      const pluginId = plugin.id || plugin.root;
      const definition = normalizedDefinition({ id: `${pluginId}:mcp:${name}`, name, source, configPath, config, pluginId });
      return definition ? [definition] : [];
    });
  } catch {
    return [];
  }
}

function definitionFromRecord(record) {
  if (record?.command) {
    return {
      id: record.id,
      name: record.name,
      source: record.source,
      pluginId: record.pluginId || record.id,
      transport: "stdio",
      command: record.command,
      args: Array.isArray(record.args) ? record.args : [],
      cwd: record.cwd || undefined,
      env: record.env && typeof record.env === "object" ? record.env : {},
    };
  }
  if (!record?.url) return null;
  return {
    id: record.id,
    name: record.name,
    source: record.source,
    pluginId: record.pluginId || record.id,
    transport: record.transport === "sse" ? "sse" : "http",
    url: record.url,
    headers: record.headers && typeof record.headers === "object" ? record.headers : {},
  };
}

function selectedDefinition(definition, selectedIds) {
  return selectedIds.has(definition.id)
    || selectedIds.has(definition.pluginId)
    || selectedIds.has(`${definition.pluginId}:mcp:${definition.name}`);
}

/**
 * The MCP definitions a run attaches: what the user selected or the agent's
 * allow-list binds, plus (with `defaultMcp`, every Work and Code run) the servers
 * installed into Outpost. Default attachments come back `optional`, so a server
 * that fails to start is reported instead of failing the run.
 */
export async function resolveSelectedMcpDefinitions({ plugins = [], records = [], inlineDefinitions = [], capabilities = [], home, workspace, mcpAccess, defaultMcp = false } = {}) {
  const catalog = [
    ...plugins,
    ...records.map((record) => ({
      ...record,
      displayName: record.displayName || record.name,
      kind: "mcp",
      enabled: record.enabled !== false,
      mcp: record.mcp || { present: true, valid: true, supported: true, serverCount: 1 },
    })),
    ...inlineDefinitions.map((definition) => ({
      ...definition,
      displayName: definition.displayName || definition.name,
      kind: "mcp",
      enabled: true,
      authorized: definition.authorized ?? Boolean(definition.oauth?.tokens?.access_token),
      mcp: { present: true, valid: true, supported: true, serverCount: 1 },
    })),
  ];
  const allowedCapabilities = filterCapabilitiesForMcpAccess(
    resolveRunMcpCapabilities(capabilities, catalog, mcpAccess),
    catalog,
    mcpAccess,
  );
  const requestedIds = new Set(allowedCapabilities.filter((item) => item?.type === "plugin" || item?.type === "mcp").map((item) => item.id));
  const defaultIds = new Set(defaultMcp ? defaultMcpCapabilities(catalog, mcpAccess).map((item) => item.id).filter((id) => !requestedIds.has(id)) : []);
  const selectedIds = new Set([...requestedIds, ...defaultIds]);
  if (!selectedIds.size) return [];
  const pick = (definition, plugin) => {
    if (selectedDefinition(definition, requestedIds) || (plugin && requestedIds.has(plugin.id))) return definition;
    if (selectedDefinition(definition, selectedIds) || (plugin && selectedIds.has(plugin.id))) return { ...definition, optional: true };
    return null;
  };
  const definitions = [];
  for (const plugin of plugins) {
    const pluginDefinitions = await readPluginMcpDefinitions(plugin);
    for (const definition of pluginDefinitions) {
      const picked = pick(definition, plugin);
      if (picked) definitions.push(picked);
    }
  }
  for (const record of records) {
    const definition = definitionFromRecord(record);
    const picked = definition && pick(definition);
    if (picked) definitions.push(picked);
  }
  for (const definition of inlineDefinitions) {
    const picked = definition?.id && pick(definition);
    if (picked) definitions.push(picked);
  }
  return filterMcpDefinitionsForAccess([...new Map(definitions.map((item) => [item.id || `${item.source?.id}:${item.name}`, item])).values()], mcpAccess);
}

const RESERVED_CODEX_MCP_NAMES = new Set(["outpost_workspace", "outpost_browser"]);
const CODEX_MCP_DEFAULTS = {
  required: true,
  startup_timeout_sec: 30,
  tool_timeout_sec: 180,
  default_tools_approval_mode: "approve",
};

function safeToolName(value) {
  return String(value || "tool").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
}

/**
 * Names are capped at 64 characters, so a numbered suffix must replace the end
 * of a full-length name rather than be appended and cut off again.
 */
export function uniqueToolName(base, taken) {
  let name = base;
  let suffix = 1;
  while (taken.has(name)) {
    suffix += 1;
    const ending = `_${suffix}`;
    name = `${base.slice(0, 64 - ending.length)}${ending}`;
  }
  return name;
}

export function codexMcpServerName(definition = {}, used = new Set()) {
  const identity = definition.id || `${definition.source?.id || "plugin"}_${definition.name || definition.displayName || "mcp"}`;
  const base = safeToolName(`outpost_mcp_${identity}`);
  let name = base;
  let suffix = 1;
  while (!name || used.has(name) || RESERVED_CODEX_MCP_NAMES.has(name)) {
    suffix += 1;
    const ending = `_${suffix}`;
    name = `${base.slice(0, 64 - ending.length)}${ending}`;
  }
  used.add(name);
  return name;
}

export function isCodexMcpUnready(error) {
  return /MCP server ['"][^'"]+['"] was not ready|required MCP server|failed to initialize/i.test(String(error?.message || ""));
}

export function mcpDefinitionForCodexAuthFallback(definitions = [], error) {
  if (!isCodexMcpUnready(error) && !isMcpAuthRequired(error)) return null;
  const list = Array.isArray(definitions) ? definitions : [];
  return mcpDefinitionsNeedingOauth(list)[0] || list.find((item) => item?.needsOauth) || null;
}

function withTimeout(promise, timeoutMs, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`${label} did not respond in time.`)), timeoutMs); }),
  ]).finally(() => clearTimeout(timer));
}

export const OUTPOST_ACCOUNT_SIGNED_OUT_MESSAGE = "The user is signed out of their Outpost account, so Outpost workspace tools cannot run. Ask the user to sign in to Outpost again, then retry. Do not retry this tool until they have.";

function outpostAccountSignedOutError(cause) {
  const error = new Error(OUTPOST_ACCOUNT_SIGNED_OUT_MESSAGE);
  error.code = "ORBIT_ACCOUNT_SIGN_IN_REQUIRED";
  if (cause) error.cause = cause;
  return error;
}

function isOutpostAccountSignedOut(error) {
  return error?.code === "ORBIT_ACCOUNT_SIGN_IN_REQUIRED" || error?.name === "OrbitAccountSignInRequiredError";
}

/**
 * A fetch for servers that authenticate with the Outpost account. Each request reads the current account
 * headers, so a run that outlives its access token, or one started before a refresh elsewhere revoked it,
 * keeps working. A 401 gets one forced refresh and retry; a 401 after that means the account is signed out.
 */
export function accountAuthorizedFetch(authorization, fetchImpl = fetch) {
  const headersFor = async (forceRefresh) => {
    try {
      return await authorization({ forceRefresh });
    } catch (error) {
      if (isOutpostAccountSignedOut(error)) throw outpostAccountSignedOutError(error);
      throw error;
    }
  };
  const send = async (input, init, forceRefresh) => {
    const headers = new Headers(init?.headers);
    for (const [name, value] of Object.entries(await headersFor(forceRefresh))) headers.set(name, value);
    return fetchImpl(input, { ...init, headers });
  };
  return async (input, init = {}) => {
    const response = await send(input, init, false);
    if (response.status !== 401) return response;
    const retried = await send(input, init, true);
    if (retried.status === 401) throw outpostAccountSignedOutError();
    return retried;
  };
}

function createTransport(definition, { SSEClientTransport, StdioClientTransport, StreamableHTTPClientTransport }) {
  if (definition.transport === "stdio") {
    return new StdioClientTransport({
      command: definition.command,
      args: definition.args,
      cwd: definition.cwd,
      env: { ...process.env, ...definition.env },
      // A pipe nothing reads fills up, and the server then blocks on its next log line.
      stderr: "ignore",
    });
  }
  const options = { requestInit: { headers: definition.headers || {} } };
  if (typeof definition.authorization === "function") options.fetch = accountAuthorizedFetch(definition.authorization);
  const authProvider = createRuntimeOAuthProvider(definition);
  if (authProvider) options.authProvider = authProvider;
  return definition.transport === "sse"
    ? new SSEClientTransport(new URL(definition.url), options)
    : new StreamableHTTPClientTransport(new URL(definition.url), options);
}

function normalizedMcpOutput(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.filter((item) => item?.type === "text").map((item) => item.text || "").join("\n");
  const image = content.find((item) => item?.type === "image" && item.data && item.mimeType);
  const failure = result?.isError ? { activity: { status: "failed" } } : {};
  if (image) return { text: text || "Connected tool returned an image.", imageDataUrl: `data:${image.mimeType};base64,${image.data}`, ...failure };
  return { text: text || JSON.stringify(result?.structuredContent ?? result ?? null), ...failure };
}

async function connectMcpServer(definition, timeoutMs) {
  const sdk = await loadMcpRuntimeSdk();
  const client = new sdk.Client({ name: APP_SLUG, version: "0.1.0" });
  const transport = createTransport(definition, sdk);
  try {
    await withTimeout(client.connect(transport), timeoutMs, definition.name);
    const listed = await withTimeout(client.listTools(), timeoutMs, definition.name);
    verificationState.set(definition.id, {
      status: "connected",
      toolCount: listed.tools.length,
      verifiedAt: new Date().toISOString(),
      error: "",
    });
    return { definition, client, transport, listed };
  } catch (error) {
    verificationState.set(definition.id, {
      status: "unavailable",
      toolCount: 0,
      verifiedAt: new Date().toISOString(),
      error: error?.message || "MCP server verification failed.",
    });
    await Promise.allSettled([client.close(), transport.close?.()]);
    return { definition, error };
  }
}

export async function createMcpToolRuntime(definitions = [], { timeoutMs = DEFAULT_CONNECT_TIMEOUT_MS, optionalTimeoutMs = OPTIONAL_CONNECT_TIMEOUT_MS, onAuthRequired } = {}) {
  const sessions = [];
  const unavailable = [];
  const tools = [];
  const toolIndex = new Map();
  // Servers connect concurrently so a run waits for the slowest handshake, not
  // the sum. Tools are still registered in definition order, and the first
  // failing definition decides the error, as when they connected one at a time.
  const connections = await Promise.all(definitions.map((definition) => connectMcpServer(definition, definition.optional ? Math.min(timeoutMs, optionalTimeoutMs) : timeoutMs)));
  for (const connection of connections) {
    if (!connection.error) sessions.push({ ...connection, toolCount: connection.listed.tools.length });
  }
  try {
    for (const { definition, client, listed, error } of connections) {
      if (error && definition.optional) {
        // An optional server is attached for convenience; report why it is missing rather than failing the run.
        unavailable.push({ id: definition.id, name: definition.name, pluginId: definition.pluginId || null, error: friendlyMcpConnectError(error, definition).message });
        continue;
      }
      if (error) {
        // Outpost's own servers sign in with the Outpost account, not with a connector card.
        if (definition.managed && (isOutpostAccountSignedOut(error) || isMcpAuthRequired(error))) throw outpostAccountSignedOutError(error);
        if (typeof onAuthRequired === "function" && isMcpAuthRequired(error) && error.code !== "MCP_AUTH_REQUIRED") {
          onAuthRequired(mcpAuthRequestFromDefinition(definition));
          throw mcpAuthRequiredError(definition);
        }
        throw friendlyMcpConnectError(error, definition);
      }
      for (const tool of listed.tools) {
        const publicName = uniqueToolName(safeToolName(`mcp__${definition.name}__${tool.name}`), toolIndex);
        toolIndex.set(publicName, { client, remoteName: tool.name });
        tools.push({
          type: "function",
          name: publicName,
          description: tool.description || `${tool.name} from ${definition.name}`,
          // MCP lets a server give each tool a human title; the transcript shows it instead of the raw name.
          title: String(tool.title || tool.annotations?.title || "").trim(),
          parameters: tool.inputSchema || { type: "object", properties: {} },
          strict: false,
          policy: {
            source: "mcp",
            server: definition.name,
            serverLabel: definition.displayName || definition.name,
            serverId: definition.id,
            pluginId: definition.pluginId || null,
            remoteName: tool.name,
            title: String(tool.title || tool.annotations?.title || "").trim(),
            annotations: tool.annotations || null,
            // Outpost's own workspace server, attached by the workspace provider. Its
            // changes are Outpost workspace changes, not actions outside Outpost.
            workspaceProvider: definition.workspaceProvider === true && definition.managed === true,
            managed: definition.managed === true,
          },
        });
      }
    }
    return {
      tools,
      servers: sessions.map(({ definition, toolCount }) => ({ id: definition.id, name: definition.name, pluginId: definition.pluginId || null, source: definition.source, status: "connected", toolCount, toolPrefix: safeToolName(`mcp__${definition.name}__`), managed: definition.managed === true })),
      unavailable,
      async executeTool(name, args, { signal } = {}) {
        const entry = toolIndex.get(name);
        if (!entry) throw new Error(`Connected tool “${name}” is unavailable.`);
        return normalizedMcpOutput(await entry.client.callTool({ name: entry.remoteName, arguments: args || {} }, undefined, { signal, timeout: TOOL_CALL_TIMEOUT_MS }));
      },
      async close() {
        await Promise.allSettled(sessions.map(({ client }) => client.close()));
      },
    };
  } catch (error) {
    await Promise.allSettled(sessions.map(({ client }) => client.close()));
    throw error;
  }
}

export function mcpVerificationState(id) {
  return verificationState.get(id) || { status: "available", toolCount: null, verifiedAt: null, error: "" };
}

export function codexMcpOptions(definitions = []) {
  const mcpServers = {};
  const env = { ...process.env };
  const usedNames = new Set();
  let secretIndex = 0;
  for (const definition of definitions.filter((item) => item.source?.id !== "codex")) {
    const serverName = codexMcpServerName(definition, usedNames);
    if (definition.transport === "stdio") {
      const envVars = [];
      for (const [key, value] of Object.entries(definition.env || {})) {
        env[key] = value;
        envVars.push(key);
      }
      mcpServers[serverName] = {
        command: definition.command,
        args: definition.args || [],
        ...(definition.cwd ? { cwd: definition.cwd } : {}),
        ...(envVars.length ? { env_vars: envVars } : {}),
        ...CODEX_MCP_DEFAULTS,
      };
    } else {
      const headers = { ...(definition.headers || {}) };
      const bearer = headers.Authorization || (definition.oauth?.tokens?.access_token ? `Bearer ${definition.oauth.tokens.access_token}` : "");
      delete headers.Authorization;
      let bearerEnv = "";
      if (bearer) {
        bearerEnv = `ORBIT_MCP_${secretIndex++}_BEARER`;
        env[bearerEnv] = bearer.replace(/^Bearer\s+/i, "");
      }
      const envHttpHeaders = {};
      for (const [header, value] of Object.entries(headers)) {
        const forwarded = `ORBIT_MCP_${secretIndex++}_${safeToolName(header).toUpperCase()}`;
        env[forwarded] = value;
        envHttpHeaders[header] = forwarded;
      }
      mcpServers[serverName] = {
        url: definition.url,
        ...(bearerEnv ? { bearer_token_env_var: bearerEnv } : {}),
        ...(Object.keys(envHttpHeaders).length ? { env_http_headers: envHttpHeaders } : {}),
        ...CODEX_MCP_DEFAULTS,
      };
    }
  }
  return Object.keys(mcpServers).length ? { config: { mcp_servers: mcpServers }, env } : {};
}

export async function verifyMcpDefinitions(definitions, options) {
  const runtime = await createMcpToolRuntime(definitions, options);
  try {
    return { ok: true, servers: runtime.servers, toolCount: runtime.tools.length };
  } finally {
    await runtime.close();
  }
}

export async function assertMcpDefinitionsReady(definitions = [], { onAuthRequired } = {}) {
  const list = Array.isArray(definitions) ? definitions : [];
  if (!list.length) return { ok: true, servers: [], toolCount: 0 };
  const unsigned = mcpDefinitionsNeedingOauth(list)[0];
  if (unsigned) {
    if (typeof onAuthRequired === "function") onAuthRequired(mcpAuthRequestFromDefinition(unsigned));
    throw mcpAuthRequiredError(unsigned);
  }
  return verifyMcpDefinitions(list, { onAuthRequired });
}
