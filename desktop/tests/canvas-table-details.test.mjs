import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

const FIXTURE = `
import React from "react";
import { createRoot } from "react-dom/client";
import { Table, Text, __OUTPOST_CANVAS_CSS, __OutpostCanvasRuntime } from "./electron/canvases/canvas-sdk.jsx";
const columns = [{ key: "name", label: "Name" }, { key: "spend", label: "Spend", type: "currency" }];
const rows = [
  { name: "Alpha", spend: 30, group: "Search", detail: <><Text>Alpha has <strong>rich inline content</strong>.</Text><Text>{"https://example.com/" + "long-".repeat(80)}</Text></> },
  { name: "Beta", spend: 10, group: "Search", detail: "Beta explanation" },
  { name: "Gamma", spend: 20, group: "Other", detail: "Gamma explanation" },
  { name: "Plain", spend: 5, group: "Other" },
];
createRoot(document.getElementById("root")).render(<__OutpostCanvasRuntime>
  <style>{__OUTPOST_CANVAS_CSS}</style>
  <section aria-label="First table"><Table columns={columns} rows={rows} groupBy="group" filterable totals /></section>
  <section aria-label="Second table"><Table columns={columns} rows={rows.map((row) => ({ ...row, id: row.name }))} /></section>
  <section aria-label="Wide table"><Table columns={[...columns, ...Array.from({length: 6}, (_, i) => ({key: "metric" + i, label: "Metric " + (i + 1), type: "currency"}))]} rows={rows} /></section>
  <details><summary>Other inline content</summary><p>Independent disclosure</p></details>
</__OutpostCanvasRuntime>);
`;

test("Canvas Table documents a single expanded detail per table", async () => {
  const declaration = await readFile(new URL("../electron/canvases/canvas-sdk.d.ts", import.meta.url), "utf8");
  assert.match(declaration, /Opening a row closes the other detail in this table/);
});

