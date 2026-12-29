/**
 * The Log page's rows in the workspace database: one per thread, plus one per
 * schedule run. A thread's row holds its latest conversation in `pending_json`
 * until a pass has judged it (see `work-log.mjs`).
 */
export const WORK_LOG_SCHEMA = `
  CREATE TABLE IF NOT EXISTS work_log (
    thread_key TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    agent_thread_id TEXT NOT NULL DEFAULT '',
    place_id TEXT NOT NULL,
    place_name TEXT NOT NULL,
    place_folder TEXT NOT NULL DEFAULT '',
    result TEXT DEFAULT NULL,
    ask TEXT DEFAULT NULL,
    live INTEGER NOT NULL DEFAULT 0,
    images_json TEXT NOT NULL DEFAULT '[]',
    files_root TEXT NOT NULL DEFAULT '',
    files_json TEXT NOT NULL DEFAULT '[]',
    pushed_at TEXT DEFAULT NULL,
    result_at TEXT DEFAULT NULL,
    done_at TEXT DEFAULT NULL,
    removed_at TEXT DEFAULT NULL,
    pending_json TEXT DEFAULT NULL,
    pending_at TEXT DEFAULT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS work_log_schedules (
    run_id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    name TEXT NOT NULL,
    finished_at TEXT NOT NULL
  );
`;

const MAX_ATTEMPTS = 3;
const DUE_LIMIT = 20;
const LIST_LIMIT = 200;
const SEEN_KEY = "work_log_seen_at";

function parse(value, fallback) {
  try {
    return JSON.parse(value) ?? fallback;
  } catch {
    return fallback;
  }
}

