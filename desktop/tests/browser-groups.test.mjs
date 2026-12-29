import test from "node:test";
import assert from "node:assert/strict";
import { codePaneAgentBrowserTab, codePaneInlineLink, normalizeCodePane, openCodePaneTab, patchCodePane } from "../src/codePane.js";
import { browserTabSections, groupBrowserTabs, visibleBrowserGroups } from "../src/browserTabGroups.js";

test("background groups preserve personal tabs, selection, local names and collapsed state", () => {
  let pane = normalizeCodePane({ tabs: ["browser","terminal"], activeTab: "terminal", inspectorOpen: true });
  const open = group => {
    const { patch, tab } = codePaneAgentBrowserTab(pane, "https://example.test/", { background: true, group });
    pane = patchCodePane({ chat: pane }, "chat", patch).chat;
    return tab;
  };
  const task = { id: "docs", name: "Docs" };
  const first = open(task);
  assert.notEqual(first, "browser");
  assert.equal(pane.browserGroups[0].collapsed, true);
  pane.browserGroups[0].name = "Guides";
  const second = open(task);
  assert.equal(pane.activeTab, "terminal");
  assert.equal(pane.browserGroups[0].name, "Guides");
  assert.deepEqual(pane.browserGroups[0].tabs, [first, second]);
  const moved = groupBrowserTabs(pane, [first], { id: "new", name: "New" });
  assert.deepEqual(moved.map(item => item.tabs), [[second], [first]]);
  const kept = patchCodePane({ chat: pane }, "chat", { tabs: pane.tabs.filter(tab => tab !== second) }).chat;
  assert.deepEqual(kept.browserGroups[0].tabs, [first], "a kept page retains its group during cleanup");
  assert.equal(kept.activeTab, "terminal");
  const closed = patchCodePane({ chat: kept }, "chat", { tabs: ["browser","terminal"] }).chat;
  assert.equal(closed.browserGroups, undefined);
});

test("ungrouped opens skip blank tabs in groups", () => {
  const group = { id: "docs", name: "Docs", tabs: ["browser"], collapsed: true };
  const pane = normalizeCodePane({ tabs: ["browser"], browserGroups: [group] });
  const { tab, patch } = codePaneAgentBrowserTab(pane, "https://link.test/");
  const next = patchCodePane({ chat: pane }, "chat", patch).chat;
  assert.notEqual(tab, "browser");
  assert.equal(next.activeTab, tab);
  assert.deepEqual(next.browserGroups, [group]);
  const withBlank = { ...next, tabs: [...next.tabs, "browser:3"] };
  assert.equal(codePaneAgentBrowserTab(withBlank, "https://next.test/").tab, "browser:3");
});

test("fallback groups stay out of the strip until a second page opens", () => {
  const group = { id: "chat", name: "Research", automatic: true };
  const first = codePaneAgentBrowserTab({}, "https://one.test/", { group }).patch;
  assert.deepEqual(visibleBrowserGroups(first.browserGroups), []);
  const second = codePaneAgentBrowserTab(first, "https://two.test/", { group, background: true }).patch;
  assert.equal(visibleBrowserGroups(second.browserGroups).length, 1);
  assert.equal(second.activeTab, first.activeTab);
  assert.equal(second.browserGroups[0].collapsed, false);
});

test("inline links open immediately after the selection, leaving other blanks alone", () => {
  const pane = { tabs: ["browser", "terminal", "files", "browser:2"], activeTab: "terminal" };
  const { patch } = codePaneInlineLink(pane, "https://example.test/");
  assert.deepEqual(patch.tabs, ["browser", "terminal", "browser:3", "files", "browser:2"]);
  assert.equal(patch.activeTab, "browser:3");
  assert.equal(patch.browserGroups, undefined);
  assert.equal(patch.browserUrls["browser:3"], "https://example.test/");
  assert.deepEqual(pane.tabs, ["browser", "terminal", "files", "browser:2"]);
  assert.equal(codePaneInlineLink({ ...pane, activeTab: "browser" }, "https://blank.test/").tab, "browser");
  assert.deepEqual(codePaneInlineLink({ tabs: ["launcher", "files"], activeTab: "launcher" }, "https://new.test/").patch.tabs, ["browser", "files"]);
});

