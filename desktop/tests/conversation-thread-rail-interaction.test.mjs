import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from 'esbuild';
import {_electron as electron} from 'playwright';
import electronPath from 'electron';
import { skipElectron } from "./fixtures/electron-gate.mjs";
test('rail hover enlarges only the nearby markers', {skip: skipElectron, timeout:15000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'orbit-rail-hover-'));let app;
 try {
 await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {ConversationThreadRail} from './src/ConversationThreadRail.jsx';import './src/styles.css';import './src/motion-tokens.css';const exchanges=Array.from({length:9},(_,i)=>({id:''+i,targetId:''+i,title:'Turn '+i}));createRoot(document.getElementById('root')).render(<ConversationThreadRail exchanges={exchanges}/>);`,loader:'jsx',resolveDir:new URL('..',import.meta.url).pathname},bundle:true,minify:true,outfile:join(dir,'bundle.js'),jsx:'automatic',loader:{'.woff2':'dataurl','.png':'dataurl','.svg':'dataurl'}});
 await writeFile(join(dir,'index.html'),'<link rel="stylesheet" href="bundle.css"><div id="root"></div><script src="bundle.js"></script>');
 await writeFile(join(dir,'main.cjs'),`const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({width:1100,height:800,show:false}).loadFile(${JSON.stringify(join(dir,'index.html'))}));`);
 app=await electron.launch({executablePath:electronPath,args:[join(dir,'main.cjs'),'--user-data-dir='+dir+'/profile']});
 const page=await app.firstWindow();page.setDefaultTimeout(4000);
 await page.evaluate(()=>document.fonts.ready);
 const widths=()=>page.locator('.thread-rail__mark').evaluateAll(nodes=>nodes.map(n=>Math.round(n.getBoundingClientRect().width)));
 await page.getByRole('button',{name:'Jump to Turn 4',exact:true}).dispatchEvent('mouseover');
 await page.waitForFunction(()=>Math.round(document.querySelectorAll('.thread-rail__mark')[4].getBoundingClientRect().width)===18);
 assert.deepEqual(await widths(),[13,6,9,12,18,12,9,6,6]);
 await page.getByRole('button',{name:'Jump to Turn 4',exact:true}).dispatchEvent('mouseout');
 await page.getByRole('button',{name:'Jump to Turn 8',exact:true}).focus();
 await page.waitForFunction(()=>Math.round(document.querySelectorAll('.thread-rail__mark')[8].getBoundingClientRect().width)===18);
 assert.deepEqual(await widths(),[13,6,6,6,6,6,9,12,18]);
 }finally{await app?.close();await rm(dir,{recursive:true,force:true});}
});
test('rail hover survives the gaps between ticks', {skip: skipElectron, timeout:15000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'orbit-rail-gap-'));let app;
 try {
 await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {ConversationThreadRail} from './src/ConversationThreadRail.jsx';import './src/styles.css';import './src/motion-tokens.css';const exchanges=Array.from({length:9},(_,i)=>({id:''+i,targetId:''+i,title:'Turn '+i}));createRoot(document.getElementById('root')).render(<ConversationThreadRail exchanges={exchanges}/>);`,loader:'jsx',resolveDir:new URL('..',import.meta.url).pathname},bundle:true,minify:true,outfile:join(dir,'bundle.js'),jsx:'automatic',loader:{'.woff2':'dataurl','.png':'dataurl','.svg':'dataurl'}});
 await writeFile(join(dir,'index.html'),'<link rel="stylesheet" href="bundle.css"><div id="root"></div><script src="bundle.js"></script>');
 await writeFile(join(dir,'main.cjs'),`const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({width:1100,height:800,show:false}).loadFile(${JSON.stringify(join(dir,'index.html'))}));`);
 app=await electron.launch({executablePath:electronPath,args:[join(dir,'main.cjs'),'--user-data-dir='+dir+'/profile']});
 const page=await app.firstWindow();page.setDefaultTimeout(4000);
 await page.evaluate(()=>document.fonts.ready);
 const tick=page.getByRole('button',{name:'Jump to Turn 4',exact:true});
 const box=await tick.boundingBox();
 const nextBox=await page.getByRole('button',{name:'Jump to Turn 5',exact:true}).boundingBox();
 assert.ok(box.y+box.height>=nextBox.y-0.5,'adjacent tick hit areas must touch');
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
 await page.waitForFunction(()=>Math.round(document.querySelectorAll('.thread-rail__mark')[4].getBoundingClientRect().width)===18);
 const expected=[13,6,6,9,12,18,12,9,6];
 await page.mouse.move(box.x+box.width/2,(box.y+box.height+nextBox.y)/2+0.75);
 await page.waitForFunction((wanted)=>{const nodes=document.querySelectorAll('.thread-rail__mark');return nodes.length===wanted.length&&Array.from(nodes).every((n,i)=>Math.round(n.getBoundingClientRect().width)===wanted[i]);},expected);
 }finally{await app?.close();await rm(dir,{recursive:true,force:true});}
});
