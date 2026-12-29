import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { LIVE_THREAD_ID } from "../src/chatArchive.js";
import { codePaneThreadKey, mountedCodePaneSessions, panesWithClosingPane, patchCodePane } from "../src/codePane.js";

const key = codePaneThreadKey("codebase-1", LIVE_THREAD_ID, "codebase");
const openPane = { tabs: ["browser", "terminal"], inspectorOpen: true, activeTab: "browser", browserUrls: { browser: "http://localhost:5173/" } };

test("a closing pane keeps its sessions mounted while the panel animates shut", () => {
  const closed = patchCodePane({ [key]: openPane }, key, { inspectorOpen: false });
  assert.deepEqual(mountedCodePaneSessions(closed), [], "a closed pane stops its sessions");

  const held = panesWithClosingPane(closed, { key, pane: openPane });
  assert.deepEqual(mountedCodePaneSessions(held).map((session) => session.tab), ["browser", "terminal"]);
  assert.equal(held[key].browserUrls.browser, "http://localhost:5173/", "the held browser keeps its page");
});

test("closing the last tab holds the pane as it was, with that tab's page", () => {
  const closed = patchCodePane({ [key]: { ...openPane, tabs: ["browser"] } }, key, { tabs: [], inspectorOpen: false });
  const held = panesWithClosingPane(closed, { key, pane: { ...openPane, tabs: ["browser"] } });

  assert.deepEqual(mountedCodePaneSessions(held).map((session) => session.tab), ["browser"]);
  assert.equal(held[key].browserUrls.browser, "http://localhost:5173/");
});

test("live panes win once the closing pane reopens or is dropped", () => {
  const reopened = { [key]: { ...openPane, tabs: ["terminal"], activeTab: "terminal" } };
  assert.equal(panesWithClosingPane(reopened, { key, pane: openPane }), reopened);

  const dropped = {};
  assert.equal(panesWithClosingPane(dropped, { key, pane: openPane }), dropped);
  assert.deepEqual(panesWithClosingPane(undefined, null), {});
});

test("both ways of closing the panel hold its sessions until the close animation ends", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");

  assert.match(app, /scheduleMotionExit\(\(\) => \{\s*closingCodePaneTimerRef\.current = null;\s*setClosingCodePane\(null\);\s*\}, "--panel-close-dur"\)/);
  assert.match(app, /function closeCodeInspector\(\) \{[\s\S]*?holdCodePaneWhileClosing\(key\);\s*setCodePanes/);
  assert.match(app, /if \(!remaining\.length\) holdCodePaneWhileClosing\(key\);/);
  assert.match(app, /mountedCodePaneSessions\(panesWithClosingPane\(codePanes, closingCodePane\), browserAgentRuns, agentBrowserTabsRef\.current\)/);
  assert.match(app, /visible: codeSessionsShowing \|\| session\.key === closingCodePane\?\.key/);
});

test("a held pane takes the live session id, so reopening mid-close keeps the same page", () => {
  const snapshot = { tabs: ["browser"], inspectorOpen: true, activeTab: "browser", browserUrls: { browser: "http://localhost:5173/" } };
  const closed = patchCodePane({ [key]: snapshot }, key, { inspectorOpen: false });
  const held = panesWithClosingPane(closed, { key, pane: snapshot });
  const reopened = patchCodePane(closed, key, { inspectorOpen: true });

  assert.ok(closed[key].sessionId, "the first patch names the session");
  assert.equal(mountedCodePaneSessions(held)[0].sessionId, mountedCodePaneSessions(reopened)[0].sessionId);
});
