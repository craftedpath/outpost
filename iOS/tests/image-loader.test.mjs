import test from "node:test";
import assert from "node:assert/strict";
import { createImageLoader } from "../src/lib/imageLoader.ts";

const noWait = () => Promise.resolve();
const settle = () => new Promise((resolve) => setImmediate(resolve));

function deferredRequests() {
  const pending = [];
  return { pending, request: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) };
}

test("a burst of images is fetched two at a time, in order", async () => {
  const loader = createImageLoader({ wait: noWait });
  const { pending, request } = deferredRequests();
  const results = Array.from({ length: 5 }, (_, index) => loader.load(`k${index}`, request));
  await settle();
  assert.equal(pending.length, 2);
  pending[0].resolve("a");
  await settle();
  assert.equal(pending.length, 3);
  for (const item of pending.slice(1)) item.resolve("b");
  await settle();
  assert.equal(pending.length, 5);
  for (const item of pending.slice(3)) item.resolve("c");
  assert.deepEqual(await Promise.all(results), ["a", "b", "b", "c", "c"]);
});

test("each image is fetched once", async () => {
  const loader = createImageLoader({ wait: noWait });
  let calls = 0;
  const request = async () => { calls += 1; return "image"; };
  assert.equal(await loader.load("k", request), await loader.load("k", request));
  assert.equal(calls, 1);
});

test("a failure retries with backoff and then succeeds", async () => {
  const waits = [];
  const loader = createImageLoader({ wait: async (ms) => { waits.push(ms); } });
  let calls = 0;
  const value = await loader.load("k", async () => {
    calls += 1;
    if (calls < 3) throw new Error("timed out");
    return "image";
  });
  assert.equal(value, "image");
  assert.deepEqual(waits, [1000, 3000]);
});

test("after its retries a failure reports the reason and the next view tries again", async () => {
  const loader = createImageLoader({ wait: noWait });
  await assert.rejects(loader.load("k", async () => { throw new Error("That image isn't on this Mac."); }), /isn't on this Mac/);
  await settle();
  assert.equal(await loader.load("k", async () => "image"), "image");
});

test("a failing image gives up its slot while it waits to retry", async () => {
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  const loader = createImageLoader({ concurrency: 1, wait: () => blocked });
  let attempts = 0;
  const failing = loader.load("bad", async () => { attempts += 1; if (attempts === 1) throw new Error("no"); return "late"; });
  assert.equal(await loader.load("good", async () => "ok"), "ok");
  release();
  assert.equal(await failing, "late");
});

test("the cache keeps the newest images", async () => {
  const loader = createImageLoader({ cacheLimit: 2, wait: noWait });
  let calls = 0;
  const request = async () => { calls += 1; return calls; };
  await loader.load("a", request);
  await loader.load("b", request);
  await loader.load("c", request);
  await loader.load("c", request);
  assert.equal(calls, 3);
  await loader.load("a", request);
  assert.equal(calls, 4);
});
