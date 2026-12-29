import assert from "node:assert/strict";
import test from "node:test";
import {
  customMcpDefinition,
  customMcpId,
  isEditableCustomMcp,
  matchMcpCatalog,
  normalizeMcpUrl,
  normalizeRequestMcp,
  normalizeUpdateMcp,
  publicCustomMcpPlugin,
  storedCustomMcp,
} from "../electron/plugins/custom-mcp.mjs";
import { PARALLEL_SEARCH_ID, parallelSearchDefinition } from "../electron/plugins/parallel-search.mjs";
import { FEATURED_PROVIDER_IDS } from "../electron/ai/provider-registry.mjs";
import { NATIVE_SEARCH_PROVIDERS, OPENROUTER_SEARCH_PROVIDERS, normalizeSearchProvider, usesBuiltInSearch, usesNativeSearch, usesOpenRouterSearch, attachedSearchProviderId, mergeSearchProviderDefinitions, omitSubstituteSearchDefinitions, runSearchInstructions, searchProviderDefinitions, searchToolInstructions } from "../electron/ai/search-provider.mjs";

const catalog = [
  { id: "cursor:mcp:docs", name: "docs", keys: ["cursor:mcp:docs", "docs"] },
  { id: "plugin-descript:mcp:descript", name: "Descript", keys: ["Descript"] },
];

test("request_mcp matches a discovered catalog entry", () => {
  const request = normalizeRequestMcp({ name: "Descript", reason: "Find the raw two-parter" }, catalog);
  assert.equal(request.found, true);
  assert.equal(request.mcpId, "plugin-descript:mcp:descript");
  assert.equal(request.needsUrl, false);
  assert.equal(request.displayName, "Descript");
});

test("request_mcp can add a missing connector by URL", () => {
  const request = normalizeRequestMcp({
    name: "Transistor",
    url: "https://mcp.transistor.fm",
    needs_api_key: true,
    api_key_hint: "transistor.fm → Account",
  }, catalog);
  assert.equal(request.found, false);
  assert.equal(request.mcpId, customMcpId("Transistor"));
  assert.equal(request.needsUrl, false);
  assert.equal(request.needsApiKey, true);
  assert.equal(request.url, "https://mcp.transistor.fm/");
});

test("custom MCP records stay public and inject keys only at runtime", () => {
  const stored = storedCustomMcp({ name: "Transistor", url: "https://mcp.transistor.fm" });
  const plugin = publicCustomMcpPlugin({ ...stored, hasApiKey: true });
  assert.equal(plugin.kind, "mcp");
  assert.equal(plugin.id, "orbit:connector:transistor");
  assert.equal(plugin.url, "https://mcp.transistor.fm/");
  assert.equal(plugin.editable, true);
  assert.ok(!plugin.apiKey);
  const definition = customMcpDefinition(stored, "secret-key");
  assert.equal(definition.url, "https://mcp.transistor.fm/");
  assert.deepEqual(definition.headers, { Authorization: "Bearer secret-key" });
  assert.equal(matchMcpCatalog(catalog, "docs")?.id, "cursor:mcp:docs");
  assert.equal(normalizeMcpUrl("https://example.com/mcp"), "https://example.com/mcp");
  assert.throws(() => normalizeMcpUrl("ftp://example.com"), /http or https/);
});

test("Composio custom MCP records keep toolkit metadata and send x-api-key", () => {
  const stored = storedCustomMcp({
    id: "orbit:composio:gmail",
    name: "gmail",
    displayName: "Gmail",
    url: "https://mcp.composio.dev/s/1",
    source: { id: "composio", label: "Composio", scope: "workspace" },
    toolkit: "gmail",
    sessionId: "sess_1",
    connectedAccountId: "ca_1",
    connectedAccountIds: ["ca_1", "ca_2"],
    disabledToolSlugs: ["GMAIL_SEND_MESSAGE"],
  });
  assert.equal(stored.id, "orbit:composio:gmail");
  assert.equal(stored.toolkit, "gmail");
  assert.deepEqual(stored.connectedAccountIds, ["ca_1", "ca_2"]);
  assert.deepEqual(stored.disabledToolSlugs, ["GMAIL_SEND_MESSAGE"]);
  assert.equal(stored.source.id, "composio");
  assert.equal(stored.sessionId, "sess_1");
  const definition = customMcpDefinition(stored, "ak_test");
  assert.deepEqual(definition.headers, { "x-api-key": "ak_test" });
  assert.equal(publicCustomMcpPlugin(stored).description, "Verified Composio toolkit");
});

