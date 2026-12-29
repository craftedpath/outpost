import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  RESTORE_DEPART_MS,
  RESTORE_MIN_VISIBLE_MS,
  RESTORE_NAME_KEY,
  greetingFor,
  readRestoreName,
  rememberRestoreName,
  restoreGreeting,
  restoreHandoffPlan,
} from "../src/restoringSession.js";

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

const [screen, styles] = await Promise.all([
  readFile(new URL("../src/OutpostRestoring.jsx", import.meta.url), "utf8"),
  readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
]);

test("the greeting follows the time of day and drops a missing name", () => {
  const at = (hour) => new Date(2026, 9, 1, hour);
  assert.equal(greetingFor(at(4)), "Good evening");
  assert.equal(greetingFor(at(9)), "Good morning");
  assert.equal(greetingFor(at(13)), "Good afternoon");
  assert.equal(greetingFor(at(20)), "Good evening");
  assert.equal(restoreGreeting("Ada", at(9)), "Good morning, Ada");
  assert.equal(restoreGreeting("  ", at(13)), "Good afternoon");
});

test("only the signed-in first name is kept, and signing out clears it", () => {
  const storage = memoryStorage();
  rememberRestoreName(storage, { signedIn: true, account: { name: "Ada Lovelace", email: "ada@example.com" } });
  assert.equal(storage.getItem(RESTORE_NAME_KEY), "Ada");
  assert.equal(readRestoreName(storage), "Ada");

  rememberRestoreName(storage, { signedIn: true, account: { email: "grace.hopper@example.com" } });
  assert.equal(readRestoreName(storage), "grace");

  rememberRestoreName(storage, { signedIn: true, account: {} });
  assert.equal(readRestoreName(storage), "", "no placeholder name is stored");

  rememberRestoreName(storage, { signedIn: true, account: { name: "Ada" } });
  rememberRestoreName(storage, { signedIn: false, account: null });
  assert.equal(readRestoreName(storage), "");

  const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); }, removeItem() {} };
  assert.equal(readRestoreName(broken), "");
  assert.doesNotThrow(() => rememberRestoreName(broken, { signedIn: true, account: { name: "Ada" } }));
});

test("a fast restore holds the greeting until it has written in", () => {
  assert.deepEqual(restoreHandoffPlan(100), { holdMs: RESTORE_MIN_VISIBLE_MS - 100, departMs: RESTORE_DEPART_MS });
  assert.deepEqual(restoreHandoffPlan(RESTORE_MIN_VISIBLE_MS + 500), { holdMs: 0, departMs: RESTORE_DEPART_MS });
  assert.deepEqual(restoreHandoffPlan(100, { reducedMotion: true }), { holdMs: 0, departMs: 0 });
});

test("the launch screen greets with the mark and lets clicks through while it fades", () => {
  assert.match(screen, /aria-label="Restoring your session"/);
  assert.match(screen, /<DomeMark working className="outpost-restoring__mark" \/>/);
  assert.match(styles, /\.outpost-restoring\[data-phase=departing\] \{\s*pointer-events: none;/);
  assert.doesNotMatch(styles, /outpost-onboarding__sign-in\.is-restoring/);
});
