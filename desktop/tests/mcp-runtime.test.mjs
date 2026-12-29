import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AGENT_PLUGIN_MCP_SCHEMA, AGENT_PLUGIN_SCHEMA, loadAgentPlugin } from "../electron/plugins/agent-plugins.mjs";
import { assertMcpDefinitionsReady, codexMcpOptions, createMcpToolRuntime, isCodexMcpUnready, mcpDefinitionForCodexAuthFallback, mcpVerificationState, resolveSelectedMcpDefinitions, uniqueToolName, verifyMcpDefinitions } from "../electron/plugins/mcp-runtime.mjs";
import { bindSelectedMcpTools } from "../electron/workspace/workspace-runtime.mjs";

function echoDefinition(id = "test:mcp:echo") {
  return {
    id,
    name: "echo-server",
    source: { id: "test", label: "Test client", scope: "workspace" },
    transport: "stdio",
    command: process.execPath,
    args: [join(process.cwd(), "tests", "fixtures", "mcp-echo-server.mjs")],
    env: {},
  };
}

test("an externally configured MCP server is connected, listed, and callable", async () => {
  const definition = echoDefinition();
  const runtime = await createMcpToolRuntime([definition], { timeoutMs: 5_000 });
  try {
    assert.equal(runtime.servers[0].status, "connected");
    assert.equal(runtime.servers[0].toolCount, 1);
    assert.deepEqual(runtime.tools.map((tool) => tool.name), ["mcp__echo-server__echo"]);
    assert.deepEqual(await runtime.executeTool("mcp__echo-server__echo", { text: "works" }), { text: "echo:works" });
    assert.deepEqual(await runtime.executeTool("mcp__echo-server__echo", { text: "fail" }), { text: "echo:fail", activity: { status: "failed" } });
    assert.equal(mcpVerificationState(definition.id).status, "connected");
  } finally {
    await runtime.close();
  }
});

test("verification reports a real tool count instead of treating discovery as connection", async () => {
  const result = await verifyMcpDefinitions([echoDefinition("test:mcp:verify")], { timeoutMs: 5_000 });
  assert.equal(result.ok, true);
  assert.equal(result.toolCount, 1);
  assert.equal(result.servers[0].status, "connected");
});

test("selected MCP tools bind into the workspace runtime", async () => {
  const workspace = {
    tools: [{ type: "function", name: "create_teammate", description: "Create a teammate", parameters: { type: "object", properties: {} } }],
    executeTool: async () => ({ text: "ok" }),
  };
  const bound = await bindSelectedMcpTools(workspace, [echoDefinition("test:mcp:bound")], { native: true });
  try {
    assert.ok(bound.workspaceTools.tools.some((tool) => tool.name === "create_teammate"));
    assert.ok(bound.workspaceTools.tools.some((tool) => tool.name === "mcp__echo-server__echo"));
    assert.deepEqual(await bound.workspaceTools.executeTool("mcp__echo-server__echo", { text: "bound" }), { text: "echo:bound" });
  } finally {
    await bound.mcpRuntime.close();
  }
});

test("resolveSelectedMcpDefinitions drops servers the teammate is not allowed to use", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-mcp-access-plugin-"));
  await writeFile(join(root, "plugin.json"), JSON.stringify({
    $schema: AGENT_PLUGIN_SCHEMA,
    name: "docs.plugin",
    description: "Docs plugin",
  }));
  await writeFile(join(root, "mcp.json"), JSON.stringify({
    $schema: AGENT_PLUGIN_MCP_SCHEMA,
    mcpServers: { docs: { type: "http", url: "https://example.com/mcp" } },
  }));
  const plugin = { ...await loadAgentPlugin(root), id: "plugin-docs" };
  const mcpId = `${plugin.id}:mcp:docs`;
  const capabilities = [{ type: "mcp", id: mcpId, name: "docs" }];
  const allowed = await resolveSelectedMcpDefinitions({
    plugins: [plugin],
    capabilities,
    mcpAccess: { mcpEnabled: true, allowedMcpIds: [mcpId] },
  });
  assert.deepEqual(allowed.map((item) => item.id), [mcpId]);
  const denied = await resolveSelectedMcpDefinitions({
    plugins: [plugin],
    capabilities,
    mcpAccess: { mcpEnabled: true, allowedMcpIds: [] },
  });
  assert.deepEqual(denied, []);
  const bypass = await resolveSelectedMcpDefinitions({
    plugins: [plugin],
    capabilities,
    mcpAccess: { mcpEnabled: false, allowedMcpIds: [mcpId] },
  });
  assert.deepEqual(bypass, []);
});

