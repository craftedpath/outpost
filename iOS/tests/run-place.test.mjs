import test from "node:test";
import assert from "node:assert/strict";
import { discardQuestion, resolveRunPlace, runPlaceNote } from "../src/lib/runPlace.ts";

const folder = { id: "cb", kind: "folder", name: "orbit", newChatsInCloud: false };
const state = (overrides = {}) => ({ places: [folder, { id: "agent", kind: "agent" }], catalog: { cloudThreads: true }, ...overrides });

test("a new chat follows the folder's choice", () => {
  assert.deepEqual(resolveRunPlace(state(), null, "cb|new"), { cloud: false, canChange: true });
  assert.deepEqual(resolveRunPlace(state({ places: [{ ...folder, newChatsInCloud: true }] }), null, "cb|new"), { cloud: true, canChange: true });
});

test("the picker hides for the Agent, an older Mac, and a Mac without cloud", () => {
  assert.equal(resolveRunPlace(state(), null, "agent|new"), null);
  assert.equal(resolveRunPlace(state({ places: [{ id: "cb", kind: "folder" }] }), null, "cb|new"), null);
  assert.equal(resolveRunPlace(state(), {}, "cb|live"), null);
  assert.equal(resolveRunPlace(state({ catalog: { cloudThreads: false } }), null, "cb|new"), null);
  assert.equal(resolveRunPlace(state(), null, "cb|live"), null, "a chat that has not loaded");
});

test("a cloud chat says so even after cloud is turned off", () => {
  const runPlace = { cloud: true, canChange: true };
  assert.deepEqual(resolveRunPlace(state({ catalog: { cloudThreads: false } }), { runPlace }, "cb|t1"), runPlace);
});

test("the sheet explains a chat that cannot move", () => {
  const note = (runPlace, running = false) => runPlaceNote(runPlace, { isNew: false, placeName: "orbit", running });
  assert.match(note({ cloud: false, canChange: false }), /stays Local/);
  assert.match(note({ cloud: true, canChange: false }, true), /when the current turn finishes/);
  assert.match(note({ cloud: true, canChange: true }), /deletes its cloud machine/);
});

test("the question names the files that would be deleted", () => {
  const many = discardQuestion({ files: ["a.txt", "b.txt"], count: 5, problem: "" });
  assert.equal(many.title, "Move without these 5 files?");
  assert.match(many.body, /a\.txt\nb\.txt\n3 more$/);
  assert.match(discardQuestion({ files: [], count: 0, problem: "E2B is offline" }).body, /E2B is offline/);
});
