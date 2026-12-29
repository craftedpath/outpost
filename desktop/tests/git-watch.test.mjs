import assert from "node:assert/strict";
import test from "node:test";
import { createGitWatcher, shouldIgnoreWatchPath } from "../electron/code/git-watch.mjs";

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("watch ignore list skips dependency trees and git object noise", () => {
  assert.equal(shouldIgnoreWatchPath("node_modules/foo/index.js"), true);
  assert.equal(shouldIgnoreWatchPath(".git/objects/ab/cd"), true);
  assert.equal(shouldIgnoreWatchPath(".git/index.lock"), true);
  assert.equal(shouldIgnoreWatchPath(".git/HEAD"), false);
  assert.equal(shouldIgnoreWatchPath("src/App.jsx"), false);
});

test("git watcher debounces file events and ignores noisy paths", async () => {
  const listeners = [];
  const watchFn = (_path, _options, listener) => {
    listeners.push(listener);
    return { close() {}, on() {} };
  };
  const calls = [];
  const statusFn = async (path) => {
    calls.push(path);
    return { path, insertions: calls.length, deletions: 0, files: [] };
  };
  const watcher = createGitWatcher({ watchFn, statusFn, debounceMs: 20, minRefreshMs: 0 });
  const seen = [];
  const unsubscribe = watcher.subscribe("/repo", (status) => seen.push(status));
  await wait(5);
  assert.equal(calls.length, 1, "subscribe refreshes immediately");
  listeners[0]("change", "node_modules/left-pad/index.js");
  listeners[0]("change", "src/app.js");
  listeners[0]("change", "src/app.js");
  await wait(50);
  assert.equal(calls.length, 2, "noisy paths are ignored and bursts collapse to one refresh");
  assert.equal(seen.at(-1).insertions, 2);
  unsubscribe();
});

test("refreshes share one in-flight status and coalesce requests into one follow-up", async () => {
  const releases = [];
  let calls = 0;
  let active = 0;
  let peak = 0;
  const watcher = createGitWatcher({
    watchFn: () => ({ close() {}, on() {} }),
    statusFn: async (path) => {
      calls += 1;
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => releases.push(resolve));
      active -= 1;
      return { path, files: [], insertions: calls };
    },
  });
  const seen = [];
  const unsubscribe = watcher.subscribe("/repo", (status) => seen.push(status));
  await wait(0);
  const pending = Array.from({ length: 10 }, () => watcher.refresh("/repo"));
  assert.equal(calls, 1);
  releases.shift()();
  await wait(0);
  assert.equal(calls, 2);
  assert.equal(peak, 1);
  releases.shift()();
  await Promise.all(pending);
  assert.equal(seen.at(-1).insertions, 2);
  unsubscribe();
});

test("closing a watcher during a refresh drops its result and queued follow-up", async () => {
  let release;
  let calls = 0;
  const watcher = createGitWatcher({
    watchFn: () => ({ close() {}, on() {} }),
    statusFn: async () => {
      calls += 1;
      await new Promise((resolve) => { release = resolve; });
      return { files: [] };
    },
  });
  const seen = [];
  const unsubscribe = watcher.subscribe("/repo", (status) => seen.push(status));
  await wait(0);
  const pending = watcher.refresh("/repo");
  unsubscribe();
  release();
  await pending;
  assert.equal(calls, 1);
  assert.deepEqual(seen, []);
});

test("a file changing all the time cannot run git more than the minimum interval allows", async () => {
  const listeners = [];
  const watchFn = (_path, _options, listener) => {
    listeners.push(listener);
    return { close() {}, on() {} };
  };
  let calls = 0;
  const watcher = createGitWatcher({ watchFn, statusFn: async (path) => ({ path, files: [], insertions: ++calls }), debounceMs: 5, minRefreshMs: 60 });
  const unsubscribe = watcher.subscribe("/repo", () => {});
  await wait(5);
  const writing = setInterval(() => listeners[0]("change", "app.log"), 8);
  await wait(200);
  clearInterval(writing);
  unsubscribe();
  assert.ok(calls >= 2, "steady writes still refresh rather than starving the timer");
  assert.ok(calls <= 5, `expected at most one refresh per 60ms, saw ${calls}`);
});

test("an unchanged status is not pushed to subscribers again", async () => {
  const listeners = [];
  const watchFn = (_path, _options, listener) => {
    listeners.push(listener);
    return { close() {}, on() {} };
  };
  const watcher = createGitWatcher({ watchFn, statusFn: async (path) => ({ path, files: [] }), debounceMs: 1, minRefreshMs: 0 });
  const seen = [];
  const unsubscribe = watcher.subscribe("/repo", (status) => seen.push(status));
  await wait(5);
  listeners[0]("change", "src/app.js");
  await wait(20);
  unsubscribe();
  assert.equal(seen.length, 1);
});

test("gitignored build and log folders do not wake the watcher", () => {
  for (const path of [".venv/lib/x.py", "target/debug/app", "__pycache__/a.pyc", "storage/logs/laravel.log", "app/storage/framework/views/a.php", ".turbo/run.log"]) assert.equal(shouldIgnoreWatchPath(path), true, path);
  for (const path of ["storage/app/file.txt", "src/target.js"]) assert.equal(shouldIgnoreWatchPath(path), false, path);
});
