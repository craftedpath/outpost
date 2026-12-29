import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { toolDisplayEffect } from "../ai/tool-policy.mjs";

export const MCP_TOOL_CATALOG_FILE = "mcp-tool-catalog.json";

/**
 * Connected tools by server, from the tools a run's MCP runtime listed. Settings
 * only knows a server's tools once a run has connected to it, so each run
 * refreshes its servers here.
 *
 * @param {object[]} tools `createMcpToolRuntime` tools with their `policy`
 * @returns {Record<string, {id: string, pluginId: string, name: string, tools: {name: string, title: string, effect: string, canDelete: boolean}[]}>}
 */
export function summarizeMcpTools(tools = []) {
  const servers = {};
  for (const tool of Array.isArray(tools) ? tools : []) {
    const policy = tool?.policy;
    if (policy?.source !== "mcp" || !policy.serverId) continue;
    const server = servers[policy.serverId] ||= {
      id: policy.serverId,
      pluginId: policy.pluginId || "",
      name: policy.serverLabel || policy.server || policy.serverId,
      tools: [],
    };
    server.tools.push({
      name: tool.name,
      title: String(tool.title || policy.title || policy.remoteName || tool.name).trim(),
      ...toolDisplayEffect(policy),
    });
  }
  return servers;
}

/**
 * The saved catalog, in `userData`. A run replaces the entries for the servers
 * it connected to and keeps the rest.
 *
 * @param {{userDataPath: string}} options
 */
export function createMcpToolCatalogStore({ userDataPath }) {
  const file = join(String(userDataPath || ""), MCP_TOOL_CATALOG_FILE);
  const read = () => {
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };
  return {
    read,
    record(tools) {
      const servers = summarizeMcpTools(tools);
      if (!Object.keys(servers).length) return;
      try {
        const saved = read();
        const next = JSON.stringify({ ...saved, ...servers });
        if (next === JSON.stringify(saved)) return;
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, next);
      } catch { /* Settings keeps the last saved catalog. */ }
    },
  };
}