test("plugin MCP chips cannot bypass the teammate allowlist", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-mcp-plugin-"));
  await writeFile(join(root, "plugin.json"), JSON.stringify({
    $schema: AGENT_PLUGIN_SCHEMA,
    name: "mcp.only",
    description: "MCP-only plugin",
  }));
  await writeFile(join(root, "mcp.json"), JSON.stringify({
    $schema: AGENT_PLUGIN_MCP_SCHEMA,
    mcpServers: { docs: { type: "http", url: "https://example.com/mcp" } },
  }));
  const plugin = { ...await loadAgentPlugin(root), id: "plugin-mcp" };
  const capabilities = [{ type: "plugin", id: plugin.id, name: plugin.name }];
  const allowed = await resolveSelectedMcpDefinitions({
    plugins: [plugin],
    capabilities,
    mcpAccess: { mcpEnabled: true, allowedMcpIds: [plugin.id] },
  });
  assert.equal(allowed.length, 1);
  assert.equal(allowed[0].pluginId, plugin.id);
  const denied = await resolveSelectedMcpDefinitions({
    plugins: [plugin],
    capabilities,
    mcpAccess: { mcpEnabled: true, allowedMcpIds: [] },
  });
  assert.deepEqual(denied, []);
});

test("an explicit MCP allowlist attaches without a composer chip", async () => {
  const definition = {
    id: "orbit:connector:orbitos",
    name: "outpostOS",
    source: { id: "orbit", label: "Outpost" },
    transport: "http",
    url: "https://mcp.example.com/mcp/orbitos",
  };
  const attached = await resolveSelectedMcpDefinitions({
    inlineDefinitions: [definition],
    capabilities: [],
    mcpAccess: { mcpEnabled: true, allowedMcpIds: [definition.id] },
  });
  assert.deepEqual(attached.map((item) => item.id), [definition.id]);
  const allAccess = await resolveSelectedMcpDefinitions({
    inlineDefinitions: [definition],
    capabilities: [],
    mcpAccess: { mcpEnabled: true, allowedMcpIds: null },
  });
  assert.deepEqual(allAccess, []);
});

test("inline custom MCP definitions attach when selected", async () => {
  const definition = {
    id: "orbit:connector:transistor",
    name: "transistor",
    source: { id: "orbit", label: "Outpost" },
    transport: "http",
    url: "https://mcp.transistor.fm",
    headers: { Authorization: "Bearer secret" },
  };
  const selected = await resolveSelectedMcpDefinitions({
    inlineDefinitions: [definition],
    capabilities: [{ type: "mcp", id: definition.id, name: "transistor" }],
    mcpAccess: { mcpEnabled: true, allowedMcpIds: null },
  });
  assert.deepEqual(selected.map((item) => item.id), [definition.id]);
  assert.equal(selected[0].headers.Authorization, "Bearer secret");
  const ignored = await resolveSelectedMcpDefinitions({
    inlineDefinitions: [definition],
    capabilities: [{ type: "mcp", id: "other", name: "other" }],
  });
  assert.deepEqual(ignored, []);
});

test("bindSelectedMcpTools drops denied MCP definitions before connecting", async () => {
  const workspace = {
    tools: [{ type: "function", name: "create_teammate", description: "Create a teammate", parameters: { type: "object", properties: {} } }],
    executeTool: async () => ({ text: "ok" }),
  };
  const bound = await bindSelectedMcpTools(workspace, [echoDefinition("test:mcp:denied")], {
    native: true,
    mcpAccess: { mcpEnabled: true, allowedMcpIds: [] },
  });
  assert.equal(bound.mcpRuntime, null);
  assert.ok(bound.workspaceTools.tools.some((tool) => tool.name === "create_teammate"));
  assert.ok(!bound.workspaceTools.tools.some((tool) => tool.name === "mcp__echo-server__echo"));
});

