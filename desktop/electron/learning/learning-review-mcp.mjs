import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const bridgeUrl = String(process.env.ORBIT_WORKSPACE_BRIDGE_URL || "").replace(/\/$/, "");
const bridgeToken = process.env.ORBIT_WORKSPACE_BRIDGE_TOKEN;
if (!bridgeUrl || !bridgeToken) throw new Error("ORBIT_WORKSPACE_BRIDGE_URL and ORBIT_WORKSPACE_BRIDGE_TOKEN are required.");

const server = new McpServer(
  { name: "outpost-learning-review", version: "0.1.0" },
  { instructions: "Review completed work for durable shared SOP improvements. You may read workspace SOP skills and submit a proposal, but you cannot edit an SOP directly." },
);

function text(content) {
  return { content: [{ type: "text", text: String(content) }] };
}

async function callTool(name, args = {}) {
  const response = await fetch(`${bridgeUrl}/tool`, {
    method: "POST",
    headers: { Authorization: `Bearer ${bridgeToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name, arguments: args }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Learning review tool ${name} failed.`);
  return text(payload.text || JSON.stringify(payload));
}

server.registerTool("list_workspace_skills", {
  description: "List shared Outpost workspace SOP skills and current SKILL.md revisions.",
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async () => callTool("list_workspace_skills"));

server.registerTool("read_workspace_skill", {
  description: "Read one shared workspace SOP's current SKILL.md content and revision.",
  inputSchema: { skill_id: z.string().min(1) },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async (args) => callTool("read_workspace_skill", args));

server.registerTool("propose_workspace_skill_revision", {
  description: "Submit an evidence-backed full SKILL.md proposal to revise an existing SOP or create a focused new one. This does not edit the workspace.",
  inputSchema: {
    proposal_type: z.enum(["creation", "revision"]),
    skill_id: z.string().min(1).optional(),
    file_id: z.string().min(1).optional(),
    base_revision: z.number().int().min(1).optional(),
    proposed_skill: z.object({
      name: z.string().min(1).max(64),
      title: z.string().min(1).max(120),
      description: z.string().min(1).max(1000),
    }).optional(),
    summary: z.string().min(1).max(160),
    rationale: z.string().min(1).max(2000),
    proposed_content: z.string().min(1).max(100000),
    evidence: z.array(z.object({
      type: z.enum(["correction", "outcome", "preference"]),
      source: z.enum(["user", "teammate", "run"]),
      excerpt: z.string().min(1).max(1000),
    })).min(1).max(8),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async (args) => callTool("propose_workspace_skill_revision", args));

const transport = new StdioServerTransport();
await server.connect(transport);

async function shutdown() {
  await server.close().catch(() => {});
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
