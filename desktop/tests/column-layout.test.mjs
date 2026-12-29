import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  clampColumnWidth,
  clearColumnWidth,
  COLUMN_MAX,
  COLUMN_MIN,
  columnWidthFromPointer,
  defaultColumnWidth,
  resolveColumnWidth,
  widestColumnWidth,
} from "../src/columnLayout.js";

test("the sidebar keeps its default width while inspector widths follow compact and canvas modes", () => {
  assert.equal(defaultColumnWidth("sidebar"), 245);
  assert.equal(defaultColumnWidth("sidebar", { compact: true }), 245);
  assert.equal(defaultColumnWidth("inspector"), 336);
  assert.equal(defaultColumnWidth("inspector", { compact: true }), 300);
  assert.equal(defaultColumnWidth("inspector", { canvas: true }), 480);
  assert.equal(defaultColumnWidth("inspector", { canvas: true, compact: true }), 400);
  assert.equal(COLUMN_MAX.sidebar, 480);
  assert.equal(COLUMN_MAX.canvasInspector, Number.POSITIVE_INFINITY, "Browser, Terminal, Files, Changes, and Canvases have no fixed max width");
});

test("clampColumnWidth keeps min width, max width, and room for chat", () => {
  assert.equal(clampColumnWidth(80, { column: "sidebar", viewportWidth: 1400, otherFixed: 336 }), 200);
  assert.equal(clampColumnWidth(900, { column: "sidebar", viewportWidth: 1800, otherFixed: 336 }), 480);
  assert.equal(clampColumnWidth(900, { column: "inspector", viewportWidth: 1800, otherFixed: 296 }), 520);
  assert.equal(clampColumnWidth(900, { column: "inspector", canvas: true, viewportWidth: 1800, otherFixed: 296 }), 900);
  assert.equal(clampColumnWidth(1200, { column: "inspector", canvas: true, viewportWidth: 1800, otherFixed: 296 }), 1179);
  assert.equal(clampColumnWidth(1500, { column: "inspector", canvas: true, viewportWidth: 2000, otherFixed: 296 }), 1379, "wide code panes can grow past 1100px while preserving the chat minimum");
  assert.equal(clampColumnWidth(900, { column: "inspector", canvas: true, viewportWidth: 1200, otherFixed: 296 }), 579);
  assert.equal(clampColumnWidth("bad", { column: "inspector", viewportWidth: 1400 }), 280);
});

test("sidebar drag grows to the right and inspector drag grows to the left", () => {
  assert.equal(columnWidthFromPointer({
    startWidth: 296,
    startX: 296,
    clientX: 340,
    direction: 1,
    column: "sidebar",
    viewportWidth: 1400,
    otherFixed: 336,
  }), 340);
  assert.equal(columnWidthFromPointer({
    startWidth: 480,
    startX: 920,
    clientX: 880,
    direction: -1,
    column: "inspector",
    canvas: true,
    viewportWidth: 1400,
    otherFixed: 296,
  }), 520);
});

test("dragging the sidebar past its minimum collapses it instead of shrinking it", async () => {
  const { sidebarCollapsesFromPointer } = await import("../src/columnLayout.js");
  assert.equal(sidebarCollapsesFromPointer({ startWidth: 296, startX: 296, clientX: 200 }), false, "exactly the minimum still shows");
  assert.equal(sidebarCollapsesFromPointer({ startWidth: 296, startX: 296, clientX: 199 }), true);
  assert.equal(sidebarCollapsesFromPointer({ startWidth: 296, startX: 296, clientX: 20 }), true);

  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const move = app.match(/function moveColumnDrag\([\s\S]*?\n  \}/)?.[0] || "";
  assert.match(move, /if \(collapsed !== Boolean\(drag\.collapsed\)\) setSidebarHidden\(collapsed\);/, "the drag hides and reopens the sidebar");
  assert.match(app, /\(!sidebarCollapsed \|\| resizingColumn === "sidebar"\) && !sidebarSqueezed/, "the handle survives its own collapse so the drag can reopen it");
});

