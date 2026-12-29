import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  MCP_CALL_TOOL,
  MCP_SEARCH_TOOL,
  resolveMcpBridgeActivity,
  unwrapDeferredMcpCall,
  wrapMcpToolSearchRuntime,
} from "../electron/ai/mcp-tool-search.mjs";
import { buildToolCatalog, decideToolCall } from "../electron/ai/tool-policy.mjs";
import { createOutpostPiExtension } from "../electron/ai/pi-tools.mjs";
import { activityForPiTool, createPiEventAdapter, toolDisplayInfo } from "../electron/ai/pi-events.mjs";
import { createClaudeCodePermissionGate } from "../electron/ai/claude-code-session.mjs";
import { activityForCodexItem } from "../electron/ai/codex-session.mjs";
import { startAntigravityTools } from "../electron/ai/antigravity-tools.mjs";

function sampleMcpRuntime(onExecute = () => ({ text: "ok" })) {
  const executed = [];
  const runtime = {
    tools: [
      {
        name: "mcp__outpost_data__outpost-records",
        title: "Outpost records",
        description: "Create or update Outpost records.",
        parameters: { type: "object", required: ["action"], properties: { action: { type: "string" } } },
        policy: {
          source: "mcp",
          server: "orbitos",
          serverLabel: "Outpost workspace",
          serverId: "orbitos:workspace",
          remoteName: "outpost-records",
          managed: true,
          workspaceProvider: true,
        },
      },
      {
        name: "mcp__google__google-gmail-read",
        title: "Gmail: Read",
        description: "Search and read Gmail messages and threads.",
        parameters: {
          type: "object",
          required: ["action"],
          properties: {
            action: { type: "string", enum: ["search", "get_message"] },
            query: { type: "string" },
            label_ids: { type: "array", items: { type: "string" } },
          },
        },
        policy: {
          source: "mcp",
          server: "google",
          serverLabel: "Google",
          serverId: "orbitos:google",
          remoteName: "google-gmail-read",
          annotations: { readOnlyHint: true },
          managed: true,
          workspaceProvider: false,
        },
      },
      {
        name: "mcp__marketing_tool__google_ads_query",
        title: "Google Ads query",
        description: "Run a read-only GAQL SELECT query against Google Ads.",
        parameters: {
          type: "object",
          required: ["query"],
          properties: { query: { type: "string" }, customer_id: { type: "string" } },
        },
        policy: {
          source: "mcp",
          server: "marketing_tool",
          serverLabel: "Marketing",
          serverId: "plugin-marketing:mcp:marketing_tool",
          pluginId: "plugin-marketing",
          remoteName: "google_ads_query",
          annotations: { readOnlyHint: true },
          managed: false,
          workspaceProvider: false,
        },
      },
      {
        name: "mcp__marketing_operations__google_ads_remove_ad_group",
        title: "Remove Google Ads ad group",
        description: "Remove a Google Ads ad group.",
        parameters: {
          type: "object",
          required: ["ad_group_id"],
          properties: { ad_group_id: { type: "string" }, apply: { type: "boolean" } },
        },
        policy: {
          source: "mcp",
          server: "marketing_operations",
          serverLabel: "Marketing Ops",
          serverId: "plugin-marketing:mcp:marketing_operations",
          pluginId: "plugin-marketing",
          remoteName: "google_ads_remove_ad_group",
          annotations: { destructiveHint: true },
          managed: false,
          workspaceProvider: false,
        },
      },
    ],
    servers: [
      { id: "orbitos:workspace", name: "orbitos", status: "connected", toolCount: 1, toolPrefix: "mcp__outpost_data__", managed: true },
      { id: "orbitos:google", name: "google", status: "connected", toolCount: 1, toolPrefix: "mcp__google__", managed: true },
      { id: "plugin-marketing:mcp:marketing_tool", name: "marketing_tool", pluginId: "plugin-marketing", status: "connected", toolCount: 1, toolPrefix: "mcp__marketing_tool__", managed: false },
      { id: "plugin-marketing:mcp:marketing_operations", name: "marketing_operations", pluginId: "plugin-marketing", status: "connected", toolCount: 1, toolPrefix: "mcp__marketing_operations__", managed: false },
    ],
    unavailable: [],
    async executeTool(name, args, options) {
      executed.push({ name, args, options });
      return onExecute(name, args, options);
    },
  };
  return { runtime, executed };
}

