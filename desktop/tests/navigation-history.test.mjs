import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { emptyNavigationHistory, navigationKey, navigationLocation, recordNavigation, stepNavigation } from "../src/navigationHistory.js";

const agentView = { kind: "agent", providerId: "", projectId: "", databaseId: "", spaceId: "" };
const chat = (selectedId, appMode = "work") => navigationLocation({ appMode, selectedId, workspaceView: agentView });
const today = (selectedId = "a") => navigationLocation({ selectedId, workspaceView: { ...agentView, kind: "today" } });

function visit(...locations) {
  return locations.reduce((history, location) => recordNavigation(history, location), emptyNavigationHistory());
}

test("locations describe the page, with Settings and Routines above the workspace view", () => {
  assert.deepEqual(chat("a"), { kind: "chat", appMode: "work", selectedId: "a" });
  assert.equal(navigationLocation({ appSettingsOpen: true, appSettingsSection: "usage", routinesOpen: true }).kind, "settings");
  assert.equal(navigationLocation({ routinesOpen: true, workspaceView: { kind: "today" } }).kind, "routines");
  const project = navigationLocation({ workspaceView: { kind: "project", providerId: "orbitos", projectId: "p1", spaceId: "s1" } });
  assert.equal(navigationKey(project), "project|work|orbitos|p1|||s1");
  assert.notEqual(navigationKey(chat("a", "work")), navigationKey(chat("a", "code")));
});

test("revisiting the current page is not a new entry", () => {
  const history = visit(chat("a"), chat("a"), today(), today());
  assert.equal(history.entries.length, 2);
  assert.equal(history.index, 1);
});

test("a background chat change updates the current non-chat entry in place", () => {
  const history = visit(chat("a"), today("a"), today("b"));
  assert.equal(history.entries.length, 2);
  assert.equal(history.entries[1].selectedId, "b");
});

test("back and forward walk the entries, and a new visit drops the forward stack", () => {
  let history = visit(chat("a"), today(), chat("b"));
  const back = stepNavigation(history, -1);
  assert.equal(back.location.kind, "today");
  history = back.history;
  assert.equal(stepNavigation(history, 1).location.selectedId, "b");
  assert.equal(recordNavigation(history, history.entries[history.index]), history, "restoring an entry does not record it again");
  history = recordNavigation(history, chat("c"));
  assert.deepEqual(history.entries.map((entry) => entry.selectedId || entry.kind), ["a", "a", "c"]);
  assert.equal(stepNavigation(history, 1), null);
});

test("unavailable entries such as deleted chats are skipped", () => {
  const history = visit(chat("a"), chat("gone"), chat("b"));
  const step = stepNavigation(history, -1, (location) => location.selectedId !== "gone");
  assert.equal(step.location.selectedId, "a");
  assert.equal(stepNavigation(visit(chat("gone"), chat("b")), -1, (location) => location.selectedId !== "gone"), null);
});

test("history keeps the most recent entries", () => {
  const history = Array.from({ length: 60 }, (_, index) => chat(`c${index}`)).reduce((current, location) => recordNavigation(current, location, 50), emptyNavigationHistory());
  assert.equal(history.entries.length, 50);
  assert.equal(history.entries[0].selectedId, "c10");
  assert.equal(history.index, 49);
});

