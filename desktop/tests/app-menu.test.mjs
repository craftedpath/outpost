import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  MAX_RECENT_FOLDERS,
  MENU_ACTIONS,
  buildAppMenuTemplate,
  buildFileMenu,
  normalizeRecentFolders,
  pushRecentFolder,
} from "../electron/app-menu.mjs";

test("recent folders dedupe, trim, and cap", () => {
  assert.deepEqual(normalizeRecentFolders(["/b", "  ", "/a", "/b", "", null]), ["/b", "/a"]);
  assert.deepEqual(pushRecentFolder(["/b", "/a"], "/a"), ["/a", "/b"]);
  assert.deepEqual(pushRecentFolder(["/b"], "  "), ["/b"]);
  const many = Array.from({ length: MAX_RECENT_FOLDERS + 4 }, (_, index) => `/folder-${index}`);
  assert.equal(pushRecentFolder([], many[0]).length <= MAX_RECENT_FOLDERS, true);
  assert.equal(normalizeRecentFolders(many).length, MAX_RECENT_FOLDERS);
});

test("file menu carries the Outpost actions with native shortcuts", () => {
  const seen = [];
  const menu = buildFileMenu({ onAction: (type, payload) => seen.push([type, payload]), recentFolders: [] });
  assert.equal(menu.label, "File");
  const items = menu.submenu.filter((item) => item.label);
  const byLabel = new Map(items.map((item) => [item.label, item]));
  assert.equal(byLabel.get("New Chat")?.accelerator, "CmdOrCtrl+N");
  assert.equal(byLabel.get("New Project...")?.accelerator, "CmdOrCtrl+Shift+N");
  assert.equal(byLabel.get("New To-do")?.accelerator, "CmdOrCtrl+Shift+T");
  assert.equal(byLabel.get("Open Folder...")?.accelerator, "CmdOrCtrl+O");
  assert.equal(byLabel.get("Export Chat as Markdown...")?.accelerator, "CmdOrCtrl+Shift+S");
  assert.equal(byLabel.get("Archive Thread")?.accelerator, "CmdOrCtrl+Shift+A");
  assert.ok(byLabel.get("Open Recent"));
  // Close is routed through the browser pane so Cmd+W closes a focused browser tab, not the window.
  assert.equal(byLabel.get("Close")?.accelerator, "CmdOrCtrl+W");
  assert.ok(!menu.submenu.some((item) => item.role === "close"));

  byLabel.get("New Chat")?.click();
  byLabel.get("New Project...")?.click();
  byLabel.get("New To-do")?.click();
  byLabel.get("Open Folder...")?.click();
  byLabel.get("Export Chat as Markdown...")?.click();
  byLabel.get("Archive Thread")?.click();
  byLabel.get("Close")?.click();
  assert.deepEqual(seen.map(([type]) => type), [
    MENU_ACTIONS.NEW_CHAT,
    MENU_ACTIONS.NEW_PROJECT,
    MENU_ACTIONS.NEW_TODO,
    MENU_ACTIONS.OPEN_FOLDER,
    MENU_ACTIONS.EXPORT_CHAT,
    MENU_ACTIONS.ARCHIVE_THREAD,
    MENU_ACTIONS.CLOSE,
  ]);
});

test("open recent lists folders and opens them by path", () => {
  const seen = [];
  const menu = buildFileMenu({ onAction: (type, payload) => seen.push([type, payload]), recentFolders: ["/b", "/a"] });
  const recent = menu.submenu.find((item) => item.label === "Open Recent");
  assert.deepEqual(recent.submenu.map((item) => item.label), ["/b", "/a"]);
  recent.submenu[1]?.click();
  assert.deepEqual(seen, [[MENU_ACTIONS.OPEN_FOLDER_PATH, { path: "/a" }]]);

  const empty = buildFileMenu({ recentFolders: [] });
  const emptyRecent = empty.submenu.find((item) => item.label === "Open Recent");
  assert.equal(emptyRecent.submenu[0]?.enabled, false);
});

