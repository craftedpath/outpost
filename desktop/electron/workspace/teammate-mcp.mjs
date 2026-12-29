import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { PRESENT_CANVAS_DESCRIPTION, TEAMMATE_PROVIDER_IDS, TEAMMATE_SHAPE_IDS } from "./teammate-tools.mjs";
import { CANVAS_SHAPES } from "../canvases/canvas-data.mjs";

const bridgeUrl = String(process.env.ORBIT_WORKSPACE_BRIDGE_URL || "").replace(/\/$/, "");
const bridgeToken = process.env.ORBIT_WORKSPACE_BRIDGE_TOKEN;
if (!bridgeUrl || !bridgeToken) throw new Error("ORBIT_WORKSPACE_BRIDGE_URL and ORBIT_WORKSPACE_BRIDGE_TOKEN are required.");

const server = new McpServer(
  { name: "outpost-workspace", version: "0.1.0" },
  { instructions: "Manage Outpost teammates and workspace tools. Use the live catalogs returned by list_teammates rather than guessing ids. Use handoff_to_teammate to delegate to one teammate; Outpost returns the result automatically, so do not ask the user to mention teammates or poll for status. Use create_skill with replace=true to save user-requested updates to existing Outpost skills, including preferences and corrections. Read the current skill and preserve unrelated instructions. Do not defer explicit skill updates to review. Only claim success after the save succeeds. New shared procedures and inferred lessons still go through post-run review. Use create_plugin to save an Agent Plugins 1.0 package. Use list_canvases and get_canvas to read existing cards, then present_canvas with question, shape, datasets, and one complete canvas_source TSX module to add or rewrite a durable managed canvas. Canvas modules default-export a React component, import only from orbit/canvas, read numbers with useDataset, and do not use network APIs, browser storage, relative imports, npm packages, or Node APIs. Use ask_user only when a missing decision would change the work, then wait for the user to choose." },
);

function text(content) {
  return { content: [{ type: "text", text: String(content) }] };
}