test("a configured but unreachable MCP is marked unavailable", async () => {
  const definition = { ...echoDefinition("test:mcp:missing"), args: [join(process.cwd(), "tests", "fixtures", "missing-server.mjs")] };
  await assert.rejects(() => createMcpToolRuntime([definition], { timeoutMs: 2_000 }));
  assert.equal(mcpVerificationState(definition.id).status, "unavailable");
});

test("Codex MCP options namespace injected servers away from user config", () => {
  const options = codexMcpOptions([{
    id: "orbitos:workspace",
    name: "orbitos",
    source: { id: "orbitos", label: "Outpost" },
    transport: "http",
    url: "https://mcp.example.com/mcp/",
    oauth: { tokens: { access_token: "tok" } },
    needsOauth: true,
  }]);
  const server = options.config.mcp_servers.outpost_mcp_orbitos_workspace;
  assert.ok(server);
  assert.equal(server.url, "https://mcp.example.com/mcp/");
  assert.equal(server.required, true);
  assert.equal(server.startup_timeout_sec, 30);
  assert.equal(server.default_tools_approval_mode, "approve");
  assert.equal(options.env[server.bearer_token_env_var], "tok");
  assert.equal(options.config.mcp_servers.orbitos, undefined);
});

test("Codex MCP options keep reserved workspace names separate", () => {
  const options = codexMcpOptions([{
    id: "orbit:connector:workspace",
    name: "outpost_workspace",
    source: { id: "orbit" },
    transport: "http",
    url: "https://example.com/mcp",
  }]);
  assert.equal(options.config.mcp_servers.outpost_workspace, undefined);
  assert.ok(options.config.mcp_servers.outpost_mcp_orbit_connector_workspace);
});

test("unsigned OAuth connectors fail ready-check before a Codex run", async () => {
  const definition = {
    id: "orbit:connector:orbitos",
    name: "outpostOS",
    needsOauth: true,
    transport: "http",
    url: "https://mcp.example.com/mcp/",
  };
  const requested = [];
  await assert.rejects(
    () => assertMcpDefinitionsReady([definition], { onAuthRequired: (payload) => requested.push(payload) }),
    (error) => error.code === "MCP_AUTH_REQUIRED",
  );
  assert.equal(requested[0].mcpId, definition.id);
});

test("Codex not-ready errors reopen OAuth on the attached connector", () => {
  const definition = {
    id: "orbit:connector:orbitos",
    name: "outpostOS",
    needsOauth: true,
    transport: "http",
    url: "https://mcp.example.com/mcp/",
    oauth: { tokens: { access_token: "stale" } },
  };
  assert.equal(isCodexMcpUnready({ message: "MCP server 'outpostOS' was not ready for this step" }), true);
  assert.equal(mcpDefinitionForCodexAuthFallback([definition], { message: "MCP server 'outpostOS' was not ready for this step" }).id, definition.id);
  assert.equal(mcpDefinitionForCodexAuthFallback([definition], { message: "Some other failure" }), null);
});

test("bindSelectedMcpTools verifies Codex MCP servers without native tools", async () => {
  const workspace = {
    tools: [{ type: "function", name: "create_teammate", description: "Create a teammate", parameters: { type: "object", properties: {} } }],
    executeTool: async () => ({ text: "ok" }),
  };
  const bound = await bindSelectedMcpTools(workspace, [echoDefinition("test:mcp:codex-verify")], { native: false });
  assert.equal(bound.mcpRuntime, null);
  assert.ok(bound.extraCodex.config.mcp_servers["outpost_mcp_test_mcp_codex-verify"]);
  assert.equal(bound.extraCodex.config.mcp_servers["outpost_mcp_test_mcp_codex-verify"].required, true);
  assert.ok(bound.workspaceTools.tools.some((tool) => tool.name === "create_teammate"));
  assert.ok(!bound.workspaceTools.tools.some((tool) => tool.name === "mcp__echo-server__echo"));
});