test("a chat preview link selects its live URL without navigating or duplicating the tab", () => {
  const original = "http://127.0.0.1:5184/__qa/app-icon";
  const url = "http://127.0.0.1:5184/__qa/icon-angles?angle=D7#tiles";
  const pane = { tabs: ["browser", "terminal"], activeTab: "terminal", browserUrls: { browser: original },
    browserGroups: [{ id: "icons", name: "Icons", tabs: ["browser"], collapsed: true }] };
  const locations = { browser: url };
  const result = codePaneInlineLink(pane, url, { locations });
  assert.equal(result.tab, "browser");
  assert.equal(result.patch.activeTab, "browser");
  assert.equal(result.patch.browserGroups[0].collapsed, false);
  assert.equal(result.patch.browserUrls, undefined);
  assert.equal(codePaneInlineLink(pane, original, { locations }).tab, "browser:2");
  assert.equal(codePaneInlineLink(pane, url + "2", { locations }).tab, "browser:2");
  assert.equal(codePaneInlineLink(pane, url, { locations, opener: "browser" }).tab, "browser:2");
});

test("inline links follow a grouped tab without creating a new group or exposing a hidden group", () => {
  const group = { id: "docs", name: "Docs", tabs: ["browser", "browser:2"], collapsed: true };
  const pane = { tabs: [...group.tabs, "files"], browserGroups: [group], activeTab: "browser" };
  const { patch } = codePaneInlineLink(pane, "https://example.test/");
  assert.deepEqual(patch.tabs, ["browser", "browser:3", "browser:2", "files"]);
  assert.deepEqual(patch.browserGroups, [{ ...group, tabs: patch.tabs.slice(0, 3), collapsed: false }]);
  const hidden = { ...pane, browserGroups: [{ ...group, automatic: true, tabs: ["browser"] }] };
  const next = codePaneInlineLink(hidden, "https://other.test/");
  assert.deepEqual(visibleBrowserGroups(patchCodePane({ chat: hidden }, "chat", next.patch).chat.browserGroups), []);
});

test("the plus menu adds a separate tab to the right of all groups, even when folded", () => {
  const groups = [
    { id: "b", name: "Stays", tabs: ["browser:3"], collapsed: true },
    { id: "a", name: "Trails", tabs: ["browser", "browser:2"], collapsed: false },
  ];
  const tabs = openCodePaneTab(["terminal", "browser", "browser:2", "files", "browser:3"], "browser:4");
  assert.deepEqual(browserTabSections(tabs, groups), [
    { tabs: ["terminal"] },
    { group: groups[1], tabs: ["browser", "browser:2"] },
    { tabs: ["files"] },
    { group: groups[0], tabs: ["browser:3"] },
    { tabs: ["browser:4"] },
  ]);
});

test("a late addition to an earlier group stays beside its siblings after the first one closes", () => {
  const pane = normalizeCodePane({
    tabs: ["browser", "files", "browser:2", "terminal"],
    browserGroups: [{ id: "a", name: "Trails", tabs: ["browser:2", "browser"] }],
  });
  assert.deepEqual(pane.tabs, ["browser", "browser:2", "files", "terminal"]);
  const next = patchCodePane({ chat: pane }, "chat", { tabs: pane.tabs.slice(1) }).chat;
  assert.deepEqual(next.tabs, ["browser:2", "files", "terminal"]);
});

test("page opens follow the opener, leaving earlier blanks and background selection alone", () => {
  const pane = {
    tabs: ["browser", "browser:2", "browser:3", "files"], activeTab: "files", inspectorOpen: true,
    browserGroups: [{ id: "a", name: "Trails", tabs: ["browser:2", "browser:3"], collapsed: true }],
  };
  for (const background of [true, false]) {
    const { tab, patch } = codePaneInlineLink(pane, "https://example.test", { opener: "browser:2", background });
    assert.equal(tab, "browser:4");
    assert.deepEqual(patch.tabs, ["browser", "browser:2", tab, "browser:3", "files"]);
    assert.deepEqual(patch.browserGroups[0].tabs, ["browser:2", tab, "browser:3"]);
    assert.equal(patch.browserGroups[0].collapsed, background);
    assert.equal(patch.activeTab, background ? "files" : tab);
  }
});

