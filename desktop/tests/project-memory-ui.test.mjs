import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { skipElectron } from "./fixtures/electron-gate.mjs";

const fixture = `
  import React from 'react';
  import {createRoot} from 'react-dom/client';
  import {ProjectWorkspace} from './WorkspaceProviderViews.jsx';
  import './styles.css';import './motion-tokens.css';import './motion.css';
  const root=createRoot(document.getElementById('root'));
  window.renderProject=(id='acme',enabled=true)=>{
    const database={id:'clients',slug:'clients',name:'Project',pluralName:'Projects',capabilities:enabled?[{name:'agent_memory',config:{memory_property:'notes'}}]:[]};
    const project={id,name:id==='acme'?'Acme':'Globex Technologies',providerId:'orbitos',database};
    root.render(<ProjectWorkspace project={project} catalog={{projectDatabase:database,databases:[database]}}
      state={{projectDetails:{['orbitos:'+id]:{project,tasks:[],modules:[]}},projectErrors:{},loadingProjects:{}}}
      onRefresh={()=>{window.refreshed=(window.refreshed||0)+1}}/>);
  };
  window.renderProject();
`;

test("Project memory lists entries, opens one to edit, handles conflicts and stays scoped when switching Projects", { skip: skipElectron, timeout: 60000 }, async () => {
  const bundle = await build({
    stdin: { contents: fixture, resolveDir: new URL("../src/", import.meta.url).pathname, loader: "jsx" },
    bundle: true, write: false, outdir: "out", platform: "browser", format: "iife", jsx: "automatic",
    resolveExtensions: [".js", ".jsx", ".ts", ".tsx", ".json"],
    loader: { ".svg": "dataurl", ".png": "dataurl", ".woff2": "dataurl" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env.DEV": "false" },
  });
  const directory = await mkdtemp(join(tmpdir(), "orbit-project-memory-"));
  let app;
  try {
    await writeFile(join(directory, "index.html"), '<div id="root"></div>');
    await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({width:1200,height:850,show:false}).loadFile(${JSON.stringify(join(directory, "index.html"))}));`);
    app = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.evaluate(() => {
      window.reads = [];
      window.writes = [];
      const sheet = { id: "sheet", name: "tracker", description: "Content tracker", type: "reference", pinned: true, expiresOn: null, updatedAt: "2026-10-31T10:00:00Z", content: "- Sheet: https://docs.google.com/spreadsheets/d/example", contentSha256: "hash-1" };
      window.memories = { acme: [sheet], globex: [{ id: "globex", name: "ads", description: "Globex account", type: "project", pinned: false, expiresOn: null, updatedAt: null, content: "- Globex account", contentSha256: "hash-2" }] };
      const summary = ({ content, contentSha256, ...entry }) => entry;
      window.outpost = {
        getWorkspaceMemory: async (request) => {
          window.reads.push(request);
          if (window.failRead) throw new Error("Memory is unavailable right now.");
          if (window.holdRead) return new Promise((resolve) => { window.finishRead = resolve; });
          if (request.entryId && window.missingEntry) return {};
          if (request.entryId) return { entry: Object.values(window.memories).flat().find((entry) => entry.id === request.entryId) };
          return { recordMemories: request.recordIds.map((recordId) => ({ recordId, entries: window.memories[recordId].map(summary) })) };
        },
        saveWorkspaceMemory: async (request) => {
          window.writes.push(request);
          if (window.failSave) throw new Error("tracker changed after you read it. Read it again before replacing it.");
          const { id, recordId, archive, ...attributes } = request.attributes;
          if (!id) {
            const entry = { id: `new-${window.writes.length}`, name: "new", updatedAt: null, contentSha256: "hash-new", ...attributes };
            window.memories[recordId].push(entry);
            return { entry, warning: "Saved in full. This memory now loads 13,000 characters in every run." };
          }
          const scope = Object.values(window.memories).find((entries) => entries.some((entry) => entry.id === id));
          const index = scope.findIndex((entry) => entry.id === id);
          if (archive) { scope.splice(index, 1); return { entry: {}, warning: "" }; }
          scope[index] = { ...scope[index], ...attributes, contentSha256: "hash-next" };
          return { entry: scope[index], warning: "" };
        },
      };
    });
    await page.addStyleTag({ content: bundle.outputFiles.find((file) => file.path.endsWith(".css")).text });
    await page.addScriptTag({ content: bundle.outputFiles.find((file) => file.path.endsWith(".js")).text });
    const open = () => page.getByRole("button", { name: "Agent memory", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Acme agent memory" });
    const row = (name) => page.getByRole("button", { name: new RegExp(name) });
    const content = page.getByRole("textbox", { name: "Memory", exact: true });
    const description = page.getByRole("textbox", { name: "Description", exact: true });
    await open();
    await row("Content tracker").waitFor();
    assert.deepEqual(await page.evaluate(() => window.reads[0]), { providerId: "orbitos", recordIds: ["acme"] });
    assert.match(await row("Content tracker").innerText(), /Always loaded · Reference/);
    await page.screenshot({ path: "/tmp/orbit-project-memory-desktop.png" });

    await row("Content tracker").click();
    await content.waitFor();
    assert.deepEqual(await page.evaluate(() => window.reads.at(-1)), { providerId: "orbitos", entryId: "sheet" });
    assert.match(await content.inputValue(), /docs\.google\.com/);
    assert.equal(await dialog.getByRole("button", { name: "Save", exact: true }).isDisabled(), true);
    await content.fill("- New sheet reference");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await row("Content tracker").waitFor();
    assert.deepEqual(await page.evaluate(() => window.writes[0].attributes), { id: "sheet", contentSha256: "hash-1", description: "Content tracker", type: "reference", content: "- New sheet reference", pinned: true, expiresOn: null });
    assert.equal(await page.evaluate(() => window.refreshed), 1);

    await row("Content tracker").click();
    await content.waitFor();
    assert.equal(await content.inputValue(), "- New sheet reference");
    await content.fill("- Do not save this");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await row("Content tracker").waitFor();
    assert.equal(await page.evaluate(() => window.writes.length), 1);

    await row("Content tracker").click();
    await content.waitFor();
    await page.evaluate(() => { window.failSave = true; });
    await content.fill("- Keep my draft on conflict");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("alert").waitFor();
    assert.equal(await content.inputValue(), "- Keep my draft on conflict");
    await page.evaluate(() => { window.failSave = false; window.memories.acme[0].content = "- Updated by Outpost"; });
    await page.getByRole("button", { name: "Reload memory" }).click();
    assert.equal(await content.inputValue(), "- Keep my draft on conflict");
    await page.getByRole("button", { name: "Discard edits and reload" }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some((element) => element.value === '- Updated by Outpost'));
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

    await page.evaluate(() => { window.missingEntry = true; });
    await row("Content tracker").click();
    assert.equal(await page.getByRole("alert").innerText(), "This memory could not open.");
    await page.evaluate(() => { window.missingEntry = false; });

    await page.getByRole("button", { name: "New memory" }).click();
    await description.waitFor();
    assert.equal(await page.getByRole("alert").count(), 0, "an error from the list does not follow the user into a new memory");
    assert.equal(await dialog.getByRole("button", { name: "Save", exact: true }).isDisabled(), true);
    assert.equal(await dialog.getByRole("button", { name: "Close", exact: true }).count(), 0, "the form's Cancel and Save replace the dialog's Close row");
    assert.ok(await content.evaluate((element) => element.offsetHeight) < 140, "the empty Memory box starts at a few lines");
    assert.deepEqual(await dialog.evaluate((element) => [...element.querySelectorAll(".custom-select__trigger > svg, .ow-input--date > svg")].map((icon) => getComputedStyle(icon).opacity)), ["1", "1"]);
    assert.equal(await dialog.getByRole("switch", { name: "Load in every thread" }).getAttribute("aria-checked"), "false");
    await description.fill("Rework sheet");
    await content.fill(("## References\nhttps://docs.google.com/spreadsheets/d/" + "a".repeat(150) + "\n").repeat(12));
    const grown = await content.evaluate((element) => ({ height: element.offsetHeight, overflow: getComputedStyle(element).overflowY }));
    assert.deepEqual(grown, { height: 360, overflow: "auto" }, "long memory grows to the cap and then scrolls");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: "/tmp/orbit-project-memory-mobile.png" });
    const geometry = await dialog.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return { left: box.left, right: box.right, overflow: element.scrollWidth > element.clientWidth };
    });
    assert.ok(geometry.left >= 0 && geometry.right <= 390 && !geometry.overflow, JSON.stringify(geometry));
    await page.setViewportSize({ width: 1200, height: 850 });
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Saved in full.").waitFor();
    assert.deepEqual(await page.evaluate(() => { const { content, ...rest } = window.writes.at(-1).attributes; return rest; }), { recordId: "acme", description: "Rework sheet", type: "project", pinned: false, expiresOn: null });

    await row("Rework sheet").click();
    await content.waitFor();
    await dialog.getByRole("button", { name: "Archive", exact: true }).click();
    await row("Rework sheet").waitFor({ state: "hidden" });
    assert.deepEqual(await page.evaluate(() => window.writes.at(-1).attributes), { id: "new-3", archive: true });

    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("button", { name: "Agent memory", exact: true }).evaluate((element) => element === document.activeElement), true);

    await page.evaluate(() => { window.failRead = true; });
    await open();
    await page.getByRole("alert").waitFor();
    await page.evaluate(() => { window.failRead = false; });
    await page.getByRole("button", { name: "Try again" }).click();
    await row("Content tracker").waitFor();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });

    await page.evaluate(() => { window.holdRead = true; });
    await open();
    await page.getByText("Loading memory...").waitFor();
    await page.evaluate(() => window.renderProject("globex"));
    await dialog.waitFor({ state: "hidden" });
    await page.evaluate(() => { window.finishRead({ recordMemories: [{ recordId: "acme", entries: [{ id: "old", description: "Old project" }] }] }); window.holdRead = false; });
    await open();
    await row("Globex account").waitFor();
    assert.equal(await row("Old project").count(), 0);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.evaluate(() => window.renderProject("globex", false));
    await page.getByRole("button", { name: "Agent memory", exact: true }).waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("button", { name: "Agent memory", exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
