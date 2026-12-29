import assert from "node:assert/strict";
import test from "node:test";
import {
  boundMcpCapabilities,
  boundMcpInstruction,
  catalogMcpEntries,
  conversationMcpAccess,
  defaultMcpCapabilities,
  filterCapabilitiesForMcpAccess,
  filterMcpCatalogForAccess,
  filterMcpDefinitionsForAccess,
  mcpStateInstruction,
  resolveRunMcpCapabilities,
  setAllTeammateMcpsAllowed,
  setTeammateMcpAllowed,
  teammateAllowsMcp,
  teammateMcpAccess,
} from "../electron/plugins/mcp-access.mjs";

const docs = {
  id: "cursor:mcp:docs",
  name: "docs",
  displayName: "docs",
  enabled: true,
  kind: "mcp",
  source: { id: "cursor", label: "Cursor" },
  mcp: { present: true, valid: true, supported: true, serverCount: 1 },
};
const figma = {
  id: "claude:mcp:figma",
  name: "figma",
  displayName: "figma",
  enabled: true,
  kind: "mcp",
  source: { id: "claude", label: "Claude Code" },
  mcp: { present: true, valid: true, supported: true, serverCount: 1 },
};
const mcpOnlyPlugin = {
  id: "plugin-mcp",
  name: "mcp.only",
  displayName: "MCP Only",
  enabled: true,
  source: { id: "orbit", label: "Outpost" },
  skills: [],
  mcp: { present: true, valid: true, supported: true, serverCount: 1 },
};
const skillsAndMcp = {
  id: "plugin-both",
  name: "example.tools",
  displayName: "Example",
  enabled: true,
  source: { id: "orbit", label: "Outpost" },
  skills: [{ id: "summarize", name: "summarize" }],
  mcp: { present: true, valid: true, supported: true, serverCount: 1 },
};

test("existing teammates keep access to every discovered MCP server", () => {
  assert.deepEqual(teammateMcpAccess({}), { mcpEnabled: true, allowedMcpIds: null });
  assert.equal(teammateAllowsMcp({}, ["cursor:mcp:docs"]), true);
});

test("a disabled MCP toggle blocks every server and leftover chip", () => {
  const access = { mcpEnabled: false, allowedMcpIds: ["cursor:mcp:docs"] };
  assert.equal(teammateAllowsMcp(access, ["cursor:mcp:docs"]), false);
  assert.deepEqual(filterCapabilitiesForMcpAccess([
    { type: "mcp", id: "cursor:mcp:docs", name: "docs" },
    { type: "plugin", id: "plugin-mcp", name: "mcp.only" },
    { type: "plugin", id: "plugin-both", name: "example.tools" },
    { type: "skill", id: "plugin-both:summarize" },
  ], [docs, mcpOnlyPlugin, skillsAndMcp], access), [
    { type: "plugin", id: "plugin-both", name: "example.tools" },
    { type: "skill", id: "plugin-both:summarize" },
  ]);
});

test("an allowlist cannot be bypassed by a selected MCP chip", () => {
  const access = { mcpEnabled: true, allowedMcpIds: ["cursor:mcp:docs"] };
  assert.deepEqual(filterCapabilitiesForMcpAccess([
    { type: "mcp", id: "claude:mcp:figma", name: "figma" },
    { type: "mcp", id: "cursor:mcp:docs", name: "docs" },
    { type: "plugin", id: "plugin-mcp", name: "mcp.only" },
  ], [docs, figma, mcpOnlyPlugin], access), [{ type: "mcp", id: "cursor:mcp:docs", name: "docs" }]);
});

test("runtime definitions drop servers the teammate is not allowed to use", () => {
  const definitions = [
    { id: "cursor:mcp:docs", name: "docs", source: { id: "cursor" } },
    { id: "plugin-both:mcp:docs", name: "docs", pluginId: "plugin-both", source: { id: "orbit" } },
  ];
  assert.deepEqual(filterMcpDefinitionsForAccess(definitions, { mcpEnabled: false }), []);
  assert.deepEqual(filterMcpDefinitionsForAccess(definitions, { mcpEnabled: true, allowedMcpIds: ["cursor:mcp:docs"] }).map((item) => item.id), ["cursor:mcp:docs"]);
  assert.deepEqual(filterMcpDefinitionsForAccess(definitions, { mcpEnabled: true, allowedMcpIds: ["plugin-both"] }).map((item) => item.id), ["plugin-both:mcp:docs"]);
  assert.deepEqual(filterMcpDefinitionsForAccess(definitions, {}).map((item) => item.id), ["cursor:mcp:docs", "plugin-both:mcp:docs"]);
});