test("request_mcp no longer hijacks Parallel or web search into a keyless Parallel MCP", () => {
  const generic = normalizeRequestMcp({ name: "web search", reason: "Need current sources" }, []);
  assert.equal(generic.found, false);
  assert.notEqual(generic.mcpId, PARALLEL_SEARCH_ID);
  assert.equal(generic.needsUrl, true);
  assert.equal(normalizeSearchProvider("fireworks"), "parallel");
});

test("OpenRouter keys search through OpenRouter; native runtimes use their own search", () => {
  assert.deepEqual(OPENROUTER_SEARCH_PROVIDERS, ["openrouter"]);
  assert.deepEqual(NATIVE_SEARCH_PROVIDERS, ["claude-code", "openai-codex", "google-antigravity"]);
  assert.equal(usesOpenRouterSearch("orbit"), false, "Outpost-hosted AI is gone");
  assert.equal(usesOpenRouterSearch("OpenRouter"), true);
  for (const providerId of ["openai-codex", "anthropic", "google", "fireworks", "claude-code", "google-antigravity"]) assert.equal(usesOpenRouterSearch(providerId), false);
  for (const providerId of ["claude-code", "openai-codex", "google-antigravity"]) {
    assert.equal(usesNativeSearch(providerId), true);
    assert.equal(usesBuiltInSearch(providerId), true);
  }
  for (const providerId of ["anthropic", "google", "fireworks"]) {
    assert.equal(usesNativeSearch(providerId), false);
    assert.equal(usesBuiltInSearch(providerId), false);
  }
  assert.equal(searchToolInstructions("fireworks"), "");
});

test("no provider automatically attaches Parallel's free keyless MCP or Fireworks WebSearch", () => {
  for (const providerId of [...FEATURED_PROVIDER_IDS, "claude-code", "google-antigravity", "orbit", "openrouter", "fireworks"]) {
    assert.deepEqual(searchProviderDefinitions({ providerId, searchProvider: "fireworks", fireworksApiKey: "fw_test" }), []);
  }
  assert.equal(mergeSearchProviderDefinitions([{ id: "other" }], searchProviderDefinitions({ providerId: "openrouter" })).length, 1);
  assert.equal(mergeSearchProviderDefinitions([{ id: "other" }], searchProviderDefinitions({ providerId: "claude-code" })).length, 1);
  assert.equal(mergeSearchProviderDefinitions([{ id: "other" }], searchProviderDefinitions({ providerId: "anthropic" })).length, 1);
});

test("native-search providers get built-in search instructions, and direct API key runs get none unless a search MCP is attached", () => {
  assert.equal(attachedSearchProviderId([]), "");
  assert.equal(attachedSearchProviderId([parallelSearchDefinition()]), "parallel");
  assert.equal(searchToolInstructions(""), "");
  assert.match(runSearchInstructions({ providerId: "claude-code", mcpDefinitions: [] }), /Live web search is built in \(WebSearch, WebFetch\)/);
  assert.doesNotMatch(runSearchInstructions({ providerId: "claude-code", mcpDefinitions: [] }), /Parallel/);
  assert.match(runSearchInstructions({ providerId: "openai-codex", mcpDefinitions: [] }), /Live web search is built in \(web_search\)/);
  assert.doesNotMatch(runSearchInstructions({ providerId: "openai-codex", mcpDefinitions: [] }), /Parallel/);
  assert.match(runSearchInstructions({ providerId: "google-antigravity", mcpDefinitions: [] }), /Live web search is built in \(search_web\)/);
  assert.doesNotMatch(runSearchInstructions({ providerId: "google-antigravity", mcpDefinitions: [] }), /Parallel/);
  assert.equal(runSearchInstructions({ providerId: "anthropic", mcpDefinitions: [] }), "");
  assert.equal(runSearchInstructions({ providerId: "google", mcpDefinitions: [] }), "");
  assert.equal(runSearchInstructions({ providerId: "fireworks", mcpDefinitions: [] }), "");
  assert.match(runSearchInstructions({ providerId: "fireworks", mcpDefinitions: [parallelSearchDefinition()] }), /Live web search is already attached \(Parallel\)/);
});