test("wrapMcpToolSearchRuntime keeps workspace tools direct and puts Google and external MCPs behind search/call", async () => {
  const { runtime, executed } = sampleMcpRuntime((name, args) => ({ text: `${name}:${JSON.stringify(args)}` }));
  const wrapped = wrapMcpToolSearchRuntime(runtime);

  assert.deepEqual(
    wrapped.tools.map((tool) => tool.name),
    ["mcp__outpost_data__outpost-records", MCP_SEARCH_TOOL, MCP_CALL_TOOL],
  );
  assert.equal(wrapped.allTools.length, 4);
  assert.deepEqual(
    wrapped.servers.map((server) => [server.name, Boolean(server.deferred)]),
    [
      ["orbitos", false],
      ["google", true],
      ["marketing_tool", true],
      ["marketing_operations", true],
    ],
  );

  // Empty search lists deferred servers and counts.
  const overview = JSON.parse((await wrapped.executeTool(MCP_SEARCH_TOOL, {})).text);
  assert.deepEqual(overview.servers.map((server) => server.server), ["google", "marketing_tool", "marketing_operations"]);

  // Keyword search returns exact schemas.
  const gmailSearch = JSON.parse((await wrapped.executeTool(MCP_SEARCH_TOOL, { server: "google", query: "gmail" })).text);
  assert.equal(gmailSearch.returned, 1);
  assert.equal(gmailSearch.tools[0].name, "mcp__google__google-gmail-read");
  assert.deepEqual(gmailSearch.tools[0].parameters.required, ["action"]);

  // Calls accept full name, bare unambiguous remoteName, and JSON-stringified arguments.
  const res1 = await wrapped.executeTool(MCP_CALL_TOOL, {
    tool: "google-gmail-read",
    arguments: JSON.stringify({ action: "search", query: "newer_than:7d", label_ids: '["INBOX"]' }),
  });
  assert.match(res1.text, /^mcp__google__google-gmail-read:/);
  assert.deepEqual(executed[0].args, { action: "search", query: "newer_than:7d", label_ids: ["INBOX"] });

  // Harness-prefixed copies also resolve cleanly.
  await wrapped.executeTool(MCP_CALL_TOOL, {
    tool: "mcp_outpost_mcp__marketing_tool__google_ads_query",
    arguments: { query: "SELECT campaign.id FROM campaign" },
  });
  assert.equal(executed[1].name, "mcp__marketing_tool__google_ads_query");

  // Calling a direct tool through call_mcp_tool tells the agent to call it directly.
  const directErr = await wrapped.executeTool(MCP_CALL_TOOL, { tool: "mcp__outpost_data__outpost-records", arguments: {} });
  assert.equal(directErr.activity?.status, "failed");
  assert.match(directErr.text, /No connected external MCP tool|already available directly/);
});

test("wrapMcpToolSearchRuntime leaves workspace-only runtimes unwrapped", () => {
  const outpostOnly = {
    tools: [sampleMcpRuntime().runtime.tools[0]],
    servers: [sampleMcpRuntime().runtime.servers[0]],
    executeTool: async () => ({ text: "ok" }),
  };
  assert.equal(wrapMcpToolSearchRuntime(outpostOnly), outpostOnly);
});

