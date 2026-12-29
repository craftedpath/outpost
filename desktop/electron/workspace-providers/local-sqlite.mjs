import { WORK_LOG_SCHEMA, createWorkLogStore } from "../work-log/work-log-store.mjs";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { APP_NAME, currentAppName, WORKSPACE_MCP_NAME } from "../../src/appIdentity.js";
import {
  normalizeTodayItem,
  normalizeWorkspaceCanvasPlacement,
  normalizeWorkspaceCatalog,
  normalizeWorkspaceDatabaseDetail,
  normalizeWorkspaceProject,
  normalizeWorkspaceProjectDetail,
  normalizeWorkspaceProviderManifest,
  normalizeWorkspaceRecord,
  normalizeWorkspaceRecordEditor,
  normalizeWorkspaceRecordsPage,
} from "./contract.mjs";

const currentDir = dirname(fileURLToPath(import.meta.url));
export const LOCAL_MCP_SERVER_PATH = join(currentDir, "local-mcp-server.mjs");
export const LOCAL_PROVIDER_ID = "local";
const DEFAULT_MEMORY_MAX_LENGTH = 25000;
const CROCKFORD = "0123456789abcdefghjkmnpqrstvwxyz";

export const PROPERTY_TYPES = [
  "text",
  "long_text",
  "number",
  "currency",
  "select",
  "multi_select",
  "checkbox",
  "date",
  "url",
  "email",
  "user",
  "json",
];

export const CAPABILITY_CATALOG = [
  "commentable",
  "agent_memory",
  "task_like",
  "file_attachments",
];

export const AVAILABLE_LAYOUT_SECTIONS = [
  { type: "properties", title: "Properties", keys: [] },
  { type: "relations", title: "Related", keys: [] },
  { type: "activity", title: "Activity", keys: [] },
  { type: "agent_actions", title: "Agent actions", keys: [] },
];

export const LOCAL_WORKSPACE_PROVIDER = normalizeWorkspaceProviderManifest({
  id: LOCAL_PROVIDER_ID,
  type: "workspace-provider",
  name: "Outpost",
  version: "1.0.0",
  capabilities: [
    "projects",
    "today",
    "mits",
    "databases",
    "records",
    "relations",
    "memory",
    "skills",
    "learning-proposals",
    "project-data",
    "canvases",
  ],
  permissions: ["workspace.read", "workspace.write"],
  mcp: { transport: "stdio" },
});

export function createUlid(timestamp = Date.now()) {
  let time = Math.max(0, Math.floor(timestamp));
  let timeChars = "";
  for (let i = 0; i < 10; i += 1) {
    timeChars = CROCKFORD[time % 32] + timeChars;
    time = Math.floor(time / 32);
  }
  const bytes = randomBytes(10);
  let randChars = "";
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      randChars += CROCKFORD[(value >> bits) & 31];
    }
  }
  return (timeChars + randChars).slice(0, 26);
}

function nowIso() {
  return new Date().toISOString();
}

function todayLocalDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function slugify(value, fallback = "item") {
  const cleaned = String(value || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned || fallback;
}

function keyify(value, fallback = "field") {
  const cleaned = String(value || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  return cleaned || fallback;
}

function sha256(value) {
  return createHash("sha256").update(String(value || ""), "utf8").digest("hex");
}

function parseJson(raw, fallback) {
  if (raw == null || raw === "") return fallback;
  if (typeof raw === "object") return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function formatShortDate(iso) {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function initialsFor(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "P";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
}

export function normalizeMemoryEntry(entry) {
  return {
    id: String(entry?.id || ""),
    name: String(entry?.name || ""),
    description: String(entry?.description || ""),
    type: String(entry?.type || "project"),
    pinned: Boolean(entry?.pinned),
    expiresOn: entry?.expires_on || entry?.expiresOn || null,
    revision: Number.isInteger(entry?.revision) ? entry.revision : 0,
    length: Number.isInteger(entry?.length) ? entry.length : (typeof entry?.content === "string" ? entry.content.length : 0),
    updatedAt: entry?.updated_at || entry?.updatedAt || null,
    ...(typeof entry?.content === "string" ? { content: entry.content, contentSha256: String(entry?.content_sha256 || entry?.contentSha256 || sha256(entry.content)) } : {}),
  };
}

export function normalizeWorkspaceMemory(memory) {
  return {
    memory: String(memory?.memory ?? ""),
    revision: Number.isInteger(memory?.revision) ? memory.revision : 0,
    updatedAt: memory?.updated_at || memory?.updatedAt || null,
    maxLength: Number.isInteger(memory?.max_length || memory?.maxLength) ? (memory.max_length || memory.maxLength) : DEFAULT_MEMORY_MAX_LENGTH,
    entries: (Array.isArray(memory?.entries) ? memory.entries : []).map(normalizeMemoryEntry),
    upkeep: String(memory?.upkeep || ""),
  };
}

export function normalizeRecordMemory(entry) {
  return {
    recordId: String(entry?.record_id || entry?.recordId || ""),
    title: String(entry?.title || ""),
    database: String(entry?.database || ""),
    ...normalizeWorkspaceMemory(entry),
  };
}

function buildSkillMarkdown({ name, description = "", instructions = "", alwaysApply = false }) {
  const frontmatter = [
    "---",
    `name: ${name}`,
    `description: ${JSON.stringify(String(description || "").trim())}`,
    ...(alwaysApply ? ["always_apply: true"] : []),
    "---",
  ].join("\n");
  const body = String(instructions || "").trim();
  return body ? `${frontmatter}\n\n${body}\n` : `${frontmatter}\n`;
}

function renderMemoryText(rows = [], maxLength = DEFAULT_MEMORY_MAX_LENGTH) {
  const pinned = rows.filter((row) => Boolean(row.pinned));
  const rest = rows.filter((row) => !row.pinned);
  const parts = [];
  if (pinned.length) {
    parts.push("Always follow:");
    for (const entry of pinned) {
      const date = formatShortDate(entry.updated_at);
      parts.push(`### ${entry.name} (${entry.type}${date ? `, ${date}` : ""})\n${entry.content}`);
    }
  }
  if (rest.length) {
    const lines = ["Read in full with outpost-memory action=read name=<name>:"];
    const limit = 80;
    for (const entry of rest.slice(0, limit)) {
      const date = formatShortDate(entry.updated_at);
      const desc = String(entry.description || "").trim();
      lines.push(`- ${entry.name} [${entry.type}] ${desc}${date ? ` (${date})` : ""}`);
    }
    if (rest.length > limit) {
      lines.push(`- ${rest.length - limit} more entries. See them all with outpost-memory action=read.`);
    }
    parts.push(lines.join("\n"));
  }
  const text = parts.join("\n\n").trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 40))}\n\n[Truncated at ${maxLength} characters.]`;
}

function initSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    ${WORK_LOG_SCHEMA}
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS databases (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL,
      name TEXT NOT NULL,
      plural_name TEXT NOT NULL,
      template_key TEXT NOT NULL DEFAULT '',
      icon TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '',
      navigation_enabled INTEGER NOT NULL DEFAULT 1,
      scope_record_id TEXT DEFAULT NULL,
      archived_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_databases_slug_scope
      ON databases (slug, COALESCE(scope_record_id, ''));

    CREATE TABLE IF NOT EXISTS properties (
      id TEXT PRIMARY KEY,
      database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'text',
      description TEXT NOT NULL DEFAULT '',
      required INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      config_json TEXT NOT NULL DEFAULT '{}',
      UNIQUE(database_id, key)
    );

    CREATE TABLE IF NOT EXISTS capabilities (
      id TEXT PRIMARY KEY,
      database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      config_json TEXT NOT NULL DEFAULT '{}',
      UNIQUE(database_id, name)
    );

    CREATE TABLE IF NOT EXISTS layouts (
      database_id TEXT PRIMARY KEY REFERENCES databases(id) ON DELETE CASCADE,
      sections_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS relation_types (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      inverse_name TEXT NOT NULL DEFAULT '',
      cardinality TEXT NOT NULL DEFAULT 'many_to_many',
      source_database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
      target_database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS records (
      id TEXT PRIMARY KEY,
      database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      data_json TEXT NOT NULL DEFAULT '{}',
      revision INTEGER NOT NULL DEFAULT 1,
      archived_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_records_db_archived
      ON records (database_id, archived_at, updated_at DESC);

    CREATE TABLE IF NOT EXISTS record_relations (
      id TEXT PRIMARY KEY,
      relation_type_id TEXT NOT NULL REFERENCES relation_types(id) ON DELETE CASCADE,
      source_record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
      target_record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      UNIQUE(relation_type_id, source_record_id, target_record_id)
    );

    CREATE INDEX IF NOT EXISTS idx_record_relations_source ON record_relations (source_record_id);
    CREATE INDEX IF NOT EXISTS idx_record_relations_target ON record_relations (target_record_id);

    CREATE TABLE IF NOT EXISTS record_events (
      id TEXT PRIMARY KEY,
      record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT 'User',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_record_events_record ON record_events (record_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS actions (
      id TEXT PRIMARY KEY,
      database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
      slug TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'agent',
      config_json TEXT NOT NULL DEFAULT '{}',
      UNIQUE(database_id, slug)
    );

    CREATE TABLE IF NOT EXISTS saved_views (
      id TEXT PRIMARY KEY,
      database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
      slug TEXT NOT NULL,
      name TEXT NOT NULL,
      config_json TEXT NOT NULL DEFAULT '{}',
      UNIQUE(database_id, slug)
    );

    CREATE TABLE IF NOT EXISTS mits (
      date TEXT NOT NULL,
      record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
      rank INTEGER NOT NULL,
      PRIMARY KEY (date, record_id)
    );

    CREATE TABLE IF NOT EXISTS memory_entries (
      id TEXT PRIMARY KEY,
      record_id TEXT DEFAULT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'project',
      content TEXT NOT NULL DEFAULT '',
      pinned INTEGER NOT NULL DEFAULT 0,
      expires_on TEXT DEFAULT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      archived_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_scope_name
      ON memory_entries (COALESCE(record_id, ''), name)
      WHERE archived_at IS NULL;

    CREATE TABLE IF NOT EXISTS memory_activity (
      id TEXT PRIMARY KEY,
      record_id TEXT DEFAULT NULL,
      thread_id TEXT NOT NULL,
      excerpt TEXT NOT NULL,
      extracted_at TEXT DEFAULT NULL,
      consolidated_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memory_flags (
      id TEXT PRIMARY KEY,
      record_id TEXT DEFAULT NULL,
      entry_name TEXT DEFAULT NULL,
      note TEXT NOT NULL,
      resolved_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS skills (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      instructions TEXT NOT NULL DEFAULT '',
      always_apply INTEGER NOT NULL DEFAULT 0,
      content TEXT NOT NULL DEFAULT '',
      file_id TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      archived_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS learning_proposals (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending',
      kind TEXT NOT NULL DEFAULT 'skill_edit',
      skill_id TEXT DEFAULT NULL,
      skill_name TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      reviewed_at TEXT DEFAULT NULL
    );

    CREATE TABLE IF NOT EXISTS canvas_placements (
      canvas_id TEXT PRIMARY KEY,
      project_record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
      document_record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS routine_data_profiles (
      routine_id TEXT PRIMARY KEY,
      scope_record_id TEXT DEFAULT NULL,
      bindings_json TEXT NOT NULL DEFAULT '[]',
      settings_json TEXT NOT NULL DEFAULT '{}',
      setting_definitions_json TEXT NOT NULL DEFAULT '[]',
      checkpoint_json TEXT NOT NULL DEFAULT '{}',
      suspended INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
  `);
}