test("OpenRouter runs are told search is built in, with no web_fetch", () => {
  for (const providerId of ["openrouter"]) {
    const instructions = runSearchInstructions({ providerId, mcpDefinitions: [] });
    assert.match(instructions, /Live web search is built in \(web_search\)/);
    assert.match(instructions, /read that page instead of searching/);
    assert.match(instructions, /\[1\], \[2\]/);
    assert.match(instructions, /DataForSEO/);
    assert.doesNotMatch(instructions, /web_fetch|Parallel/);
  }
});

test("official search drops SERP substitutes unless the user selected that MCP", () => {
  const dataforseo = { id: "orbit:composio:dataforseo", name: "DATAFORSEO", toolkit: "dataforseo" };
  const gmail = { id: "orbit:composio:gmail", name: "Gmail", toolkit: "gmail" };
  const parallel = parallelSearchDefinition();
  assert.deepEqual(omitSubstituteSearchDefinitions([gmail, dataforseo, parallel], { providerId: "codex" }).map((item) => item.id), [gmail.id, PARALLEL_SEARCH_ID]);
  assert.deepEqual(omitSubstituteSearchDefinitions([gmail, dataforseo], {
    providerId: "codex",
    capabilities: [{ type: "mcp", id: "orbit:composio:dataforseo", name: "DATAFORSEO" }],
  }).map((item) => item.id), [gmail.id, dataforseo.id]);
  // OpenRouter runs search through OpenRouter, so SERP substitutes are dropped there too.
  assert.deepEqual(omitSubstituteSearchDefinitions([gmail, dataforseo], { providerId: "openrouter" }).map((item) => item.id), [gmail.id]);
  assert.deepEqual(omitSubstituteSearchDefinitions([gmail, dataforseo], { providerId: "claude-code" }).map((item) => item.id), [gmail.id]);
  assert.deepEqual(omitSubstituteSearchDefinitions([gmail, dataforseo], { providerId: "openai-codex" }).map((item) => item.id), [gmail.id]);
  assert.deepEqual(omitSubstituteSearchDefinitions([gmail, dataforseo], { providerId: "google-antigravity" }).map((item) => item.id), [gmail.id]);
  assert.deepEqual(omitSubstituteSearchDefinitions([gmail, dataforseo], { providerId: "codex" }).map((item) => item.id), [gmail.id, dataforseo.id]);
});

test("request_mcp can ask the user to sign in with OAuth", () => {
  const request = normalizeRequestMcp({
    name: "outpostOS",
    url: "https://mcp.example.com/mcp/orbitos",
    needs_oauth: true,
    reason: "outpostOS needs a browser sign-in",
  }, []);
  assert.equal(request.needsOauth, true);
  assert.equal(request.needsApiKey, false);
  assert.equal(request.url, "https://mcp.example.com/mcp/orbitos");
  const stored = storedCustomMcp({ name: "outpostOS", url: request.url, needsOauth: true });
  assert.equal(stored.needsOauth, true);
  const plugin = publicCustomMcpPlugin({ ...stored, authorized: false, needsOauth: true });
  assert.equal(plugin.needsOauth, true);
  assert.equal(plugin.authorized, false);
});

