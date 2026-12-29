import test from "node:test";
import assert from "node:assert/strict";
import { resolveOpenThread } from "../src/lib/threadLineage.ts";

const place = (threads) => [{ id: "p", name: "Agent", kind: "agent", path: "", updatedAt: 0, threads }];
const summary = (key, lineage) => ({ key, threadId: key, title: "", status: "idle", unread: false, pinned: false, updatedAt: 0, preview: "", lineage, branch: "" });
const chat = (key, lineage) => ({ key, lineage, title: lineage, messages: [] });
const fresh = (thread) => ({ thread, missing: false, fresh: true });
const cached = (thread) => ({ thread, missing: false, fresh: false });
const resolve = (key, expected, entry, threads) => resolveOpenThread({ key, expected, entry, places: threads ? place(threads) : null });

test("follows a parked chat to its new key", () => {
  // New chat on the desktop: p|live now holds m2 and the open chat m1 moved to p|t1.
  const result = resolve("p|live", "m1", fresh(chat("p|live", "m2")), [summary("p|live", "m2"), summary("p|t1", "m1")]);
  assert.equal(result.moveTo, "p|t1");
  assert.equal(result.thread, null, "the other chat is never shown on the way");
  assert.equal(result.lineage, "m1");
});

test("follows a chat the Mac reopened, when its parked key goes missing", () => {
  const result = resolve("p|t1", "m1", { thread: chat("p|t1", "m1"), missing: true, fresh: false }, [summary("p|live", "m1"), summary("p|t9", "m2")]);
  assert.equal(result.moveTo, "p|live");
  assert.equal(result.gone, false);
});

test("follows a chat moved to another folder", () => {
  const places = [...place([summary("p|live", "m2")]), { id: "f", name: "Site", kind: "folder", path: "/site", updatedAt: 0, threads: [summary("f|t4", "m1")] }];
  const result = resolveOpenThread({ key: "p|t1", expected: "m1", entry: { thread: null, missing: true, fresh: false }, places });
  assert.equal(result.moveTo, "f|t4");
});

test("does not bounce back after following a move", () => {
  const threads = [summary("p|live", "m2"), summary("p|t1", "m1")];
  const result = resolve("p|t1", "m1", fresh(chat("p|t1", "m1")), threads);
  assert.equal(result.moveTo, "");
  assert.equal(result.thread.lineage, "m1");
});

test("a reused key never shows the chat it held before", () => {
  // The phone last saw m1 on p|live. The sidebar row it tapped is m2.
  const stale = cached(chat("p|live", "m1"));
  const tapped = resolve("p|live", "m2", stale, [summary("p|live", "m2"), summary("p|t1", "m1")]);
  assert.equal(tapped.thread, null, "wait for the Mac instead of showing the old chat");
  assert.equal(tapped.moveTo, "", "and do not follow the old chat to where it went");
  assert.equal(tapped.lineage, "m2");

  // Opened without a lineage, the sidebar still says this key holds another chat.
  const unknown = resolve("p|live", "", stale, [summary("p|live", "m2"), summary("p|t1", "m1")]);
  assert.equal(unknown.thread, null);
  assert.equal(unknown.moveTo, "");

  const arrived = resolve("p|live", "m2", fresh(chat("p|live", "m2")), [summary("p|live", "m2"), summary("p|t1", "m1")]);
  assert.equal(arrived.thread.lineage, "m2");
});

test("a new chat adopts its first message as its lineage", () => {
  // After a send from the home screen: the key is known, the first message id is not.
  const waiting = resolve("p|live", "", { thread: null, missing: false, fresh: false }, [summary("p|live", "m1")]);
  assert.equal(waiting.thread, null);
  const empty = resolve("p|live", "", fresh(chat("p|live", "")), [summary("p|t1", "m1")]);
  assert.equal(empty.lineage, "");
  assert.ok(empty.thread);
  const started = resolve("p|live", "", fresh(chat("p|live", "m5")), [summary("p|live", "m5"), summary("p|t1", "m1")]);
  assert.equal(started.lineage, "m5");
  assert.equal(started.moveTo, "");
});

test("a cached chat shows while the Mac reconnects, when it is the chat the screen is on", () => {
  const result = resolve("p|t1", "m1", cached(chat("p|t1", "m1")), [summary("p|t1", "m1")]);
  assert.equal(result.thread.lineage, "m1");
  const cold = resolve("p|t1", "", cached(chat("p|t1", "m1")), null);
  assert.equal(cold.thread.lineage, "m1", "before the sidebar loads, the cache is all there is");
  assert.equal(cold.lineage, "", "but nothing is committed from it");
});

test("a chat closed on the Mac gives way to what its key holds now, or reads as gone", () => {
  const replaced = resolve("p|live", "m1", fresh(chat("p|live", "m2")), [summary("p|live", "m2")]);
  assert.equal(replaced.thread.lineage, "m2");
  assert.equal(replaced.lineage, "m2");
  const closed = resolve("p|live", "m1", fresh(chat("p|live", "")), [summary("p|t4", "m2")]);
  assert.equal(closed.gone, true, "closing the open chat leaves its key empty");
  assert.equal(closed.lineage, "m1", "and Undo on the Mac brings it back to this screen");
  const gone = resolve("p|t1", "m1", { thread: chat("p|t1", "m1"), missing: true, fresh: false }, [summary("p|live", "m2")]);
  assert.equal(gone.gone, true);
  assert.equal(gone.moveTo, "");
  assert.equal(gone.thread.lineage, "m1", "its last transcript stays readable");
});
