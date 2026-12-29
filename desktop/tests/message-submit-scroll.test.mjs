import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron as electron} from 'playwright';
import electronPath from 'electron';
import "./fixtures/quiet-electron.mjs";
test('actual composer send visibly animates before settling', {skip:!process.env.ORBIT_QA_URL,timeout:30000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'orbit-send-full-'));let app;
 try {
 await writeFile(join(dir,'main.cjs'),`const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({width:1100,height:850}).loadURL("about:blank"));`);
 app=await electron.launch({executablePath:electronPath,args:[join(dir,'main.cjs'),'--user-data-dir='+dir+'/profile']});
 const page=await app.firstWindow();page.setDefaultTimeout(5000);page.on('pageerror',e=>console.log('PAGEERROR',e.message));
 await page.route('**/api/**',async route=>{
 if(route.request().url().endsWith('/api/ai/run')) {await new Promise(r=>setTimeout(r,1200));await route.fulfill({status:200,body:JSON.stringify({type:'run.completed',runId:route.request().postDataJSON().runId,finalResponse:'Test response'})+'\n'});}
 else await route.fulfill({status:200,contentType:'application/json',body:'{}'});
 });
 await page.goto(process.env.ORBIT_QA_URL+'/__qa/thread-rail',{waitUntil:'domcontentloaded',timeout:10000});
 await page.locator('.composer textarea').waitFor();
 await page.locator('.composer textarea').fill('Test the smooth submission scroll');
 await page.evaluate(()=>{window.scrollFrames=[];const start=performance.now();function sample(){const n=document.querySelector('.conversation');window.scrollFrames.push({ms:performance.now()-start,top:n.scrollTop});if(performance.now()-start<900)requestAnimationFrame(sample)}requestAnimationFrame(sample)});
 await page.locator('.composer textarea').press('Enter');
 await page.waitForTimeout(950);
 const frames=await page.evaluate(()=>({frames:window.scrollFrames,reduce:matchMedia('(prefers-reduced-motion: reduce)').matches}));

 const values=frames.frames.map(f=>Math.round(f.top));
 assert.ok(new Set(values).size>5,'must show intermediate positions instead of jumping to the final offset');
 const travel=Math.abs(values.at(-1)-values[0]);
 const biggestStep=Math.max(...values.slice(1).map((value,i)=>Math.abs(value-values[i])));
 assert.ok(biggestStep<travel/2,`one frame jumped ${biggestStep}px of ${travel}px`);
 console.log(`Verified ${new Set(values).size} scroll positions; largest step ${biggestStep}px of ${travel}px.`);
 await page.screenshot({path:'/tmp/orbit-full-send.png'});
 } finally {await app?.close();await rm(dir,{recursive:true,force:true});}
});

test('installed production scroll helper animates with its packaged CSS', {skip:!process.env.ORBIT_PACKAGED_APP,timeout:15000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'orbit-packaged-scroll-'));let app;
 try {
 const packageRoot=process.env.ORBIT_PACKAGED_APP+'/Contents/Resources/app.asar';
 await writeFile(join(dir,'main.cjs'),`const {app,BrowserWindow}=require('electron');const fs=require('fs');app.whenReady().then(()=>{const root=${JSON.stringify(packageRoot)};const css=fs.readdirSync(root+'/dist/client/assets').find(n=>n.endsWith('.css')&&n.startsWith('index-'));const html='<link rel="stylesheet" href="file://'+root+'/dist/client/assets/'+css+'"><div id="scroll" style="height:400px;overflow:auto"><div style="height:1200px">History</div><div id="turn">New message</div><div style="height:600px"></div></div><button id="send">Send</button><script type="module">import {scrollTurnToTop} from "file://'+root+'/src/conversationScroll.js";document.querySelector("#send").onclick=()=>{const node=document.querySelector("#scroll");window.samples=[];const start=performance.now();function sample(){window.samples.push(node.scrollTop);if(performance.now()-start<600)requestAnimationFrame(sample)}requestAnimationFrame(sample);scrollTurnToTop(node,document.querySelector("#turn"),{smooth:true,topInset:100})};window.ready=true;</script>';fs.writeFileSync(${JSON.stringify(join(dir,'index.html'))},html);new BrowserWindow({width:800,height:650}).loadFile(${JSON.stringify(join(dir,'index.html'))});});`);
 app=await electron.launch({executablePath:electronPath,args:[join(dir,'main.cjs'),'--user-data-dir='+dir+'/profile']});
 const page=await app.firstWindow();await page.emulateMedia({reducedMotion:'no-preference'});
 await page.waitForFunction(()=>window.ready);
 await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.waitForTimeout(650);
 const result=await page.evaluate(()=>({duration:getComputedStyle(document.querySelector('#scroll')).getPropertyValue('--duration-fast').trim(),samples:window.samples}));
 assert.equal(result.duration,'.25s');
 assert.ok(new Set(result.samples.map(Math.round)).size>5,'installed helper must animate, not jump');
 assert.ok(Math.abs(result.samples.at(-1)-1100)<2);
 console.log(`Installed bundle: ${new Set(result.samples.map(Math.round)).size} visible scroll positions with ${result.duration} CSS duration.`);
 } finally {await app?.close();await rm(dir,{recursive:true,force:true});}
});