test("permissions, rules, and scoped grants unwrap call_mcp_tool to the real underlying MCP tool", async () => {
  const { runtime } = sampleMcpRuntime();
  const wrapped = wrapMcpToolSearchRuntime(runtime);
  const catalog = buildToolCatalog({ mcp: wrapped });

  // search_mcp_tools is a workspace read and never asks even in request mode.
  const searchDecision = decideToolCall({ toolName: MCP_SEARCH_TOOL, input: { query: "ads" } }, { catalog, mode: "request" });
  assert.equal(searchDecision.decision, "allow");

  // Read-only deferred tool (readOnlyHint: true) is allowed in Approve for me mode.
  const readDecision = decideToolCall(
    { toolName: MCP_CALL_TOOL, input: { tool: "google-gmail-read", arguments: { action: "search" } } },
    { catalog, mode: "review" },
  );
  assert.equal(readDecision.decision, "allow");
  assert.equal(readDecision.server, "google");

  // Destructive deferred tool asks and is never grantable, and respects server/tool user rules.
  const destructive = decideToolCall(
    { toolName: MCP_CALL_TOOL, input: { tool: "mcp__marketing_operations__google_ads_remove_ad_group", arguments: { ad_group_id: "42" } } },
    { catalog, mode: "review" },
  );
  assert.equal(destructive.decision, "ask");
  assert.equal(destructive.effect, "destructive");
  assert.equal(destructive.server, "marketing_operations");
  assert.deepEqual(destructive.grants, []);

  // Unknown deferred tool fails closed without asking.
  const unknown = decideToolCall(
    { toolName: MCP_CALL_TOOL, input: { tool: "does_not_exist", arguments: {} } },
    { catalog, mode: "full" },
  );
  assert.equal(unknown.decision, "deny");
  assert.match(unknown.reason, /search_mcp_tools/);

  // Pi extension and Codex/AGY gate both present the real underlying tool in permission prompts.
  const piAsked = [];
  const ext = createOutpostPiExtension({
    permissionMode: "request",
    catalog,
    onPermissionRequest: (req) => piAsked.push(req),
    waitForPermission: async () => false,
  });
  let toolCallHandler;
  ext.factory({
    on(event, fn) {
      if (event === "tool_call") toolCallHandler = fn;
    },
  });
  const blocked = await toolCallHandler({
    toolCallId: "tc-1",
    toolName: MCP_CALL_TOOL,
    input: { tool: "mcp__marketing_operations__google_ads_remove_ad_group", arguments: { ad_group_id: "42" } },
  });
  assert.equal(blocked.block, true);
  assert.equal(piAsked[0].toolName, "mcp__marketing_operations__google_ads_remove_ad_group");
  assert.match(piAsked[0].question, /google_ads_remove_ad_group/);

  const gateAsked = [];
  const gate = createClaudeCodePermissionGate({
    permissionMode: "request",
    catalog,
    onPermissionRequest: (req) => gateAsked.push(req),
    waitForPermission: async () => false,
  });
  const gateRes = await gate.decide(
    MCP_CALL_TOOL,
    { tool: "mcp__marketing_operations__google_ads_remove_ad_group", arguments: { ad_group_id: "42" } },
    "call-1",
  );
  assert.equal(gateRes.allowed, false);
  assert.equal(gateAsked[0].toolName, "mcp__marketing_operations__google_ads_remove_ad_group");
  assert.equal(unwrapDeferredMcpCall({ toolName: MCP_CALL_TOOL, input: { tool: "google-gmail-read", arguments: {} } }, catalog).toolName, "mcp__google__google-gmail-read");
});