test("the window title bar has Back, Forward, and the sidebar toggle with keyboard shortcuts", async () => {
  const [app, settings, main] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/AppSettingsModal.jsx", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(app, /aria-label="Back" aria-keyshortcuts="Meta\+BracketLeft"/);
  assert.match(app, /aria-label="Forward" aria-keyshortcuts="Meta\+BracketRight"/);
  assert.match(app, /event\.key === "\[" \|\| event\.key === "\]"/);
  assert.match(settings, /title: "Back", detail: "Previous chat, page, or settings section", keys: \[MOD, "\["\]/);
  assert.match(main, /trafficLightPosition: \{ x: 20, y: 16 \}/);
  assert.match(app, /<div className="shell-titlebar">\n        <div className="shell-titlebar__nav">\n          <WindowNavControls\n            navigation=\{windowNavigation\}\n            sidebarToggle=\{\{/, "the title band holds the only Back / Forward / sidebar controls");
  assert.match(app, /<SidebarSimple size=\{18\} \/>/);
});

test("the sidebar sits on the frame with no icon rail, and the chat is a rounded card set off by a gap", async () => {
  const [app, styles] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);
  for (const [id, label] of [["today", "Today"], ["log", "Log"], ["canvases", "Canvases"], ["images", "Images"], ["projects", "Projects"], ["plugins", "Plugins"], ["routines", "Schedules"]]) {
    assert.match(app, new RegExp(`\\{ id: "${id}", label: "${label}", Icon: `), `${label} is a sidebar page`);
  }
  assert.match(app, /\{ id: "today", label: "Today",[^\n]*\n    \{ id: "log", label: "Log",[^\n]*\n    \{ id: "routines", label: "Schedules",/, "Log sits between Today and Schedules");
  assert.doesNotMatch(app, /shell-rail|SHELL_RAIL|id: "home"/, "there is no icon rail and no Home item");
  assert.doesNotMatch(styles, /shell-rail/);
  assert.match(styles, /grid-template-columns: var\(--sidebar-width\) minmax\(0, 1fr\) 0px;\n  grid-template-rows: var\(--shell-titlebar-height\) minmax\(0, 1fr\);/);
  assert.match(styles, /--shell-frame: color-mix\(in srgb, var\(--surface-tint\) 4%, var\(--surface-base\)\);\n  --shell-sidebar: var\(--shell-frame\);\n  --shell-workspace: var\(--surface-base\);/, "the sidebar is one step above the base; the chat card is the base");
  assert.match(styles, /\.outpost-shell > \.sidebar \{ --sidebar: var\(--shell-frame\); grid-area: 2 \/ 1; padding-top: 5px; background: transparent; \}/, "the sidebar has no fill, border or corners of its own");
  assert.doesNotMatch(styles, /\.outpost-shell > \.sidebar \{[^}]*border-right/, "no border between the sidebar and the chat");
  assert.match(styles, /\.code-sessions \{ position: absolute; top: var\(--shell-titlebar-height\);/);
});

test("every page is its own row above the folder picker, and the sidebar stays beside every page", async () => {
  const [app, plugins, library, styles, foot, palette, pageRows] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/PluginsModal.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/CanvasLibrary.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../src/SidebarFoot.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/CommandPalette.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/SidebarPages.jsx", import.meta.url), "utf8"),
  ]);
  assert.doesNotMatch(app, /<PluginsModal|setPluginsOpen/, "Plugins is no longer a modal");
  assert.match(app, /workspaceView\.kind === "plugins" \? \(\n          <PluginsPage onTryPlugin=\{tryPlugin\} \/>/);
  assert.match(app, /workspaceView\.kind === "canvases" \? \(\n          <CanvasesPage/);
  assert.match(app, /const SHELL_PAGE_KINDS = new Set\(\["plugins", "canvases", "images", "log"\]\);/);
  assert.doesNotMatch(app, /if \(!codeMode\) return;\n    if \(workspaceView\.kind !== "agent"/, "pages stay open whichever place the sidebar holds");
  assert.match(plugins, /export function PluginsPage\(\{ onTryPlugin \}\) \{\n  return <PluginsModal open variant="page" onTryPlugin=\{onTryPlugin\} \/>;/);
  assert.match(library, /export function CanvasesPage\(/);
  assert.match(library, /showScope=\{false\}/);
  assert.doesNotMatch(library, /Teammates/);

  const openFromPage = app.slice(app.indexOf("function openCanvasFromPage("), app.indexOf("async function deleteCanvasRecord("));
  assert.match(openFromPage, /setWorkspaceView\(\{ kind: "canvases",[^}]*recordId: record\.message\.id/, "a canvas opens full-page on the Canvases page");
  assert.doesNotMatch(openFromPage, /selectBot|setInspectorOpen|openCodePane/, "opening from the page does not jump to the chat or side panel");
  assert.match(app, /const pageCanvasId = workspaceView\.kind === "canvases" \? workspaceView\.recordId \|\| "" : "";/);
  assert.match(app, /record=\{pageCanvasId \? openCanvasRecord : null\}/);
  assert.match(library, /if \(record\?\.canvas\) \{[\s\S]*aria-label="Back to canvases"[\s\S]*<CanvasInspector canvas=\{record\.canvas\}/);

  assert.match(app, /const projectsPageOpen = workspaceView\.kind === "projects" \|\| workspaceView\.kind === "project" \|\| \(workspaceView\.kind === "database" && Boolean\(workspaceView\.projectId\)\);/, "Projects, a Project, and its database pages count as the Projects page");
  assert.doesNotMatch(app, /sidebarAway|SIDEBARLESS_PAGE_KINDS|SIDEBAR_SLOT_PAGE_KINDS|ShellSidebarSlot/, "no page hides or takes over the sidebar, since it is the way back to a thread");
  assert.match(app, /const appliedSidebarWidth = !sidebarCollapsed \? sidebarOpenWidth : null;/);
  assert.match(app, /        \)\}\n        <SidebarFoot\n[\s\S]{0,320}?\/>\n      <\/aside>/, "the foot is last in the sidebar, outside the Settings branch, so Settings keeps it too");
  assert.match(app, /const todayDue = todayPriorityItems\(/, "the due count is Today's own list");
  assert.match(app, /<SidebarPages pages=\{shellPages\} layout=\{preferences\.sidebarPages\} [^\n]* due=\{todayDue\} \/>\n        \{renderSidebarNav\(\)\}/, "the pages sit above the folder picker");
  assert.match(pageRows, /const rows = pick\(true\);\n  const more = pick\(false\);/, "checked pages are rows and the rest are in More");
  assert.match(pageRows, /label: "Customize sidebar"/);
  assert.match(pageRows, /placement="left-start"\s+openOnHover/, "More opens beside the sidebar");
  assert.match(foot, /<span>Settings<\/span>\s*<\/button>\s*<SidebarUpdateButton [^\n]*\n      <ProcessMenu /, "Settings fills the row, then update and processes at the right");
  assert.match(pageRows, /aria-current=\{active \? "page" : undefined\}/);
  assert.match(app, /pages=\{\[\.\.\.shellPages, \{ id: "settings"/, "the command palette opens every page, so they stay reachable with the sidebar hidden");
  assert.match(palette, /item\.kind === "page"\) item\.page\.onSelect\(\)/);
  assert.match(styles, /\.sidebar-foot \{ flex: none;/, "the foot never scrolls away");
  assert.match(styles, /\.plugins-popup\.plugins-page \{ grid-area: 1 \/ 1 \/ -1;/);
});

test("page and chat headers render in the title band, right of the inner sidebar", async () => {
  const [app, header, plugins, styles] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/AppHeader.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/PluginsModal.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);
  assert.match(header, /return shellTitlebar \|\| \(classes\.includes\("workspace-header"\) && !classes\.includes\("workspace-form-builder__bar"\)\);/, "workspace headers move up; the form builder bar stays in the card");
  assert.match(header, /return inTitlebar \? createPortal\(header, slot\) : header;/);
  assert.match(app, /<div className="shell-titlebar__slot" ref=\{setShellTitlebarSlot\} \/>/);
  assert.match(app, /<ShellTitlebarSlot\.Provider value=\{shellTitlebarSlot\}>\n      <main className=\{`workspace/, "only the workspace provides the slot, so inspector headers stay put");
  assert.equal(plugins.match(/shellTitlebar=\{variant === "page"\}/g).length, 5, "the Plugins page headers join the band only as a page");
  assert.match(styles, /\.shell-titlebar \{ grid-area: 1 \/ 1 \/ 2 \/ -1; display: grid; grid-template-columns: subgrid;/);
  assert.match(styles, /\.shell-titlebar__slot \{ grid-column: 2;/, "headers start at the workspace column");
  assert.match(styles, /\.outpost-shell > \.workspace,\n\.outpost-shell > \.workspace \.plugins-page,\n\.outpost-shell > \.workspace \.plugins-page \.plugin-detail-page \{ --header-height: 0px; \}/);
  assert.match(styles, /\.outpost-shell > \.workspace \.workspace-form-builder \{ --header-height: 54px; \}/);
});

test("with the sidebar hidden the header starts after the nav controls", async () => {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(styles, /--shell-nav-end: calc\(12px \+ var\(--traffic-lights-inset\) \+ 5 \* 28px \+ 4 \* 2px\);/, "the sidebar toggle, Back, Forward, Search and New chat: five 28px buttons with 2px gaps");
  assert.match(styles, /\.shell-titlebar__slot \{ --shell-slot-offset: max\(0px, var\(--shell-nav-divider\) - var\(--sidebar-width\)\); position: relative; pointer-events: none; \}/, "the slot spans the whole chat column but lets clicks through to the controls");
  assert.match(styles, /\.shell-titlebar__slot > \.app-header \{ margin-left: var\(--shell-slot-offset\); \}/, "only the header's content moves past the nav controls, following the animating width");
  assert.doesNotMatch(styles, /\.shell-titlebar__slot(:not\(:empty\))?::before/, "the chat header has no divider");
  assert.match(styles, /@property --sidebar-width \{\n  syntax: "<length>";/, "the width is registered so it can animate");
  assert.match(styles, /transition: --sidebar-width var\(--panel-close-dur\) var\(--panel-ease\), grid-template-columns/);
});

test("the frame wraps the card with a thin strip on the right and bottom", async () => {
  const [app, styles] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);
  assert.match(styles, /--shell-frame-inset: 5px;/);
  assert.match(styles, /padding: 0 var\(--shell-frame-inset\) var\(--shell-frame-inset\) 0;/);
  assert.match(styles, /\.outpost-shell > \.workspace \{ grid-area: 2 \/ 2; height: auto; margin-left: var\(--shell-frame-inset\); border-radius: var\(--shell-card-radius\);/, "the card rounds all four corners, with the same gap on its left");
  assert.match(styles, /\.column-resize--sidebar \{ left: calc\(var\(--sidebar-width\) \+ var\(--shell-frame-inset\) \/ 2 - 4px\); \}/, "the sidebar resize handle sits in the gap");
  assert.match(styles, /\.outpost-shell\.has-inspector > \.workspace \{ border-top-right-radius: 0; border-bottom-right-radius: 0; \}/, "the inspector takes the right corners when open");
  assert.match(styles, /\.code-sessions \{ position: absolute; top: var\(--shell-titlebar-height\); right: var\(--shell-frame-inset\); bottom: var\(--shell-frame-inset\);/);
  assert.match(styles, /\.column-resize--inspector \{ right: calc\(var\(--inspector-width\) \+ var\(--shell-frame-inset\) - 4px\); \}/);
  assert.match(app, /const SHELL_FRAME_INSET = 5;/);
  assert.match(app, /window\.innerWidth - SHELL_FRAME_INSET/, "column math leaves room for the strip");
});


test("side panel tabs sit in the title band above the panel, and chat titles yield to the header controls", async () => {
  const [app, header, styles] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/AppHeader.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);
  assert.match(header, /return String\(className\)\.split\(\/\\s\+\/\)\.includes\("inspector__topbar"\);/, "every panel header moves up, including the Browser / Terminal / Changes tabs");
  assert.match(app, /<div className="shell-titlebar__pane-slot" ref=\{setShellPaneTitlebarSlot\} \/>/);
  assert.match(app, /<ShellPaneTitlebarSlot\.Provider value=\{shellPaneTitlebarSlot\}>\n      <MotionPresence exitToken="--panel-close-dur">\{inspectorShown/);
  assert.match(styles, /\.shell-titlebar__pane-slot \{ position: relative; grid-column: 3;/, "tabs line up with the panel column");
  assert.match(styles, /\.outpost-shell\.is-canvas-focus \.shell-titlebar__pane-slot \{ grid-column: 1 \/ -1; margin-left: var\(--shell-nav-divider\); \}/, "in full-screen canvases the tabs start after the nav controls");
  assert.match(styles, /\.outpost-shell > \.inspector,\n\.outpost-shell > \.workspace,/, "the panel reserves no header row inside the card");
  assert.match(styles, /\.shell-titlebar__slot \.chat-history__trigger \{ flex: 0 1 auto; min-width: 0; \}/, "long titles truncate instead of running under the controls");
});

test("the side panel tabs have the only title band divider, built from global tokens", async () => {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(styles, /--titlebar-divider-width: 1px;\n  --titlebar-divider-height: 24px;\n  --titlebar-divider-color: var\(--line\);/);
  assert.match(styles, /\.shell-titlebar__pane-slot:not\(:empty\)::before \{ content: ""; position: absolute; top: 50%; left: 0; width: var\(--titlebar-divider-width\); height: var\(--titlebar-divider-height\); background: var\(--titlebar-divider-color\); translate: 0 -50%; \}/);
  assert.doesNotMatch(styles, /::before \{[^}]*height: 16px;[^}]*background: var\(--line\)/, "no title band divider hardcodes its own size or color");
});


test("sidebars and panels move quickly with a snappy settle", async () => {
  const motion = await readFile(new URL("../src/motion.css", import.meta.url), "utf8");
  assert.match(motion, /--panel-open-dur: 260ms;\n  --panel-close-dur: 220ms;\n  --panel-ease: cubic-bezier\(0\.32, 0\.72, 0, 1\);/);
});


test("narrow windows step the sidebar and side panel aside without closing them", async () => {
  const [app, styles] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);
  assert.match(app, /const responsiveLayout = responsiveCollapse\(\{\n    available: viewportWidth,/);
  assert.match(app, /\$\{sidebarCollapsed \|\| sidebarSqueezed \? " is-sidebar-hidden" : ""\}\$\{panelSqueezed \? " is-panel-squeezed" : ""\}/);
  assert.match(app, /onShow: \(\) => \{\n                setSidebarHidden\(false\);[\s\S]{0,260}?setResponsiveKeep\("sidebar"\);/, "reopening the sidebar keeps it and lets the panel yield");
  assert.match(app, /useEffect\(\(\) => \{\n    if \(inspectorOpen\) setResponsiveKeep\("panel"\);\n  \}, \[inspectorOpen, inspectorMode\]\);/, "opening or switching the panel keeps it");
  assert.equal(app.match(/if \(revealSqueezedPanel\(\)\) return;/g).length, 2, "header toggles reveal a squeezed panel instead of closing it");
  assert.match(app, /appliedSidebarWidth != null && !sidebarSqueezed \?/, "a saved sidebar width cannot hold a squeezed sidebar open");
  assert.doesNotMatch(app, /\{\(!showingCodePane \|\| panelSqueezed\) && <CodePaneMenu/, "the … menu stays in the header whether or not the panel shows");
  assert.match(styles, /\.outpost-shell\.has-inspector\.is-panel-squeezed \{ grid-template-columns: var\(--sidebar-width\) minmax\(0, 1fr\) 0px; \}/);
  assert.match(styles, /\.outpost-shell\.has-inspector\.is-panel-squeezed \.code-sessions\.is-showing \{ width: 0; visibility: hidden;/, "sessions stay mounted, just out of view");
});
