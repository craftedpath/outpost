import { createRequire } from "node:module";
import { isAbsolute, resolve } from "node:path";

const require = createRequire(import.meta.url);

export class TerminalSessionError extends Error {
  constructor(message, { code = "TERMINAL_FAILED" } = {}) {
    super(message);
    this.name = "TerminalSessionError";
    this.code = code;
  }
}

export function resolveLoginShell(env = process.env) {
  return String(env.SHELL || "/bin/zsh");
}

export function assertTerminalCwd(cwd) {
  const folder = String(cwd || "").trim();
  if (!folder || !isAbsolute(folder)) throw new TerminalSessionError("Choose a codebase folder first.", { code: "NO_CODEBASE" });
  return resolve(folder);
}

export function posixShQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/**
 * macOS login shells (`zsh -l`) often ignore posix_spawn cwd and start in $HOME.
 * Load login env, then cd into the opened codebase and exec an interactive shell.
 */
export function resolveTerminalSpawn({ cwd, cols = 80, rows = 24, env = process.env } = {}) {
  const folder = assertTerminalCwd(cwd);
  const shell = resolveLoginShell(env);
  return {
    file: shell,
    args: ["-lc", `cd -- ${posixShQuote(folder)} && exec ${posixShQuote(shell)} -i`],
    cwd: folder,
    cols: Math.max(20, Number(cols) || 80),
    rows: Math.max(8, Number(rows) || 24),
    env: {
      ...env,
      TERM: "xterm-256color",
      COLORTERM: "truecolor",
      PWD: folder,
    },
  };
}

/**
 * In-process PTY sessions for the Code-mode terminal. Spawn is injected so
 * tests do not load node-pty; the Electron default starts in the opened codebase.
 */
export function createTerminalSessions({ spawn = createNodePtySpawn(), onData = () => {}, onExit = () => {} } = {}) {
  const sessions = new Map();

  function active(id) {
    return sessions.get(String(id || ""));
  }

  return {
    /** Pass `pty` to show a terminal that runs somewhere else, such as on a cloud machine. */
    start({ id, cwd, cols = 80, rows = 24, pty: remote = null } = {}) {
      const sessionId = String(id || "").trim();
      if (!sessionId) throw new TerminalSessionError("A terminal session id is required.", { code: "NO_SESSION" });
      const current = active(sessionId);
      if (current) return { id: sessionId, reused: true };
      const pty = remote || spawn(resolveTerminalSpawn({ cwd, cols, rows }));
      sessions.set(sessionId, pty);
      // A killed shell reports back after a new one may have taken its id, and must not end that one.
      pty.onData?.((data) => { if (sessions.get(sessionId) === pty) onData(sessionId, String(data ?? "")); });
      pty.onExit?.(() => {
        if (sessions.get(sessionId) !== pty) return;
        sessions.delete(sessionId);
        onExit(sessionId);
      });
      return { id: sessionId, reused: false };
    },
    write(id, data) {
      const session = active(id);
      if (!session) throw new TerminalSessionError("That terminal is not running.", { code: "NO_SESSION" });
      session.write(String(data ?? ""));
      return { ok: true };
    },
    resize(id, cols, rows) {
      const session = active(id);
      if (!session) return { ok: false };
      session.resize?.(Math.max(20, Number(cols) || 80), Math.max(8, Number(rows) || 24));
      return { ok: true };
    },
    kill(id) {
      const session = active(id);
      if (!session) return { ok: true };
      sessions.delete(String(id));
      try { session.kill?.(); } catch { /* already gone */ }
      return { ok: true };
    },
    has(id) {
      return Boolean(active(id));
    },
    killAll() {
      const ids = [...sessions.keys()];
      ids.forEach((id) => {
        const session = sessions.get(id);
        sessions.delete(id);
        try { session?.kill?.(); } catch { /* already gone */ }
      });
      return { ok: true, killed: ids.length };
    },
  };
}

export function createNodePtySpawn() {
  return (spec) => {
    let pty;
    try {
      pty = require("node-pty");
    } catch {
      throw new TerminalSessionError("The in-app terminal is unavailable in this build.", { code: "PTY_MISSING" });
    }
    return pty.spawn(spec.file, spec.args, {
      name: "xterm-256color",
      cols: spec.cols,
      rows: spec.rows,
      cwd: spec.cwd,
      env: spec.env,
    });
  };
}
