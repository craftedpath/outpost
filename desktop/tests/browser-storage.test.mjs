import assert from "node:assert/strict";
import test from "node:test";
import { trimBrowserStorage } from "../electron/computers/browser-storage.mjs";

const MB = 1024 * 1024;

function fakeSession() {
  const calls = [];
  return {
    calls,
    storagePath: "/data/Partitions/orbit-code-browser",
    clearCodeCaches: async () => calls.push("code"),
    clearStorageData: async (options) => calls.push(options.storages),
  };
}

test("browser storage under its limits is left alone", async () => {
  const session = fakeSession();
  assert.deepEqual(await trimBrowserStorage(session, { measure: async () => 10 * MB }), []);
  assert.deepEqual(session.calls, []);
});

test("oversized caches are cleared and sign-in data never is", async () => {
  const session = fakeSession();
  assert.deepEqual(await trimBrowserStorage(session, { measure: async () => 900 * MB }), ["code-cache", "service-workers"]);
  assert.deepEqual(session.calls, ["code", ["serviceworkers", "cachestorage"]]);
  assert.ok(!session.calls.flat().some((name) => ["cookies", "localstorage", "indexdb"].includes(name)));
});

test("an in-memory session has nothing to trim", async () => {
  assert.deepEqual(await trimBrowserStorage({ storagePath: null }), []);
});