test("Pi, Codex, and Antigravity activity rows unwrap call_mcp_tool to the real server, title, and summary", async (t) => {
  const { runtime, executed } = sampleMcpRuntime(() => ({ text: "rows" }));
  const wrapped = wrapMcpToolSearchRuntime(runtime);
  const info = toolDisplayInfo([wrapped]);

  // Helper and Pi adapter
  const piEvents = [];
  const piAdapter = createPiEventAdapter({ onEvent: (event) => piEvents.push(event), toolInfo: info });
  piAdapter.handle({
    type: "tool_execution_start",
    toolCallId: "p1",
    toolName: MCP_SEARCH_TOOL,
    args: { server: "marketing_tool", query: "google ads" },
  });
  piAdapter.handle({
    type: "tool_execution_start",
    toolCallId: "p2",
    toolName: MCP_CALL_TOOL,
    args: { tool: "google_ads_query", arguments: { query: "SELECT 1" }, toolSummary: "Check 30-day spend" },
  });
  assert.equal(piEvents[0].activity.label, "Searched MCP tools");
  assert.equal(piEvents[0].activity.detail, "marketing_tool · google ads");
  assert.equal(piEvents[1].activity.label, "mcp__marketing_tool__google_ads_query");
  assert.equal(piEvents[1].activity.server, "Marketing");
  assert.equal(piEvents[1].activity.title, "Google Ads query");
  assert.equal(piEvents[1].activity.detail, "Check 30-day spend");

  // Codex activity helper
  const codexAct = activityForCodexItem(
    {
      type: "dynamicToolCall",
      tool: MCP_CALL_TOOL,
      arguments: { tool: "mcp__google__google-gmail-read", arguments: { action: "search" }, toolSummary: "Check last 7 days mail" },
    },
    { toolInfo: info },
  );
  assert.equal(codexAct.server, "Google");
  assert.equal(codexAct.title, "Gmail: Read");
  assert.equal(codexAct.detail, "Check last 7 days mail");

  // Antigravity loopback MCP host serves compact tools, unwraps permissions & activity, and executes real MCP tool
  const cwd = await mkdtemp(join(tmpdir(), "orbit-mcp-search-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const agyEvents = [];
  const catalog = buildToolCatalog({ mcp: wrapped });
  const gate = createClaudeCodePermissionGate({ permissionMode: "full", catalog, cwd });
  const host = await startAntigravityTools({
    cwd,
    runtimes: [wrapped],
    gate,
    sandboxed: false,
    protectedPaths: [],
    onEvent: (event) => agyEvents.push(event),
  });
  t.after(() => host.close());

  const client = new Client({ name: "test", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL(host.definition.url), {
    requestInit: { headers: Object.fromEntries(host.definition.headers.map(({ name, value }) => [name, value])) },
  });
  await client.connect(transport);
  t.after(() => client.close());

  const listed = await client.listTools();
  const names = listed.tools.map((tool) => tool.name);
  assert.ok(names.includes("read"));
  assert.ok(names.includes("mcp__outpost_data__outpost-records"));
  assert.ok(names.includes(MCP_SEARCH_TOOL));
  assert.ok(names.includes(MCP_CALL_TOOL));
  assert.ok(!names.includes("mcp__marketing_tool__google_ads_query"));
  assert.ok(!names.includes("mcp__google__google-gmail-read"));

  const callResult = await client.callTool({
    name: MCP_CALL_TOOL,
    arguments: {
      tool: "google-gmail-read",
      arguments: { action: "search", query: "newer_than:7d" },
      toolSummary: "Review last 7 days of mail",
    },
  });
  assert.equal(callResult.isError, false);
  assert.equal(executed[0].name, "mcp__google__google-gmail-read");
  const completed = agyEvents.findLast((event) => event.type === "activity");
  assert.equal(completed.activity.server, "Google");
  assert.equal(completed.activity.title, "Gmail: Read");
  assert.equal(completed.activity.detail, "Review last 7 days of mail");

  // Direct helper checks
  assert.equal(resolveMcpBridgeActivity(MCP_SEARCH_TOOL, { query: "ads" }).activity.label, "Searched MCP tools");
  assert.equal(activityForPiTool(MCP_SEARCH_TOOL, { server: "google" }).detail, "google");
});
