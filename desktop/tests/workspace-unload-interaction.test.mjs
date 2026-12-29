import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

test("Electron unload waits for the worker to write the latest queued snapshot", { skip: skipElectron, timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-unload-writer-"));
  let app;
  try {
    await build({ stdin: { contents: `import {createWorkspaceWriter} from './src/workspacePersistence.js';
      const writer=createWorkspaceWriter({api:window.outpost});
      const initial={selectedId:'a',bots:[{id:'a',messages:Array.from({length:2000},(_,index)=>({id:'m'+index,text:'Historical content '.repeat(50)}))}]};
      window.closeWithEdits=()=>{
        writer.write(initial);
        writer.write({...initial,selectedId:'latest',bots:[{...initial.bots[0],messages:[...initial.bots[0].messages,{id:'last',text:'Final edit before closing'}]}]});
        window.close();
      };
      window.addEventListener('beforeunload',()=>{window.flushed=writer.flushOnUnload()});
      window.ready=true;
    `, resolveDir: new URL("..", import.meta.url).pathname, loader: "js" }, bundle: true, outfile: join(directory, "bundle.js") });
    await writeFile(join(directory, "index.html"), '<script src="bundle.js"></script>');
    const clientModule = new URL("../electron/workspace/workspace-state-client.mjs", import.meta.url).href;
    const preload = fileURLToPath(new URL("../electron/preload.cjs", import.meta.url));
    await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow,ipcMain}=require('electron');
      app.on('window-all-closed',()=>{});
      app.whenReady().then(async()=>{
        const {createWorkspaceStateClient}=await import(${JSON.stringify(clientModule)});
        globalThis.writer=createWorkspaceStateClient({directory:${JSON.stringify(join(directory, "workspace"))}});
        ipcMain.handle('outpost:set-state',(_event,state)=>writer.save(state));
        ipcMain.on('outpost:flush-state',(event,state)=>writer.save(state).then(result=>{event.returnValue=result},error=>{event.returnValue={ok:false,error:error.message}}));
        new BrowserWindow({width:800,height:650,show:false,webPreferences:{preload:${JSON.stringify(preload)},sandbox:true,contextIsolation:true}}).loadFile(${JSON.stringify(join(directory, "index.html"))});
      });
    `);
    app = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.ready);
    await Promise.all([page.waitForEvent("close"), page.evaluate(() => window.closeWithEdits())]);
    const saved = await app.evaluate(async () => { const value = await globalThis.writer.loadAsync(); await globalThis.writer.close(); return value; });
    assert.equal(saved.selectedId, "latest");
    assert.equal(saved.bots[0].messages.length, 2001);
    assert.equal(saved.bots[0].messages.at(-1).text, "Final edit before closing");
  } finally { await app?.close(); await rm(directory, { recursive: true, force: true }); }
});
