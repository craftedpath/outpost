import test from "node:test";
import assert from "node:assert/strict";
import { moveSidebarPage, normalizeSidebarPages, toggleSidebarPage } from "../src/sidebarPageLayout.js";

const shownIds = (layout) => layout.filter((entry) => entry.shown).map((entry) => entry.id);
const ids = (layout) => layout.map((entry) => entry.id);

test("a new workspace shows Today, Log, Schedules and Plugins, with the rest under More", () => {
  assert.deepEqual(shownIds(normalizeSidebarPages(undefined)), ["today", "log", "routines", "plugins"]);
  assert.deepEqual(ids(normalizeSidebarPages(undefined)).slice(4), ["projects", "canvases", "images"]);
});

test("a saved layout keeps its order and drops unknown or repeated pages", () => {
  const layout = normalizeSidebarPages([{ id: "images", shown: true }, { id: "gone", shown: true }, { id: "today", shown: false }, { id: "images", shown: false }, null]);
  assert.deepEqual(ids(layout).slice(0, 2), ["images", "today"]);
  assert.deepEqual(shownIds(layout), ["images"]);
  assert.equal(layout.length, 7, "pages the save has never seen are added under More");
});

test("every page can be unchecked", () => {
  const none = normalizeSidebarPages(undefined).map(({ id }) => ({ id, shown: false }));
  assert.deepEqual(shownIds(normalizeSidebarPages(none)), []);
});

test("toggling and moving return a new layout and stay in range", () => {
  const start = normalizeSidebarPages(undefined);
  assert.deepEqual(shownIds(toggleSidebarPage(start, "projects")), ["today", "log", "routines", "plugins", "projects"]);
  assert.deepEqual(ids(moveSidebarPage(start, 0, 2)).slice(0, 3), ["log", "routines", "today"]);
  assert.equal(moveSidebarPage(start, 0, -1), start);
  assert.equal(moveSidebarPage(start, 6, 9), start);
  assert.deepEqual(shownIds(start), ["today", "log", "routines", "plugins"]);
});
