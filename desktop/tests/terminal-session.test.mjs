import assert from "node:assert/strict";
import test from "node:test";
import { assertTerminalCwd, createTerminalSessions, posixShQuote, resolveLoginShell, resolveTerminalSpawn } from "../electron/code/terminal-session.mjs";

function fakePty() {
  const handlers = { data: [], exit: [] };
  return {
    writes: [],
    sizes: [],
    killed: false,
    onData(fn) { handlers.data.push(fn); },
    onExit(fn) { handlers.exit.push(fn); },
    write(data) { this.writes.push(data); },
    resize(cols, rows) { this.sizes.push([cols, rows]); },
    kill() { this.killed = true; handlers.exit.forEach((fn) => fn()); },
    emit(data) { handlers.data.forEach((fn) => fn(data)); },
  };
}

test("login shell prefers SHELL and cwd must be absolute", () => {
  assert.equal(resolveLoginShell({ SHELL: "/bin/fish" }), "/bin/fish");
  assert.equal(assertTerminalCwd("/Users/me/repo"), "/Users/me/repo");
  assert.throws(() => assertTerminalCwd("repo"), /Choose a codebase folder first/);
});

test("the Code terminal cds into the opened codebase after login env", () => {
  assert.equal(posixShQuote("/Users/me/Orbit's app"), `'/Users/me/Orbit'\\''s app'`);
  const spec = resolveTerminalSpawn({
    cwd: "/Users/me/project",
    cols: 100,
    rows: 32,
    env: { SHELL: "/bin/zsh", PATH: "/usr/bin", HOME: "/Users/me" },
  });
  assert.equal(spec.file, "/bin/zsh");
  assert.equal(spec.cwd, "/Users/me/project");
  assert.equal(spec.env.PWD, "/Users/me/project");
  assert.equal(spec.args[0], "-lc");
  assert.match(spec.args[1], /cd -- '\/Users\/me\/project' && exec '\/bin\/zsh' -i/);
});

test("sessions start, reuse, write, resize, and kill one PTY per id", () => {
  const spawned = [];
  const data = [];
  const sessions = createTerminalSessions({
    spawn: (options) => {
      const pty = fakePty();
      spawned.push({ options, pty });
      return pty;
    },
    onData: (id, chunk) => data.push([id, chunk]),
  });

  assert.equal(sessions.start({ id: "alpha", cwd: "/tmp/alpha" }).reused, false);
  assert.equal(sessions.start({ id: "alpha", cwd: "/tmp/alpha" }).reused, true);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].options.cwd, "/tmp/alpha");
  assert.equal(spawned[0].options.env.PWD, "/tmp/alpha");
  assert.match(spawned[0].options.args[1], /cd -- '\/tmp\/alpha'/);
  sessions.write("alpha", "ls\r");
  sessions.resize("alpha", 120, 40);
  spawned[0].pty.emit("ok\n");
  assert.deepEqual(spawned[0].pty.writes, ["ls\r"]);
  assert.deepEqual(spawned[0].pty.sizes, [[120, 40]]);
  assert.deepEqual(data, [["alpha", "ok\n"]]);
  sessions.kill("alpha");
  assert.equal(spawned[0].pty.killed, true);
  assert.equal(sessions.has("alpha"), false);
});

test("killAll tears down every live PTY so quitting never leaves orphaned shells", () => {
  const spawned = [];
  const exits = [];
  const sessions = createTerminalSessions({
    spawn: () => {
      const pty = fakePty();
      spawned.push(pty);
      return pty;
    },
    onData: () => {},
    onExit: (id) => exits.push(id),
  });
  sessions.start({ id: "alpha", cwd: "/tmp/alpha" });
  sessions.start({ id: "beta", cwd: "/tmp/beta" });

  assert.deepEqual(sessions.killAll(), { ok: true, killed: 2 });
  assert.ok(spawned.every((pty) => pty.killed));
  assert.equal(sessions.has("alpha"), false);
  assert.equal(sessions.has("beta"), false);
  assert.deepEqual(sessions.killAll(), { ok: true, killed: 0 });
});

test("the main process never writes PTY output to a destroyed window and kills PTYs before quit", async () => {
  const { readFile } = await import("node:fs/promises");
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.match(main, /function liveTerminalSender\(id\)/);
  assert.match(main, /if \(!sender \|\| sender\.isDestroyed\(\)\)/);
  assert.doesNotMatch(main, /codeTerminalSenders\.get\(id\)\?\.send\("outpost:terminal-data"/);
  assert.match(main, /function cleanUpBeforeQuit\(\) \{[\s\S]*?codeTerminals\.killAll\(\);/);
  assert.match(main, /app\.on\("before-quit", \([^)]*\) => \{[\s\S]*?cleanUpBeforeQuit\(\)/);
});

test("a killed shell reporting back late cannot end the new shell that took its id", () => {
  const spawned = [];
  const exits = [];
  const output = [];
  const sessions = createTerminalSessions({
    spawn: () => {
      const handlers = { data: [], exit: [] };
      const pty = {
        onData(fn) { handlers.data.push(fn); },
        onExit(fn) { handlers.exit.push(fn); },
        kill() {},
        write() {},
        fireExit() { handlers.exit.forEach((fn) => fn()); },
        emit(data) { handlers.data.forEach((fn) => fn(data)); },
      };
      spawned.push(pty);
      return pty;
    },
    onData: (id, data) => output.push(data),
    onExit: (id) => exits.push(id),
  });
  sessions.start({ id: "alpha", cwd: "/tmp/alpha" });
  sessions.kill("alpha");
  sessions.start({ id: "alpha", cwd: "/tmp/alpha" });
  spawned[0].emit("old output");
  spawned[0].fireExit();
  assert.equal(sessions.has("alpha"), true);
  assert.deepEqual(exits, []);
  assert.deepEqual(output, []);
  spawned[1].fireExit();
  assert.equal(sessions.has("alpha"), false);
  assert.deepEqual(exits, ["alpha"]);
});
