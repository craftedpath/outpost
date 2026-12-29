import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { recoverWindowRenderer } from "../electron/window-recovery.mjs";

function fakeWindow() {
  const webContents = new EventEmitter();
  webContents.reloads = 0;
  webContents.reload = () => { webContents.reloads += 1; };
  return { webContents, destroyed: false, isDestroyed() { return this.destroyed; } };
}

function setup(options = {}) {
  const win = fakeWindow();
  const events = [];
  const pending = [];
  let clock = 0;
  recoverWindowRenderer(win, {
    log: (event, details) => events.push({ event, ...details }),
    now: () => clock,
    schedule: (callback) => pending.push(callback),
    ...options,
  });
  const gone = (reason) => win.webContents.emit("render-process-gone", {}, { reason, exitCode: 15 });
  const flush = () => { while (pending.length) pending.shift()(); };
  const advance = (ms) => { clock += ms; };
  return { win, events, gone, flush, advance };
}

test("a killed main window renderer reloads on its own", () => {
  const { win, events, gone, flush } = setup();
  gone("killed");
  assert.equal(win.webContents.reloads, 0, "the reload waits for the dead renderer to tear down");
  flush();
  assert.equal(win.webContents.reloads, 1);
  assert.deepEqual(events, [{ event: "renderer-reloading", reason: "killed", attempt: 1 }]);
});

test("a clean exit, an app quit or a destroyed window is not reloaded", () => {
  const clean = setup();
  clean.gone("clean-exit");
  clean.flush();
  assert.equal(clean.win.webContents.reloads, 0);

  let quitting = false;
  const quit = setup({ isQuitting: () => quitting });
  quit.gone("crashed");
  quitting = true;
  quit.flush();
  assert.equal(quit.win.webContents.reloads, 0, "a quit that starts before the reload cancels it");
  quit.gone("crashed");
  quit.flush();
  assert.equal(quit.win.webContents.reloads, 0);

  const closed = setup();
  closed.gone("oom");
  closed.win.destroyed = true;
  closed.flush();
  assert.equal(closed.win.webContents.reloads, 0);
});

test("a renderer that keeps dying stops being reloaded, and recovers again later", () => {
  const { win, events, gone, flush, advance } = setup();
  for (let index = 0; index < 4; index += 1) {
    gone("crashed");
    flush();
    advance(1000);
  }
  assert.equal(win.webContents.reloads, 3);
  assert.deepEqual(events.at(-1), { event: "renderer-recovery-stopped", reason: "crashed", reloads: 3 });
  advance(60_000);
  gone("killed");
  flush();
  assert.equal(win.webContents.reloads, 4, "the limit only covers the last minute");
});
