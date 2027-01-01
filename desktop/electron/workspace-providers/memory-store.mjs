import { createHash } from "node:crypto";
import { clipText, createMemoryIndex, fitThreadBlocks, newThreadBlocks, renderMemoryText, threadBlocks } from "../learning/memory-text.mjs";

/** The most a scope's always-loaded entries should add to every run before a save warns about it. */
const DEFAULT_MEMORY_MAX_LENGTH = 25000;
const MAX_VERSIONS = 30;
const SEARCH_LIMIT = 10;
/** Shared rare words, 0 to 1. Pairs above this are nearly always about the same thing. */
const SAME_TOPIC = 0.3;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const THREAD_IDLE = 10 * MINUTE;
const THREAD_FULL_LENGTH = 12_000;
const THREAD_KEPT = 30 * DAY;
const THREADS_PER_CHECK = 5;
const RELATED_IN_FULL = 8;
const RELATED_LISTED = 40;
const RELATED_CONTENT_LENGTH = 1_500;
const GROUP_SIZE = 8;
const GROUP_LENGTH = 24_000;
const GROUPS_PER_CHECK = 2;
const GROUPS_PER_DAY = 40;
const SCAN_PER_CHECK = 60;
/** A merge that keeps less than this share of its longest entry has lost facts, so it is refused. */
const MERGE_KEEPS = 0.4;
const FLAG_KEPT = 14 * DAY;
const FLAGS_SHOWN = 3;
const GROUPS_TODAY_KEY = "memory_groups_today";

export const MEMORY_SCHEMA = `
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

  -- Until 0.23.0 every run stored its whole excerpt here. memory_threads replaced it.
  CREATE TABLE IF NOT EXISTS memory_activity (
    id TEXT PRIMARY KEY,
    record_id TEXT DEFAULT NULL,
    thread_id TEXT NOT NULL,
    excerpt TEXT NOT NULL,
    extracted_at TEXT DEFAULT NULL,
    consolidated_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS memory_threads (
    record_id TEXT NOT NULL DEFAULT '',
    thread_id TEXT NOT NULL,
    excerpt TEXT NOT NULL,
    pending TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (record_id, thread_id)
  );

  CREATE TABLE IF NOT EXISTS memory_history (
    entry_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    description TEXT NOT NULL,
    type TEXT NOT NULL,
    content TEXT NOT NULL,
    pinned INTEGER NOT NULL,
    expires_on TEXT DEFAULT NULL,
    archived_at TEXT DEFAULT NULL,
    saved_at TEXT NOT NULL,
    replaced_at TEXT NOT NULL,
    replaced_by TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (entry_id, revision)
  );

  CREATE TABLE IF NOT EXISTS memory_flags (
    id TEXT PRIMARY KEY,
    record_id TEXT DEFAULT NULL,
    entry_name TEXT DEFAULT NULL,
    note TEXT NOT NULL,
    resolved_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL
  );
`;

function sha256(value) {
  return createHash("sha256").update(String(value ?? "")).digest("hex");
}

const text = (value) => String(value ?? "").trim();