async function callTool(name, args = {}) {
  const response = await fetch(`${bridgeUrl}/tool`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${bridgeToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name, arguments: args }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Workspace tool ${name} failed.`);
  return text(payload.text || JSON.stringify(payload));
}

server.registerTool("list_teammates", {
  description: "List the teammates in this Outpost workspace, including id, name, title, description, color, shape, provider, model, skill access, MCP access, and sidebar section. models[] is the full connected catalog you can assign, not the models already in use. When asked which models are available, list models[]. Use models[].id when assigning a model.",
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async () => callTool("list_teammates"));

server.registerTool("handoff_to_teammate", {
  description: "Delegate a one-off work brief to another Outpost teammate. Outpost starts their run and automatically returns the completed result in a hidden follow-up. Do not ask the user to mention the teammate and do not poll for status.",
  inputSchema: {
    teammate_id: z.string().min(1).optional(),
    teammate_name: z.string().min(1).optional(),
    brief: z.string().min(1).max(8000),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async (args) => callTool("handoff_to_teammate", args));

server.registerTool("create_teammate", {
  description: "Create a new Outpost teammate and add them to the workspace sidebar. Choose a distinct name, a short description of what they own, and optionally a model id from list_teammates.models.",
  inputSchema: {
    name: z.string().min(1).max(80),
    role: z.string().min(1).max(2000),
    title: z.string().max(80).optional(),
    color: z.string().optional(),
    shape: z.enum(TEAMMATE_SHAPE_IDS).optional(),
    notifications: z.boolean().optional(),
    model: z.string().optional(),
    provider: z.enum(TEAMMATE_PROVIDER_IDS).optional(),
    skills_enabled: z.boolean().optional(),
    allowed_skills: z.array(z.string()).optional(),
    mcp_enabled: z.boolean().optional(),
    allowed_mcps: z.array(z.string()).optional(),
    section: z.string().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async (args) => callTool("create_teammate", args));

server.registerTool("update_teammate", {
  description: "Change an existing teammate's name, title, description, color, shape, model, skill access, MCP access, or sidebar section — including another teammate. Identify them with teammate_id or teammate_name.",
  inputSchema: {
    teammate_id: z.string().min(1).optional(),
    teammate_name: z.string().min(1).optional(),
    name: z.string().min(1).max(80).optional(),
    title: z.string().max(80).optional(),
    role: z.string().min(1).max(2000).optional(),
    color: z.string().optional(),
    shape: z.enum(TEAMMATE_SHAPE_IDS).optional(),
    notifications: z.boolean().optional(),
    model: z.string().optional(),
    provider: z.enum(TEAMMATE_PROVIDER_IDS).optional(),
    skills_enabled: z.boolean().optional(),
    allowed_skills: z.array(z.string()).optional(),
    mcp_enabled: z.boolean().optional(),
    allowed_mcps: z.array(z.string()).optional(),
    section: z.string().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async (args) => callTool("update_teammate", args));

server.registerTool("delete_teammate", {
  description: "Request deletion of a teammate. This does not delete them. Outpost asks the user to confirm in this chat first. The built-in primary agent cannot be deleted, even if renamed. Identify other teammates with teammate_id or teammate_name.",
  inputSchema: {
    teammate_id: z.string().min(1).optional(),
    teammate_name: z.string().min(1).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
}, async (args) => callTool("delete_teammate", args));

const dataObject = z.record(z.string(), z.unknown());
server.registerTool("project_data", {
  description: "List, create or inspect Project databases. Supply project name or id, database id, row id and body as needed. Omit project for a bound routine.",
  inputSchema: { action: z.enum(["list","create","schema","query","show","insert","patch"]), project: z.string().optional(), database: z.string().optional(), row: z.string().optional(), body: dataObject.optional() },
}, (args) => callTool("project_data", args));
server.registerTool("routine_data_read", {
  description: "Read current tracking data, or a profile by routine_id in chat.",
  inputSchema: { routine_id: z.string().optional() },
}, (args) => callTool("routine_data_read", args));
server.registerTool("routine_checkpoint_save", {
  description: "Save confirmed progress for this run.",
  inputSchema: { revision: z.number().int(), state: dataObject, summary: z.string() },
}, (args) => callTool("routine_checkpoint_save", args));

server.registerTool("list_routines", {
  description: "List scheduled routines in this Outpost workspace. Optionally filter with teammate_id or teammate_name.",
  inputSchema: {
    teammate_id: z.string().min(1).optional(),
    teammate_name: z.string().min(1).optional(),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async (args) => callTool("list_routines", args));

server.registerTool("create_routine", {
  description: "Create a one-time or recurring routine. Use when=once with a future run_at including its timezone. The routine will not fire without an instruction.",
  inputSchema: {
    data_profile: dataObject.optional(),
    name: z.string().min(1).max(80),
    instruction: z.string().min(1).max(4000),
    run_at: z.string().optional().describe("Once only: future ISO date and time including a timezone, such as 2027-01-15T09:00:00-05:00."),
    when: z.string().optional(),
    time: z.string().optional(),
    minute: z.number().int().optional(),
    weekday: z.union([z.string(), z.number()]).optional(),
    month_day: z.number().int().min(1).max(31).optional(),
    interval_value: z.number().int().min(1).optional(),
    interval_unit: z.enum(["minutes", "hours"]).optional(),
    weekdays: z.array(z.union([z.string(), z.number()])).optional(),
    cron: z.string().optional(),
    enabled: z.boolean().optional(),
    category: z.string().max(40).optional(),
    teammate_id: z.string().min(1).optional(),
    teammate_name: z.string().min(1).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async (args) => callTool("create_routine", args));

server.registerTool("update_routine", {
  description: "Update a routine by routine_id from list_routines. Send only changed fields; omitted fields stay unchanged. Pass codebase to move it into a folder or an empty string to move it to the agent, and project to file an agent routine under a Project or an empty string to clear it. Optional teammate fields restrict the owner lookup.",
  inputSchema: {
    data_profile: dataObject.optional(),
    routine_id: z.string().min(1),
    name: z.string().min(1).max(80).optional(),
    instruction: z.string().min(1).max(4000).optional(),
    run_at: z.string().optional().describe("New future ISO date and time with a timezone for a one-time task."),
    when: z.string().optional(),
    time: z.string().optional(),
    minute: z.number().int().optional(),
    weekday: z.union([z.string(), z.number()]).optional(),
    month_day: z.number().int().min(1).max(31).optional(),
    interval_value: z.number().int().min(1).optional(),
    interval_unit: z.enum(["minutes", "hours"]).optional(),
    weekdays: z.array(z.union([z.string(), z.number()])).optional(),
    cron: z.string().optional(),
    enabled: z.boolean().optional(),
    category: z.string().max(40).optional(),
    codebase: z.string().optional().describe("Folder name, id, or path to move the routine into, or an empty string to move it to the agent with no folder."),
    project: z.string().optional().describe("Project name or id for an agent routine, or an empty string to clear it."),
    teammate_id: z.string().min(1).optional(),
    teammate_name: z.string().min(1).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async (args) => callTool("update_routine", args));

server.registerTool("delete_routine", {
  description: "Delete a routine by routine_id from list_routines, together with its schedule or trigger. Deleting cannot be undone. Use it only when the user asked to delete a routine; to pause one, use update_routine with enabled=false.",
  inputSchema: {
    routine_id: z.string().min(1),
    teammate_id: z.string().min(1).optional(),
    teammate_name: z.string().min(1).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
}, async (args) => callTool("delete_routine", args));

server.registerTool("create_skill", {
  description: "Save an Outpost workspace skill. Pass replace=true to apply a user-requested update to an existing user-authored skill, including preferences and corrections. Read the current skill first and preserve unrelated instructions. New shared procedures and inferred lessons go through post-run review.",
  inputSchema: {
    name: z.string().min(1).max(64),
    description: z.string().min(1).max(1024),
    instructions: z.string().min(1).max(32000),
    always_apply: z.boolean().optional(),
    replace: z.boolean().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async (args) => callTool("create_skill", args));

server.registerTool("delete_skill", {
  description: "Request archival of a user-authored Outpost workspace skill. This does not archive it immediately. Outpost asks the user to confirm in this chat first. System, bundled, plugin, and .agents skills cannot be archived.",
  inputSchema: {
    name: z.string().min(1).max(64),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
}, async (args) => callTool("delete_skill", args));

server.registerTool("create_plugin", {
  description: "Save local product or tool operating knowledge as an Agent Plugins 1.0 package in ~/.outpost/plugins. Never use this for shared workspace procedures or durable organization knowledge. Do not add MCP servers or secrets.",
  inputSchema: {
    name: z.string().min(1).max(64),
    description: z.string().min(1).max(400),
    version: z.string().max(32).optional(),
    skills: z.array(z.object({
      name: z.string().min(1).max(64),
      description: z.string().min(1).max(1024),
      instructions: z.string().min(1).max(32000),
      always_apply: z.boolean().optional(),
    })).min(1),
    replace: z.boolean().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async (args) => callTool("create_plugin", args));

server.registerTool("request_mcp", {
  description: "Ask the user to add an MCP connector in this chat. Use this when work needs an external service and the connector is missing, disabled, not attached, or needs OAuth sign-in. Pass url for a remote server, or type=stdio with command and args for a local process.",
  inputSchema: {
    name: z.string().min(1).max(80),
    reason: z.string().max(400).optional(),
    type: z.enum(["http", "stdio"]).optional(),
    url: z.string().optional(),
    command: z.string().optional(),
    args: z.array(z.string()).optional(),
    cwd: z.string().optional(),
    needs_api_key: z.boolean().optional(),
    api_key_hint: z.string().max(160).optional(),
    needs_oauth: z.boolean().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async (args) => callTool("request_mcp", args));

server.registerTool("update_mcp", {
  description: "Ask the user to change the URL of an existing chat-added MCP connector. Pass the full http(s) URL from list_teammates.mcp_servers, not a path.",
  inputSchema: {
    name: z.string().min(1).max(80),
    url: z.string().min(1),
    reason: z.string().max(400).optional(),
    needs_api_key: z.boolean().optional(),
    api_key_hint: z.string().max(160).optional(),
    needs_oauth: z.boolean().optional(),
    mcp_id: z.string().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async (args) => callTool("update_mcp", args));

const canvasBlockSchema = {
  markdown: z.string().max(16000).optional(),
  stats: z.array(z.object({
    label: z.string().min(1).max(80),
    value: z.string().min(1).max(80),
    detail: z.string().max(240).optional(),
  })).optional(),
  columns: z.array(z.string().min(1)).optional(),
  rows: z.array(z.array(z.string())).optional(),
  column_align: z.array(z.enum(["left", "center", "right"])).optional(),
  column_types: z.array(z.enum(["text", "number", "bar"])).optional(),
  row_tones: z.array(z.enum(["info", "success", "warning", "danger", "neutral"])).optional(),
  striped: z.boolean().optional(),
  chart_type: z.enum(["bar", "line", "pie"]).optional(),
  categories: z.array(z.string().min(1)).optional(),
  series: z.array(z.object({
    name: z.string().min(1).max(80),
    data: z.array(z.number()).optional(),
    points: z.array(z.object({
      x: z.string().min(1).max(80),
      y: z.number(),
    })).optional(),
    tone: z.enum(["info", "success", "warning", "danger", "neutral"]).optional(),
  })).optional(),
  slices: z.array(z.object({
    label: z.string().min(1).max(80),
    value: z.number(),
    tone: z.enum(["info", "success", "warning", "danger", "neutral"]).optional(),
  })).optional(),
  stacked: z.boolean().optional(),
  horizontal: z.boolean().optional(),
  normalized: z.boolean().optional(),
  fill: z.boolean().optional(),
  donut: z.boolean().optional(),
  x_label: z.string().max(80).optional(),
  y_label: z.string().max(80).optional(),
  value_prefix: z.string().max(8).optional(),
  value_suffix: z.string().max(12).optional(),
  begin_at_zero: z.boolean().optional(),
  y_min: z.number().optional(),
  y_max: z.number().optional(),
  show_values: z.boolean().optional(),
  reference_lines: z.array(z.object({
    value: z.number(),
    label: z.string().max(80).optional(),
    tone: z.enum(["info", "success", "warning", "danger", "neutral"]).optional(),
  })).optional(),
  findings: z.array(z.object({
    title: z.string().min(1).max(120),
    detail: z.string().max(400).optional(),
    tone: z.enum(["info", "warning", "danger"]).optional(),
  })).optional(),
};

server.registerTool("list_canvases", {
  description: "List presented canvases in this chat or across the workspace. Returns ids, titles, kinds, and summaries. Use get_canvas to read one.",
  inputSchema: {
    scope: z.enum(["chat", "all"]).optional(),
    conversation_id: z.string().optional(),
    teammate_id: z.string().optional(),
    teammate_name: z.string().optional(),
    kind: z.enum(["canvas", "markdown", "stats", "table", "chart", "findings"]).optional(),
    query: z.string().optional(),
    shape: z.enum(CANVAS_SHAPES).optional(),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async (args) => callTool("list_canvases", args));

server.registerTool("get_canvas", {
  description: "Read the full payload of a presented canvas. Pass the list id or the stable canvas_id. Then present_canvas with that same id to replace the card.",
  inputSchema: {
    id: z.string().min(1),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async (args) => callTool("get_canvas", args));

server.registerTool("present_canvas", {
  description: PRESENT_CANVAS_DESCRIPTION,
  inputSchema: {
    title: z.string().min(1).max(80),
    id: z.string().max(80).optional(),
    question: z.string().min(1).max(300),
    shape: z.enum(CANVAS_SHAPES),
    replace: z.boolean().optional(),
    kind: z.literal("canvas").optional(),
    summary: z.string().max(400).optional(),
    source: z.string().max(160).optional(),
    time_range: z.string().max(80).optional(),
    datasets: z.record(z.string(), z.array(z.any())).optional(),
    data_sources: z.array(z.object({ dataset: z.string(), tool: z.string(), arguments: z.record(z.string(), z.any()).optional(), note: z.string().optional() })).optional(),
    canvas_source: z.string().min(1).max(262144),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async (args) => callTool("present_canvas", args));

server.registerTool("ask_user", {
  description: "Ask the user a short multiple-choice question when a missing preference, scope, or routing decision would change the work. Outpost shows the question in this chat and waits.",
  inputSchema: {
    question: z.string().min(1).max(400),
    choices: z.array(z.string().min(1).max(80)).min(2).max(4),
    allow_custom: z.boolean().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async (args) => callTool("ask_user", args));

const transport = new StdioServerTransport();
await server.connect(transport);

async function shutdown() {
  await server.close().catch(() => {});
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