test("request_mcp can add a local stdio connector", () => {
  const request = normalizeRequestMcp({
    name: "marketing-operations",
    type: "stdio",
    command: "/Users/dev/tools/analytics/.venv/bin/python",
    args: ["-m", "marketing_tool.mcp_operations_server"],
    cwd: "/Users/dev/tools/analytics",
    reason: "Add the local marketing operations MCP",
  }, []);
  assert.equal(request.found, false);
  assert.equal(request.needsUrl, false);
  assert.equal(request.needsCommand, false);
  assert.equal(request.transport, "stdio");
  assert.equal(request.command, "/Users/dev/tools/analytics/.venv/bin/python");
  assert.deepEqual(request.args, ["-m", "marketing_tool.mcp_operations_server"]);
  const stored = storedCustomMcp({
    name: request.name,
    command: request.command,
    args: request.args,
    cwd: request.cwd,
  });
  assert.equal(stored.transport, "stdio");
  assert.equal(stored.url, undefined);
  const definition = customMcpDefinition(stored);
  assert.equal(definition.transport, "stdio");
  assert.equal(definition.command, request.command);
  assert.deepEqual(definition.args, request.args);
  const fromPath = normalizeRequestMcp({
    name: "marketing-tool",
    url: "/Users/dev/tools/analytics/.venv/bin/python -m marketing_tool.mcp_server",
  }, []);
  assert.equal(fromPath.transport, "stdio");
  assert.equal(fromPath.needsUrl, false);
  assert.match(fromPath.command, /python$/);
  assert.deepEqual(fromPath.args, ["-m", "marketing_tool.mcp_server"]);
});

test("request_mcp can update a chat-added connector URL", () => {
  const catalog = [{
    id: customMcpId("outpostOS"),
    name: "outpostOS",
    displayName: "outpostOS",
    url: "https://mcp.example.com/mcp/",
    keys: ["outpostOS", customMcpId("outpostOS")],
  }];
  assert.equal(isEditableCustomMcp(catalog[0]), true);
  const request = normalizeRequestMcp({
    name: "outpostOS",
    url: "https://mcp.example.com/mcp/orbitos",
    reason: "Use the outpostOS path",
  }, catalog);
  assert.equal(request.mode, "update");
  assert.equal(request.found, true);
  assert.equal(request.url, "https://mcp.example.com/mcp/orbitos");
  const updated = normalizeUpdateMcp({
    name: "outpostOS",
    url: "https://mcp.example.com/mcp/orbitos",
  }, catalog);
  assert.equal(updated.mode, "update");
  assert.equal(updated.mcpId, customMcpId("outpostOS"));
  assert.throws(() => normalizeUpdateMcp({ name: "docs", url: "https://example.com/mcp" }, [
    { id: "cursor:mcp:docs", name: "docs", keys: ["docs"] },
  ]), /Only connectors added in chat/);
  assert.throws(() => normalizeMcpUrl("/mcp/orbitos"), /valid MCP server URL/);
});

test("request_mcp sends Google services to the user's Composio account instead of a custom connector", () => {
  assert.throws(
    () => normalizeRequestMcp({ name: "Google Drive", needs_oauth: true }, []),
    /Google Drive connects through the user's Composio account.*googledrive toolkit/s,
  );
  assert.throws(() => normalizeRequestMcp({ name: "gmail" }, []), /Gmail connects through the user's Composio account.*gmail toolkit/s);
  assert.throws(() => normalizeRequestMcp({ name: "Google Calendar" }, []), /googlecalendar toolkit/);
  assert.throws(() => normalizeRequestMcp({ name: "Google Sheets" }, []), /googlesheets toolkit/);

  assert.equal(normalizeRequestMcp({ name: "Google Ads" }, []).mcpId, "orbit:connector:google-ads", "other Google services stay ordinary connectors");
  assert.equal(normalizeRequestMcp({ name: "docs" }, catalog).mcpId, "cursor:mcp:docs", "an installed connector with the same name wins");
  assert.equal(normalizeRequestMcp({ name: "Google Drive", url: "https://drive-mcp.example.com/mcp" }, []).found, false, "an explicit URL is a custom server");
});

test("request_mcp sends Slack to Composio unless a Slack connector is already installed", () => {
  assert.throws(() => normalizeRequestMcp({ name: "Slack", needs_oauth: true }, []), /Slack connects through the user's Composio account.*slack toolkit/s);
  assert.equal(normalizeRequestMcp({ name: "Slack", url: "https://slack-mcp.example.com/mcp" }, []).found, false, "an explicit URL is a custom server");
  assert.equal(normalizeRequestMcp({ name: "Slack Huddles" }, []).mcpId, "orbit:connector:slack-huddles");
});

test("Outpost account servers cannot be stored as custom connectors", () => {
  assert.throws(
    () => storedCustomMcp({ id: "orbitos:workspace", name: "Outpost workspace", url: "https://example.com/mcp/orbitos", needsOauth: true }),
    /Outpost account/,
  );
});