test("the built-in workspace provider MCP survives teammate allowlists and the MCP toggle", () => {
  const workspace = { id: "orbitos:workspace", name: "orbitos", workspaceProvider: true, managed: true };
  const docs = { id: "cursor:mcp:docs", name: "docs", source: { id: "cursor" } };
  assert.deepEqual(
    filterMcpDefinitionsForAccess([workspace, docs], { mcpEnabled: true, allowedMcpIds: ["cursor:mcp:docs"] }).map((item) => item.id),
    ["cursor:mcp:docs", "orbitos:workspace"],
  );
  assert.deepEqual(
    filterMcpDefinitionsForAccess([workspace, docs], { mcpEnabled: true, allowedMcpIds: [] }).map((item) => item.id),
    ["orbitos:workspace"],
  );
  assert.deepEqual(
    filterMcpDefinitionsForAccess([workspace, docs], { mcpEnabled: false }).map((item) => item.id),
    ["orbitos:workspace"],
  );
});

test("group conversations expose the union of participant MCP access", () => {
  const group = { kind: "group", participantIds: ["a", "b"] };
  const teammates = [
    { id: "a", mcpEnabled: true, allowedMcpIds: ["cursor:mcp:docs"] },
    { id: "b", mcpEnabled: false, allowedMcpIds: ["claude:mcp:figma"] },
  ];
  assert.deepEqual(conversationMcpAccess(group, teammates), {
    mcpEnabled: true,
    allowedMcpIds: ["cursor:mcp:docs"],
  });
  assert.deepEqual(conversationMcpAccess({ kind: "group", participantIds: ["b"] }, teammates), {
    mcpEnabled: false,
    allowedMcpIds: [],
  });
});

test("toggling one MCP server materializes an allowlist and can return to all-access", () => {
  const catalogIds = catalogMcpEntries([docs, figma]).map((item) => item.id);
  const afterDisable = setTeammateMcpAllowed({}, "claude:mcp:figma", false, catalogIds);
  assert.deepEqual(afterDisable, { mcpEnabled: true, allowedMcpIds: ["cursor:mcp:docs"] });
  assert.deepEqual(setTeammateMcpAllowed(afterDisable, "claude:mcp:figma", true, catalogIds), {
    mcpEnabled: true,
    allowedMcpIds: null,
  });
});

test("an explicit MCP allowlist is the only catalog a teammate sees", () => {
  const catalog = catalogMcpEntries([docs, figma]);
  assert.deepEqual(filterMcpCatalogForAccess(catalog, { mcpEnabled: true, allowedMcpIds: ["cursor:mcp:docs"] }).map((item) => item.id), ["cursor:mcp:docs"]);
  assert.deepEqual(filterMcpCatalogForAccess(catalog, { mcpEnabled: false, allowedMcpIds: ["cursor:mcp:docs"] }), []);
  assert.deepEqual(filterMcpCatalogForAccess(catalog, {}).map((item) => item.id), ["cursor:mcp:docs", "claude:mcp:figma"]);
});

test("an explicit MCP allowlist attaches those servers without a chip", () => {
  assert.deepEqual(boundMcpCapabilities([docs, figma], { mcpEnabled: true, allowedMcpIds: ["cursor:mcp:docs"] }), [
    { type: "mcp", id: "cursor:mcp:docs", name: "docs" },
  ]);
  assert.deepEqual(boundMcpCapabilities([docs, figma], {}), []);
  assert.deepEqual(resolveRunMcpCapabilities([], [docs, figma], { mcpEnabled: true, allowedMcpIds: ["cursor:mcp:docs"] }), [
    { type: "mcp", id: "cursor:mcp:docs", name: "docs" },
  ]);
  assert.deepEqual(resolveRunMcpCapabilities(
    [{ type: "mcp", id: "claude:mcp:figma", name: "figma" }],
    [docs, figma],
    { mcpEnabled: true, allowedMcpIds: ["cursor:mcp:docs", "claude:mcp:figma"] },
  ), [{ type: "mcp", id: "claude:mcp:figma", name: "figma" }]);
  assert.equal(
    boundMcpInstruction([{ type: "mcp", id: "cursor:mcp:docs", name: "docs" }], []),
    "Use the enabled \"docs\" MCP server for this request.",
  );
  assert.deepEqual(boundMcpCapabilities([docs, figma], {
    mcpEnabled: true,
    allowedMcpIds: ["cursor:mcp:docs", "claude:mcp:figma"],
    skippedMcpIds: ["claude:mcp:figma"],
  }), [{ type: "mcp", id: "cursor:mcp:docs", name: "docs" }]);
  assert.deepEqual(resolveRunMcpCapabilities(
    [{ type: "mcp", id: "claude:mcp:figma", name: "figma" }],
    [docs, figma],
    { mcpEnabled: true, allowedMcpIds: ["cursor:mcp:docs", "claude:mcp:figma"], skippedMcpIds: ["claude:mcp:figma"] },
  ), [{ type: "mcp", id: "claude:mcp:figma", name: "figma" }]);
});

