import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { SLEEP_AFTER_MS, createBrowserSleep } from "../electron/computers/browser-sleep.mjs";

function setup() {
  const window = { id: 0, isDestroyed: () => false, getOSProcessId: () => 1, mainFrame: { get framesInSubtree() { return pages.slice(1).map((page) => ({ osProcessId: page.getOSProcessId() })); } } };
  const pages = [window];
  const shown = new Set();
  const busy = new Set();
  const slept = [];
  let time = 1;
  let onUnsavedCheck = () => {};
  const sleep = createBrowserSleep({
    shownGuests: async () => [...shown], busy: ({ id }) => busy.has(id), everyPage: () => pages,
    onSleep: ({ id }) => slept.push(id), now: () => time, setTimer: () => 1, clearTimer: () => {}, reloadStartMs: 5,
  });
  function page({ process = pages.length + 100, frames = [], unsaved = false, guest = true, repost = false, ...state } = {}) {
    const contents = Object.defineProperties(new EventEmitter(), Object.getOwnPropertyDescriptors({
      id: pages.length, hostWebContents: window, crashes: 0, loads: [], scripts: [],
      get mainFrame() {
        if (this.crashes) throw new Error("Render frame was disposed");
        return { framesInSubtree: frames.map((osProcessId) => ({ osProcessId })) };
      },
      getOSProcessId: () => process, isDestroyed: () => false, isLoading: () => Boolean(state.loading), isCurrentlyAudible: () => Boolean(state.audible),
      isDevToolsOpened: () => Boolean(state.devTools), getURL: () => state.url || "https://example.com/",
      async executeJavaScript(script) { this.scripts.push(script); return [0, 900]; },
      forcefullyCrashRenderer() { this.crashes += 1; },
      navigate() { this.emit("did-start-navigation", { isMainFrame: true }); setImmediate(() => this.emit("did-stop-loading")); },
      reload() { this.loads.push("reload"); if (!repost) this.navigate(); },
      async loadURL(url) { this.loads.push(url); this.navigate(); },
    }));
    pages.push(contents);
    if (guest) sleep.track(contents, { hasUnsavedInput: async () => { onUnsavedCheck(); return unsaved; } });
    return contents;
  }
  /** Hides everything not in `shown` for the full wait. */
  const idle = async () => { await sleep.sweep(); time += SLEEP_AFTER_MS; await sleep.sweep(); };
  return { sleep, page, shown, busy, slept, idle, pass: (ms) => { time += ms; }, onUnsavedCheck: (callback) => { onUnsavedCheck = callback; } };
}

test("a tab hidden for the full wait sleeps once, and showing it starts the wait again", async () => {
  const { sleep, page, shown, slept, pass } = setup();
  const tab = page();
  await sleep.sweep();
  pass(SLEEP_AFTER_MS - 1);
  await sleep.sweep();
  assert.deepEqual(slept, []);
  shown.add(tab.id);
  await sleep.sweep();
  shown.clear();
  await sleep.sweep();
  pass(SLEEP_AFTER_MS);
  await sleep.sweep();
  await sleep.sweep();
  assert.deepEqual(slept, [tab.id]);
  assert.equal(tab.crashes, 1);
});

test("tabs that are shown, used, loading, playing, inspected, unsaved or not on the web stay loaded", async () => {
  const { page, shown, busy, slept, idle } = setup();
  shown.add(page().id);
  busy.add(page().id);
  page({ loading: true });
  page({ audible: true });
  page({ devTools: true });
  page({ unsaved: true });
  page({ url: "chrome-extension://abc/page.html" });
  await idle();
  assert.deepEqual(slept, []);
});

test("a tab a run just let go of waits the full time", async () => {
  const { sleep, page, busy, slept, idle, pass } = setup();
  const tab = page();
  busy.add(tab.id);
  await idle();
  busy.clear();
  await sleep.sweep();
  assert.deepEqual(slept, []);
  pass(SLEEP_AFTER_MS);
  await sleep.sweep();
  assert.deepEqual(slept, [tab.id]);
});

test("asking a page about unsaved input does not count as using it", async () => {
  const { sleep, page, slept, idle, onUnsavedCheck } = setup();
  const tab = page();
  onUnsavedCheck(() => void sleep.ready(tab.id));
  await idle();
  assert.deepEqual(slept, [tab.id]);
});

test("pages that share a process sleep together, and only when all of them can", async () => {
  const both = setup();
  both.page({ process: 7 });
  both.page({ process: 7 });
  await both.idle();
  assert.deepEqual(both.slept, [1, 2]);

  for (const second of [{ process: 7, audible: true }, { process: 7, unsaved: true }, { process: 7, guest: false }, { process: 8, frames: [7], audible: true }]) {
    const { page, slept, idle } = setup();
    page({ process: 7 });
    page(second);
    await idle();
    assert.deepEqual(slept, [], JSON.stringify(second));
  }
});

test("a tab opened while its page is being checked stays loaded", async () => {
  const { sleep, page, slept, idle, onUnsavedCheck } = setup();
  const tab = page();
  onUnsavedCheck(() => void sleep.shown(tab.id));
  await idle();
  assert.deepEqual(slept, []);
});

test("waking reloads once for everyone waiting, and never sends a form again", async () => {
  const { sleep, page, idle } = setup();
  const tab = page();
  const form = page({ repost: true });
  await sleep.ready(tab.id);
  assert.deepEqual(tab.loads, [], "a loaded page is left alone");
  await idle();
  await Promise.all([sleep.ready(tab.id), sleep.ready(tab.id), sleep.ready(form.id)]);
  assert.deepEqual(tab.loads, ["reload"]);
  assert.match(tab.scripts.at(-1), /top: 900/, "the page returns to where it was scrolled");
  assert.deepEqual(form.loads, ["reload", "https://example.com/"]);
  assert.equal(sleep.isAsleep(tab.id), false);
});