async function installedPluginFixture({ id = "plugin-marketing", name = "marketing", server = "marketing_tool", source = { id: "orbit", label: "Outpost", scope: "user" } } = {}) {
  const root = await mkdtemp(join(tmpdir(), "orbit-mcp-installed-"));
  await writeFile(join(root, "plugin.json"), JSON.stringify({ $schema: AGENT_PLUGIN_SCHEMA, name, description: "Marketing skills and MCP." }));
  await writeFile(join(root, "mcp.json"), JSON.stringify({
    $schema: AGENT_PLUGIN_MCP_SCHEMA,
    mcpServers: { [server]: { type: "stdio", command: process.execPath, args: [join(process.cwd(), "tests", "fixtures", "mcp-echo-server.mjs")] } },
  }));
  return { ...await loadAgentPlugin(root), id, source };
}

test("Work and Code runs attach servers installed into Outpost without a composer chip", async () => {
  const plugin = await installedPluginFixture();
  const allowAll = { mcpEnabled: true, allowedMcpIds: null };
  const work = await resolveSelectedMcpDefinitions({ plugins: [plugin], capabilities: [], mcpAccess: allowAll, defaultMcp: true });
  assert.deepEqual(work.map((item) => item.id), ["plugin-marketing:mcp:marketing_tool"]);
  assert.equal(work[0].optional, true, "a default attachment must never fail the run");
  assert.deepEqual(await resolveSelectedMcpDefinitions({ plugins: [plugin], capabilities: [], mcpAccess: allowAll }), [], "callers that do not ask for defaults, such as plugin verify, keep opt-in attachment");
  const chosen = await resolveSelectedMcpDefinitions({ plugins: [plugin], capabilities: [{ type: "plugin", id: plugin.id, name: plugin.name }], mcpAccess: allowAll, defaultMcp: true });
  assert.deepEqual(chosen.map((item) => [item.id, item.optional]), [["plugin-marketing:mcp:marketing_tool", undefined]], "a server the user picked stays required");
});

test("default attachment follows the agent's policy and never widens it", async () => {
  const plugin = await installedPluginFixture();
  const other = await installedPluginFixture({ id: "plugin-other", name: "other", server: "other_tool" });
  const attach = (mcpAccess, plugins = [plugin]) => resolveSelectedMcpDefinitions({ plugins, capabilities: [], mcpAccess, defaultMcp: true });
  assert.deepEqual(await attach({ mcpEnabled: false, allowedMcpIds: null }), [], "MCP switched off attaches nothing");
  assert.deepEqual((await attach({ mcpEnabled: true, allowedMcpIds: [other.id] }, [plugin, other])).map((item) => item.id), ["plugin-other:mcp:other_tool"], "an explicit list attaches exactly that list, not the other installed server");
  assert.deepEqual(await attach({ mcpEnabled: true, allowedMcpIds: [] }), [], "an empty list is a deliberate no");
  assert.deepEqual(await attach({ mcpEnabled: true, allowedMcpIds: null, skippedMcpIds: [plugin.id] }), [], "a skipped server stays skipped");
  const discovered = { ...plugin, source: { id: "cursor", label: "Cursor", scope: "user" } };
  assert.deepEqual(await attach({ mcpEnabled: true, allowedMcpIds: null }, [discovered]), [], "servers merely discovered in other tools stay opt-in");
});

test("installed chat connectors attach by default unless they still need sign-in", async () => {
  const connector = (id, extra = {}) => ({ id, name: id.split(":").pop(), source: { id: "orbit", label: "Outpost", scope: "workspace" }, transport: "http", url: `https://${id.split(":").pop()}.example.test/mcp`, ...extra });
  const definitions = [
    connector("orbit:connector:crm"),
    connector("orbit:connector:billing", { needsOauth: true, oauth: null }),
    connector("orbit:connector:calendar", { needsOauth: true, oauth: { tokens: { access_token: "token" } } }),
    { ...connector("orbit:connector:gmail"), source: { id: "composio", label: "Composio" } },
  ];
  const attached = await resolveSelectedMcpDefinitions({ inlineDefinitions: definitions, capabilities: [], mcpAccess: { mcpEnabled: true, allowedMcpIds: null }, defaultMcp: true });
  assert.deepEqual(attached.map((item) => item.id), ["orbit:connector:crm", "orbit:connector:calendar"]);
  assert.ok(attached.every((item) => item.optional === true));
});