test("toggle-all sets the full MCP catalog on or off without disabling MCP", () => {
  const catalogIds = catalogMcpEntries([docs, figma, mcpOnlyPlugin]).map((item) => item.id);
  const partial = { mcpEnabled: true, allowedMcpIds: ["cursor:mcp:docs"] };
  assert.deepEqual(setAllTeammateMcpsAllowed(partial, true, catalogIds), {
    mcpEnabled: true,
    allowedMcpIds: null,
  });
  assert.deepEqual(setAllTeammateMcpsAllowed(partial, false, catalogIds), {
    mcpEnabled: true,
    allowedMcpIds: [],
  });
  assert.deepEqual(setAllTeammateMcpsAllowed({ mcpEnabled: false, allowedMcpIds: [] }, true, catalogIds), {
    mcpEnabled: true,
    allowedMcpIds: null,
  });
});


test("saved teammate access drops retired search while preserving marketing access", () => {
  const access = teammateMcpAccess({ allowedMcpIds: ["plugin-mcp", "orbit:fireworks:websearch"] });
  assert.deepEqual(access.allowedMcpIds, ["plugin-mcp"]);
  assert.deepEqual(teammateMcpAccess({ allowedMcpIds: ["orbit:fireworks:websearch"] }).allowedMcpIds, []);
  assert.deepEqual(resolveRunMcpCapabilities([], [mcpOnlyPlugin], access).map((item) => item.id), ["plugin-mcp"]);
  assert.equal(teammateAllowsMcp(access, ["orbit:fireworks:websearch"]), false);
});

const installedPlugin = {
  id: "orbit:plugin:/home/me/.orbit/plugins/marketing",
  name: "marketing",
  displayName: "marketing",
  description: "Marketing skills and the marketing_tool MCP server.",
  enabled: true,
  source: { id: "orbit", label: "Outpost", scope: "user" },
  mcp: { present: true, valid: true, supported: true, servers: ["marketing_tool"] },
  skills: [{ id: "google-ads-audit" }],
};
const installedServer = {
  id: `${installedPlugin.id}:mcp:marketing_tool`,
  name: "marketing_tool",
  displayName: "marketing_tool",
  pluginId: installedPlugin.id,
  enabled: true,
  kind: "mcp",
  source: installedPlugin.source,
  mcp: { present: true, valid: true, supported: true, serverCount: 1 },
};
const chatConnector = {
  id: "orbit:connector:crm",
  name: "crm",
  displayName: "crm",
  enabled: true,
  kind: "mcp",
  url: "https://crm.example.test/mcp",
  editable: true,
  source: { id: "orbit", label: "Outpost", scope: "workspace" },
  mcp: { present: true, valid: true, supported: true, serverCount: 1 },
};
const signedOutConnector = { ...chatConnector, id: "orbit:connector:billing", name: "billing", displayName: "billing", needsOauth: true, authorized: false };
const signedInConnector = { ...chatConnector, id: "orbit:connector:calendar", name: "calendar", displayName: "calendar", needsOauth: true, authorized: true };
const composioToolkit = { ...chatConnector, id: "orbit:connector:composio-gmail", name: "gmail", displayName: "gmail", source: { id: "composio", label: "Composio" } };
const allInstalled = [installedPlugin, installedServer, chatConnector, signedOutConnector, signedInConnector, composioToolkit, docs, figma];

test("catalog entries say where a server was installed from", () => {
  const entries = catalogMcpEntries([installedPlugin, docs]);
  assert.deepEqual(entries.map((entry) => [entry.id, entry.sourceId]), [[installedPlugin.id, "orbit"], ["cursor:mcp:docs", "cursor"]]);
});

test("servers installed into Outpost attach to every run under an all-allowed policy", () => {
  const defaults = defaultMcpCapabilities(allInstalled, { mcpEnabled: true, allowedMcpIds: null });
  assert.deepEqual(defaults.map((item) => item.id), [installedPlugin.id, installedServer.id, chatConnector.id, signedInConnector.id]);
  assert.ok(defaults.every((item) => item.type === "mcp"));
  assert.deepEqual(defaultMcpCapabilities(allInstalled, undefined).map((item) => item.id), defaults.map((item) => item.id), "no stored policy means the default policy");
});