test("grouped tabs fade only the edges with more tabs beyond them", { skip: process.env.ORBIT_ELECTRON_TESTS !== "1" }, async () => {
  const { build } = await import("esbuild");
  const { chromium } = await import("playwright");
  const bundle = await build({
    stdin: { loader: "jsx", resolveDir: new URL("../src/", import.meta.url).pathname, contents: `
      import "./styles.css";
      import { createRoot } from "react-dom/client";
      import { CodePaneTabs } from "./CodePaneTabs.jsx";
      const root = createRoot(document.getElementById("root"));
      const tabs = Array.from({ length: 8 }, (_, i) => "browser:" + i);
      function render(collapsed) {
        root.render(<CodePaneTabs tabs={tabs} active={tabs[0]} addItems={[{ id: "new", label: "New tab" }]}
          groups={[{ id: "work", name: "Research", tabs, collapsed }]} onGroup={() => render(!collapsed)} />);
      }
      render(false);
    ` },
    bundle: true, write: false, outdir: "out", jsx: "automatic", loader: { ".woff2": "dataurl", ".png": "dataurl" },
    define: { "import.meta.env": "{}" },
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    page.setDefaultTimeout(3000);
    await page.setContent('<div id="root" style="width:360px"></div>');
    await page.addStyleTag({ content: bundle.outputFiles.find(file => file.path.endsWith(".css")).text });
    await page.addScriptTag({ content: bundle.outputFiles.find(file => file.path.endsWith(".js")).text });
    const row = page.locator(".browser-groups");
    async function expectEdges(left, right) {
      await page.waitForFunction(([left, right]) => {
        const row = document.querySelector(".browser-groups");
        return row && row.classList.contains("has-more-left") === left && row.classList.contains("has-more-right") === right;
      }, [left, right]);
      assert.equal(await row.evaluate(el => getComputedStyle(el).maskImage !== "none"), left || right);
    }
    await expectEdges(false, true);
    await row.evaluate(el => el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2);
    await expectEdges(true, true);
    await row.evaluate(el => el.scrollLeft = el.scrollWidth);
    await expectEdges(true, false);
    assert.equal(await row.evaluate(el => getComputedStyle(el.nextElementSibling).maskImage), "none");
    await page.locator(".browser-group__toggle").click();
    await expectEdges(false, false);
    await page.locator(".browser-group__toggle").click();
    await expectEdges(false, true);
    await page.locator("#root").evaluate(el => el.style.width = "1400px");
    await expectEdges(false, false);
  } finally {
    await browser.close();
  }
});

test("a strip that still fits has no edge fade after a tab closes or opens", { skip: process.env.ORBIT_ELECTRON_TESTS !== "1" }, async () => {
  const { build } = await import("esbuild");
  const { chromium } = await import("playwright");
  const bundle = await build({
    stdin: { loader: "jsx", resolveDir: new URL("../src/", import.meta.url).pathname, contents: `
      import "./styles.css";
      import { createRoot } from "react-dom/client";
      import { CodePaneTabs } from "./CodePaneTabs.jsx";
      const root = createRoot(document.getElementById("root"));
      window.show = (ids) => root.render(<CodePaneTabs tabs={ids.map(id => "browser:" + id)}
        active="browser:0" addItems={[{ id: "new", label: "New tab" }]} />);
      window.show([0, 1, 2]);
    ` },
    bundle: true, write: false, outdir: "out", jsx: "automatic", loader: { ".woff2": "dataurl", ".png": "dataurl" },
    define: { "import.meta.env": "{}" },
  });
  const browser = await chromium.launch();
  try {
    // Motion stays on: the neighbor slide is what briefly looks like overflow.
    const page = await browser.newPage();
    page.setDefaultTimeout(3000);
    await page.setContent('<div id="root" style="width:600px"></div>');
    await page.addStyleTag({ content: bundle.outputFiles.find(file => file.path.endsWith(".css")).text });
    await page.addScriptTag({ content: bundle.outputFiles.find(file => file.path.endsWith(".js")).text });
    const list = page.locator(".code-pane-tabs__list");
    await list.waitFor();
    // Closing a middle tab slides its right neighbor left.
    for (const ids of [[0, 2], [0, 1, 2], [1, 2], [2]]) {
      await page.evaluate(ids => window.show(ids), ids);
      // Longer than the strip's 200ms slide.
      await page.waitForTimeout(400);
      assert.doesNotMatch(await list.getAttribute("class"), /has-more/, `tabs ${ids} fit`);
    }
  } finally {
    await browser.close();
  }
});
