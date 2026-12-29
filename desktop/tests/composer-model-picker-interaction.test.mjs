import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

test("one provider keeps a full search field above the model list", { skip: skipElectron, timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-model-search-"));
  let application;
  try {
    await build({
      stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {ComposerModelPicker} from './src/ComposerModelPicker.jsx';
        createRoot(document.getElementById('root')).render(<ComposerModelPicker providerId="meta" value="muse-1" groups={[{id:'meta',label:'Meta',models:[{value:'muse-1',label:'Muse Spark 1'},{value:'muse-2',label:'Muse Spark 2'}]}]} onModelChange={()=>{}} onEffortChange={(value)=>{window.selectedEffort=value}} onSpeedChange={()=>{}} />);`,
        resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" },
      bundle: true, outfile: join(directory, "bundle.js"), format: "iife", jsx: "automatic", loader: { ".svg": "dataurl", ".png": "dataurl" },
    });
    const styles = (await readFile(new URL("../src/styles.css", import.meta.url), "utf8")).replace(/^@import.*$/gm, "");
    await writeFile(join(directory, "index.html"), `<style>${styles}#root{position:absolute;right:80px;bottom:80px;width:auto;height:auto}</style><div id="root"></div><script src="bundle.js"></script>`);
    await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron'); app.whenReady().then(()=>{const w=new BrowserWindow({width:1000,height:800});w.loadFile(${JSON.stringify(join(directory, "index.html"))});});`);
    application = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await application.firstWindow();
    page.setDefaultTimeout(5000);
    await page.getByRole("button", { name: /^Choose model and provider/ }).click();
    await page.locator('.composer-model-picker__sections > button').first().hover();
    const search = page.getByRole("textbox", { name: "Search models" });
    await search.waitFor({ state: "visible" });
    assert.equal(await page.locator('.composer-model-picker__search-open').count(), 0);
    assert.equal(await page.getByRole('button', {name:'Close search',exact:true}).count(), 0);
    const bounds = await page.evaluate(() => {
      const input = document.querySelector('.composer-model-picker__search').getBoundingClientRect();
      const list = document.querySelector('.composer-model-picker__option-list').getBoundingClientRect();
      return { width: input.width, gap: list.top - input.bottom };
    });
    assert.ok(bounds.width > 250);
    assert.ok(bounds.gap >= 0, "model list must not overlap the search field");
    await search.fill('Spark 2');
    assert.equal(await page.locator('.composer-model-picker__option-list button').count(), 1);
    await page.getByRole('button', {name:'Clear search',exact:true}).click();
    assert.equal(await page.locator('.composer-model-picker__option-list button').count(), 2);
    assert.equal(await search.isVisible(), true);
    await search.fill('Spark 1');
    await search.press('Escape');
    assert.equal(await search.inputValue(), '');
    assert.equal(await search.isVisible(), true);
    if (process.env.ORBIT_MODEL_SEARCH_SCREENSHOT) await page.screenshot({path:process.env.ORBIT_MODEL_SEARCH_SCREENSHOT});
    await page.locator('.composer-model-picker__sections > button').filter({ hasText: 'Effort' }).hover();
    await page.getByRole('button', { name: /^Max Maximum reasoning/ }).click();
    assert.equal(await page.evaluate(() => window.selectedEffort), 'xhigh');
  } finally {
    await application?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("favorites tab sits at the top of the provider rail, keeps the selected check fixed, and supports right-click actions", { skip: skipElectron, timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-model-favorites-"));
  let application;
  try {
    await build({
      stdin: {
        contents: `import React, { useState } from "react";
        import { createRoot } from "react-dom/client";
        import { ComposerModelPicker } from "./src/ComposerModelPicker.jsx";
        import { moveFavoriteModel, toggleFavoriteModel } from "./src/modelFavorites.js";
        const groups = [
          { id: "openai-codex", label: "Codex", models: [{ value: "gpt-6.2-sol", label: "GPT-6.2 Sol" }] },
          { id: "google-antigravity", label: "Google Antigravity", models: [{ value: "gemini-4-neon", label: "Gemini 4 Neon" }, { value: "gemini-4-carbon", label: "Gemini 4 Carbon" }] },
        ];
        function Harness() {
          const [selected, setSelected] = useState({ providerId: "google-antigravity", model: "gemini-4-neon" });
          const [favorites, setFavorites] = useState([
            { providerId: "google-antigravity", model: "gemini-4-neon" },
            { providerId: "openai-codex", model: "gpt-6.2-sol" },
          ]);
          const [agentDefault, setAgentDefault] = useState({ providerId: "openai-codex", model: "gpt-6.2-sol" });
          window.state = { selected, favorites, agentDefault };
          return (
            <ComposerModelPicker
              providerId={selected.providerId}
              value={selected.model}
              groups={groups}
              favoriteModels={favorites}
              onToggleFavorite={(providerId, model) => setFavorites((current) => toggleFavoriteModel(current, providerId, model))}
              modelMenuActions={{
                agentDefault,
                onMoveFavorite: (providerId, model, direction, visibleKeys) => setFavorites((current) => moveFavoriteModel(current, providerId, model, direction, visibleKeys)),
                onSetAgentDefault: (providerId, model) => setAgentDefault({ providerId, model }),
              }}
              onModelChange={(providerId, model) => setSelected({ providerId, model })}
              onEffortChange={() => {}}
              onSpeedChange={() => {}}
            />
          );
        }
        createRoot(document.getElementById("root")).render(<Harness />);`,
        resolveDir: new URL("..", import.meta.url).pathname,
        loader: "jsx",
      },
      bundle: true,
      outfile: join(directory, "bundle.js"),
      format: "iife",
      jsx: "automatic",
      loader: { ".svg": "dataurl", ".png": "dataurl" },
    });
    const styles = (await readFile(new URL("../src/styles.css", import.meta.url), "utf8")).replace(/^@import.*$/gm, "");
    await writeFile(join(directory, "index.html"), `<style>${styles}#root{position:absolute;right:80px;bottom:80px;width:auto;height:auto}</style><div id="root"></div><script src="bundle.js"></script>`);
    await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require("electron"); app.whenReady().then(()=>{const w=new BrowserWindow({width:1000,height:800,show:false});w.loadFile(${JSON.stringify(join(directory, "index.html"))});});`);
    application = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await application.firstWindow();
    page.setDefaultTimeout(5000);

    await page.getByRole("button", { name: /^Choose model and provider/ }).click();
    await page.locator(".composer-model-picker__sections > button").first().hover();

    // Opens on Favorites tab at the top of the rail with no inline stars.
    const favTab = page.getByRole("tab", { name: "Favorites", exact: true });
    await favTab.waitFor({ state: "visible" });
    assert.equal(await favTab.getAttribute("aria-selected"), "true");
    assert.equal(await page.locator(".composer-model-picker__star").count(), 0);

    // Right-click in Favorites reorders without closing the picker, and Escape closes only the context menu.
    await page.getByRole("button", { name: "6.2 Sol", exact: true }).click({ button: "right" });
    await page.getByRole("menu").waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("menu").count(), 0);
    assert.equal(await favTab.isVisible(), true);

    await page.getByRole("button", { name: "6.2 Sol", exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move up in favorites" }).click();
    assert.deepEqual(await page.evaluate(() => window.state.favorites.map((item) => item.model)), ["gpt-6.2-sol", "gemini-4-neon"]);

    // Provider tab keeps the selected checkmark locked at 9px from the right edge with no overlap.
    await page.getByRole("tab", { name: "Google Antigravity", exact: true }).click();
    const geom = await page.evaluate(() => {
      const row = document.querySelector(".composer-model-picker__row.is-selected");
      const check = row.querySelector(".composer-model-picker__check");
      const star = row.querySelector(".composer-model-picker__star");
      const r = row.getBoundingClientRect();
      const c = check.getBoundingClientRect();
      const s = star.getBoundingClientRect();
      return { checkRightInset: Math.round(r.right - c.right), overlap: !(s.right <= c.left || c.right <= s.left) };
    });
    assert.equal(geom.checkRightInset, 9);
    assert.equal(geom.overlap, false);

    // Right-click on an unstarred model adds it to favorites and sets Agent default.
    await page.getByRole("button", { name: "Gemini 4 Carbon", exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Add to favorites" }).click();
    assert.equal((await page.evaluate(() => window.state.favorites)).length, 3);
    await page.getByRole("button", { name: "Gemini 4 Carbon", exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Set as Agent default" }).click();
    assert.equal(await page.evaluate(() => window.state.agentDefault.model), "gemini-4-carbon");
  } finally {
    await application?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