function seedDefaultWorkspace(db) {
  const existing = db.prepare("SELECT value FROM meta WHERE key = 'seeded'").get();
  if (existing) return;
  const dbCount = db.prepare("SELECT COUNT(*) AS count FROM databases").get().count;
  const now = nowIso();
  const workspaceId = createUlid();
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '2')").run();
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('workspace_id', ?)").run(workspaceId);
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('workspace_name', 'Outpost')").run();
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded', '1')").run();
  if (dbCount > 0) return;

  const insertDb = db.prepare(`
    INSERT INTO databases (id, slug, name, plural_name, template_key, icon, description, color, navigation_enabled, scope_record_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
  `);
  const insertProp = db.prepare(`
    INSERT INTO properties (id, database_id, key, name, type, description, required, position, config_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertCap = db.prepare(`
    INSERT INTO capabilities (id, database_id, name, config_json) VALUES (?, ?, ?, ?)
  `);
  const insertLayout = db.prepare(`
    INSERT INTO layouts (database_id, sections_json) VALUES (?, ?)
  `);
  const insertRel = db.prepare(`
    INSERT INTO relation_types (id, slug, name, inverse_name, cardinality, source_database_id, target_database_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertAction = db.prepare(`
    INSERT INTO actions (id, database_id, slug, name, kind, config_json) VALUES (?, ?, ?, ?, ?, ?)
  `);

  const ids = {
    client: createUlid(),
    work: createUlid(),
    document: createUlid(),
    service: createUlid(),
    support: createUlid(),
    sop: createUlid(),
  };

  const defs = [
    {
      id: ids.client,
      slug: "client",
      name: "Project",
      plural: "Projects",
      templateKey: "client",
      icon: "folder",
      description: "Parent rows that group related Todos, Support, and Documents.",
      properties: [
        ["status", "Status", "select", "", 1, { options: ["Onboarding", "Active", "Paused"] }],
        ["health", "Health", "select", "", 0, { options: ["On track", "Attention", "At risk"] }],
        ["website", "Website", "url", "", 0, {}],
        ["primary_contact", "Primary contact", "text", "", 0, {}],
        ["contact_email", "Contact email", "email", "", 0, {}],
        ["owner", "Owner", "user", "", 0, {}],
      ],
      capabilities: [["commentable", {}], ["agent_memory", {}]],
      layout: [
        { type: "properties", title: "Properties", keys: ["status", "health", "website", "primary_contact", "contact_email", "owner"] },
        { type: "relations", title: "Related", keys: [] },
        { type: "activity", title: "Activity", keys: [] },
      ],
    },
    {
      id: ids.work,
      slug: "work",
      name: "Todo",
      plural: "Todos",
      templateKey: "work",
      icon: "check-square",
      description: "Agent-ready work, deliverables, and recurring operations.",
      properties: [
        ["status", "Status", "select", "", 0, { options: ["Backlog", "Ready", "In Progress", "Review", "Blocked", "Done"] }],
        ["priority", "Priority", "select", "", 0, { options: ["Low", "Normal", "High", "Urgent"] }],
        ["due_date", "Due", "date", "", 0, {}],
        ["assignee", "Agent", "text", "", 0, {}],
        ["instructions", "Instructions", "long_text", "", 0, {}],
        ["source_context", "Inputs and context", "long_text", "", 0, {}],
        ["completion_criteria", "Completion criteria", "long_text", "", 0, {}],
        ["output", "Output", "long_text", "", 0, {}],
        ["blocker", "Blocker", "text", "", 0, {}],
      ],
      capabilities: [["commentable", {}], ["task_like", {}]],
      layout: [
        { type: "properties", title: "Properties", keys: ["status", "priority", "due_date", "assignee", "instructions", "source_context", "completion_criteria", "output", "blocker"] },
        { type: "relations", title: "Related", keys: [] },
        { type: "activity", title: "Activity", keys: [] },
        { type: "agent_actions", title: "Agent actions", keys: [] },
      ],
    },
    {
      id: ids.document,
      slug: "document",
      name: "Document",
      plural: "Documents",
      templateKey: "document",
      icon: "file-text",
      description: "Notes, references, and canvases filed under a Project.",
      properties: [
        ["kind", "Kind", "text", "", 0, {}],
        ["url", "URL", "url", "", 0, {}],
        ["canvas_id", "Canvas ID", "text", "", 0, {}],
        ["notes", "Notes", "long_text", "", 0, {}],
      ],
      capabilities: [["commentable", {}]],
      layout: [
        { type: "properties", title: "Properties", keys: ["kind", "url", "notes"] },
        { type: "relations", title: "Related", keys: [] },
        { type: "activity", title: "Activity", keys: [] },
      ],
    },
    {
      id: ids.service,
      slug: "service",
      name: "Service",
      plural: "Services",
      templateKey: "service",
      icon: "briefcase",
      description: "Reusable offers and operating scopes.",
      properties: [
        ["key", "Key", "text", "", 0, {}],
        ["description", "Description", "long_text", "", 0, {}],
        ["status", "Status", "select", "", 1, { options: ["Active", "Paused"] }],
      ],
      capabilities: [],
      layout: [
        { type: "properties", title: "Properties", keys: ["key", "description", "status"] },
        { type: "relations", title: "Related", keys: [] },
        { type: "activity", title: "Activity", keys: [] },
      ],
    },
    {
      id: ids.support,
      slug: "support-request",
      name: "Support Request",
      plural: "Support Requests",
      templateKey: "support-request",
      icon: "lifebuoy",
      description: "Incoming questions, issues, and follow-ups.",
      properties: [
        ["status", "Status", "select", "", 0, { options: ["Open", "In Progress", "Waiting", "Resolved"] }],
        ["priority", "Priority", "select", "", 0, { options: ["Low", "Normal", "High", "Urgent"] }],
        ["requester", "Requester", "text", "", 0, {}],
        ["summary", "Summary", "long_text", "", 0, {}],
      ],
      capabilities: [["commentable", {}]],
      layout: [
        { type: "properties", title: "Properties", keys: ["status", "priority", "requester", "summary"] },
        { type: "relations", title: "Related", keys: [] },
        { type: "activity", title: "Activity", keys: [] },
      ],
    },
    {
      id: ids.sop,
      slug: "sop",
      name: "SOP",
      plural: "SOPs",
      templateKey: "sop",
      icon: "book-open",
      description: "Standard operating procedures and repeatable checklists.",
      properties: [
        ["status", "Status", "select", "", 0, { options: ["Draft", "Active", "Archived"] }],
        ["trigger", "Trigger", "text", "", 0, {}],
        ["steps", "Steps", "long_text", "", 0, {}],
      ],
      capabilities: [["commentable", {}]],
      layout: [
        { type: "properties", title: "Properties", keys: ["status", "trigger", "steps"] },
        { type: "relations", title: "Related", keys: [] },
        { type: "activity", title: "Activity", keys: [] },
      ],
    },
  ];

  for (const def of defs) {
    insertDb.run(def.id, def.slug, def.name, def.plural, def.templateKey, def.icon, def.description, "", 1, now, now);
    def.properties.forEach(([key, name, type, description, required, config], index) => {
      insertProp.run(createUlid(), def.id, key, name, type, description, required, index, JSON.stringify(config || {}));
    });
    for (const [name, config] of def.capabilities) {
      insertCap.run(createUlid(), def.id, name, JSON.stringify(config || {}));
    }
    insertLayout.run(def.id, JSON.stringify(def.layout));
  }

  insertRel.run(createUlid(), "client-services", "Services", "Projects", "many_to_many", ids.client, ids.service);
  insertRel.run(createUlid(), "client-work", "Work", "Project", "many_to_many", ids.client, ids.work);
  insertRel.run(createUlid(), "client-support", "Support requests", "Project", "many_to_many", ids.client, ids.support);
  insertRel.run(createUlid(), "client-documents", "Documents", "Project", "many_to_many", ids.client, ids.document);
  insertRel.run(createUlid(), "service-work", "Work", "Service", "many_to_many", ids.service, ids.work);

  insertAction.run(
    createUlid(),
    ids.work,
    "run-with-agent",
    "Run with agent",
    "agent",
    JSON.stringify({ output_key: "output", status_key: "status", instruction_key: "instructions" }),
  );
}

function classifyDueState(dueDate, state) {
  const done = String(state || "").toLowerCase() === "done";
  if (!dueDate) {
    return { dueLabel: "", isDueToday: false, isDueThisWeek: false, isOverdue: false, priority: done ? 6 : 5 };
  }
  const today = todayLocalDate();
  const clean = String(dueDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return { dueLabel: clean, isDueToday: false, isDueThisWeek: false, isOverdue: false, priority: done ? 6 : 5 };
  }
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  const dueMs = Date.parse(`${clean}T00:00:00Z`);
  const diffDays = Math.round((dueMs - todayMs) / 86_400_000);
  const isOverdue = !done && diffDays < 0;
  const isDueToday = diffDays === 0;
  const isDueThisWeek = diffDays >= 0 && diffDays <= 7;
  const dueLabel = isDueToday
    ? "Today"
    : diffDays === 1
      ? "Tomorrow"
      : diffDays === -1
        ? "Yesterday"
        : formatShortDate(`${clean}T12:00:00Z`);
  const priority = done ? 6 : isOverdue ? 1 : isDueToday ? 2 : isDueThisWeek ? 3 : 4;
  return { dueLabel, isDueToday, isDueThisWeek, isOverdue, priority };
}

function matchesFilter(value, operator, expected) {
  const empty = value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
  if (operator === "empty") return empty;
  if (operator === "not_empty") return !empty;
  if (operator === "equals") return String(value ?? "") === String(expected ?? "");
  if (operator === "not_equals") return String(value ?? "") !== String(expected ?? "");
  if (operator === "in") return Array.isArray(expected) && expected.map(String).includes(String(value ?? ""));
  if (operator === "not_in") return !Array.isArray(expected) || !expected.map(String).includes(String(value ?? ""));
  if (operator === "lt" || operator === "lte" || operator === "gt" || operator === "gte") {
    const aNum = Number(value);
    const bNum = Number(expected);
    const useNum = !Number.isNaN(aNum) && !Number.isNaN(bNum) && value !== "" && expected !== "";
    const left = useNum ? aNum : String(value ?? "");
    const right = useNum ? bNum : String(expected ?? "");
    if (operator === "lt") return left < right;
    if (operator === "lte") return left <= right;
    if (operator === "gt") return left > right;
    if (operator === "gte") return left >= right;
  }
  return true;
}

export function createLocalSqliteWorkspaceProvider({
  dbPath,
  nodePath = process.execPath,
  mcpServerPath = LOCAL_MCP_SERVER_PATH,
  seedDefaults = true,
} = {}) {
  if (!dbPath) throw new Error("A SQLite database path is required.");
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ":memory:") {
    // The workspace holds private memory and client data: keep it and its WAL files owner-only.
    for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
      if (existsSync(file)) chmodSync(file, 0o600);
    }
  }
  initSchema(db);
  if (seedDefaults) seedDefaultWorkspace(db);

  function metaValue(key, fallback = "") {
    return db.prepare("SELECT value FROM meta WHERE key = ?").get(key)?.value ?? fallback;
  }

  function findDatabaseRow(identifier, scopeRecordId = null) {
    const key = String(identifier || "").trim();
    if (!key) return null;
    if (scopeRecordId) {
      return db.prepare(`
        SELECT * FROM databases
        WHERE scope_record_id = ? AND (id = ? OR slug = ?)
        LIMIT 1
      `).get(scopeRecordId, key, key) || null;
    }
    return db.prepare(`
      SELECT * FROM databases
      WHERE scope_record_id IS NULL AND (id = ? OR slug = ?)
      LIMIT 1
    `).get(key, key) || db.prepare("SELECT * FROM databases WHERE id = ? LIMIT 1").get(key) || null;
  }

  function databaseSummary(row) {
    if (!row) return null;
    const count = db.prepare("SELECT COUNT(*) AS count FROM records WHERE database_id = ? AND archived_at IS NULL").get(row.id).count;
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      plural_name: row.plural_name,
      template_key: row.template_key,
      icon: row.icon,
      description: row.description,
      color: row.color,
      navigation_enabled: Boolean(row.navigation_enabled),
      records_count: count,
    };
  }

  function databaseDetailRaw(row) {
    if (!row) return null;
    const properties = db.prepare("SELECT * FROM properties WHERE database_id = ? ORDER BY position ASC, name ASC").all(row.id).map((prop) => ({
      id: prop.id,
      key: prop.key,
      name: prop.name,
      type: prop.type,
      description: prop.description,
      required: Boolean(prop.required),
      position: prop.position,
      config: parseJson(prop.config_json, {}),
    }));
    const capabilities = db.prepare("SELECT * FROM capabilities WHERE database_id = ? ORDER BY name ASC").all(row.id).map((cap) => ({
      name: cap.name,
      config: parseJson(cap.config_json, {}),
    }));
    const layoutRow = db.prepare("SELECT sections_json FROM layouts WHERE database_id = ?").get(row.id);
    const layout = parseJson(layoutRow?.sections_json, []);
    const outgoing = db.prepare("SELECT * FROM relation_types WHERE source_database_id = ? ORDER BY name ASC").all(row.id).map((rel) => {
      const target = db.prepare("SELECT * FROM databases WHERE id = ?").get(rel.target_database_id);
      return {
        id: rel.id,
        slug: rel.slug,
        name: rel.name,
        inverse_name: rel.inverse_name,
        cardinality: rel.cardinality,
        target_database: databaseSummary(target),
        related_database: databaseSummary(target),
      };
    });
    const incoming = db.prepare("SELECT * FROM relation_types WHERE target_database_id = ? ORDER BY name ASC").all(row.id).map((rel) => {
      const source = db.prepare("SELECT * FROM databases WHERE id = ?").get(rel.source_database_id);
      return {
        id: rel.id,
        slug: rel.slug,
        name: rel.inverse_name || rel.name,
        inverse_name: rel.name,
        cardinality: rel.cardinality,
        source_database: databaseSummary(source),
        related_database: databaseSummary(source),
      };
    });
    const actions = db.prepare("SELECT * FROM actions WHERE database_id = ? ORDER BY name ASC").all(row.id).map((action) => ({
      id: action.id,
      slug: action.slug,
      name: action.name,
      kind: action.kind,
      config: parseJson(action.config_json, {}),
    }));
    const views = db.prepare("SELECT * FROM saved_views WHERE database_id = ? ORDER BY name ASC").all(row.id).map((view) => ({
      id: view.id,
      slug: view.slug,
      name: view.name,
      config: parseJson(view.config_json, {}),
    }));
    return {
      ...databaseSummary(row),
      properties,
      capabilities,
      layout,
      available_layout_sections: AVAILABLE_LAYOUT_SECTIONS,
      relations: outgoing,
      incoming_relations: incoming,
      actions,
      views,
      property_types: PROPERTY_TYPES,
      capability_catalog: CAPABILITY_CATALOG,
    };
  }

  function findProjectDatabase() {
    return db.prepare(`
      SELECT * FROM databases
      WHERE scope_record_id IS NULL AND archived_at IS NULL AND (template_key IN ('client', 'agency.client') OR slug IN ('client', 'project'))
      ORDER BY CASE WHEN template_key IN ('client', 'agency.client') THEN 0 WHEN slug = 'client' THEN 1 ELSE 2 END
      LIMIT 1
    `).get() || null;
  }

  function findTaskDatabase() {
    return db.prepare(`
      SELECT d.* FROM databases d
      LEFT JOIN capabilities c ON c.database_id = d.id AND c.name = 'task_like'
      WHERE d.scope_record_id IS NULL AND d.archived_at IS NULL
        AND (d.template_key IN ('work', 'agency.work') OR d.slug IN ('work', 'todo') OR c.id IS NOT NULL)
      ORDER BY CASE WHEN d.template_key IN ('work', 'agency.work') THEN 0 WHEN d.slug = 'work' THEN 1 ELSE 2 END
      LIMIT 1
    `).get() || null;
  }

  function findDocumentDatabase() {
    return db.prepare(`
      SELECT * FROM databases
      WHERE scope_record_id IS NULL AND archived_at IS NULL AND (template_key IN ('document', 'agency.document') OR slug = 'document')
      LIMIT 1
    `).get() || null;
  }

  /** Property keys a Document database uses for canvases, from its published_canvases capability. */
  function canvasDocumentFields(databaseId) {
    const cap = db.prepare("SELECT config_json FROM capabilities WHERE database_id = ? AND name = 'published_canvases'").get(databaseId);
    const config = parseJson(cap?.config_json, {}) || {};
    return {
      sourceIdProperty: String(config.source_id_property || "canvas_id"),
      urlProperty: String(config.url_property || "url"),
      kindProperty: String(config.kind_property || "kind"),
      kindValue: String(config.kind_value || "Canvas"),
      statusProperty: String(config.status_property || ""),
      statusValue: String(config.status_value || ""),
    };
  }

  function canvasDocumentData(databaseId, canvasId, url = "") {
    const fields = canvasDocumentFields(databaseId);
    return {
      [fields.kindProperty]: fields.kindValue,
      [fields.sourceIdProperty]: canvasId,
      ...(fields.statusProperty && fields.statusValue ? { [fields.statusProperty]: fields.statusValue } : {}),
      ...(url ? { [fields.urlProperty]: url } : {}),
    };
  }

  function recordToPlain(row) {
    if (!row) return null;
    const data = parseJson(row.data_json, {});
    return {
      id: row.id,
      title: row.title,
      data,
      revision: row.revision,
      updated_at: row.updated_at,
      archived_at: row.archived_at,
      url: typeof data.url === "string" ? data.url : "",
      kind: typeof data.kind === "string" ? data.kind : "",
    };
  }

  function recordEvent(recordId, type, actor = "User", payload = {}) {
    db.prepare(`
      INSERT INTO record_events (id, record_id, type, actor, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(createUlid(), recordId, type, actor, JSON.stringify(payload || {}), nowIso());
  }

  function projectRawFromRecord(row, projectDb) {
    if (!row || !projectDb) return null;
    const data = parseJson(row.data_json, {});
    const taskDb = findTaskDatabase();
    let openTaskCount = 0;
    if (taskDb) {
      const linkedTasks = db.prepare(`
        SELECT r.data_json FROM records r
        JOIN record_relations rr ON (
          (rr.source_record_id = ? AND rr.target_record_id = r.id)
          OR (rr.target_record_id = ? AND rr.source_record_id = r.id)
        )
        WHERE r.database_id = ? AND r.archived_at IS NULL
      `).all(row.id, row.id, taskDb.id);
      for (const task of linkedTasks) {
        const taskData = parseJson(task.data_json, {});
        if (String(taskData.status || "").toLowerCase() !== "done") openTaskCount += 1;
      }
    }
    return {
      id: row.id,
      provider_id: LOCAL_PROVIDER_ID,
      name: row.title,
      database: databaseSummary(projectDb),
      initials: initialsFor(row.title),
      status: String(data.status || "Active"),
      health: String(data.health || "On track"),
      website: String(data.website || ""),
      primary_contact: data.primary_contact ? { name: String(data.primary_contact), email: String(data.contact_email || "") } : null,
      services: [],
      open_task_count: openTaskCount,
      last_activity_at: row.updated_at,
      last_activity_label: formatShortDate(row.updated_at),
    };
  }

  function linkedProjectForRecord(recordId) {
    const projectDb = findProjectDatabase();
    if (!projectDb) return null;
    const proj = db.prepare(`
      SELECT r.* FROM records r
      JOIN record_relations rr ON (
        (rr.source_record_id = r.id AND rr.target_record_id = ?)
        OR (rr.target_record_id = r.id AND rr.source_record_id = ?)
      )
      WHERE r.database_id = ? AND r.archived_at IS NULL
      LIMIT 1
    `).get(recordId, recordId, projectDb.id);
    return proj ? projectRawFromRecord(proj, projectDb) : null;
  }

  function todayItemFromRecord(row, taskDb, { project = undefined, rank = 0 } = {}) {
    const data = parseJson(row.data_json, {});
    const state = String(data.status || "Backlog");
    const dueDate = String(data.due_date || "");
    const due = classifyDueState(dueDate, state);
    const resolvedProject = project === undefined ? linkedProjectForRecord(row.id) : project;
    const isBlocked = String(state).toLowerCase() === "blocked" || Boolean(String(data.blocker || "").trim());
    const completed = String(state).toLowerCase() === "done";
    return normalizeTodayItem({
      id: row.id,
      provider_id: LOCAL_PROVIDER_ID,
      database: databaseSummary(taskDb),
      project: resolvedProject,
      title: row.title,
      data,
      state,
      group: due.isOverdue ? "Overdue" : due.isDueToday ? "Today" : due.isDueThisWeek ? "This week" : "Upcoming",
      due_date: dueDate,
      due_label: due.dueLabel,
      blocker: String(data.blocker || ""),
      is_due_today: due.isDueToday,
      is_due_this_week: due.isDueThisWeek,
      is_overdue: due.isOverdue,
      is_blocked: isBlocked,
      is_agent_ready: Boolean(String(data.instructions || "").trim() || String(state).toLowerCase() === "ready"),
      updated_at: row.updated_at,
      updated_label: formatShortDate(row.updated_at),
      priority: due.priority,
      rank,
      completed,
    }, LOCAL_PROVIDER_ID);
  }

  function buildOpenRecord(dbRow, recordRow) {
    const outgoing = db.prepare(`
      SELECT rr.id, rt.name AS label, r.*, d.id AS d_id, d.slug AS d_slug, d.name AS d_name, d.plural_name AS d_plural_name
      FROM record_relations rr
      JOIN relation_types rt ON rt.id = rr.relation_type_id
      JOIN records r ON r.id = rr.target_record_id
      JOIN databases d ON d.id = r.database_id
      WHERE rr.source_record_id = ? AND r.archived_at IS NULL
      ORDER BY rr.created_at DESC
    `).all(recordRow.id);
    const incoming = db.prepare(`
      SELECT rr.id, COALESCE(NULLIF(rt.inverse_name, ''), rt.name) AS label, r.*, d.id AS d_id, d.slug AS d_slug, d.name AS d_name, d.plural_name AS d_plural_name
      FROM record_relations rr
      JOIN relation_types rt ON rt.id = rr.relation_type_id
      JOIN records r ON r.id = rr.source_record_id
      JOIN databases d ON d.id = r.database_id
      WHERE rr.target_record_id = ? AND r.archived_at IS NULL
      ORDER BY rr.created_at DESC
    `).all(recordRow.id);

    const relations = [...outgoing, ...incoming].map((item) => ({
      id: item.id,
      label: item.label,
      record: {
        ...recordToPlain(item),
        database: {
          id: item.d_id,
          slug: item.d_slug,
          name: item.d_name,
          plural_name: item.d_plural_name,
        },
      },
    }));

    const relTypes = db.prepare("SELECT * FROM relation_types WHERE source_database_id = ? ORDER BY name ASC").all(dbRow.id).map((rt) => {
      const targetDb = db.prepare("SELECT * FROM databases WHERE id = ?").get(rt.target_database_id);
      const candidates = db.prepare("SELECT * FROM records WHERE database_id = ? AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 50").all(rt.target_database_id);
      return {
        id: rt.id,
        name: rt.name,
        target_database: databaseSummary(targetDb),
        records: candidates.map(recordToPlain),
      };
    });

    const events = db.prepare("SELECT * FROM record_events WHERE record_id = ? ORDER BY created_at DESC LIMIT 50").all(recordRow.id).map((ev) => ({
      id: ev.id,
      type: ev.type,
      actor: ev.actor,
      created_at: ev.created_at,
    }));

    return normalizeWorkspaceRecordEditor({
      record: recordToPlain(recordRow),
      relations,
      relation_types: relTypes,
      events,
    });
  }

  function listScopeMemory(recordId = null) {
    const rows = recordId
      ? db.prepare("SELECT * FROM memory_entries WHERE record_id = ? AND archived_at IS NULL ORDER BY pinned DESC, updated_at DESC").all(recordId)
      : db.prepare("SELECT * FROM memory_entries WHERE record_id IS NULL AND archived_at IS NULL ORDER BY pinned DESC, updated_at DESC").all();
    const maxRev = rows.reduce((acc, row) => Math.max(acc, row.revision || 0), 0);
    const latest = rows[0]?.updated_at || null;
    return {
      memory: renderMemoryText(rows, DEFAULT_MEMORY_MAX_LENGTH),
      revision: maxRev,
      updated_at: latest,
      max_length: DEFAULT_MEMORY_MAX_LENGTH,
      entries: rows.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        type: row.type,
        pinned: Boolean(row.pinned),
        expires_on: row.expires_on,
        revision: row.revision,
        length: row.content.length,
        updated_at: row.updated_at,
      })),
      upkeep: "",
    };
  }

  function recordMemoryMeta(recordId) {
    const row = db.prepare(`
      SELECT r.id, r.title, d.name AS database_name
      FROM records r JOIN databases d ON d.id = r.database_id
      WHERE r.id = ?
    `).get(recordId);
    if (!row) return null;
    return {
      record_id: row.id,
      title: row.title,
      database: row.database_name,
      ...listScopeMemory(row.id),
    };
  }

  function skillRowToPayload(row, { includeContent = false } = {}) {
    if (!row) return null;
    return {
      id: row.id,
      providerId: LOCAL_PROVIDER_ID,
      name: row.name,
      description: row.description,
      always_apply: Boolean(row.always_apply),
      archivable: true,
      file: {
        id: row.file_id,
        path: "SKILL.md",
        revision: row.revision,
        ...(includeContent ? { content: row.content } : {}),
      },
      updated_at: row.updated_at,
    };
  }

  function listMitsSync() {
    const date = todayLocalDate();
    const taskDb = findTaskDatabase();
    if (!taskDb) {
      return { date, database: null, summary: { completed: 0, selected: 0, limit: 3 }, items: [], candidates: [] };
    }
    const mitRows = db.prepare(`
      SELECT m.rank, r.* FROM mits m
      JOIN records r ON r.id = m.record_id
      WHERE m.date = ? AND r.archived_at IS NULL
      ORDER BY m.rank ASC, r.updated_at DESC
    `).all(date);
    const mitIds = new Set(mitRows.map((row) => row.id));
    const items = mitRows.map((row) => todayItemFromRecord(row, taskDb, { rank: row.rank }));
    const completed = items.filter((item) => item.completed).length;

    const candidateRows = db.prepare(`
      SELECT * FROM records
      WHERE database_id = ? AND archived_at IS NULL
      ORDER BY updated_at DESC
      LIMIT 40
    `).all(taskDb.id);
    const candidates = candidateRows
      .filter((row) => !mitIds.has(row.id))
      .map((row) => todayItemFromRecord(row, taskDb))
      .filter((item) => !item.completed);

    return {
      date,
      database: databaseSummary(taskDb),
      summary: { completed, selected: items.length, limit: 3 },
      items,
      candidates,
    };
  }

  function applyMemoryOperation(scopeRecordId, op = {}) {
    const kind = String(op.op || op.action || "").trim().toLowerCase();
    const now = nowIso();
    const findByName = (name) => (scopeRecordId
      ? db.prepare("SELECT * FROM memory_entries WHERE record_id = ? AND name = ? AND archived_at IS NULL").get(scopeRecordId, name)
      : db.prepare("SELECT * FROM memory_entries WHERE record_id IS NULL AND name = ? AND archived_at IS NULL").get(name));

    if (kind === "create") {
      const baseName = slugify(op.name || op.description || "note", "note");
      let name = baseName;
      let suffix = 2;
      while (findByName(name)) {
        name = `${baseName}-${suffix}`;
        suffix += 1;
      }
      const id = createUlid();
      const content = String(op.content || "").trim();
      if (!content) return null;
      db.prepare(`
        INSERT INTO memory_entries (id, record_id, name, description, type, content, pinned, expires_on, revision, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?, 1, ?, ?)
      `).run(
        id,
        scopeRecordId || null,
        name,
        String(op.description || "").trim(),
        String(op.type || "project"),
        content,
        op.expires_on || null,
        now,
        now,
      );
      return id;
    }

    const entry = findByName(String(op.name || "").trim());
    if (!entry || entry.pinned) return null;

    if (kind === "archive") {
      db.prepare("UPDATE memory_entries SET archived_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?").run(now, now, entry.id);
      return entry.id;
    }

    if (kind === "update") {
      db.prepare(`
        UPDATE memory_entries
        SET description = ?, type = ?, expires_on = ?, revision = revision + 1, updated_at = ?
        WHERE id = ?
      `).run(
        op.description !== undefined ? String(op.description).trim() : entry.description,
        op.type !== undefined ? String(op.type) : entry.type,
        op.expires_on !== undefined ? (op.expires_on || null) : entry.expires_on,
        now,
        entry.id,
      );
      return entry.id;
    }

    if (kind === "edit") {
      const edits = Array.isArray(op.edits)
        ? op.edits
        : (typeof op.old_text === "string" ? [{ old_text: op.old_text, new_text: op.new_text ?? "" }] : []);
      let content = entry.content;
      for (const edit of edits) {
        const oldText = String(edit.old_text || "");
        if (!oldText || !content.includes(oldText)) return null;
        content = content.replace(oldText, String(edit.new_text ?? ""));
      }
      db.prepare("UPDATE memory_entries SET content = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(content, now, entry.id);
      return entry.id;
    }

    return null;
  }

  const provider = {
    manifest: LOCAL_WORKSPACE_PROVIDER,
    db,
    dbPath,
    close() {
      db.close();
    },

    async status() {
      return {
        id: LOCAL_PROVIDER_ID,
        name: LOCAL_WORKSPACE_PROVIDER.name,
        installed: true,
        configured: true,
        connected: true,
        account: null,
        capabilities: LOCAL_WORKSPACE_PROVIDER.capabilities,
      };
    },

    async mcpDefinition() {
      return {
        id: "local:workspace",
        name: WORKSPACE_MCP_NAME,
        displayName: "Outpost workspace",
        source: { id: LOCAL_PROVIDER_ID, label: LOCAL_WORKSPACE_PROVIDER.name, scope: "workspace" },
        transport: "stdio",
        command: nodePath,
        args: [mcpServerPath, "--db", dbPath],
        env: { ELECTRON_RUN_AS_NODE: "1" },
        managed: true,
        workspaceProvider: true,
      };
    },

    async workspace() {
      const rows = db.prepare("SELECT * FROM databases WHERE scope_record_id IS NULL AND archived_at IS NULL ORDER BY created_at ASC").all();
      const projectDb = findProjectDatabase();
      const taskDb = findTaskDatabase();
      return normalizeWorkspaceCatalog({
        schema_version: Number(metaValue("schema_version", "2")) || 2,
        workspace: {
          id: metaValue("workspace_id", "local"),
          name: currentAppName(metaValue("workspace_name", APP_NAME)),
        },
        project_data_supported: true,
        project_database: projectDb ? databaseDetailRaw(projectDb) : null,
        task_database: taskDb ? databaseDetailRaw(taskDb) : null,
        databases: rows.map(databaseDetailRaw),
      }, LOCAL_PROVIDER_ID);
    },

    async listProjects() {
      const projectDb = findProjectDatabase();
      if (!projectDb) return [];
      const rows = db.prepare("SELECT * FROM records WHERE database_id = ? AND archived_at IS NULL ORDER BY updated_at DESC").all(projectDb.id);
      return rows
        .map((row) => normalizeWorkspaceProject(projectRawFromRecord(row, projectDb), LOCAL_PROVIDER_ID))
        .filter(Boolean);
    },

    async getProject(id) {
      const projectDb = findProjectDatabase();
      if (!projectDb) throw new Error("No Project database exists.");
      const row = db.prepare("SELECT * FROM records WHERE id = ? AND database_id = ?").get(id, projectDb.id);
      if (!row) throw new Error("Project not found.");
      const project = projectRawFromRecord(row, projectDb);
      const taskDb = findTaskDatabase();

      const tasks = taskDb
        ? db.prepare(`
            SELECT r.* FROM records r
            JOIN record_relations rr ON (
              (rr.source_record_id = ? AND rr.target_record_id = r.id)
              OR (rr.target_record_id = ? AND rr.source_record_id = r.id)
            )
            WHERE r.database_id = ? AND r.archived_at IS NULL
            ORDER BY r.updated_at DESC
          `).all(row.id, row.id, taskDb.id).map((taskRow) => todayItemFromRecord(taskRow, taskDb, { project }))
        : [];

      const otherDbs = db.prepare(`
        SELECT * FROM databases
        WHERE scope_record_id IS NULL AND archived_at IS NULL AND id NOT IN (?, ?)
        ORDER BY created_at ASC
      `).all(projectDb.id, taskDb?.id || "");

      const modules = [];
      for (const otherDb of otherDbs) {
        const linked = db.prepare(`
          SELECT DISTINCT r.* FROM records r
          JOIN record_relations rr ON (
            (rr.source_record_id = ? AND rr.target_record_id = r.id)
            OR (rr.target_record_id = ? AND rr.source_record_id = r.id)
          )
          WHERE r.database_id = ? AND r.archived_at IS NULL
          ORDER BY r.updated_at DESC
        `).all(row.id, row.id, otherDb.id);
        if (linked.length || otherDb.slug === "document") {
          modules.push({
            database: databaseDetailRaw(otherDb),
            records: linked.map(recordToPlain),
          });
        }
      }

      const scopedDatabases = db.prepare(`
        SELECT * FROM databases WHERE scope_record_id = ? AND archived_at IS NULL ORDER BY created_at ASC
      `).all(row.id).map(databaseDetailRaw);

      return normalizeWorkspaceProjectDetail({
        project,
        summary: { open_tasks: tasks.filter((t) => !t.completed).length, total_tasks: tasks.length },
        scoped_databases: scopedDatabases,
        modules,
        tasks,
      }, LOCAL_PROVIDER_ID);
    },

    async listToday() {
      const date = todayLocalDate();
      const taskDb = findTaskDatabase();
      if (!taskDb) return { date, summary: { total: 0, open: 0, overdue: 0, due_today: 0, due_this_week: 0 }, items: [] };
      const rows = db.prepare("SELECT * FROM records WHERE database_id = ? AND archived_at IS NULL ORDER BY updated_at DESC").all(taskDb.id);
      const items = rows
        .map((row) => todayItemFromRecord(row, taskDb))
        .filter((item) => !item.completed || String(item.updatedAt || "").startsWith(date))
        .sort((a, b) => a.priority - b.priority || String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
      const open = items.filter((item) => !item.completed);
      return {
        date,
        summary: {
          total: items.length,
          open: open.length,
          overdue: open.filter((item) => item.isOverdue).length,
          due_today: open.filter((item) => item.isDueToday).length,
          due_this_week: open.filter((item) => item.isDueThisWeek).length,
        },
        items,
      };
    },

    async listMits() {
      return listMitsSync();
    },

    async setMit(recordId, rank = 1) {
      const date = todayLocalDate();
      const cleanRank = Math.max(1, Math.min(3, Number(rank) || 1));
      db.prepare("INSERT OR REPLACE INTO mits (date, record_id, rank) VALUES (?, ?, ?)").run(date, recordId, cleanRank);
      return listMitsSync();
    },

    async removeMit(recordId) {
      const date = todayLocalDate();
      db.prepare("DELETE FROM mits WHERE date = ? AND record_id = ?").run(date, recordId);
      return listMitsSync();
    },

    async completeMit(recordId, completed = true) {
      const row = db.prepare("SELECT * FROM records WHERE id = ?").get(recordId);
      if (row) {
        const data = parseJson(row.data_json, {});
        data.status = completed ? "Done" : "Ready";
        db.prepare("UPDATE records SET data_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(JSON.stringify(data), nowIso(), recordId);
        recordEvent(recordId, completed ? "record.completed" : "record.reopened", "User");
      }
      return listMitsSync();
    },

    async createMit(title, rank = 1) {
      const taskDb = findTaskDatabase();
      if (!taskDb) throw new Error("No Todo database exists.");
      const created = await this.createRecord(taskDb.id, { title: String(title || "").trim() || "Untitled", data: { status: "Ready" } });
      return this.setMit(created.record.id, rank);
    },

    async getDatabase(identifier, { scopeRecordId = null } = {}) {
      const row = findDatabaseRow(identifier, scopeRecordId);
      if (!row) throw new Error(`Database "${identifier}" was not found.`);
      return { database: normalizeWorkspaceDatabaseDetail(databaseDetailRaw(row), LOCAL_PROVIDER_ID) };
    },

    async createDatabase(attributes = {}) {
      const name = String(attributes.name || "").trim();
      if (!name) throw new Error("Database name is required.");
      const plural = String(attributes.plural_name || attributes.pluralName || `${name}s`).trim();
      const scopeRecordId = attributes.scope_record_id || attributes.scopeRecordId || null;
      const baseSlug = slugify(attributes.slug || name, "database");
      let slug = baseSlug;
      let n = 2;
      while (findDatabaseRow(slug, scopeRecordId)) {
        slug = `${baseSlug}-${n}`;
        n += 1;
      }
      const id = createUlid();
      const now = nowIso();
      db.prepare(`
        INSERT INTO databases (id, slug, name, plural_name, template_key, icon, description, color, navigation_enabled, scope_record_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        slug,
        name,
        plural,
        String(attributes.template_key || attributes.templateKey || ""),
        String(attributes.icon || "table"),
        String(attributes.description || ""),
        String(attributes.color || ""),
        attributes.navigation_enabled === false || attributes.navigationEnabled === false ? 0 : 1,
        scopeRecordId,
        now,
        now,
      );
      const props = Array.isArray(attributes.properties) ? attributes.properties : [];
      const keys = [];
      props.forEach((prop, index) => {
        const key = keyify(prop.key || prop.name, `field_${index + 1}`);
        keys.push(key);
        db.prepare(`
          INSERT INTO properties (id, database_id, key, name, type, description, required, position, config_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(createUlid(), id, key, String(prop.name || key), String(prop.type || "text"), String(prop.description || ""), prop.required ? 1 : 0, index, JSON.stringify(prop.config || {}));
      });
      const defaultLayout = [
        { type: "properties", title: "Properties", keys },
        { type: "relations", title: "Related", keys: [] },
        { type: "activity", title: "Activity", keys: [] },
      ];
      db.prepare("INSERT INTO layouts (database_id, sections_json) VALUES (?, ?)").run(id, JSON.stringify(defaultLayout));
      const created = db.prepare("SELECT * FROM databases WHERE id = ?").get(id);
      return { database: normalizeWorkspaceDatabaseDetail(databaseDetailRaw(created), LOCAL_PROVIDER_ID) };
    },

    async updateDatabase(identifier, attributes = {}) {
      const row = findDatabaseRow(identifier);
      if (!row) throw new Error(`Database "${identifier}" was not found.`);
      const name = attributes.name !== undefined ? String(attributes.name).trim() || row.name : row.name;
      const plural = attributes.plural_name !== undefined || attributes.pluralName !== undefined
        ? String(attributes.plural_name ?? attributes.pluralName).trim() || row.plural_name
        : row.plural_name;
      const description = attributes.description !== undefined ? String(attributes.description) : row.description;
      const icon = attributes.icon !== undefined ? String(attributes.icon) : row.icon;
      const color = attributes.color !== undefined ? String(attributes.color) : row.color;
      const nav = attributes.navigation_enabled !== undefined || attributes.navigationEnabled !== undefined
        ? ((attributes.navigation_enabled ?? attributes.navigationEnabled) ? 1 : 0)
        : row.navigation_enabled;
      db.prepare(`
        UPDATE databases SET name = ?, plural_name = ?, description = ?, icon = ?, color = ?, navigation_enabled = ?, updated_at = ?
        WHERE id = ?
      `).run(name, plural, description, icon, color, nav, nowIso(), row.id);
      if (Array.isArray(attributes.capabilities)) {
        db.prepare("DELETE FROM capabilities WHERE database_id = ?").run(row.id);
        for (const cap of attributes.capabilities) {
          const capName = typeof cap === "string" ? cap : String(cap?.name || "");
          if (!capName) continue;
          db.prepare("INSERT OR REPLACE INTO capabilities (id, database_id, name, config_json) VALUES (?, ?, ?, ?)").run(
            createUlid(),
            row.id,
            capName,
            JSON.stringify(typeof cap === "object" && cap?.config ? cap.config : {}),
          );
        }
      }
      const updated = db.prepare("SELECT * FROM databases WHERE id = ?").get(row.id);
      return { database: normalizeWorkspaceDatabaseDetail(databaseDetailRaw(updated), LOCAL_PROVIDER_ID) };
    },

    async addDatabaseProperty(identifier, attributes = {}) {
      const row = findDatabaseRow(identifier);
      if (!row) throw new Error(`Database "${identifier}" was not found.`);
      const name = String(attributes.name || "").trim();
      if (!name) throw new Error("Property name is required.");
      const baseKey = keyify(attributes.key || name, "field");
      let key = baseKey;
      let n = 2;
      while (db.prepare("SELECT id FROM properties WHERE database_id = ? AND key = ?").get(row.id, key)) {
        key = `${baseKey}_${n}`;
        n += 1;
      }
      const pos = db.prepare("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM properties WHERE database_id = ?").get(row.id).next;
      db.prepare(`
        INSERT INTO properties (id, database_id, key, name, type, description, required, position, config_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        createUlid(),
        row.id,
        key,
        name,
        String(attributes.type || "text"),
        String(attributes.description || ""),
        attributes.required ? 1 : 0,
        pos,
        JSON.stringify(attributes.config || {}),
      );
      const layoutRow = db.prepare("SELECT sections_json FROM layouts WHERE database_id = ?").get(row.id);
      const sections = parseJson(layoutRow?.sections_json, []);
      const propSection = sections.find((s) => s.type === "properties");
      if (propSection && Array.isArray(propSection.keys) && !propSection.keys.includes(key)) {
        propSection.keys.push(key);
        db.prepare("INSERT OR REPLACE INTO layouts (database_id, sections_json) VALUES (?, ?)").run(row.id, JSON.stringify(sections));
      }
      return { database: normalizeWorkspaceDatabaseDetail(databaseDetailRaw(row), LOCAL_PROVIDER_ID) };
    },

    async updateDatabaseProperty(identifier, propertyId, attributes = {}) {
      const row = findDatabaseRow(identifier);
      if (!row) throw new Error(`Database "${identifier}" was not found.`);
      const prop = db.prepare("SELECT * FROM properties WHERE database_id = ? AND (id = ? OR key = ?)").get(row.id, propertyId, propertyId);
      if (!prop) throw new Error("Property not found.");
      db.prepare(`
        UPDATE properties SET name = ?, type = ?, description = ?, required = ?, config_json = ?
        WHERE id = ?
      `).run(
        attributes.name !== undefined ? String(attributes.name).trim() || prop.name : prop.name,
        attributes.type !== undefined ? String(attributes.type) : prop.type,
        attributes.description !== undefined ? String(attributes.description) : prop.description,
        attributes.required !== undefined ? (attributes.required ? 1 : 0) : prop.required,
        attributes.config !== undefined ? JSON.stringify(attributes.config || {}) : prop.config_json,
        prop.id,
      );
      return { database: normalizeWorkspaceDatabaseDetail(databaseDetailRaw(row), LOCAL_PROVIDER_ID) };
    },

    async updateDatabaseLayout(identifier, sections = []) {
      const row = findDatabaseRow(identifier);
      if (!row) throw new Error(`Database "${identifier}" was not found.`);
      const clean = (Array.isArray(sections) ? sections : []).map((section) => ({
        type: String(section?.type || ""),
        title: String(section?.title || section?.type || ""),
        keys: Array.isArray(section?.keys) ? section.keys.map(String) : [],
      })).filter((s) => s.type);
      db.prepare("INSERT OR REPLACE INTO layouts (database_id, sections_json) VALUES (?, ?)").run(row.id, JSON.stringify(clean));
      return { database: normalizeWorkspaceDatabaseDetail(databaseDetailRaw(row), LOCAL_PROVIDER_ID) };
    },

    async createRelationType(identifier, attributes = {}) {
      const source = findDatabaseRow(identifier);
      if (!source) throw new Error(`Database "${identifier}" was not found.`);
      const targetKey = attributes.target_database_id || attributes.targetDatabaseId || attributes.target_object_type || attributes.targetDatabase;
      const target = findDatabaseRow(targetKey);
      if (!target) throw new Error("Target database not found.");
      const name = String(attributes.name || target.plural_name || target.name).trim();
      const inverse = String(attributes.inverse_name || attributes.inverseName || source.name).trim();
      const baseSlug = slugify(attributes.slug || `${source.slug}-${target.slug}`, "relation");
      let slug = baseSlug;
      let n = 2;
      while (db.prepare("SELECT id FROM relation_types WHERE slug = ?").get(slug)) {
        slug = `${baseSlug}-${n}`;
        n += 1;
      }
      db.prepare(`
        INSERT INTO relation_types (id, slug, name, inverse_name, cardinality, source_database_id, target_database_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(createUlid(), slug, name, inverse, String(attributes.cardinality || "many_to_many"), source.id, target.id);
      return { database: normalizeWorkspaceDatabaseDetail(databaseDetailRaw(source), LOCAL_PROVIDER_ID) };
    },

    async listRecords(identifier, search = "", { scopeRecordId = null, filters = [], includeArchived = false, limit = 200 } = {}) {
      const dbRow = findDatabaseRow(identifier, scopeRecordId);
      if (!dbRow) throw new Error(`Database "${identifier}" was not found.`);
      const rows = db.prepare(`
        SELECT * FROM records
        WHERE database_id = ? ${includeArchived ? "" : "AND archived_at IS NULL"}
        ORDER BY updated_at DESC
      `).all(dbRow.id);
      const needle = String(search || "").trim().toLowerCase();
      const filtered = rows.filter((row) => {
        if (needle && !row.title.toLowerCase().includes(needle)) return false;
        if (Array.isArray(filters) && filters.length) {
          const data = parseJson(row.data_json, {});
          for (const filter of filters) {
            const val = filter.key === "title" ? row.title : data[filter.key];
            if (!matchesFilter(val, filter.operator, filter.value)) return false;
          }
        }
        return true;
      }).slice(0, Math.max(1, Math.min(500, Number(limit) || 200)));

      return normalizeWorkspaceRecordsPage({
        database: databaseDetailRaw(dbRow),
        records: filtered.map(recordToPlain),
        search: String(search || ""),
      }, LOCAL_PROVIDER_ID);
    },

    async getRecord(identifier, recordId, { scopeRecordId = null } = {}) {
      const dbRow = findDatabaseRow(identifier, scopeRecordId);
      if (!dbRow) throw new Error(`Database "${identifier}" was not found.`);
      const row = db.prepare("SELECT * FROM records WHERE id = ? AND database_id = ?").get(recordId, dbRow.id);
      if (!row) throw new Error("Record not found.");
      return { openRecord: buildOpenRecord(dbRow, row) };
    },

    async createRecord(identifier, { title, data = {}, scopeRecordId = null, actor = "User" } = {}) {
      const dbRow = findDatabaseRow(identifier, scopeRecordId);
      if (!dbRow) throw new Error(`Database "${identifier}" was not found.`);
      const cleanTitle = String(title || "").trim();
      if (!cleanTitle) throw new Error("Record title is required.");
      const id = createUlid();
      const now = nowIso();
      db.prepare(`
        INSERT INTO records (id, database_id, title, data_json, revision, created_at, updated_at)
        VALUES (?, ?, ?, ?, 1, ?, ?)
      `).run(id, dbRow.id, cleanTitle, JSON.stringify(data && typeof data === "object" ? data : {}), now, now);
      recordEvent(id, "record.created", actor);
      const created = db.prepare("SELECT * FROM records WHERE id = ?").get(id);
      return {
        record: normalizeWorkspaceRecord(recordToPlain(created)),
        openRecord: buildOpenRecord(dbRow, created),
      };
    },

    async updateRecord(identifier, recordId, { title, data, revision, patch = false, scopeRecordId = null, actor = "User" } = {}) {
      const dbRow = findDatabaseRow(identifier, scopeRecordId);
      if (!dbRow) throw new Error(`Database "${identifier}" was not found.`);
      const row = db.prepare("SELECT * FROM records WHERE id = ? AND database_id = ?").get(recordId, dbRow.id);
      if (!row) throw new Error("Record not found.");
      if (revision !== undefined && revision !== null && Number(revision) !== row.revision) {
        throw new Error(`Revision conflict: expected ${revision}, current is ${row.revision}.`);
      }
      const nextTitle = title !== undefined && String(title).trim() ? String(title).trim() : row.title;
      const existingData = parseJson(row.data_json, {});
      const nextData = data !== undefined
        ? (patch ? { ...existingData, ...(data && typeof data === "object" ? data : {}) } : (data && typeof data === "object" ? data : {}))
        : existingData;
      db.prepare("UPDATE records SET title = ?, data_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(
        nextTitle,
        JSON.stringify(nextData),
        nowIso(),
        row.id,
      );
      recordEvent(row.id, "record.updated", actor);
      const updated = db.prepare("SELECT * FROM records WHERE id = ?").get(row.id);
      return {
        record: normalizeWorkspaceRecord(recordToPlain(updated)),
        openRecord: buildOpenRecord(dbRow, updated),
      };
    },

    async deleteRecord(identifier, recordId, revision, { scopeRecordId = null, actor = "User" } = {}) {
      const dbRow = findDatabaseRow(identifier, scopeRecordId);
      if (!dbRow) throw new Error(`Database "${identifier}" was not found.`);
      const row = db.prepare("SELECT * FROM records WHERE id = ? AND database_id = ?").get(recordId, dbRow.id);
      if (!row) throw new Error("Record not found.");
      if (revision !== undefined && revision !== null && Number(revision) !== row.revision) {
        throw new Error(`Revision conflict: expected ${revision}, current is ${row.revision}.`);
      }
      const now = nowIso();
      db.prepare("UPDATE records SET archived_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(now, now, row.id);
      recordEvent(row.id, "record.archived", actor);
      const updated = db.prepare("SELECT * FROM records WHERE id = ?").get(row.id);
      return { record: normalizeWorkspaceRecord(recordToPlain(updated)) };
    },

    async restoreRecord(identifier, recordId, revision, { scopeRecordId = null, actor = "User" } = {}) {
      const dbRow = findDatabaseRow(identifier, scopeRecordId);
      if (!dbRow) throw new Error(`Database "${identifier}" was not found.`);
      const row = db.prepare("SELECT * FROM records WHERE id = ? AND database_id = ?").get(recordId, dbRow.id);
      if (!row) throw new Error("Record not found.");
      if (revision !== undefined && revision !== null && Number(revision) !== row.revision) {
        throw new Error(`Revision conflict: expected ${revision}, current is ${row.revision}.`);
      }
      db.prepare("UPDATE records SET archived_at = NULL, revision = revision + 1, updated_at = ? WHERE id = ?").run(nowIso(), row.id);
      recordEvent(row.id, "record.restored", actor);
      const updated = db.prepare("SELECT * FROM records WHERE id = ?").get(row.id);
      return { record: normalizeWorkspaceRecord(recordToPlain(updated)) };
    },

    async relateRecord(identifier, recordId, { relationTypeId, targetRecordId, metadata = {} } = {}) {
      const dbRow = findDatabaseRow(identifier);
      if (!dbRow) throw new Error(`Database "${identifier}" was not found.`);
      const row = db.prepare("SELECT * FROM records WHERE id = ? AND database_id = ?").get(recordId, dbRow.id);
      if (!row) throw new Error("Record not found.");
      const relType = db.prepare("SELECT * FROM relation_types WHERE id = ? OR slug = ?").get(relationTypeId, relationTypeId);
      if (!relType) throw new Error("Relation type not found.");
      const target = db.prepare("SELECT * FROM records WHERE id = ?").get(targetRecordId);
      if (!target) throw new Error("Target record not found.");
      const existing = db.prepare(`
        SELECT id FROM record_relations
        WHERE relation_type_id = ? AND source_record_id = ? AND target_record_id = ?
      `).get(relType.id, row.id, target.id);
      const relId = existing?.id || createUlid();
      if (!existing) {
        db.prepare(`
          INSERT INTO record_relations (id, relation_type_id, source_record_id, target_record_id, metadata_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(relId, relType.id, row.id, target.id, JSON.stringify(metadata || {}), nowIso());
      }
      return { relationId: relId, openRecord: buildOpenRecord(dbRow, row) };
    },

    async unrelateRecord(identifier, recordId, relationId) {
      db.prepare("DELETE FROM record_relations WHERE id = ?").run(relationId);
      if (!identifier || !recordId) return { deleted: true };
      const dbRow = findDatabaseRow(identifier);
      const row = dbRow ? db.prepare("SELECT * FROM records WHERE id = ? AND database_id = ?").get(recordId, dbRow.id) : null;
      return { deleted: true, ...(row ? { openRecord: buildOpenRecord(dbRow, row) } : {}) };
    },

    async getWorkspaceMemory({ recordIds = [], entryId = "", upkeep = false } = {}) {
      if (entryId) {
        const row = db.prepare("SELECT * FROM memory_entries WHERE id = ?").get(entryId);
        if (!row) throw new Error("Memory entry not found.");
        return {
          entry: normalizeMemoryEntry({
            ...row,
            pinned: Boolean(row.pinned),
            content_sha256: sha256(row.content),
          }),
        };
      }
      const workspaceMem = listScopeMemory(null);
      const uniqueIds = [...new Set((Array.isArray(recordIds) ? recordIds : []).map((id) => String(id || "").trim()).filter(Boolean))].slice(0, 10);
      const recordMemories = uniqueIds.map((id) => recordMemoryMeta(id)).filter(Boolean).map(normalizeRecordMemory);
      const scopedRows = db.prepare(`
        SELECT DISTINCT m.record_id FROM memory_entries m
        WHERE m.record_id IS NOT NULL AND m.archived_at IS NULL
      `).all().map((row) => row.record_id).filter((id) => !uniqueIds.includes(id));
      const recordMemoryIndex = scopedRows.map((id) => recordMemoryMeta(id)).filter(Boolean).map(normalizeRecordMemory);
      if (upkeep) {
        const flags = db.prepare("SELECT note FROM memory_flags WHERE record_id IS NULL AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 3").all();
        if (flags.length) workspaceMem.upkeep = flags.map((f) => f.note).join(" ");
      }
      return {
        memory: normalizeWorkspaceMemory(workspaceMem),
        recordMemories,
        recordMemoryIndex,
      };
    },

    async saveWorkspaceMemory(attributes = {}) {
      const now = nowIso();
      if (attributes.id && attributes.archive) {
        const row = db.prepare("SELECT * FROM memory_entries WHERE id = ?").get(attributes.id);
        if (!row) throw new Error("Memory entry not found.");
        db.prepare("UPDATE memory_entries SET archived_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(now, now, row.id);
        const updated = db.prepare("SELECT * FROM memory_entries WHERE id = ?").get(row.id);
        return { entry: normalizeMemoryEntry({ ...updated, pinned: Boolean(updated.pinned), content_sha256: sha256(updated.content) }), warning: "" };
      }
      if (attributes.id) {
        const row = db.prepare("SELECT * FROM memory_entries WHERE id = ?").get(attributes.id);
        if (!row) throw new Error("Memory entry not found.");
        if (attributes.contentSha256 && sha256(row.content) !== attributes.contentSha256) {
          throw new Error("That memory entry changed since you opened it. Reload and try again.");
        }
        const content = attributes.content !== undefined ? String(attributes.content) : row.content;
        const description = attributes.description !== undefined ? String(attributes.description).trim() : row.description;
        const type = attributes.type !== undefined ? String(attributes.type) : row.type;
        const pinned = attributes.pinned !== undefined ? (attributes.pinned ? 1 : 0) : row.pinned;
        const expiresOn = attributes.expiresOn !== undefined || attributes.expires_on !== undefined
          ? (attributes.expiresOn ?? attributes.expires_on ?? null)
          : row.expires_on;
        db.prepare(`
          UPDATE memory_entries
          SET description = ?, type = ?, content = ?, pinned = ?, expires_on = ?, revision = revision + 1, updated_at = ?
          WHERE id = ?
        `).run(description, type, content, pinned, expiresOn, now, row.id);
        const updated = db.prepare("SELECT * FROM memory_entries WHERE id = ?").get(row.id);
        return { entry: normalizeMemoryEntry({ ...updated, pinned: Boolean(updated.pinned), content_sha256: sha256(updated.content) }), warning: "" };
      }

      const recordId = attributes.recordId || attributes.record_id || null;
      const baseName = slugify(attributes.name || attributes.description || "note", "note");
      let name = baseName;
      let n = 2;
      const exists = (candidate) => (recordId
        ? db.prepare("SELECT id FROM memory_entries WHERE record_id = ? AND name = ? AND archived_at IS NULL").get(recordId, candidate)
        : db.prepare("SELECT id FROM memory_entries WHERE record_id IS NULL AND name = ? AND archived_at IS NULL").get(candidate));
      while (exists(name)) {
        name = `${baseName}-${n}`;
        n += 1;
      }
      const id = createUlid();
      const content = String(attributes.content || "");
      db.prepare(`
        INSERT INTO memory_entries (id, record_id, name, description, type, content, pinned, expires_on, revision, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(
        id,
        recordId,
        name,
        String(attributes.description || "").trim(),
        String(attributes.type || "project"),
        content,
        attributes.pinned ? 1 : 0,
        attributes.expiresOn ?? attributes.expires_on ?? null,
        now,
        now,
      );
      const created = db.prepare("SELECT * FROM memory_entries WHERE id = ?").get(id);
      return { entry: normalizeMemoryEntry({ ...created, pinned: Boolean(created.pinned), content_sha256: sha256(created.content) }), warning: "" };
    },

    workLog: createWorkLogStore(db),
    async recordMemoryActivity({ recordIds = [], threadId = "", excerpt = "" } = {}) {
      const cleanThread = String(threadId || "").trim();
      const cleanExcerpt = String(excerpt || "").trim();
      if (!cleanThread || !cleanExcerpt) return { extract: [], consolidate: [] };
      const scopes = [null, ...[...new Set((Array.isArray(recordIds) ? recordIds : []).filter(Boolean))]];
      const now = nowIso();
      for (const scope of scopes) {
        db.prepare(`
          INSERT INTO memory_activity (id, record_id, thread_id, excerpt, created_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(createUlid(), scope, cleanThread, cleanExcerpt, now);
      }
      return this.dueMemoryPasses();
    },

    async dueMemoryPasses() {
      const pending = db.prepare(`
        SELECT * FROM memory_activity
        WHERE extracted_at IS NULL
        ORDER BY created_at ASC
        LIMIT 5
      `).all();
      const extract = pending.map((item) => {
        const entries = item.record_id
          ? db.prepare("SELECT name, description, type, pinned, expires_on FROM memory_entries WHERE record_id = ? AND archived_at IS NULL").all(item.record_id)
          : db.prepare("SELECT name, description, type, pinned, expires_on FROM memory_entries WHERE record_id IS NULL AND archived_at IS NULL").all();
        const title = item.record_id
          ? (db.prepare("SELECT title FROM records WHERE id = ?").get(item.record_id)?.title || item.record_id)
          : "Workspace";
        return {
          record_id: item.record_id || null,
          title,
          pass_thread_id: item.thread_id,
          excerpt: item.excerpt,
          entries: entries.map((e) => ({ ...e, pinned: Boolean(e.pinned) })),
        };
      });
      return { extract, consolidate: [] };
    },

    async applyMemoryPass({ kind, recordId = null, threadIds = [], operations = [], flags = [] } = {}) {
      const now = nowIso();
      const scope = recordId || null;
      let applied = 0;
      for (const op of Array.isArray(operations) ? operations : []) {
        if (kind === "extraction" && String(op.op || "").toLowerCase() !== "create") continue;
        if (applyMemoryOperation(scope, op)) applied += 1;
      }
      for (const flag of Array.isArray(flags) ? flags : []) {
        const note = String(flag?.note || "").trim();
        if (!note) continue;
        db.prepare("INSERT INTO memory_flags (id, record_id, entry_name, note, created_at) VALUES (?, ?, ?, ?, ?)").run(
          createUlid(),
          scope,
          flag?.entry ? String(flag.entry) : null,
          note,
          now,
        );
      }
      for (const threadId of Array.isArray(threadIds) ? threadIds : []) {
        if (scope) {
          db.prepare("UPDATE memory_activity SET extracted_at = COALESCE(extracted_at, ?) WHERE record_id = ? AND thread_id = ?").run(now, scope, threadId);
        } else {
          db.prepare("UPDATE memory_activity SET extracted_at = COALESCE(extracted_at, ?) WHERE record_id IS NULL AND thread_id = ?").run(now, threadId);
        }
      }
      return { ok: true, applied };
    },

    async listWorkspaceSkills() {
      const rows = db.prepare("SELECT * FROM skills WHERE archived_at IS NULL ORDER BY name ASC").all();
      return { skills: rows.map((row) => skillRowToPayload(row, { includeContent: false })) };
    },

    async getWorkspaceSkill(skillId) {
      const row = db.prepare("SELECT * FROM skills WHERE (id = ? OR name = ?) AND archived_at IS NULL").get(skillId, skillId);
      if (!row) throw new Error("Workspace skill not found.");
      return { skill: skillRowToPayload(row, { includeContent: true }) };
    },

    async saveWorkspaceSkill(attributes = {}) {
      const name = slugify(attributes.name, "");
      if (!name) throw new Error("Skill name is required.");
      const description = String(attributes.description || "").trim();
      const instructions = String(attributes.instructions || "").trim();
      const alwaysApply = Boolean(attributes.always_apply ?? attributes.alwaysApply);
      const replace = Boolean(attributes.replace);
      const content = buildSkillMarkdown({ name, description, instructions, alwaysApply });
      const now = nowIso();
      const existing = db.prepare("SELECT * FROM skills WHERE name = ?").get(name);
      if (existing && !existing.archived_at) {
        if (!replace) throw new Error(`A skill named "${name}" already exists. Pass replace=true to overwrite it.`);
        db.prepare(`
          UPDATE skills
          SET description = ?, instructions = ?, always_apply = ?, content = ?, revision = revision + 1, updated_at = ?
          WHERE id = ?
        `).run(description, instructions, alwaysApply ? 1 : 0, content, now, existing.id);
        const updated = db.prepare("SELECT * FROM skills WHERE id = ?").get(existing.id);
        return { skill: skillRowToPayload(updated, { includeContent: true }), created: false };
      }
      if (existing && existing.archived_at) {
        db.prepare(`
          UPDATE skills
          SET description = ?, instructions = ?, always_apply = ?, content = ?, revision = revision + 1, archived_at = NULL, updated_at = ?
          WHERE id = ?
        `).run(description, instructions, alwaysApply ? 1 : 0, content, now, existing.id);
        const restored = db.prepare("SELECT * FROM skills WHERE id = ?").get(existing.id);
        return { skill: skillRowToPayload(restored, { includeContent: true }), created: true };
      }
      const id = createUlid();
      const fileId = createUlid();
      db.prepare(`
        INSERT INTO skills (id, name, description, instructions, always_apply, content, file_id, revision, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(id, name, description, instructions, alwaysApply ? 1 : 0, content, fileId, now, now);
      const created = db.prepare("SELECT * FROM skills WHERE id = ?").get(id);
      return { skill: skillRowToPayload(created, { includeContent: true }), created: true };
    },

    async deleteWorkspaceSkill(skillId, revision) {
      const row = db.prepare("SELECT * FROM skills WHERE (id = ? OR name = ?) AND archived_at IS NULL").get(skillId, skillId);
      if (!row) throw new Error("Workspace skill not found.");
      if (revision !== undefined && revision !== null && Number(revision) !== row.revision) {
        throw new Error(`Skill revision conflict: expected ${revision}, current is ${row.revision}.`);
      }
      const now = nowIso();
      db.prepare("UPDATE skills SET archived_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(now, now, row.id);
      const archived = db.prepare("SELECT * FROM skills WHERE id = ?").get(row.id);
      return { skill: skillRowToPayload(archived, { includeContent: false }) };
    },

    async listLearningProposals(status = "pending") {
      const rows = status === "all"
        ? db.prepare("SELECT * FROM learning_proposals ORDER BY created_at DESC LIMIT 100").all()
        : db.prepare("SELECT * FROM learning_proposals WHERE status = ? ORDER BY created_at DESC LIMIT 100").all(status);
      return {
        proposals: rows.map((row) => ({
          ...parseJson(row.payload_json, {}),
          id: row.id,
          status: row.status,
          kind: row.kind,
          skill_id: row.skill_id,
          skill_name: row.skill_name,
          provider_id: LOCAL_PROVIDER_ID,
          created_at: row.created_at,
          reviewed_at: row.reviewed_at,
        })),
      };
    },

    async createLearningProposal(attributes = {}) {
      const id = createUlid();
      const now = nowIso();
      const kind = String(attributes.kind || "skill_edit");
      const skillId = attributes.skill_id || attributes.skillId || null;
      const skillName = String(attributes.skill_name || attributes.skillName || attributes.name || "");
      const payload = { ...attributes, id, status: "pending", kind, skill_id: skillId, skill_name: skillName, provider_id: LOCAL_PROVIDER_ID, created_at: now };
      db.prepare(`
        INSERT INTO learning_proposals (id, status, kind, skill_id, skill_name, payload_json, created_at)
        VALUES (?, 'pending', ?, ?, ?, ?, ?)
      `).run(id, kind, skillId, skillName, JSON.stringify(payload), now);
      return { proposal: payload };
    },

    async reviewLearningProposal(proposalId, decision) {
      const row = db.prepare("SELECT * FROM learning_proposals WHERE id = ?").get(proposalId);
      if (!row) throw new Error("Learning proposal not found.");
      const cleanDecision = String(decision || "").toLowerCase();
      if (!["approved", "approve", "dismissed", "dismiss", "rejected", "reject"].includes(cleanDecision)) {
        throw new Error(`Unsupported proposal decision "${decision}".`);
      }
      const nextStatus = cleanDecision.startsWith("approve") ? "approved" : "dismissed";
      const payload = parseJson(row.payload_json, {});
      const now = nowIso();
      if (nextStatus === "approved") {
        const proposedContent = payload.proposed_content || payload.changes?.proposed_content;
        const skillRow = row.skill_id
          ? db.prepare("SELECT * FROM skills WHERE id = ?").get(row.skill_id)
          : (row.skill_name ? db.prepare("SELECT * FROM skills WHERE name = ?").get(row.skill_name) : null);
        if (skillRow && typeof proposedContent === "string" && proposedContent.trim()) {
          db.prepare("UPDATE skills SET content = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(proposedContent, now, skillRow.id);
        } else if (!skillRow && payload.name && payload.instructions) {
          await this.saveWorkspaceSkill({
            name: payload.name,
            description: payload.description || "",
            instructions: payload.instructions,
            always_apply: Boolean(payload.always_apply),
            replace: true,
          });
        }
      }
      db.prepare("UPDATE learning_proposals SET status = ?, reviewed_at = ? WHERE id = ?").run(nextStatus, now, row.id);
      return {
        proposal: {
          ...payload,
          id: row.id,
          status: nextStatus,
          provider_id: LOCAL_PROVIDER_ID,
          reviewed_at: now,
        },
      };
    },

    async getCanvasPlacement(canvasId) {
      const placement = db.prepare("SELECT * FROM canvas_placements WHERE canvas_id = ?").get(canvasId);
      if (!placement) return { placement: null };
      const projectDb = findProjectDatabase();
      const projectRow = db.prepare("SELECT * FROM records WHERE id = ? AND archived_at IS NULL").get(placement.project_record_id);
      const docRow = db.prepare("SELECT * FROM records WHERE id = ? AND archived_at IS NULL").get(placement.document_record_id);
      if (!projectRow || !docRow || !projectDb) return { placement: null };
      const docData = parseJson(docRow.data_json, {});
      const { urlProperty } = canvasDocumentFields(docRow.database_id);
      return {
        placement: normalizeWorkspaceCanvasPlacement({
          canvas_id: placement.canvas_id,
          project: projectRawFromRecord(projectRow, projectDb),
          document: {
            id: docRow.id,
            title: docRow.title,
            url: String(docData[urlProperty] || docData.url || ""),
            revision: docRow.revision,
          },
        }, LOCAL_PROVIDER_ID),
      };
    },

    async placeCanvasInProject(projectId, canvasId, { title = "", url = "" } = {}) {
      const projectDb = findProjectDatabase();
      const docDb = findDocumentDatabase();
      if (!projectDb || !docDb) throw new Error("Project or Document database is missing.");
      const canvasData = canvasDocumentData(docDb.id, canvasId, url);
      const projectRow = db.prepare("SELECT * FROM records WHERE database_id = ? AND archived_at IS NULL AND (id = ? OR LOWER(title) = LOWER(?))").get(projectDb.id, projectId, projectId);
      if (!projectRow) throw new Error(`Project "${projectId}" was not found.`);

      const now = nowIso();
      const existing = db.prepare("SELECT * FROM canvas_placements WHERE canvas_id = ?").get(canvasId);
      let docId = existing?.document_record_id || "";
      if (docId) {
        const docRow = db.prepare("SELECT * FROM records WHERE id = ?").get(docId);
        if (docRow) {
          const data = { ...parseJson(docRow.data_json, {}), ...canvasData };
          db.prepare("UPDATE records SET title = ?, data_json = ?, archived_at = NULL, revision = revision + 1, updated_at = ? WHERE id = ?").run(
            title || docRow.title,
            JSON.stringify(data),
            now,
            docId,
          );
        } else {
          docId = "";
        }
      }
      if (!docId) {
        const created = await this.createRecord(docDb.id, {
          title: title || `Canvas ${canvasId}`,
          data: canvasData,
        });
        docId = created.record.id;
      }

      const relType = db.prepare("SELECT * FROM relation_types WHERE source_database_id = ? AND target_database_id = ? LIMIT 1").get(projectDb.id, docDb.id);
      if (relType) {
        db.prepare("DELETE FROM record_relations WHERE relation_type_id = ? AND target_record_id = ?").run(relType.id, docId);
        db.prepare(`
          INSERT OR IGNORE INTO record_relations (id, relation_type_id, source_record_id, target_record_id, metadata_json, created_at)
          VALUES (?, ?, ?, ?, '{}', ?)
        `).run(createUlid(), relType.id, projectRow.id, docId, now);
      }

      db.prepare(`
        INSERT OR REPLACE INTO canvas_placements (canvas_id, project_record_id, document_record_id, created_at, updated_at)
        VALUES (?, ?, ?, COALESCE((SELECT created_at FROM canvas_placements WHERE canvas_id = ?), ?), ?)
      `).run(canvasId, projectRow.id, docId, canvasId, now, now);

      return this.getCanvasPlacement(canvasId);
    },

    async archiveCanvasDocuments(canvasId) {
      const existing = db.prepare("SELECT * FROM canvas_placements WHERE canvas_id = ?").get(canvasId);
      const archived = [];
      const now = nowIso();
      if (existing) {
        db.prepare("UPDATE records SET archived_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(now, now, existing.document_record_id);
        archived.push(existing.document_record_id);
        db.prepare("DELETE FROM canvas_placements WHERE canvas_id = ?").run(canvasId);
      }
      return { archived };
    },

    async projectData({ action, project, database, row, routine, body = {} } = {}) {
      const now = nowIso();
      if (action === "list") {
        const rows = db.prepare("SELECT * FROM databases WHERE scope_record_id = ? AND archived_at IS NULL ORDER BY created_at ASC").all(project);
        return { databases: rows.map(databaseDetailRaw) };
      }
      if (action === "create") {
        return this.createDatabase({ ...body, scope_record_id: project });
      }
      if (action === "schema") {
        return this.getDatabase(database, { scopeRecordId: project });
      }
      if (action === "archive") {
        const target = findDatabaseRow(database, project);
        if (!target) throw new Error("Database not found.");
        db.prepare("UPDATE databases SET archived_at = ?, updated_at = ? WHERE id = ?").run(now, now, target.id);
        return { ok: true };
      }
      if (action === "restore") {
        const target = findDatabaseRow(database, project);
        if (!target) throw new Error("Database not found.");
        db.prepare("UPDATE databases SET archived_at = NULL, updated_at = ? WHERE id = ?").run(now, target.id);
        return { ok: true };
      }
      if (action === "query") {
        return this.listRecords(database, body.search || "", {
          scopeRecordId: project,
          filters: body.filters || [],
          includeArchived: Boolean(body.include_archived),
          limit: body.limit,
        });
      }
      if (action === "insert") {
        return this.createRecord(database, { title: body.title, data: body.data || {}, scopeRecordId: project });
      }
      if (action === "show") {
        return this.getRecord(database, row, { scopeRecordId: project });
      }
      if (action === "patch") {
        return this.updateRecord(database, row, { title: body.title, data: body.data, revision: body.revision, patch: true, scopeRecordId: project });
      }
      if (action === "archive_row") {
        return this.deleteRecord(database, row, body.revision, { scopeRecordId: project });
      }
      if (action === "restore_row") {
        return this.restoreRecord(database, row, body.revision, { scopeRecordId: project });
      }
      if (action === "profile") {
        const prof = db.prepare("SELECT * FROM routine_data_profiles WHERE routine_id = ?").get(routine);
        if (!prof) return { routine_id: routine, bindings: [], settings: {}, setting_definitions: [], checkpoint: {}, suspended: false };
        return {
          routine_id: prof.routine_id,
          scope_record_id: prof.scope_record_id,
          bindings: parseJson(prof.bindings_json, []),
          settings: parseJson(prof.settings_json, {}),
          setting_definitions: parseJson(prof.setting_definitions_json, []),
          checkpoint: parseJson(prof.checkpoint_json, {}),
          suspended: Boolean(prof.suspended),
        };
      }
      if (action === "configure") {
        db.prepare(`
          INSERT OR REPLACE INTO routine_data_profiles (routine_id, scope_record_id, bindings_json, settings_json, setting_definitions_json, checkpoint_json, suspended, updated_at)
          VALUES (?, ?, ?, ?, ?, COALESCE((SELECT checkpoint_json FROM routine_data_profiles WHERE routine_id = ?), '{}'), 0, ?)
        `).run(
          routine,
          body.scope_record_id || project || null,
          JSON.stringify(body.bindings || []),
          JSON.stringify(body.settings || {}),
          JSON.stringify(body.setting_definitions || []),
          routine,
          now,
        );
        return this.projectData({ action: "profile", routine });
      }
      if (action === "remove") {
        db.prepare("DELETE FROM routine_data_profiles WHERE routine_id = ?").run(routine);
        return { ok: true };
      }
      if (action === "checkpoint") {
        const prof = db.prepare("SELECT checkpoint_json FROM routine_data_profiles WHERE routine_id = ?").get(routine);
        return parseJson(prof?.checkpoint_json, {});
      }
      if (action === "save") {
        db.prepare(`
          INSERT INTO routine_data_profiles (routine_id, scope_record_id, checkpoint_json, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(routine_id) DO UPDATE SET checkpoint_json = excluded.checkpoint_json, updated_at = excluded.updated_at
        `).run(routine, project || null, JSON.stringify(body || {}), now);
        return { ok: true };
      }
      if (action === "suspend") {
        db.prepare("UPDATE routine_data_profiles SET suspended = 1, updated_at = ? WHERE routine_id = ?").run(now, routine);
        return { ok: true };
      }
      if (action === "reset") {
        db.prepare("UPDATE routine_data_profiles SET checkpoint_json = '{}', suspended = 0, updated_at = ? WHERE routine_id = ?").run(now, routine);
        return { ok: true };
      }
      if (action === "start" || action === "renew") {
        const prof = await this.projectData({ action: "profile", routine });
        return {
          token: `local:${routine}:${createUlid()}`,
          bindings: prof.bindings,
          settings: prof.settings,
          setting_definitions: prof.setting_definitions,
        };
      }
      if (action === "finish") {
        return { ok: true };
      }
      throw new Error(`Unknown data operation "${action}".`);
    },

    statusCounts() {
      const count = (sql) => db.prepare(sql).get().count;
      return {
        status: "ok",
        application: "Outpost",
        environment: "local",
        database: "sqlite",
        databases: count("SELECT COUNT(*) AS count FROM databases WHERE archived_at IS NULL"),
        properties: count("SELECT COUNT(*) AS count FROM properties"),
        active_records: count("SELECT COUNT(*) AS count FROM records WHERE archived_at IS NULL"),
        archived_records: count("SELECT COUNT(*) AS count FROM records WHERE archived_at IS NOT NULL"),
        relation_types: count("SELECT COUNT(*) AS count FROM relation_types"),
        record_relations: count("SELECT COUNT(*) AS count FROM record_relations"),
        saved_views: count("SELECT COUNT(*) AS count FROM saved_views"),
        record_layouts: count("SELECT COUNT(*) AS count FROM layouts"),
        capability_bindings: count("SELECT COUNT(*) AS count FROM capabilities"),
        actions: count("SELECT COUNT(*) AS count FROM actions"),
        memory_entries: count("SELECT COUNT(*) AS count FROM memory_entries WHERE archived_at IS NULL"),
        skills: count("SELECT COUNT(*) AS count FROM skills WHERE archived_at IS NULL"),
      };
    },

    describeWorkspaceForMcp({ scopeRecordId = null } = {}) {
      const rows = scopeRecordId
        ? db.prepare("SELECT * FROM databases WHERE scope_record_id = ? AND archived_at IS NULL ORDER BY created_at ASC").all(scopeRecordId)
        : db.prepare("SELECT * FROM databases WHERE scope_record_id IS NULL AND archived_at IS NULL ORDER BY created_at ASC").all();
      const allActions = db.prepare(`
        SELECT a.*, d.slug AS object_type FROM actions a
        JOIN databases d ON d.id = a.database_id
        WHERE d.archived_at IS NULL
      `).all().map((a) => ({
        id: a.id,
        object_type: a.object_type,
        name: a.name,
        slug: a.slug,
        kind: a.kind,
        config: parseJson(a.config_json, {}),
      }));
      return {
        workspace: {
          id: metaValue("workspace_id", "local"),
          name: currentAppName(metaValue("workspace_name", APP_NAME)),
        },
        primitives: ["object_type", "property", "record", "relation", "view", "record_layout", "action", "event", "capability"],
        object_types: rows.map((row) => {
          const detail = databaseDetailRaw(row);
          return {
            id: detail.id,
            slug: detail.slug,
            name: detail.name,
            plural_name: detail.plural_name,
            description: detail.description,
            records_count: detail.records_count,
            properties: detail.properties,
            capabilities: detail.capabilities,
            record_layout: detail.layout,
            views: detail.views,
            relations: detail.relations.map((r) => ({
              id: r.id,
              slug: r.slug,
              name: r.name,
              inverse_name: r.inverse_name,
              cardinality: r.cardinality,
              target_object_type: r.target_database?.slug || "",
            })),
            incoming_relations: detail.incoming_relations.map((r) => ({
              id: r.id,
              slug: r.slug,
              name: r.name,
              inverse_name: r.inverse_name,
              cardinality: r.cardinality,
              source_object_type: r.source_database?.slug || "",
            })),
          };
        }),
        actions: allActions,
      };
    },

    async runAction({ operation, action, recordId, expectedRevision, output, status } = {}) {
      const recordRow = db.prepare("SELECT * FROM records WHERE id = ?").get(recordId);
      if (!recordRow) throw new Error("Record not found.");
      const actionRow = db.prepare("SELECT * FROM actions WHERE database_id = ? AND (id = ? OR slug = ?)").get(recordRow.database_id, action, action);
      if (!actionRow) throw new Error(`Action "${action}" not found for that record.`);
      const config = parseJson(actionRow.config_json, {});
      if (operation === "prepare") {
        return {
          action: { id: actionRow.id, slug: actionRow.slug, name: actionRow.name, kind: actionRow.kind, config },
          record: recordToPlain(recordRow),
        };
      }
      if (operation === "complete") {
        const data = parseJson(recordRow.data_json, {});
        if (config.output_key && output !== undefined) data[config.output_key] = output;
        if (config.status_key && status !== undefined) data[config.status_key] = status;
        const dbRow = db.prepare("SELECT * FROM databases WHERE id = ?").get(recordRow.database_id);
        return this.updateRecord(dbRow.id, recordRow.id, {
          title: recordRow.title,
          data,
          revision: expectedRevision,
          actor: "Outpost",
        });
      }
      throw new Error(`Unknown action operation "${operation}".`);
    },

    async memoryTool({ action = "read", name = "", record_id = null, description, type, content, old_text, new_text, edits, pinned, expires_on } = {}) {
      const scope = record_id ? String(record_id).trim() : null;
      const cleanAction = String(action || "read").toLowerCase();
      const findEntry = (targetName) => (scope
        ? db.prepare("SELECT * FROM memory_entries WHERE record_id = ? AND name = ? AND archived_at IS NULL").get(scope, targetName)
        : db.prepare("SELECT * FROM memory_entries WHERE record_id IS NULL AND name = ? AND archived_at IS NULL").get(targetName));

      if (cleanAction === "read") {
        if (name) {
          const entry = findEntry(String(name).trim());
          if (!entry) throw new Error(`Memory entry "${name}" not found.`);
          return {
            entry: normalizeMemoryEntry({ ...entry, pinned: Boolean(entry.pinned), content_sha256: sha256(entry.content) }),
          };
        }
        return { memory: listScopeMemory(scope) };
      }

      if (cleanAction === "create") {
        return this.saveWorkspaceMemory({
          recordId: scope,
          name: name || description,
          description: description || "",
          type: type || "project",
          content: content || "",
          pinned: Boolean(pinned),
          expiresOn: expires_on ?? null,
        });
      }

      const targetName = String(name || "").trim();
      const entry = findEntry(targetName);
      if (!entry) throw new Error(`Memory entry "${targetName}" not found.`);

      if (cleanAction === "archive") {
        return this.saveWorkspaceMemory({ id: entry.id, archive: true });
      }

      if (cleanAction === "edit") {
        const list = Array.isArray(edits)
          ? edits
          : (typeof old_text === "string" ? [{ old_text, new_text: new_text ?? "" }] : []);
        let nextContent = entry.content;
        for (const item of list) {
          const target = String(item.old_text || "");
          if (!target || !nextContent.includes(target)) {
            throw new Error(`Could not find exact old_text in memory entry "${entry.name}".`);
          }
          nextContent = nextContent.replace(target, String(item.new_text ?? ""));
        }
        return this.saveWorkspaceMemory({
          id: entry.id,
          content: nextContent,
          ...(description !== undefined ? { description } : {}),
          ...(type !== undefined ? { type } : {}),
          ...(pinned !== undefined ? { pinned } : {}),
          ...(expires_on !== undefined ? { expiresOn: expires_on } : {}),
        });
      }

      if (cleanAction === "update") {
        return this.saveWorkspaceMemory({
          id: entry.id,
          ...(content !== undefined ? { content } : {}),
          ...(description !== undefined ? { description } : {}),
          ...(type !== undefined ? { type } : {}),
          ...(pinned !== undefined ? { pinned } : {}),
          ...(expires_on !== undefined ? { expiresOn: expires_on } : {}),
        });
      }

      throw new Error(`Unknown memory action "${action}".`);
    },
  };

  return provider;
}
