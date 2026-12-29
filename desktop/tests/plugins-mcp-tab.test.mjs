import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { groupMcpConnectors, mcpConnectorEndpoint, mcpConnectorState } from "../src/pluginMcpTab.js";

const plugins = [
  { id: "orbit:skill:a", kind: "skill", name: "writing", enabled: true, source: { id: "agents", label: ".agents" } },
  { id: "orbit:custom:linear", kind: "mcp", name: "linear", displayName: "Linear", url: "https://mcp.linear.app/mcp", managed: true, source: { id: "orbit", label: "Outpost" }, needsOauth: true, authorized: true, runtimeStatus: "connected", verification: { status: "connected", toolCount: 12 } },
  { id: "orbit:composio:gmail", kind: "mcp", name: "gmail", displayName: "Gmail", url: "https://mcp.composio.dev/x", source: { id: "composio", label: "Composio" }, runtimeStatus: "available", verification: { status: "available" } },
  { id: "/plugins/acme:mcp:acme-db", kind: "mcp", name: "acme-db", federated: true, source: { id: "codex", label: "Codex" }, runtimeStatus: "unavailable", verification: { status: "unavailable", error: "connect ECONNREFUSED" } },
  { id: "orbit:custom:local", kind: "mcp", name: "local-files", displayName: "Local files", command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "~/Docs"], source: { id: "orbit", label: "Outpost" }, needsOauth: true, authorized: false },
];

test("the MCP tab groups every configured connector by source, Outpost first", () => {
  const groups = groupMcpConnectors(plugins);
  assert.deepEqual(groups.map((group) => group.source.label), ["Outpost", "Composio", "Codex"]);
  assert.deepEqual(groups[0].connectors.map((connector) => connector.displayName), ["Linear", "Local files"]);
  assert.equal(groups[2].connectors[0].displayName, "Acme Db", "manifest servers get a readable name");
  assert.equal(groups.flatMap((group) => group.connectors).length, 4, "skills never leak into the MCP tab");
});

test("search matches connector names, sources, and endpoints", () => {
  assert.deepEqual(groupMcpConnectors(plugins, "composio").map((group) => group.source.id), ["composio"]);
  assert.equal(groupMcpConnectors(plugins, "filesystem")[0].connectors[0].displayName, "Local files");
  assert.deepEqual(groupMcpConnectors(plugins, "nothing-here"), []);
});

test("connector state and endpoint read from the runtime verification record", () => {
  assert.deepEqual(mcpConnectorState(plugins[1]), { id: "connected", label: "Connected · 12 tools" });
  assert.deepEqual(mcpConnectorState(plugins[2]), { id: "ready", label: "Ready" });
  assert.equal(mcpConnectorState(plugins[3]).id, "unavailable");
  assert.equal(mcpConnectorState(plugins[3]).detail, "connect ECONNREFUSED");
  assert.deepEqual(mcpConnectorState(plugins[4]), { id: "needs-auth", label: "Sign-in required" });
  assert.equal(mcpConnectorEndpoint(plugins[1]), "https://mcp.linear.app/mcp");
  assert.equal(mcpConnectorEndpoint(plugins[4]), "npx -y @modelcontextprotocol/server-filesystem ~/Docs");
  assert.equal(mcpConnectorEndpoint(plugins[3]), "Agent Plugins mcp.json");
});

test("the Plugins page uses a Customize sidebar with separate Plugins, Skills, Composio, and MCP sections", async () => {
  const source = await readFile(new URL("../src/PluginsModal.jsx", import.meta.url), "utf8");
  assert.match(source, /\{ id: "plugins", label: "Plugins"/);
  assert.match(source, /\{ id: "skills", label: "Skills"/);
  assert.match(source, /\{ id: "mcp", label: "MCP"/);
  assert.match(source, /aria-label="Customize"/);
  assert.match(source, /plugins-sidebar__installed/, "installed plugins are listed in the sidebar");
  assert.doesNotMatch(source, /plugins-source-tabs|TypeFilter|"yours"/, "the old tabs and type filter are gone");
  assert.match(source, /groupMcpConnectors\(status\.plugins, query\)/, "the MCP section lists every kind === \"mcp\" plugin, including chat-added and Composio connectors");
  assert.doesNotMatch(source, /Detected, not active/);
  assert.match(source, /else await refreshStatus\(\{ silent: true \}\);/, "status loads even when Composio is the active catalog");
});

test("plugin pages offer Try now and example prompts that open a Work chat with the plugin attached", async () => {
  const [source, app] = await Promise.all([
    readFile(new URL("../src/PluginsModal.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  ]);
  assert.match(source, /className="plugin-try__prompt"[^\n]*disabled=\{!canTry\}/, "example prompts are rows that wait for a connection");
  assert.match(source, /onClick=\{\(\) => onTryPlugin\(plugin, prompt\)\}/);
  assert.match(source, /aria-label="Breadcrumb"/);
  assert.match(app, /<PluginsPage onTryPlugin=\{tryPlugin\} \/>/);
  assert.match(app, /function tryPlugin\(plugin, prompt = ""\)[\s\S]*?switchAppMode\("work"\)[\s\S]*?kind: "plugin"/);
});