test("resolveColumnWidth uses a stored width and reset clears it", () => {
  assert.equal(resolveColumnWidth(360, "inspector", { viewportWidth: 1400, otherFixed: 296 }), 360);
  assert.equal(resolveColumnWidth(undefined, "inspector", { canvas: true }), 480);
  assert.deepEqual(clearColumnWidth({ sidebar: 320, inspector: 360 }, "sidebar"), { inspector: 360 });
});

test("inspector tabs reserve a stable scrollbar gutter", async () => {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const inspectorContentRule = styles.match(/\.inspector__content\s*\{([^}]*)\}/)?.[1] || "";

  assert.match(inspectorContentRule, /scrollbar-gutter:\s*stable/);
});

test("the chat workspace keeps its minimum width beside a wide inspector", async () => {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const shellRule = styles.match(/\.outpost-shell\.has-inspector\s*\{([^}]*)\}/)?.[1] || "";

  assert.equal(COLUMN_MIN.workspace, 325);
  assert.match(styles, /--workspace-min-width:\s*325px/);
  assert.match(shellRule, /minmax\(var\(--workspace-min-width\),\s*1fr\)/);
});

test("the sidebar keeps a minimum width without a responsive icon-only mode", async () => {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const sidebarRule = styles.match(/\n\.sidebar\s*\{([^}]*)\}/)?.[1] || "";

  assert.match(sidebarRule, /min-width:\s*var\(--sidebar-min-width\)/);
  assert.match(sidebarRule, /background:\s*color-mix\(in srgb, var\(--sidebar\) 78%, transparent\)/);
  assert.doesNotMatch(sidebarRule, /--muted:/, "sidebar uses global ink; do not override for contrast");
  assert.doesNotMatch(sidebarRule, /--text-/, "sidebar uses the global type ladder; do not remap sizes");
  assert.match(styles, /--sidebar: var\(--surface-1\)/);
  assert.match(styles, /@media \(prefers-reduced-transparency: reduce\) \{\s*\.sidebar \{ background: var\(--sidebar\); \}/);
  assert.match(styles, /--line: color-mix\(in srgb, var\(--ink\) 14%, transparent\)/, "hairlines are ink at 14%");
  assert.match(styles, /--line-strong: var\(--line\)/);
  assert.match(styles, /\.inspector \{[^}]*border-left: 1px solid var\(--line\)/);
  assert.doesNotMatch(styles, /--sidebar-width:\s*88px/);
});

test("the conversation scrolls vertically while inner elements own horizontal overflow", async () => {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const conversationRule = styles.match(/\.conversation\s*\{([^}]*)\}/)?.[1] || "";

  assert.match(conversationRule, /overflow-x:\s*hidden/);
  assert.match(conversationRule, /overflow-y:\s*auto/, "the conversation must keep vertical scrolling");
});