export function normalizeMemoryEntry(entry) {
  const archivedAt = entry?.archived_at || entry?.archivedAt || null;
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
    ...(archivedAt ? { archivedAt } : {}),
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

/** Replaces one exact passage. Text that appears twice is refused, because the wrong one could change. */
function replaceOnce(content, edit = {}) {
  const oldText = String(edit.old_text ?? "");
  const at = oldText ? content.indexOf(oldText) : -1;
  if (at < 0) return { error: "Could not find exact old_text" };
  if (content.indexOf(oldText, at + 1) >= 0) return { error: "old_text matches more than one place" };
  return { content: content.slice(0, at) + String(edit.new_text ?? "") + content.slice(at + oldText.length) };
}

/**
 * Outpost's memory: entries for the workspace and for each row that keeps its own. Every change goes
 * through `change`, which keeps the version it replaced, so nothing a pass or an agent does is lost.
 */
export function createMemoryStore(db, { newId, slugify, today, now = () => new Date().toISOString() }) {
  const columns = new Set(db.prepare("PRAGMA table_info(memory_entries)").all().map((column) => column.name));
  if (!columns.has("reviewed_at")) db.exec("ALTER TABLE memory_entries ADD COLUMN reviewed_at TEXT DEFAULT NULL");
  if (!columns.has("merged_into")) db.exec("ALTER TABLE memory_entries ADD COLUMN merged_into TEXT DEFAULT NULL");

  function transaction(work) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const before = (duration) => new Date(Date.parse(now()) - duration).toISOString();
  const entryById = (id) => db.prepare("SELECT * FROM memory_entries WHERE id = ?").get(String(id || ""));
  const entryByName = (scope, name) => db.prepare("SELECT * FROM memory_entries WHERE record_id IS ? AND name = ? AND archived_at IS NULL").get(scope, text(name));
  const activeEntries = (scope) => db.prepare("SELECT * FROM memory_entries WHERE record_id IS ? AND archived_at IS NULL ORDER BY pinned DESC, updated_at DESC").all(scope);

  function scopeRecord(recordId) {
    return db.prepare("SELECT r.id AS record_id, r.title, d.name AS database FROM records r JOIN databases d ON d.id = r.database_id WHERE r.id = ?").get(recordId);
  }

  function change(row, changes, { by, reason = "", at = now() }) {
    const next = { ...row, ...changes };
    if (["name", "description", "type", "content", "pinned", "expires_on", "archived_at", "merged_into"].every((key) => next[key] === row[key])) return row;
    db.prepare(`
      INSERT OR REPLACE INTO memory_history (entry_id, revision, description, type, content, pinned, expires_on, archived_at, saved_at, replaced_at, replaced_by, reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(row.id, row.revision, row.description, row.type, row.content, row.pinned, row.expires_on, row.archived_at, row.updated_at, at, by, clipText(reason, 300));
    db.prepare("DELETE FROM memory_history WHERE entry_id = ? AND revision <= ?").run(row.id, row.revision - MAX_VERSIONS);
    db.prepare(`
      UPDATE memory_entries
      SET name = ?, description = ?, type = ?, content = ?, pinned = ?, expires_on = ?, archived_at = ?, merged_into = ?, revision = revision + 1, updated_at = ?
      WHERE id = ?
    `).run(next.name, next.description, next.type, next.content, next.pinned, next.expires_on, next.archived_at, next.merged_into, at, row.id);
    return entryById(row.id);
  }

  function freeName(scope, wanted) {
    const base = slugify(wanted || "note", "note");
    let name = base;
    for (let suffix = 2; entryByName(scope, name); suffix += 1) name = `${base}-${suffix}`;
    return name;
  }

  function insert(scope, { name, description, type, content, pinned = false, expiresOn = null }) {
    const id = newId();
    const at = now();
    db.prepare(`
      INSERT INTO memory_entries (id, record_id, name, description, type, content, pinned, expires_on, revision, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(id, scope, freeName(scope, name || description), text(description), String(type || "project"), String(content ?? ""), pinned ? 1 : 0, expiresOn || null, at, at);
    return entryById(id);
  }

  /** Adds newer facts below what an entry already says. Consolidation tidies the wording later. */
  function append(row, note, by, { changes = {}, day = today(), at = now() } = {}) {
    const addition = text(note);
    if (!addition || row.content.includes(addition)) return null;
    return change(row, { ...changes, content: `${row.content.trimEnd()}\n\nUpdate ${day}: ${addition}` }, { by, reason: "Added newer facts", at });
  }

  function versions(entryId) {
    return db.prepare("SELECT * FROM memory_history WHERE entry_id = ? ORDER BY revision DESC").all(entryId).map((row) => ({
      revision: row.revision,
      description: row.description,
      type: row.type,
      content: row.content,
      savedAt: row.saved_at,
      replacedAt: row.replaced_at,
      replacedBy: row.replaced_by,
      reason: row.reason,
      ...(row.archived_at ? { archived: true } : {}),
    }));
  }

  /** Puts back an earlier version, or an archived entry as it was. The version it replaces is kept too. */
  function restore(row, revision, by) {
    if (revision === undefined || revision === null) {
      if (!row.archived_at) throw new Error(`Say which revision of "${row.name}" to restore. See them with action=history.`);
      return change(row, { archived_at: null, merged_into: null, name: freeName(row.record_id, row.name) }, { by, reason: "Restored" });
    }
    const version = db.prepare("SELECT * FROM memory_history WHERE entry_id = ? AND revision = ?").get(row.id, Number(revision));
    if (!version) throw new Error(`"${row.name}" has no earlier revision ${revision}.`);
    return change(row, {
      description: version.description,
      type: version.type,
      content: version.content,
      pinned: version.pinned,
      expires_on: version.expires_on,
      archived_at: null,
      merged_into: null,
      name: row.archived_at ? freeName(row.record_id, row.name) : row.name,
    }, { by, reason: `Restored revision ${version.revision}` });
  }

  function resolveFlags(row) {
    db.prepare("UPDATE memory_flags SET resolved_at = ? WHERE resolved_at IS NULL AND record_id IS ? AND (entry_name = ? OR (entry_name IS NULL AND ?))").run(now(), row.record_id, row.name, row.pinned);
  }

  function pinnedWarning(row) {
    if (!row.pinned) return "";
    const total = activeEntries(row.record_id).filter((entry) => entry.pinned).reduce((sum, entry) => sum + entry.content.length, 0);
    return total > DEFAULT_MEMORY_MAX_LENGTH ? `Saved in full. The entries that load in every thread now hold ${total.toLocaleString("en-US")} characters. Shorten or unpin some.` : "";
  }

  function saved(row) {
    return { entry: normalizeMemoryEntry(row), warning: row.archived_at ? "" : pinnedWarning(row) };
  }

  function save(attributes = {}, by = "user") {
    if (!attributes.id) {
      return transaction(() => {
        const row = insert(attributes.recordId || attributes.record_id || null, { ...attributes, expiresOn: attributes.expiresOn ?? attributes.expires_on });
        if (row.pinned) resolveFlags(row);
        return saved(row);
      });
    }
    return transaction(() => {
      const row = entryById(attributes.id);
      if (!row) throw new Error("Memory entry not found.");
      if (attributes.contentSha256 && sha256(row.content) !== attributes.contentSha256) throw new Error("That memory entry changed since you opened it. Reload and try again.");
      resolveFlags(row);
      if (attributes.archive) return saved(row.archived_at ? row : change(row, { archived_at: now() }, { by, reason: attributes.reason }));
      if (attributes.restore || attributes.restoreRevision !== undefined) return saved(restore(row, attributes.restoreRevision, by));
      const expiresOn = attributes.expiresOn !== undefined ? attributes.expiresOn : attributes.expires_on;
      return saved(change(row, {
        ...(attributes.content !== undefined ? { content: String(attributes.content) } : {}),
        ...(attributes.description !== undefined ? { description: text(attributes.description) } : {}),
        ...(attributes.type !== undefined ? { type: String(attributes.type) } : {}),
        ...(attributes.pinned !== undefined ? { pinned: attributes.pinned ? 1 : 0 } : {}),
        ...(expiresOn !== undefined ? { expires_on: expiresOn || null } : {}),
      }, { by, reason: attributes.reason }));
    });
  }

  function scopeText(scope, options = {}) {
    return renderMemoryText(activeEntries(scope), { today: today(), recordId: scope || "", ...options });
  }

  /** What a pass thinks is wrong with a rule only the user or an agent working with them may change. */
  function upkeepNote(scope) {
    const flags = db.prepare(`
      SELECT f.entry_name, f.note FROM memory_flags f
      LEFT JOIN memory_entries e ON e.name = f.entry_name AND e.record_id IS f.record_id AND e.archived_at IS NULL
      WHERE f.record_id IS ? AND f.resolved_at IS NULL AND f.created_at > ? AND (f.entry_name IS NULL OR e.pinned = 1)
      ORDER BY f.created_at DESC
    `).all(scope, before(FLAG_KEPT));
    const latest = [...new Map(flags.reverse().map((flag) => [flag.entry_name || flag.note, flag])).values()].reverse().slice(0, FLAGS_SHOWN);
    if (!latest.length) return "";
    const notes = latest.map((flag) => (flag.entry_name ? `${flag.entry_name}: ${flag.note}` : flag.note));
    return `Memory upkeep: recent threads suggest these Always follow entries need a change. If a note is right, save it with outpost-memory, which clears the note. If it is wrong, ignore it. ${notes.join(" ")}`;
  }

  function scopeMemory(scope, { query = "", upkeep = false } = {}) {
    const rows = activeEntries(scope);
    return {
      memory: renderMemoryText(rows, { query, today: today(), recordId: scope || "" }),
      revision: rows.reduce((highest, row) => Math.max(highest, row.revision), 0),
      updated_at: rows.reduce((latest, row) => (row.updated_at > latest ? row.updated_at : latest), "") || null,
      max_length: DEFAULT_MEMORY_MAX_LENGTH,
      entries: rows.map(({ content, ...row }) => ({ ...row, length: content.length })),
      upkeep: upkeep ? upkeepNote(scope) : "",
    };
  }

  function get({ recordIds = [], entryId = "", upkeep = false, query = "" } = {}) {
    if (entryId) {
      const row = entryById(entryId);
      if (!row) throw new Error("Memory entry not found.");
      return { entry: normalizeMemoryEntry(row), versions: versions(row.id) };
    }
    const bound = [...new Set((Array.isArray(recordIds) ? recordIds : []).map(text).filter(Boolean))].slice(0, 10);
    const others = db.prepare("SELECT DISTINCT record_id FROM memory_entries WHERE record_id IS NOT NULL AND archived_at IS NULL").all()
      .map((row) => row.record_id).filter((id) => !bound.includes(id));
    return {
      memory: normalizeWorkspaceMemory(scopeMemory(null, { query, upkeep })),
      recordMemories: bound.map(scopeRecord).filter(Boolean).map((record) => normalizeRecordMemory({ ...record, ...scopeMemory(record.record_id, { query, upkeep }) })),
      recordMemoryIndex: others.map(scopeRecord).filter(Boolean).map(normalizeRecordMemory),
    };
  }

  function search(query, { recordId = "", limit = SEARCH_LIMIT } = {}) {
    const rows = recordId ? activeEntries(recordId) : db.prepare("SELECT * FROM memory_entries WHERE archived_at IS NULL").all();
    return createMemoryIndex(rows).search(query, Math.min(Math.max(Number(limit) || SEARCH_LIMIT, 1), 50)).map(({ entry }) => {
      const record = entry.record_id ? scopeRecord(entry.record_id) : null;
      return {
        name: entry.name,
        description: entry.description,
        type: entry.type,
        updated_at: entry.updated_at,
        ...(entry.record_id ? { record_id: entry.record_id, belongs_to: record?.title || "" } : {}),
        ...(entry.expires_on && entry.expires_on < today() ? { expired_on: entry.expires_on } : {}),
      };
    });
  }

  /** Entries that look like the same topic, for the agent that just created one. */
  function overlapNote(row) {
    const near = createMemoryIndex(activeEntries(row.record_id)).similar(row.id, SAME_TOPIC).slice(0, 3).map((item) => item.entry.name);
    return near.length ? `Memory already covers something close to this: ${near.join(", ")}. If it is the same topic, add the new facts there with action=edit and archive this one.` : "";
  }

  /** The outpost-memory tool. An agent's changes are saved under its name in the history. */
  function tool({ action = "read", name = "", query = "", record_id = null, revision, limit, description, type, content, old_text, new_text, edits, pinned, expires_on } = {}) {
    const scope = text(record_id) || null;
    const wanted = text(action).toLowerCase() || "read";
    const target = text(name);

    if (wanted === "search") {
      if (!text(query)) throw new Error("Say what to search for in query.");
      return { results: search(query, { recordId: scope || "", limit }) };
    }
    if (wanted === "read" && !target) {
      return { memory: scopeText(scope), entries: activeEntries(scope).length };
    }
    if (wanted === "create") {
      if (!text(content)) throw new Error("Add the facts to remember in content.");
      const result = save({ recordId: scope, name: target || description, description, type, content, pinned, expiresOn: expires_on }, "agent");
      return { ...result, warning: [result.warning, overlapNote(entryById(result.entry.id))].filter(Boolean).join(" ") };
    }

    let entry = entryByName(scope, target);
    const archived = entry ? null : db.prepare("SELECT * FROM memory_entries WHERE record_id IS ? AND name = ? ORDER BY archived_at DESC LIMIT 1").get(scope, target);
    if (wanted === "history" || wanted === "restore") {
      const row = entry || archived;
      if (!row) throw new Error(`Memory entry "${target}" not found.`);
      if (wanted === "restore") return save({ id: row.id, restore: true, ...(revision !== undefined ? { restoreRevision: revision } : {}) }, "agent");
      return { entry: normalizeMemoryEntry(row), versions: versions(row.id) };
    }
    let note = "";
    if (!entry && archived?.merged_into) {
      let kept = entryById(archived.merged_into);
      for (let hops = 0; kept?.archived_at && kept.merged_into && hops < 20; hops += 1) kept = entryById(kept.merged_into);
      if (kept && !kept.archived_at) {
        entry = kept;
        note = `"${target}" was merged into "${kept.name}".`;
      }
    }
    if (!entry) throw new Error(`Memory entry "${target}" not found.${archived ? " It was archived. Bring it back with action=restore." : ""} Find entries with action=search query=<words>.`);
    if (wanted === "read") return { entry: normalizeMemoryEntry(entry), ...(note ? { note } : {}) };
    if (note) throw new Error(`${note} Change that entry instead.`);
    if (wanted === "archive") return save({ id: entry.id, archive: true }, "agent");
    if (wanted !== "edit" && wanted !== "update") throw new Error(`Unknown memory action "${action}".`);

    let nextContent = wanted === "update" ? content : undefined;
    if (wanted === "edit") {
      nextContent = entry.content;
      for (const edit of Array.isArray(edits) ? edits : (typeof old_text === "string" ? [{ old_text, new_text }] : [])) {
        const result = replaceOnce(nextContent, edit);
        if (result.error) throw new Error(`${result.error} in memory entry "${entry.name}".`);
        nextContent = result.content;
      }
    }
    return save({ id: entry.id, content: nextContent, description, type, pinned, expires_on }, "agent");
  }

  /** Keeps only the words of a thread no pass has read, once per scope it belongs to. */
  function recordThread({ recordIds = [], threadId = "", excerpt = "" } = {}) {
    const thread = text(threadId);
    const next = threadBlocks(excerpt);
    if (!thread || !next.length) return { extract: [], consolidate: [] };
    transaction(() => {
      for (const scope of ["", ...new Set((Array.isArray(recordIds) ? recordIds : []).map(text).filter(Boolean))]) {
        const known = db.prepare("SELECT * FROM memory_threads WHERE record_id = ? AND thread_id = ?").get(scope, thread);
        const pending = fitThreadBlocks([...threadBlocks(known?.pending), ...newThreadBlocks(threadBlocks(known?.excerpt), next)]);
        db.prepare("INSERT OR REPLACE INTO memory_threads (record_id, thread_id, excerpt, pending, updated_at) VALUES (?, ?, ?, ?, ?)")
          .run(scope, thread, next.join("\n\n"), pending.join("\n\n"), now());
      }
      db.prepare("DELETE FROM memory_threads WHERE pending = '' AND updated_at < ?").run(before(THREAD_KEPT));
    });
    return due();
  }

  /** The entries an extraction needs to see: the closest in full, more by description. */
  function relatedEntries(scope, pending) {
    const said = threadBlocks(pending).filter((block) => block.startsWith("User: ")).join("\n");
    return createMemoryIndex(activeEntries(scope)).search(said || pending, RELATED_LISTED).map(({ entry }, index) => ({
      name: entry.name,
      description: entry.description,
      type: entry.type,
      pinned: Boolean(entry.pinned),
      ...(index < RELATED_IN_FULL ? { content: clipText(entry.content, RELATED_CONTENT_LENGTH) } : {}),
    }));
  }

  function dueThreads() {
    const rows = db.prepare("SELECT * FROM memory_threads WHERE pending <> '' AND (updated_at < ? OR length(pending) >= ?) ORDER BY updated_at LIMIT ?").all(before(THREAD_IDLE), THREAD_FULL_LENGTH, THREADS_PER_CHECK);
    return rows.map((row) => {
      const scope = row.record_id || null;
      return {
        record_id: scope,
        title: scope ? scopeRecord(scope)?.title || scope : "Workspace",
        pass_thread_id: row.thread_id,
        today: today(),
        excerpt: row.pending,
        entries: relatedEntries(scope, row.pending),
      };
    });
  }

  function groupsToday() {
    const [day, count] = String(db.prepare("SELECT value FROM meta WHERE key = ?").get(GROUPS_TODAY_KEY)?.value || "").split(" ");
    return day === today() ? Number(count) || 0 : 0;
  }

  const markReviewed = (id) => db.prepare("UPDATE memory_entries SET reviewed_at = ? WHERE id = ?").run(now(), id);

  /**
   * New and changed entries that overlap others, a few at a time. An entry with nothing close to it is
   * marked done here, so only real overlaps cost a model call.
   */
  function dueGroups() {
    const room = Math.min(GROUPS_PER_CHECK, GROUPS_PER_DAY - groupsToday());
    const groups = [];
    if (room <= 0) return groups;
    const unreviewed = (row) => !row.reviewed_at || row.reviewed_at < row.updated_at;
    const scopes = db.prepare("SELECT DISTINCT record_id FROM memory_entries WHERE archived_at IS NULL AND pinned = 0 AND (reviewed_at IS NULL OR reviewed_at < updated_at)").all();
    let scanned = 0;
    for (const { record_id: scope } of scopes) {
      const rows = activeEntries(scope).filter((row) => !row.pinned);
      const index = createMemoryIndex(rows);
      const taken = new Set();
      for (const row of rows) {
        if (!unreviewed(row) || taken.has(row.id)) continue;
        if (groups.length >= room || scanned >= SCAN_PER_CHECK) return groups;
        scanned += 1;
        const group = [row];
        let length = row.content.length;
        for (const { entry } of index.similar(row.id, SAME_TOPIC)) {
          if (group.length >= GROUP_SIZE) break;
          if (taken.has(entry.id) || length + entry.content.length > GROUP_LENGTH) continue;
          group.push(entry);
          length += entry.content.length;
        }
        if (group.length < 2) {
          markReviewed(row.id);
          continue;
        }
        group.forEach((entry) => taken.add(entry.id));
        groups.push({
          record_id: scope,
          title: scope ? scopeRecord(scope)?.title || scope : "Workspace",
          today: today(),
          entries: group.map((entry) => ({ name: entry.name, description: entry.description, type: entry.type, expires_on: entry.expires_on, updated_at: entry.updated_at, content: entry.content })),
          revisions: Object.fromEntries(group.map((entry) => [entry.id, entry.revision])),
        });
      }
    }
    return groups;
  }

  function due() {
    return { extract: dueThreads(), consolidate: dueGroups() };
  }

  function applyExtraction(scope, operation) {
    if (!text(operation.content)) return false;
    const named = entryByName(scope, slugify(operation.name || operation.description || "", "note"));
    // Reusing a name means the same topic, so the facts go there instead of into "name-2".
    if (operation.op === "append" || named) {
      return Boolean(named && !named.pinned && append(named, operation.content, "extraction", { changes: text(operation.description) ? { description: text(operation.description) } : {} }));
    }
    if (operation.op !== "create") return false;
    insert(scope, { name: operation.name, description: operation.description, type: operation.type, content: text(operation.content), expiresOn: operation.expires_on });
    return true;
  }

  function applyMerge(find, operation) {
    const kept = find(operation.keep);
    const others = [...new Set((Array.isArray(operation.from) ? operation.from : []).map(text))].filter((name) => name !== kept?.name).map(find);
    const content = text(operation.content);
    if (!kept || !others.length || others.some((row) => !row)) return false;
    const sources = [kept, ...others];
    if (content.length < Math.max(...sources.map((row) => row.content.length)) * MERGE_KEEPS) return false;
    const expiry = sources.every((row) => row.expires_on) ? sources.map((row) => row.expires_on).sort().at(-1) : null;
    change(kept, { content, description: text(operation.description) || kept.description, expires_on: expiry }, { by: "consolidation", reason: `Merged with ${others.map((row) => row.name).join(", ")}` });
    for (const row of others) change(row, { archived_at: now(), merged_into: kept.id }, { by: "consolidation", reason: `Merged into ${kept.name}` });
    return true;
  }

  function applyConsolidation(find, operation) {
    if (operation.op === "merge") return applyMerge(find, operation);
    const row = find(operation.name);
    const note = { by: "consolidation", reason: text(operation.reason) };
    if (!row) return false;
    if (operation.op === "archive") return Boolean(note.reason && change(row, { archived_at: now() }, note));
    if (operation.op === "update") {
      return change(row, {
        ...(text(operation.description) ? { description: text(operation.description) } : {}),
        ...(operation.expires_on !== undefined ? { expires_on: operation.expires_on || null } : {}),
      }, note) !== row;
    }
    if (operation.op !== "edit" || !Array.isArray(operation.edits)) return false;
    let content = row.content;
    for (const edit of operation.edits) {
      const result = replaceOnce(content, edit);
      if (result.error) return false;
      content = result.content;
    }
    return Boolean(text(content)) && change(row, { content }, note) !== row;
  }

  /** A note about an ordinary entry is a newer fact, so it goes on the entry. Notes about rules wait for the user. */
  function applyFlag(scope, flag) {
    const note = text(flag?.note);
    const name = text(flag?.entry);
    if (!note) return;
    const row = name ? entryByName(scope, name) : null;
    if (name && !row) return;
    if (row && !row.pinned) append(row, note, "extraction");
    else db.prepare("INSERT INTO memory_flags (id, record_id, entry_name, note, created_at) VALUES (?, ?, ?, ?, ?)").run(newId(), scope, row?.name || null, note, now());
  }

  /**
   * Saves what a pass decided. Pinned entries, and entries that changed while the model was reading
   * them, are left alone however it replied.
   */
  function applyPass({ kind, recordId = null, threadIds = [], excerpt = "", revisions = {}, operations = [], flags = [] } = {}) {
    const scope = recordId || null;
    return transaction(() => {
      let applied = 0;
      const list = (Array.isArray(operations) ? operations : []).map((operation) => ({ ...operation, op: text(operation?.op).toLowerCase() }));
      if (kind === "extraction") {
        for (const operation of list) if (applyExtraction(scope, operation)) applied += 1;
        // Words that arrived while the model was reading wait for the next pass.
        const read = new Set(threadBlocks(excerpt));
        for (const threadId of Array.isArray(threadIds) ? threadIds : []) {
          const row = db.prepare("SELECT pending FROM memory_threads WHERE record_id = ? AND thread_id = ?").get(scope || "", threadId);
          if (row) db.prepare("UPDATE memory_threads SET pending = ? WHERE record_id = ? AND thread_id = ?").run(threadBlocks(row.pending).filter((block) => !read.has(block)).join("\n\n"), scope || "", threadId);
        }
      } else if (kind === "consolidation") {
        // An entry an earlier operation in this reply already changed is no longer the text the model read.
        const find = (name) => {
          const row = entryByName(scope, name);
          return row && !row.pinned && revisions[row.id] === row.revision ? row : null;
        };
        const unchanged = Object.keys(revisions).filter((id) => entryById(id)?.revision === revisions[id]);
        for (const operation of list) if (applyConsolidation(find, operation)) applied += 1;
        unchanged.forEach(markReviewed);
        db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(GROUPS_TODAY_KEY, `${today()} ${groupsToday() + 1}`);
      }
      for (const flag of Array.isArray(flags) ? flags : []) applyFlag(scope, flag);
      return { ok: true, applied };
    });
  }

  /** Until 0.23.0 every run stored its whole excerpt, and notes about ordinary entries were never used. */
  function upgrade() {
    if (db.prepare("SELECT 1 FROM memory_activity LIMIT 1").get()) {
      transaction(() => {
        db.exec(`
          INSERT OR IGNORE INTO memory_threads (record_id, thread_id, excerpt, pending, updated_at)
          SELECT COALESCE(record_id, ''), thread_id, excerpt, CASE WHEN extracted_at IS NULL THEN excerpt ELSE '' END, created_at
          FROM memory_activity ORDER BY created_at DESC;
          DELETE FROM memory_activity;
        `);
      });
    }
    const flags = db.prepare(`
      SELECT f.* FROM memory_flags f
      LEFT JOIN memory_entries e ON e.name = f.entry_name AND e.record_id IS f.record_id AND e.archived_at IS NULL
      WHERE f.resolved_at IS NULL AND f.entry_name IS NOT NULL AND COALESCE(e.pinned, 0) = 0
      ORDER BY f.created_at
    `).all();
    if (!flags.length) return;
    transaction(() => {
      for (const flag of flags) {
        const row = entryByName(flag.record_id, flag.entry_name);
        if (row) append(row, flag.note, "extraction", { day: flag.created_at.slice(0, 10), at: flag.created_at > row.updated_at ? flag.created_at : row.updated_at });
        db.prepare("UPDATE memory_flags SET resolved_at = ? WHERE id = ?").run(now(), flag.id);
      }
    });
  }

  upgrade();
  return { get, save, search, tool, recordThread, due, applyPass };
}