test("real canvas tables keep one detail open across groups, sorting and filtering without closing other tables", { skip: skipElectron, timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-table-details-"));
  let app;
  try {
    await build({
      stdin: { contents: FIXTURE, resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" },
      bundle: true, minify: true, outfile: join(directory, "bundle.js"), format: "iife", jsx: "automatic",
    });
    await writeFile(join(directory, "index.html"), '<div id="root"></div><script>window.__ORBIT_CANVAS_BOOT__={theme:{kind:new URLSearchParams(location.search).get("theme")||"dark"}};</script><script src="bundle.js"></script>');
    await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>{const w=new BrowserWindow({width:1000,height:1000,show:false,webPreferences:{backgroundThrottling:false}});w.loadFile(${JSON.stringify(join(directory, "index.html"))});});`);
    app = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const first = page.getByRole("region", { name: "First table", exact: true });
    const second = page.getByRole("region", { name: "Second table", exact: true });
    const row = (table, name) => table.getByRole("row", { name: new RegExp(`^${name} \\$`) });
    await first.getByRole("table").waitFor();
    assert.equal(await first.locator(".outpost-row-detail").count(), 0);
    await row(first, "Alpha").click();
    assert.equal(await first.locator(".outpost-row-detail").count(), 1);
    assert.equal(await first.locator(".outpost-row-detail strong").innerText(), "rich inline content");
    const hideAlpha = first.getByRole("button", { name: "Hide details for Alpha", exact: true });
    assert.equal(await hideAlpha.getAttribute("aria-controls"), await first.getByRole("region", { name: "Details for Alpha", exact: true }).getAttribute("id"));
    await hideAlpha.focus();
    await page.keyboard.press("Enter");
    assert.equal(await first.locator(".outpost-row-detail").count(), 0, "the disclosure button collapses by keyboard without double activation");
    await page.keyboard.press("Space");
    assert.equal(await first.locator(".outpost-row-detail").count(), 1);
    await row(first, "Beta").click();
    assert.equal(await first.locator(".outpost-row-detail").count(), 1);
    assert.equal(await first.locator(".outpost-row-detail").innerText(), "Beta explanation");
    await row(first, "Gamma").click();
    assert.equal(await first.locator(".outpost-row-detail").count(), 1, "selection is shared across groups, not per group");
    assert.equal(await first.locator(".outpost-row-detail").innerText(), "Gamma explanation");
    await row(first, "Gamma").click();
    assert.equal(await first.locator(".outpost-row-detail").count(), 0, "clicking the selected row collapses it");

    await row(second, "Alpha").click();
    await page.getByText("Other inline content", { exact: true }).click();
    await row(first, "Beta").click();
    await row(first, "Alpha").click();
    assert.equal(await second.locator(".outpost-row-detail").count(), 1, "each table owns its selection");
    assert.equal(await page.locator("details").getAttribute("open"), "", "other inline disclosures remain open");
    await row(first, "Plain").click();
    assert.match(await first.locator(".outpost-row-detail").innerText(), /Alpha has/);
    await first.getByRole("button", { name: "Spend", exact: true }).click();
    await first.getByRole("button", { name: "Spend", exact: true }).click();
    assert.equal(await first.locator(".outpost-row-detail").count(), 1);
    assert.match(await first.locator(".outpost-row-detail").innerText(), /Alpha has/, "id-less object rows retain selection after reordering");
    await first.getByRole("searchbox").fill("Gamma");
    assert.equal(await first.locator(".outpost-row-detail").count(), 0, "filtered-out rows do not leave detached details");
    await row(first, "Gamma").click();
    await first.getByRole("searchbox").fill("");
    assert.equal(await first.locator(".outpost-row-detail").count(), 1);
    assert.equal(await first.locator(".outpost-row-detail").innerText(), "Gamma explanation", "the previous selection does not reopen after clearing a filter");
    assert.match(await first.locator("tfoot").innerText(), /\$65/);
    const ids = await page.locator(".outpost-row-note[id]").evaluateAll((nodes) => nodes.map((node) => node.id));
    assert.equal(new Set(ids).size, ids.length, "detail targets are unique across tables");
    for (const theme of ["dark", "light"]) {
      const url = new URL(page.url());
      url.searchParams.set("theme", theme);
      await page.goto(url.href);
      await first.getByRole("button", { name: "Show details for Alpha", exact: true }).click();
      const wide = page.getByRole("region", { name: "Wide table", exact: true });
      await wide.getByRole("button", { name: "Show details for Alpha", exact: true }).click();
      for (const width of [1000, 440, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        const layout = await first.locator(".outpost-row-note").evaluate((node) => {
          const style = getComputedStyle(node);
          const cell = node.closest("td");
          return { padding: style.padding, radius: style.borderRadius, fill: style.backgroundColor, cellFill: getComputedStyle(cell).backgroundColor, noteWidth: node.getBoundingClientRect().width, cellWidth: cell.getBoundingClientRect().width, overflows: node.scrollWidth > node.clientWidth, theme: document.documentElement.dataset.canvasTheme };
        });
        assert.equal(layout.theme, theme);
        assert.equal(layout.padding, width > 500 ? "20px 24px" : "16px", `${theme} ${width}px has responsive inset padding`);
        assert.equal(layout.radius, "8px");
        assert.notEqual(layout.fill, "rgba(0, 0, 0, 0)", "the note has its own surface");
        assert.equal(layout.cellFill, "rgba(0, 0, 0, 0)", "the detail row does not become a full-width strip");
        assert.ok(layout.noteWidth < layout.cellWidth, "the note is inset from both table edges");
        assert.equal(layout.overflows, false, "rich text and long links wrap inside the inset");
        if (width < 500) {
          for (const end of [false, true]) {
            const inset = await wide.locator(".outpost-table-wrap").evaluate((wrap, end) => {
              wrap.scrollLeft = end ? wrap.scrollWidth : 0;
              const note = wrap.querySelector(".outpost-row-note");
              const pane = wrap.getBoundingClientRect();
              const box = note.getBoundingClientRect();
              return { scrolls: wrap.scrollWidth > wrap.clientWidth, left: box.left - pane.left, right: pane.right - box.right, overflows: note.scrollWidth > note.clientWidth };
            }, end);
            assert.equal(inset.scrolls, true, "the fixture exercises a horizontally scrolling table");
            assert.ok(inset.left >= 11 && inset.right >= 11, `${theme} ${width}px note stays fully inside the pane at either scroll position: ${JSON.stringify(inset)}`);
            assert.equal(inset.overflows, false);
          }
        }
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