export function createWorkLogStore(db) {
  const row = (key) => db.prepare("SELECT * FROM work_log WHERE thread_key = ?").get(String(key || ""));

  const operations = {
    /** A thread finished a turn: keep its newest conversation for the next pass and add the files it changed. */
    record({ threadKey, conversationId, runId, agentThreadId = "", place = {}, files = null, pending, at }) {
      const current = row(threadKey);
      if (current?.removed_at) return {};
      const sameRoot = files?.root && files.root === current?.files_root;
      const paths = files?.paths?.length ? [...new Set([...(sameRoot ? parse(current.files_json, []) : []), ...files.paths])] : null;
      db.prepare(`
        INSERT INTO work_log (thread_key, conversation_id, run_id, agent_thread_id, place_id, place_name, place_folder, pending_json, pending_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (thread_key) DO UPDATE SET
          conversation_id = excluded.conversation_id, run_id = excluded.run_id, agent_thread_id = excluded.agent_thread_id,
          pending_json = excluded.pending_json, pending_at = excluded.pending_at, attempts = 0
      `).run(threadKey, conversationId, runId, agentThreadId, place.id || conversationId, place.name || "", place.folder || "", JSON.stringify(pending), at);
      if (paths) db.prepare("UPDATE work_log SET files_root = ?, files_json = ?, pushed_at = NULL WHERE thread_key = ?").run(files.root, JSON.stringify(paths), threadKey);
      return {};
    },

    recordSchedule({ runId, conversationId, name, at }) {
      db.prepare("INSERT OR REPLACE INTO work_log_schedules (run_id, conversation_id, name, finished_at) VALUES (?, ?, ?, ?)").run(runId, conversationId, name, at);
      return {};
    },

    due() {
      return db.prepare("SELECT * FROM work_log WHERE pending_json IS NOT NULL AND removed_at IS NULL AND attempts < ? ORDER BY pending_at LIMIT ?").all(MAX_ATTEMPTS, DUE_LIMIT)
        .map((item) => ({ threadKey: item.thread_key, pendingAt: item.pending_at, result: item.result, ask: item.ask, ...parse(item.pending_json, {}) }));
    },

    /**
     * Saves what a pass decided. A thread that already has a result keeps it when the newer turns
     * added nothing worth showing, and only its ask changes. Nothing is saved when the thread
     * finished another turn meanwhile, because that turn is judged next.
     */
    apply({ threadKey, pendingAt, result = "", ask = "", live = false, images = [], place = null }) {
      const current = row(threadKey);
      if (!current || current.pending_at !== pendingAt || current.removed_at) return { applied: false };
      const keepsDone = current.done_at && ask && ask === current.ask;
      if (result) {
        db.prepare(`
          UPDATE work_log SET result = ?, ask = ?, live = ?, images_json = ?, result_at = pending_at, done_at = ?,
            place_id = COALESCE(?, place_id), place_name = COALESCE(?, place_name), place_folder = COALESCE(?, place_folder)
          WHERE thread_key = ?
        `).run(result, ask || null, live ? 1 : 0, JSON.stringify(images), keepsDone ? current.done_at : null, place?.id ?? null, place?.name ?? null, place?.folder ?? null, threadKey);
      } else if (current.result) {
        db.prepare("UPDATE work_log SET ask = ?, live = MAX(live, ?), done_at = ? WHERE thread_key = ?").run(ask || null, live ? 1 : 0, keepsDone ? current.done_at : null, threadKey);
      }
      db.prepare("UPDATE work_log SET pending_json = NULL, attempts = 0 WHERE thread_key = ?").run(threadKey);
      return { applied: true };
    },

    failed({ threadKey, pendingAt }) {
      db.prepare("UPDATE work_log SET attempts = attempts + 1, pending_json = CASE WHEN attempts + 1 >= ? THEN NULL ELSE pending_json END WHERE thread_key = ? AND pending_at = ?").run(MAX_ATTEMPTS, threadKey, pendingAt);
      return {};
    },

    count() {
      return db.prepare("SELECT COUNT(*) AS n FROM work_log WHERE removed_at IS NULL AND done_at IS NULL AND ask IS NOT NULL AND result IS NOT NULL").get().n;
    },

    list() {
      const entries = db.prepare("SELECT * FROM work_log WHERE result IS NOT NULL AND removed_at IS NULL AND ((ask IS NOT NULL AND done_at IS NULL) OR thread_key IN (SELECT thread_key FROM work_log WHERE result IS NOT NULL AND removed_at IS NULL ORDER BY result_at DESC LIMIT ?)) ORDER BY result_at DESC").all(LIST_LIMIT).map((item) => ({
        id: item.thread_key,
        conversationId: item.conversation_id,
        runId: item.run_id,
        threadId: item.agent_thread_id,
        place: { id: item.place_id, name: item.place_name, folder: item.place_folder },
        result: item.result,
        ask: item.done_at ? "" : item.ask || "",
        live: Boolean(item.live),
        pushed: Boolean(item.pushed_at),
        files: { root: item.files_root, paths: parse(item.files_json, []) },
        images: parse(item.images_json, []),
        at: item.result_at,
      }));
      const schedules = db.prepare("SELECT * FROM work_log_schedules ORDER BY finished_at DESC LIMIT ?").all(LIST_LIMIT * 2)
        .map((item) => ({ id: item.run_id, conversationId: item.conversation_id, name: item.name, at: item.finished_at }));
      return { entries, schedules, seenAt: db.prepare("SELECT value FROM meta WHERE key = ?").get(SEEN_KEY)?.value || "" };
    },

    pushed({ ids = [], at }) {
      for (const { id, runId } of ids) db.prepare("UPDATE work_log SET pushed_at = ? WHERE thread_key = ? AND run_id = ?").run(at, id, runId);
      return {};
    },

    seen({ at }) {
      db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(SEEN_KEY, at);
      return {};
    },

    /** `done` and `removed` are the two things a person can do to an entry, and both can be undone. */
    mark({ id, done, removed, at }) {
      if (done !== undefined) db.prepare("UPDATE work_log SET done_at = ? WHERE thread_key = ?").run(done ? at : null, id);
      if (removed !== undefined) db.prepare("UPDATE work_log SET removed_at = ?, pending_json = NULL WHERE thread_key = ?").run(removed ? at : null, id);
      return {};
    },
  };

  return (operation, request = {}) => {
    if (!Object.hasOwn(operations, operation)) throw new Error(`Unknown log operation: ${operation}`);
    return operations[operation](request);
  };
}