test("servers merely discovered elsewhere, or signed out, stay opt-in", () => {
  const ids = defaultMcpCapabilities(allInstalled, { mcpEnabled: true, allowedMcpIds: null }).map((item) => item.id);
  assert.ok(!ids.includes(docs.id), "Cursor-discovered servers are not attached by default");
  assert.ok(!ids.includes(figma.id), "Claude-discovered servers are not attached by default");
  assert.ok(!ids.includes(composioToolkit.id), "Composio toolkits are not attached by default");
  assert.ok(!ids.includes(signedOutConnector.id), "a connector that needs sign-in would fail to connect");
  assert.ok(ids.includes(signedInConnector.id), "a signed-in OAuth connector is ready");
  assert.deepEqual(defaultMcpCapabilities([{ ...installedPlugin, enabled: false }], {}), [], "a disabled plugin stays off");
});

test("the agent's MCP policy still decides what defaults apply", () => {
  assert.deepEqual(defaultMcpCapabilities(allInstalled, { mcpEnabled: false, allowedMcpIds: null }), [], "MCP switched off attaches nothing");
  assert.deepEqual(defaultMcpCapabilities(allInstalled, { mcpEnabled: true, allowedMcpIds: [chatConnector.id] }), [], "an explicit list is bound as-is, never widened");
  assert.equal(defaultMcpCapabilities(allInstalled, { mcpEnabled: true, allowedMcpIds: null, skippedMcpIds: [chatConnector.id] }).map((item) => item.id).includes(chatConnector.id), false, "a declined server stays skipped");
  assert.deepEqual(defaultMcpCapabilities([], {}), []);
  assert.deepEqual(defaultMcpCapabilities(null, {}), []);
  assert.deepEqual(boundMcpCapabilities(allInstalled, { mcpEnabled: true, allowedMcpIds: null }), [], "the shared renderer binding is unchanged, so prompts never gain a stray directive");
});

test("the run tells the agent which MCP servers it has, lost, and could have", () => {
  const catalog = catalogMcpEntries(allInstalled);
  const text = mcpStateInstruction({
    attached: [
      { id: installedServer.id, name: "marketing_tool", pluginId: installedPlugin.id, toolCount: 73, toolPrefix: "mcp__marketing_tool__" },
      { id: "workspace:orbitos", name: "orbitos", toolCount: 4 },
    ],
    unavailable: [{ id: chatConnector.id, name: "crm", error: "spawn ENOENT" }],
    catalog,
  });
  assert.match(text, /^MCP servers:/);
  assert.match(text, /- marketing_tool: connected, 73 tools \(mcp__marketing_tool__\*\)\./);
  assert.match(text, /- crm: unavailable this run \(spawn ENOENT\)\./);
  assert.doesNotMatch(text, /orbitos/, "workspace and search servers are not user connectors, so they stay out of the prompt");
  assert.match(text, /Installed but not attached: [^\n]*docs[^\n]*figma/);
  assert.match(text, /billing \(needs sign-in\)/);
  assert.doesNotMatch(text.split("Installed but not attached:")[1], /marketing|crm/, "attached or unavailable servers are not offered again");
  assert.match(text, /Never say you lack access to a service until you have checked this list/);
  assert.match(text, /load_skill outpost-connectors/);
});

test("the MCP state block stays silent, short, and single-line per server", () => {
  assert.equal(mcpStateInstruction({ attached: [{ id: "workspace:orbitos", name: "orbitos" }], catalog: [] }), "", "nothing user-installed means no block");
  assert.equal(mcpStateInstruction({}), "");
  const one = mcpStateInstruction({ attached: [{ id: installedServer.id, name: "marketing_tool", toolCount: 1 }], catalog: catalogMcpEntries([installedServer]) });
  assert.match(one, /connected, 1 tool\b(?!s)/);
  const noisy = mcpStateInstruction({ unavailable: [{ id: installedServer.id, name: "marketing_tool", error: `line one\nline two ${"x".repeat(400)}` }], catalog: catalogMcpEntries([installedServer]) });
  const errorLine = noisy.split("\n").find((line) => line.includes("marketing_tool"));
  assert.doesNotMatch(errorLine, /line one\nline two/);
  assert.ok(errorLine.length < 220, "one long error cannot flood the prompt");
  const many = Array.from({ length: 20 }, (_, index) => ({ ...docs, id: `cursor:mcp:server${index}`, name: `server${index}`, displayName: `server${index}` }));
  const capped = mcpStateInstruction({ catalog: catalogMcpEntries(many) });
  assert.match(capped, /and 12 more/);
  assert.ok(capped.length < 1200, `the block stays compact (${capped.length})`);
});
