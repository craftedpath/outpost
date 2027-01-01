import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { WORKSPACE_MCP_NAME } from "../../src/appIdentity.js";
import { createLocalSqliteWorkspaceProvider } from "./local-sqlite.mjs";

function parseDbPath(argv = process.argv.slice(2)) {
  const index = argv.indexOf("--db");
  if (index >= 0 && argv[index + 1]) return argv[index + 1];
  return process.env.ORBIT_SQLITE_DB_PATH || "";
}

const dbPath = parseDbPath();
if (!dbPath) {
  console.error("local-mcp-server requires --db <path> or ORBIT_SQLITE_DB_PATH.");
  process.exit(1);
}

const provider = createLocalSqliteWorkspaceProvider({ dbPath });

const server = new McpServer(
  { name: WORKSPACE_MCP_NAME, version: "1.0.0" },
  {
    instructions: "Local SQLite Outpost workspace tools. Read the workspace schema with outpost-describe-workspace before querying or mutating records. Use outpost-memory for workspace and per-record memory.",
  },
);

function jsonResult(value) {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

server.registerTool("outpost-status", {
  description: "Checks the local Outpost SQLite workspace and returns high-level workspace counts.",
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async () => jsonResult(provider.statusCounts()));

server.registerTool("outpost-describe-workspace", {
  description: "Returns the live local SQLite workspace schema: object types, properties, relations, saved views, record layouts, capabilities, and actions.",
  inputSchema: {
    scope_record_id: z.string().optional().describe("Project ID for Project-owned databases only."),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async (args = {}) => jsonResult(provider.describeWorkspaceForMcp({ scopeRecordId: args.scope_record_id || null })));

server.registerTool("outpost-query-records", {
  description: "Searches records for any configured object type in the local SQLite workspace.",
  inputSchema: {
    object_type: z.string().optional().describe("Database slug or ULID."),
    record_id: z.string().optional().describe("Optional exact record ULID."),
    scope_record_id: z.string().optional().describe("Project ID for Project-owned databases only."),
    search: z.string().optional().describe("Optional title search."),
    include_archived: z.boolean().optional(),
    limit: z.number().int().optional(),
    filters: z.array(z.object({
      key: z.string(),
      operator: z.enum(["equals", "not_equals", "in", "not_in", "empty", "not_empty", "lt", "lte", "gt", "gte"]),
      value: z.any().optional(),
    })).optional(),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async (args = {}) => {
  if (args.record_id && args.object_type) {
    return jsonResult(await provider.getRecord(args.object_type, args.record_id, { scopeRecordId: args.scope_record_id || null }));
  }
  if (!args.object_type) throw new Error("object_type is required.");
  return jsonResult(await provider.listRecords(args.object_type, args.search || "", {
    scopeRecordId: args.scope_record_id || null,
    filters: args.filters || [],
    includeArchived: Boolean(args.include_archived),
    limit: args.limit,
  }));
});

server.registerTool("outpost-records", {
  description: "Creates, updates, patches, deletes, archives, or restores a record in the local SQLite workspace.",
  inputSchema: {
    action: z.enum(["create", "update", "patch", "delete", "archive", "restore"]),
    object_type: z.string().describe("Object type slug or ULID."),
    record_id: z.string().optional(),
    title: z.string().optional(),
    data: z.record(z.string(), z.any()).optional(),
    expected_revision: z.number().int().optional(),
    scope_record_id: z.string().optional(),
  },
  annotations: { openWorldHint: false },
}, async (args) => {
  const scopeRecordId = args.scope_record_id || null;
  if (args.action === "create") {
    return jsonResult(await provider.createRecord(args.object_type, { title: args.title, data: args.data || {}, scopeRecordId, actor: "Outpost" }));
  }
  if (!args.record_id) throw new Error("record_id is required.");
  if (args.action === "update" || args.action === "patch") {
    return jsonResult(await provider.updateRecord(args.object_type, args.record_id, {
      title: args.title,
      data: args.data,
      revision: args.expected_revision,
      patch: args.action === "patch",
      scopeRecordId,
      actor: "Outpost",
    }));
  }
  if (args.action === "delete" || args.action === "archive") {
    return jsonResult(await provider.deleteRecord(args.object_type, args.record_id, args.expected_revision, { scopeRecordId, actor: "Outpost" }));
  }
  if (args.action === "restore") {
    return jsonResult(await provider.restoreRecord(args.object_type, args.record_id, args.expected_revision, { scopeRecordId, actor: "Outpost" }));
  }
  throw new Error(`Unsupported action "${args.action}".`);
});

server.registerTool("outpost-relations", {
  description: "Creates or removes a typed relation between two records in the local SQLite workspace.",
  inputSchema: {
    action: z.enum(["create", "delete"]),
    relation_type: z.string().optional(),
    source_record_id: z.string().optional(),
    target_record_id: z.string().optional(),
    relation_id: z.string().optional(),
    metadata: z.record(z.string(), z.any()).optional(),
  },
  annotations: { openWorldHint: false },
}, async (args) => {
  if (args.action === "delete") {
    if (!args.relation_id) throw new Error("relation_id is required.");
    return jsonResult(await provider.unrelateRecord("", "", args.relation_id));
  }
  if (!args.relation_type || !args.source_record_id || !args.target_record_id) {
    throw new Error("relation_type, source_record_id, and target_record_id are required.");
  }
  const sourceRow = provider.db.prepare("SELECT database_id FROM records WHERE id = ?").get(args.source_record_id);
  if (!sourceRow) throw new Error("Source record not found.");
  return jsonResult(await provider.relateRecord(sourceRow.database_id, args.source_record_id, {
    relationTypeId: args.relation_type,
    targetRecordId: args.target_record_id,
    metadata: args.metadata || {},
  }));
});

server.registerTool("outpost-actions", {
  description: "Prepares or completes a configured agent action for a record.",
  inputSchema: {
    operation: z.enum(["prepare", "complete"]),
    action: z.string(),
    record_id: z.string(),
    expected_revision: z.number().int().optional(),
    output: z.string().optional(),
    status: z.string().optional(),
  },
  annotations: { openWorldHint: false },
}, async (args) => jsonResult(await provider.runAction({
  operation: args.operation,
  action: args.action,
  recordId: args.record_id,
  expectedRevision: args.expected_revision,
  output: args.output,
  status: args.status,
})));

server.registerTool("outpost-memory", {
  description: "Searches, reads, creates, edits, updates, or archives workspace and per-record memory entries. search covers every memory unless record_id narrows it. history lists an entry's earlier versions, and restore brings one back by revision, or an archived entry without one.",
  inputSchema: {
    action: z.enum(["search", "read", "create", "edit", "update", "archive", "history", "restore"]).default("read"),
    name: z.string().optional(),
    query: z.string().optional().describe("Words to search for."),
    limit: z.number().int().min(1).max(50).optional().describe("Most search results to return. 10 by default."),
    revision: z.number().int().optional().describe("The earlier version restore brings back, from history."),
    record_id: z.string().optional(),
    description: z.string().optional(),
    type: z.enum(["user", "feedback", "project", "reference"]).optional(),
    content: z.string().optional(),
    old_text: z.string().optional(),
    new_text: z.string().optional(),
    edits: z.array(z.object({ old_text: z.string(), new_text: z.string() })).optional(),
    pinned: z.boolean().optional(),
    expires_on: z.string().nullable().optional(),
  },
  annotations: { openWorldHint: false },
}, async (args = {}) => jsonResult(await provider.memoryTool(args)));

const transport = new StdioServerTransport();
await server.connect(transport);
process.on("SIGINT", () => {
  provider.close();
  process.exit(0);
});
process.on("SIGTERM", () => {
  provider.close();
  process.exit(0);
});
