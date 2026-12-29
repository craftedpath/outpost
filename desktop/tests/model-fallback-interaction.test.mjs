import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

test("the real model picker follows fallback, preserves its preference and returns after reset", { skip: skipElectron, timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-model-fallback-"));
  let app;
  try {
    await build({ stdin: { contents: `
      import React, {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {ComposerModelPicker} from './src/ComposerModelPicker.jsx';
      import {useDisplayedRunModel} from './src/useDisplayedRunModel.js';
      import {appendModelFallbackNotice} from './src/modelFallback.js';
      import {resolveConversationRunModel} from './src/modeModels.js';
      import './src/styles.css';
      import './src/motion-tokens.css';
      import './src/motion.css';
      const preferred = {providerId:'claude-code', model:'opus'};
      const fallback = {providerId:'openai-codex', model:'gpt-6.1-sol'};
      const groups = [
        {id:'claude-code',label:'Claude Code',models:[{value:'opus',label:'Claude Code'}]},
        {id:'openai-codex',label:'Codex',models:[{value:'gpt-6.1-sol',label:'GPT-6.1 Sol'}]},
      ];
      function Harness() {
        const [thread, setThread] = useState({...preferred, messages:[], runId:'run-1', status:'working'});
        const selected = useDisplayedRunModel(thread, resolveConversationRunModel(thread, preferred));
        window.fallback = (resetIn = 60000) => setThread(current => appendModelFallbackNotice(current, {
          type:'run.model_fallback', runId:current.runId, from:preferred, to:fallback, resetsAt:Date.now()+resetIn,
        }));
        window.finish = () => setThread(current => ({...current, status:'idle', runId:null}));
        window.expire = () => setThread(current => ({...current, modelFallback:{...current.modelFallback, resetsAt:Date.now()+500}}));
        window.newRun = () => setThread(current => ({...current, runId:'run-2', status:'working', modelFallback:null}));
        window.thread = thread;
        return <div className="composer" style={{position:'absolute',bottom:40,right:40,width:600}}>
          <div className="composer__input"><textarea aria-label="Message" placeholder="Message Outpost" /></div>
          <div className="composer__toolbar"><span/><div className="composer__controls"><ComposerModelPicker providerId={selected.providerId} value={selected.model} groups={groups}
            onModelChange={(providerId,model)=>setThread(current=>({...current,providerId,model,modelFallback:null}))}
            onEffortChange={()=>{}} onSpeedChange={()=>{}} /></div></div>
        </div>;
      }
      createRoot(document.getElementById('root')).render(<Harness/>);
    `, resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" }, bundle: true, outfile: join(directory, "bundle.js"), jsx: "automatic", loader: { ".svg": "dataurl", ".png": "dataurl", ".woff2": "dataurl" } });
    await writeFile(join(directory, "index.html"), '<link rel="stylesheet" href="bundle.css"><div id="root"></div><script src="bundle.js"></script>');
    await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({width:800,height:500,show:false}).loadFile(${JSON.stringify(join(directory, "index.html"))}));`);
    app = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(5000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const original = () => page.getByRole("button", { name: /Choose model and provider, current model Claude Code/ });
    const activeFallback = () => page.getByRole("button", { name: /Choose model and provider, current model GPT-6.1 Sol/ });
    await original().waitFor();
    await page.evaluate(() => window.fallback());
    await activeFallback().waitFor();
    if (process.env.ORBIT_FALLBACK_SCREENSHOT) await page.screenshot({ path: process.env.ORBIT_FALLBACK_SCREENSHOT });
    assert.equal(await page.evaluate(() => window.thread.model), "opus");
    await activeFallback().click();
    await page.getByRole("button", { name: /^Model 6.1 Sol/ }).waitFor();
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.finish());
    await activeFallback().waitFor();
    await page.evaluate(() => window.expire());
    await original().waitFor();

    await page.evaluate(() => window.newRun());
    await original().waitFor();
    await page.evaluate(() => window.fallback());
    await activeFallback().waitFor();
    await activeFallback().click();
    await page.getByRole("button", { name: /^Model 6.1 Sol/ }).click();
    await page.getByRole("tab", { name: "Claude Code", exact: true }).click();
    await page.getByRole("button", { name: /^Claude Code/ }).click();
    await original().waitFor();
    assert.equal(await page.evaluate(() => window.thread.modelFallback), null, "choosing the original model explicitly clears the temporary fallback display");
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