test("an optional server that cannot start is reported instead of failing the run", async () => {
  const good = echoDefinition("test:mcp:good");
  const broken = { ...echoDefinition("test:mcp:broken"), name: "broken-server", args: [join(process.cwd(), "tests", "fixtures", "missing-server.mjs")], optional: true };
  const runtime = await createMcpToolRuntime([broken, good], { timeoutMs: 5_000 });
  try {
    assert.deepEqual(runtime.tools.map((tool) => tool.name), ["mcp__echo-server__echo"], "the working server's tools are unaffected");
    assert.deepEqual(runtime.servers.map((server) => server.id), ["test:mcp:good"]);
    assert.equal(runtime.unavailable.length, 1);
    assert.deepEqual([runtime.unavailable[0].id, runtime.unavailable[0].name], ["test:mcp:broken", "broken-server"]);
    assert.ok(runtime.unavailable[0].error, "the reason is kept so the agent can tell the user");
    assert.equal(mcpVerificationState("test:mcp:broken").status, "unavailable");
  } finally {
    await runtime.close();
  }
  await assert.rejects(() => createMcpToolRuntime([{ ...broken, optional: false }, good], { timeoutMs: 5_000 }), undefined, "a server the user asked for still fails loudly");
});

test("connected servers name their tool prefix, and a hung optional server cannot stall the run", async () => {
  const hung = { id: "test:mcp:hung", name: "hung-server", source: { id: "test", label: "Test", scope: "workspace" }, transport: "stdio", command: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"], env: {}, optional: true };
  const started = Date.now();
  const runtime = await createMcpToolRuntime([hung, echoDefinition("test:mcp:prefix")], { timeoutMs: 20_000, optionalTimeoutMs: 400 });
  try {
    assert.ok(Date.now() - started < 8_000, "optional servers get their own short connect budget");
    assert.equal(runtime.servers[0].toolPrefix, "mcp__echo-server__");
    assert.match(runtime.unavailable[0].error, /did not respond in time/);
  } finally {
    await runtime.close();
  }
});

test("colliding 64-character MCP tool names get a unique suffix instead of looping forever", () => {
  const long = `mcp__${"a".repeat(59)}`;
  assert.equal(long.length, 64);
  const taken = new Set([long]);
  const second = uniqueToolName(long, taken);
  taken.add(second);
  const third = uniqueToolName(long, taken);
  assert.equal(second, `${long.slice(0, 62)}_2`);
  assert.equal(third, `${long.slice(0, 62)}_3`);
  assert.ok(second.length <= 64 && third.length <= 64);
  assert.equal(uniqueToolName("mcp__short", new Set()), "mcp__short");
});

test("a server that logs heavily to stderr does not stall", async () => {
  const runtime = await createMcpToolRuntime([echoDefinition("test:mcp:flood")], { timeoutMs: 5_000 });
  try {
    const result = await Promise.race([
      runtime.executeTool("mcp__echo-server__echo", { text: "flood" }),
      new Promise((_resolve, reject) => setTimeout(() => reject(new Error("The server stalled on stderr.")), 5_000)),
    ]);
    assert.deepEqual(result, { text: "echo:flood" });
  } finally {
    await runtime.close();
  }
});

test("stopping a run cancels the MCP call it is waiting on", async () => {
  const runtime = await createMcpToolRuntime([echoDefinition("test:mcp:abort")], { timeoutMs: 5_000 });
  try {
    const controller = new AbortController();
    const started = Date.now();
    const call = runtime.executeTool("mcp__echo-server__echo", { text: "slow" }, { signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    await assert.rejects(call);
    assert.ok(Date.now() - started < 5_000, "the call ends with the run, not with the tool");
  } finally {
    await runtime.close();
  }
});
