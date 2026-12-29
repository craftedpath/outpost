import { lstat, realpath } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// AGY can report end_turn after writing an upstream failure as a native error step.
export async function watchAntigravityOutcome(home, sessionId) {
  if (!/^[\w-]+$/.test(sessionId)) return () => null;
  const file = join(await realpath(home), ".gemini", "antigravity-cli", "conversations", sessionId + ".db");
  async function read(query, ...args) {
    const info = await lstat(file);
    if (!info.isFile() || info.nlink !== 1 || await realpath(file) !== file) return null;
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      return { row: db.prepare(query).get(...args), ino: info.ino, dev: info.dev };
    } finally {
      db.close();
    }
  }
  const before = await read("SELECT max(idx) AS idx FROM steps").catch((error) =>
    error.code === "ENOENT" ? { row: null } : null);
  return async () => {
    if (!before) return null;
    const after = await read(
      "SELECT step_type, substr(step_payload, 1, 16384) AS payload FROM steps WHERE idx > ? ORDER BY idx DESC LIMIT 1",
      before.row?.idx ?? -1,
    ).catch(() => null);
    if (before.ino != null && (before.ino !== after?.ino || before.dev !== after?.dev)) return null;
    if (after?.row?.step_type !== 17) return null;
    const text = new TextDecoder().decode(after.row.payload);
    if (/reason:QUOTA_EXHAUSTED/.test(text)) return "Antigravity reached its quota. Check Settings → Usage for the reset time.";
    const status = /Error (\d{3}), Message: .*?, Status: ([A-Z_]+)/s.exec(text);
    return status ? `Antigravity reported ${status[2]} (HTTP ${status[1]}).` : "Antigravity recorded an error and stopped this turn.";
  };
}
