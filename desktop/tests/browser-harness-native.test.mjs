import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import {_electron as electron} from 'playwright';
import electronPath from 'electron';
import { skipElectron } from "./fixtures/electron-gate.mjs";

test('Browser Harness controls the same Outpost tab, returns images, and honors pause', {skip: skipElectron, timeout:90000}, async()=> {
  const directory=await mkdtemp(join(tmpdir(),'orbit-bh-test-'));
  const server=createServer((_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<title>Harness fixture</title><input id="name" aria-label="Name"><button onclick="document.querySelector(\'output\').textContent=document.querySelector(\'input\').value">Save</button><output></output>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const packaged = process.env.ORBIT_PACKAGED_APP_PATH;
  const resources = packaged && join(packaged,'Contents/Resources');
  const browserUrl=packaged ? pathToFileURL(join(resources,'app.asar/electron/computers/electron-browser.mjs')).href : new URL('../electron/computers/electron-browser.mjs',import.meta.url).href;
  const runtimeUrl=packaged ? pathToFileURL(join(resources,'app.asar/electron/computers/browser-harness-runtime.mjs')).href : new URL('../electron/computers/browser-harness-runtime.mjs',import.meta.url).href;
  await writeFile(join(directory,'main.mjs'),`import {app} from 'electron';import {createElectronBrowser} from ${JSON.stringify(browserUrl)};import {createBrowserHarnessRuntime} from ${JSON.stringify(runtimeUrl)};app.whenReady().then(()=>{globalThis.browser=createElectronBrowser({enabled:()=>true,mainWindow:()=>null,agentWindowFallback:true});globalThis.runtime=createBrowserHarnessRuntime({browser,userDataPath:${JSON.stringify(directory)},bundleRoot:${JSON.stringify(resources ? join(resources,"browser-harness") : undefined)}})});`);
  let app;
  try {
    app=await electron.launch({executablePath:electronPath,args:[join(directory,'main.mjs'),'--user-data-dir='+join(directory,'profile')]});
    const call=(name,args={})=>app.evaluate(async(_,{name,args})=>runtime.executeTool(name,args),{name,args});
    const opened=await call('browser_open',{url:`http://127.0.0.1:${server.address().port}`});
    const id=opened.observation.tabId;
    assert.match(opened.text,/Harness fixture/);
    await call('browser_harness_action',{tabId:id,kind:'fill',selector:'#name',text:'Browser Use works'});
    await call('browser_harness_action',{tabId:id,kind:'press',key:'Tab'});
    await call('browser_harness_action',{tabId:id,kind:'press',key:'Enter'});
    const state=await call('browser_inspect',{tabId:id,screenshot:true});
    assert.match(state.text,/Browser Use works/);
    assert.match(state.imageDataUrl,/^data:image\/png;base64,/);
    await call('browser_harness_action',{tabId:id,kind:'click',observationId:state.observation.observationId,x:5,y:5});
    await assert.rejects(call('browser_harness_action',{tabId:id,kind:'click',observationId:state.observation.observationId,x:5,y:5}),/fresh screenshot/);
    await app.evaluate(()=>browser.service.pause());
    await assert.rejects(call('browser_harness_action',{tabId:id,kind:'type',text:'blocked'}),/paused/);
    await app.evaluate(()=>browser.service.resume());
    assert.equal((await call('browser_tabs')).observation.tabs.length,1);
  } finally {
    if(app){await app.evaluate(async()=>{await runtime.dispose();await browser.dispose();}).catch(()=>{});await app.close();}
    await new Promise(resolve=>server.close(resolve));
    await rm(directory,{recursive:true,force:true});
  }
});