test("a browser coming into view opens the pane at its widest while chat keeps its minimum", async () => {
  assert.equal(widestColumnWidth("inspector", { canvas: true, viewportWidth: 1800, otherFixed: 296 }), 1179);
  assert.equal(widestColumnWidth("inspector", { canvas: true, viewportWidth: 1800, otherFixed: 0 }), 1475, "a hidden sidebar leaves more room");
  assert.equal(widestColumnWidth("inspector", { canvas: true, viewportWidth: 900, otherFixed: 296 }), COLUMN_MIN.canvasInspector, "never narrower than the pane minimum");
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const widen = app.match(/function widenPaneForBrowser\(\) \{[\s\S]*?\n  \}/)?.[0] || "";
  assert.match(widen, /inspectorOpen && codePaneTabKind\(inspectorMode\) === "browser"\) return/, "a browser already on screen keeps the user's width");
  assert.match(widen, /setColumnWidth\("canvasInspector", widestColumnWidth\("inspector"/);
  assert.match(app, /if \(codePaneTabKind\(tab\) === "browser"\) widenPaneForBrowser\(\);/, "user-opened browsers widen the pane");
  assert.match(app, /function openAgentBrowser[\s\S]*?widenPaneForBrowser\(\);[\s\S]*?setInspectorOpen\(true\)/, "agent-opened browsers widen the pane");
});

test("browser tab labels follow where the page navigated without changing its source", async () => {
  const { browserTabLocations, codePaneTabLabel } = await import("../src/codePane.js");
  const urls = { browser: "https://linear.app/pricing", "browser:2": "" };
  const merged = browserTabLocations(urls, { "pane-a|browser": "https://plane.so/pricing", "pane-a|browser:2": "https://stale.test/", "pane-b|browser": "https://other.test/" }, "pane-a");
  assert.equal(codePaneTabLabel("browser", ["browser", "browser:2"], merged), "plane.so");
  assert.equal(codePaneTabLabel("browser:2", ["browser", "browser:2"], merged), "New tab", "a blank tab stays a new tab");
  assert.equal(urls.browser, "https://linear.app/pricing", "the stored source URL is untouched, so the webview does not reload");
});

test("narrow windows move the sidebar, then the side panel, out of the chat's way", async () => {
  const { responsiveCollapse } = await import("../src/columnLayout.js");
  assert.deepEqual(responsiveCollapse({ available: 1400, sidebar: 296, panel: 336 }), { hideSidebar: false, hidePanel: false });
  assert.deepEqual(responsiveCollapse({ available: 900, sidebar: 296, panel: 336 }), { hideSidebar: true, hidePanel: false }, "the sidebar yields first");
  assert.deepEqual(responsiveCollapse({ available: 900, sidebar: 296, panel: 336, keep: "sidebar" }), { hideSidebar: false, hidePanel: true }, "a sidebar the user just reopened stays; the panel yields");
  assert.deepEqual(responsiveCollapse({ available: 700, sidebar: 296, panel: 480 }), { hideSidebar: true, hidePanel: true }, "neither fits beside the chat");
  assert.deepEqual(responsiveCollapse({ available: 600, sidebar: 296, panel: 0 }), { hideSidebar: true, hidePanel: false });
  assert.deepEqual(responsiveCollapse({ available: 600, sidebar: 0, panel: 336 }), { hideSidebar: false, hidePanel: true });
  assert.deepEqual(responsiveCollapse({ available: 621, sidebar: 296, panel: 0 }), { hideSidebar: false, hidePanel: false }, "exactly the chat minimum still fits");
  // Reopening a hidden sidebar beside an open panel: while hidden it is zero width and nothing is squeezed,
  // so Show must keep the sidebar or the panel squeezes it straight back out.
  assert.deepEqual(responsiveCollapse({ available: 1000, sidebar: 0, panel: 400, keep: "panel" }), { hideSidebar: false, hidePanel: false }, "a hidden sidebar is not squeezed");
  assert.deepEqual(responsiveCollapse({ available: 1000, sidebar: 296, panel: 400, keep: "panel" }), { hideSidebar: true, hidePanel: false }, "keeping the panel squeezes the reopened sidebar out");
  assert.deepEqual(responsiveCollapse({ available: 1000, sidebar: 296, panel: 400, keep: "sidebar" }), { hideSidebar: false, hidePanel: true }, "keeping the sidebar shows it");
});

test("titlebar header slots never cover the window nav with a drag region", async () => {
  // Electron drags the window from any app-region: drag box, ignoring pointer-events, and app-region
  // inherits. With the sidebar hidden the chat header slot starts under the nav buttons and comes
  // after them in the DOM, so an inherited drag there swallowed every Show sidebar click.
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.shell-titlebar__slot,\s*\.shell-titlebar__pane-slot \{ -webkit-app-region: no-drag; \}/);
  assert.match(styles, /\.shell-titlebar__slot > \*,\s*\.shell-titlebar__pane-slot > \* \{ -webkit-app-region: drag; \}/);
});

test("the desktop app keeps the sidebar column with its own toggle", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /\{renderSidebarNav\(\)\}/, "the column renders the sidebar content");
  assert.match(app, /sidebarToggle=\{\{/, "the title band has the sidebar toggle");
  assert.match(app, /search=\{\{ ref: searchTriggerRef, open: commandPaletteOpen, onOpen: openCommandPalette \}\}/, "the title band's Search button owns the search trigger ref");
  assert.match(app, /open=\{codebasePickerOpen\}/, "the sidebar opens the folder picker");
  assert.doesNotMatch(app, /DockedSidebarMenu|sidebarDocked/, "nothing docks the sidebar into a menu");
});
