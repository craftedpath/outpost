import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { _electron as electron } from 'playwright';
import electronPath from 'electron';
import { skipElectron } from "./fixtures/electron-gate.mjs";
test('branch button creates separate history, links source and survives reopening', {skip: skipElectron, timeout:30000}, async () => {
 const directory=await mkdtemp(join(tmpdir(),'orbit-branch-ui-'));let app;
 try {
 await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';
 import {BotMessageFooter} from './src/BotMessageFooter.jsx';
 import {ConversationBranchNotice} from './src/ConversationBranchNotice.jsx';
 import {branchConversation,branchSource,canBranchFromMessage} from './src/conversationBranch.js';
 import {openParkedChat} from './src/chatArchive.js';
 let chat={id:'bot',chatTitle:'Original chat',status:'idle',messages:[{id:'u',author:'user',text:'Explore options'},{id:'a',author:'bot',text:'Option one'},{id:'u2',author:'user',text:'Go further'},{id:'a2',author:'bot',text:'Later answer'}]};
 const root=createRoot(document.getElementById('root'));
 function render(){root.render(<main><h2>{chat.chatTitle}</h2>{chat.messages.map(m=><React.Fragment key={m.id}><article className={'message message--'+m.author}><p>{m.text}</p>{canBranchFromMessage(chat,m)&&<BotMessageFooter message={m} onBranch={()=>{chat=branchConversation(chat,m.id,{id:'fork'});render()}}/>}</article>{chat.branchOrigin?.branchMessageId===m.id&&<ConversationBranchNotice origin={chat.branchOrigin} source={branchSource(chat)} code onOpenSource={()=>{chat=openParkedChat(chat,branchSource(chat).id,{id:'saved-branch'});render()}}/>}</React.Fragment>)}<button onClick={()=>{chat.messages.push({id:'new',author:'user',text:'Different direction'});render()}}>Continue branch</button><button onClick={()=>{chat=openParkedChat(chat,'saved-branch',{id:'saved-source'});render()}}>Reopen branch</button></main>)}
 window.restore=()=>{chat=JSON.parse(JSON.stringify(chat));render()};render();`,resolveDir:new URL('..',import.meta.url).pathname,loader:'jsx'},bundle:true,outfile:join(directory,'bundle.js'),format:'iife',jsx:'automatic'});
 const css=(await readFile(new URL('../src/styles.css',import.meta.url),'utf8')).replace(/^@import.*$/gm,'');
 await writeFile(join(directory,'index.html'),`<style>${css}main{max-width:720px;margin:40px auto;padding:20px}</style><div id="root"></div><script src="bundle.js"></script>`);
 await writeFile(join(directory,'main.cjs'),`const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>{const w=new BrowserWindow({width:1000,height:750});w.loadFile(${JSON.stringify(join(directory,'index.html'))});});`);
 app=await electron.launch({executablePath:electronPath,args:[join(directory,'main.cjs'), '--user-data-dir='+directory+'/profile']});
 const page=await app.firstWindow();page.setDefaultTimeout(5000);
 await page.getByRole('button',{name:'Branch from here'}).first().focus();await page.keyboard.press('Enter');
 await page.getByRole('heading',{name:'Branch · Original chat',exact:true}).waitFor();
 assert.equal(await page.getByText('Later answer',{exact:true}).count(),0);
 await page.getByRole('button',{name:'Continue branch',exact:true}).click();
 await page.getByText('Different direction',{exact:true}).waitFor();
 await page.evaluate(()=>window.restore());
 assert.match(await page.getByRole('note').textContent(),/same folder/);
 assert.equal(await page.getByRole('note').evaluate(el=>el.nextElementSibling.textContent.includes('Different direction')),true);
 await page.screenshot({path:'/tmp/orbit-branch-ui.png'});
 await page.getByRole('button',{name:'Original chat',exact:true}).click();
 await page.getByRole('heading',{name:'Original chat',exact:true}).waitFor();
 assert.equal(await page.getByText('Different direction',{exact:true}).count(),0);
 assert.equal(await page.getByText('Later answer',{exact:true}).count(),1);
 await page.getByRole('button',{name:'Reopen branch'}).click();
 await page.getByText('Different direction',{exact:true}).waitFor();
 assert.equal(await page.getByRole('note').count(),1);
 } finally {await app?.close();await rm(directory,{recursive:true,force:true});}
});