test("app template keeps macOS chrome and standard edit roles", () => {
  const mac = buildAppMenuTemplate({ platform: "darwin", onAction: () => {} });
  assert.equal(mac[0]?.label, "Outpost");
  // Electron's own labels would use app.getName(), which stays Orbit for the Keychain.
  assert.deepEqual(["about", "hide", "quit"].map((role) => mac[0].submenu.find((item) => item.role === role)?.label), ["About Outpost", "Hide Outpost", "Quit Outpost"]);
  const labels = mac.map((item) => item.label);
  assert.deepEqual(labels, ["Outpost", "File", "Edit", "View", "Window"]);
  const edit = mac.find((item) => item.label === "Edit");
  for (const role of ["undo", "cut", "copy", "paste", "selectAll"]) {
    assert.ok(edit.submenu.some((item) => item.role === role), `Edit keeps ${role}`);
  }

  const other = buildAppMenuTemplate({ platform: "linux", onAction: () => {} });
  assert.deepEqual(other.map((item) => item.label), ["File", "Edit", "View", "Window"]);
});

test("main and preload wire the menu to the renderer", async () => {
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.match(main, /buildAppMenuTemplate/);
  assert.match(main, /setApplicationMenu/);
  assert.match(main, /outpost:menu-action/);
  assert.match(main, /outpost:push-recent-folder/);
  assert.match(main, /outpost:save-transcript/);
  const preload = await readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8");
  assert.match(preload, /onMenuAction/);
  assert.match(preload, /pushRecentFolder/);
  assert.match(preload, /saveTranscript/);
});

test("New Chat menu action starts a chat in both Work and Code", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /if \(type === "new-chat"\) \{\n      startNewChat\(\);/);
  const handler = app.slice(app.indexOf("function startNewChat()"), app.indexOf("// macOS File menu actions arrive"));
  assert.match(handler, /setAppSettingsOpen\(false\);/);
  assert.match(handler, /newChatConversationId\(botsRef\.current, selectedId, appMode, preferencesRef\.current\.lastCodebaseId\)/);
  assert.match(handler, /if \(codeMode\) \{\n      if \(targetId !== selectedId\) openCodebase\(targetId\);\n    \} else \{\n      setInspectorOpen\(false\);/);
  assert.match(handler, /if \(hasLiveChat\(target\)\) clearBotChat\(targetId\);\n    else focusComposer\(\);/);
});

test("view zoom items send actions so a focused browser page zooms alone", () => {
  const seen = [];
  const mac = buildAppMenuTemplate({ platform: "darwin", onAction: (type) => seen.push(type) });
  const view = mac.find((item) => item.label === "View");
  assert.ok(!view.submenu.some((item) => ["zoomIn", "zoomOut", "resetZoom"].includes(item.role)), "no zoom roles, which only zoom Outpost itself");
  const byAccelerator = new Map(view.submenu.filter((item) => item.accelerator).map((item) => [item.accelerator, item]));
  for (const accelerator of ["CmdOrCtrl+0", "CmdOrCtrl+Plus", "CmdOrCtrl+=", "CmdOrCtrl+-"]) byAccelerator.get(accelerator).click();
  assert.deepEqual(seen, [MENU_ACTIONS.ZOOM_RESET, MENU_ACTIONS.ZOOM_IN, MENU_ACTIONS.ZOOM_IN, MENU_ACTIONS.ZOOM_OUT]);
  assert.equal(byAccelerator.get("CmdOrCtrl+=").visible, false, "Cmd+= zooms in without a second visible row");
  const window = mac.find((item) => item.label === "Window");
  assert.ok(!window.submenu.some((item) => item.role === "close"), "File > Close is the only Cmd+W");
});

test("the Outpost menu checks for updates right below About", () => {
  const seen = [];
  const [appMenu] = buildAppMenuTemplate({ platform: "darwin", onAction: (type) => seen.push(type) });
  assert.equal(appMenu.submenu[0].role, "about");
  const item = appMenu.submenu[1];
  assert.equal(item.label, "Check for Updates...");
  item.click();
  assert.deepEqual(seen, [MENU_ACTIONS.CHECK_FOR_UPDATES]);
  const windows = buildAppMenuTemplate({ platform: "win32", onAction: () => {} });
  assert.ok(!JSON.stringify(windows).includes("Check for Updates"), "only the macOS app menu has it, since updates are macOS only");
});

