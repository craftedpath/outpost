import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { hydrateDesktopWorkspace } from "../src/workspaceStartup.js";

test("selected chat paints before full histories and persistence is enabled only for the full snapshot", async () => {
  const preview = { bots: [{ id: "a", messages: [{ text: "latest" }] }] };
  const full = { bots: [{ ...preview.bots[0], previousChats: [{ id: "old", messages: [{ text: "history" }] }] }] };
  const events = [];
  let finishHistory;
  const history = new Promise((resolve) => { finishHistory = resolve; });
  const hydration = hydrateDesktopWorkspace({
    api: {
      runJournalIds: async () => ["running"],
      getStartupState: async () => preview,
      getState: () => { events.push("read-history"); return history; },
    },
    holdRuns: (ids) => events.push(["hold", ids]),
    yieldToPaint: async () => events.push("paint"),
    apply: (state, liveIds, complete) => { events.push(["apply", state, complete]); assert.equal(liveIds.has("running"), true); },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, [["hold", ["running"]], ["apply", preview, false], "paint", "read-history"]);
  finishHistory(full);
  await hydration;
  assert.deepEqual(events.at(-1), ["apply", full, true]);
});

test("a disposed renderer never applies its background history", async () => {
  let cancelled = false;
  let finishHistory;
  const applied = [];
  const hydration = hydrateDesktopWorkspace({
    api: { getState: () => new Promise((resolve) => { finishHistory = resolve; }) },
    holdRuns() {},
    isCancelled: () => cancelled,
    apply: (state) => applied.push(state),
  });
  await new Promise((resolve) => setImmediate(resolve));
  cancelled = true;
  finishHistory({ bots: [] });
  await hydration;
  assert.deepEqual(applied, []);
});

test("launch stays on the chat when workspace data arrives and Today opens from the sidebar pages", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /const \[workspaceView, setWorkspaceView\] = useState\(\{ kind: documentsPreview\?\.view \|\| "agent"/);
  assert.deepEqual(app.match(/openTodayWorkspace\([^)]*\);/g), ['openTodayWorkspace("pages");']);
  assert.equal(app.match(/setWorkspaceView\(\{ kind: "today"/g)?.length, 1, "startup must not redirect to Today");
});

test("App has no synchronous workspace IPC and prevents saving or editing preview histories", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const preload = await readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8");
  assert.doesNotMatch(app + preload, /getStateSync|orbit:get-state-sync/);
  assert.match(app, /setHydrated\(complete\)/);
  assert.match(app, /if \(!hydrated \|\| isQaFixtureRoute\(\)\) return;/);
  const fixtures = app.slice(app.indexOf("function isQaFixtureRoute()"), app.indexOf("function previewAppUpdate()"));
  assert.match(fixtures, /MESSAGE_QUEUE_FIXTURE \|\| LEARNING_REVIEW_FIXTURE/);
  assert.match(fixtures, /ISOLATED_PREVIEW_FIXTURE/, "isolated previews such as speed options and documents never save state");
  assert.match(app, /inert=\{!hydrated \|\| needsTerms \|\| undefined\}/);
});
