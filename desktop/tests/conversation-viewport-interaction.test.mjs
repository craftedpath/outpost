import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

test("chat viewport follows new content, preserves a reading anchor, and jumps to latest", { skip: skipElectron, timeout: 20000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-scroll-"));
  let app;
  try {
    await build({ stdin: { contents: `import React,{useRef,useState,useLayoutEffect} from 'react';import {createRoot} from 'react-dom/client';import {useConversationViewport} from './src/useConversationViewport.js';import {applyConversationReplySpace} from './src/conversationScroll.js';
      function Fixture(){const node=useRef(),turns=useRef();const [count,setCount]=useState(30);const [chat,setChat]=useState('a');const [sent,setSent]=useState(0);const [reply,setReply]=useState(0);const spacer=useRef();const lifted=useRef(0);const state=useConversationViewport(node,turns,chat,true,count);window.send=()=>{setSent(n=>n+1);setReply(0)};window.grow=()=>setReply(n=>n+160);useLayoutEffect(()=>{if(!sent)return;const turn=node.current.querySelector('[data-sent]');applyConversationReplySpace(node.current,turn,spacer.current);if(lifted.current!==sent){lifted.current=sent;state.liftTurn(turn)}},[sent,reply]);window.add=()=>setCount(n=>n+1);window.switchChat=(id='b')=>setChat(id);return <><div id="scroll" ref={node} style={{height:300,overflow:'auto',overflowAnchor:'none',scrollPaddingTop:78,paddingBottom:50,boxSizing:'border-box'}}><div ref={turns}>{Array.from({length:count},(_,i)=><div key={i} data-row={i} style={{height:80}}>Message {i}</div>)}{sent>0&&<div key={sent} data-sent style={{height:40}}>Sent {sent}</div>}{sent>0&&<div data-reply style={{height:reply}}>Reply</div>}</div><div ref={spacer}/></div>{state.away&&<button onClick={state.jumpToLatest}>{state.hasNewContent?'New content':'Jump to latest'}</button>}</>};createRoot(document.getElementById('root')).render(<Fixture/>);`, resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" }, bundle:true, outfile:join(directory,"bundle.js"), jsx:"automatic" });
    await writeFile(join(directory,"index.html"), '<div id="root"></div><script src="bundle.js"></script>');
    await writeFile(join(directory,"main.cjs"), `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({width:800,height:600}).loadFile(${JSON.stringify(join(directory,"index.html"))}));`);
    app=await electron.launch({executablePath:electronPath,args:[join(directory,"main.cjs"),`--user-data-dir=${directory}/profile`]});
    const page=await app.firstWindow();
    const atBottom=()=>page.waitForFunction(()=>{const n=document.querySelector('#scroll');return n&&Math.abs(n.scrollHeight-n.scrollTop-n.clientHeight)<2;});
    // Leaves the latest message with a real wheel, which is what stops the chat following new content.
    const readAt=async(top)=>{
      await page.mouse.move(300,300);
      await page.mouse.wheel(0,-600);
      await page.getByRole('button',{name:'Jump to latest',exact:true}).waitFor();
      // Two frames, so the chat has noted the reader's place before anything else changes.
      await page.evaluate(top=>new Promise(resolve=>{document.querySelector('#scroll').scrollTop=top;requestAnimationFrame(()=>requestAnimationFrame(resolve));}),top);
    };
    await atBottom();
    await page.evaluate(()=>window.add());
    await atBottom();
    await readAt(800);
    const top=await page.locator('[data-row="10"]').evaluate(n=>n.getBoundingClientRect().top);
    await page.evaluate(()=>{document.querySelector('[data-row="0"]').style.height='240px';window.add();});
    await page.waitForFunction(top=>Math.abs(document.querySelector('[data-row="10"]').getBoundingClientRect().top-top)<2,top);
    await page.getByRole('button',{name:'New content',exact:true}).click();
    await atBottom();
    await readAt(200);
    await page.evaluate(()=>window.switchChat());
    await atBottom();
    assert.equal(await page.getByRole('button').count(),0);
    await page.evaluate(()=>window.switchChat('a'));
    await page.waitForFunction(()=>Math.abs(document.querySelector('#scroll').scrollTop-200)<2);
    await page.getByRole('button',{name:'Jump to latest',exact:true}).waitFor();
    await page.getByRole('button',{name:'Jump to latest',exact:true}).click();
    await atBottom();
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.evaluate(()=>{window.send();setTimeout(window.grow,60)});
    await page.waitForFunction(()=>{const n=document.querySelector('#scroll'),t=document.querySelector('[data-sent]');return t&&Math.abs(t.getBoundingClientRect().top-n.getBoundingClientRect().top-78)<2;});
    const anchoredTop=await page.locator('#scroll').evaluate(n=>n.scrollTop);
    await page.evaluate(()=>window.grow());
    await page.waitForTimeout(300);
    assert.ok(Math.abs(await page.locator('#scroll').evaluate(n=>n.scrollTop)-anchoredTop)<2,'streaming must not drag the sent message upward');
    await page.evaluate(()=>window.grow());
    await page.waitForTimeout(100);
    assert.ok(Math.abs(await page.locator('#scroll').evaluate(n=>n.scrollTop)-anchoredTop)<2);
    await page.evaluate(()=>{document.querySelector('#scroll').scrollTop=300;window.send()});
    await page.waitForFunction(()=>Math.abs(document.querySelector('[data-sent]').getBoundingClientRect().top-document.querySelector('#scroll').getBoundingClientRect().top-78)<2);
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.evaluate(()=>window.send());
    await page.waitForFunction(()=>Math.abs(document.querySelector('[data-sent]').getBoundingClientRect().top-document.querySelector('#scroll').getBoundingClientRect().top-78)<2);
  } finally { await app?.close(); await rm(directory,{recursive:true,force:true}); }
});

test('sent message leaves the previous response visible below the header', {skip: skipElectron, timeout:20000}, async () => {
 const directory=await mkdtemp(join(tmpdir(),'orbit-send-preview-'));let app;
 try {
 await build({stdin:{contents:`import React,{useRef,useState,useLayoutEffect} from 'react';import {createRoot} from 'react-dom/client';import {useConversationViewport} from './src/useConversationViewport.js';import {applyConversationReplySpace} from './src/conversationScroll.js';import './src/styles.css';import './src/motion-tokens.css';
 function Fixture(){const node=useRef(),turns=useRef(),space=useRef();const [sent,setSent]=useState(false);const viewport=useConversationViewport(node,turns,'preview',true,sent);useLayoutEffect(()=>{if(sent){const turn=node.current.querySelector('[data-sent]');applyConversationReplySpace(node.current,turn,space.current);viewport.liftTurn(turn)}},[sent]);return <div className="workspace" style={{height:'100vh',display:'grid',gridTemplateRows:'1fr','--header-height':'54px'}}><section ref={node} className="conversation"><div ref={turns}>{Array.from({length:6},(_,i)=><article className="message message--bot" key={i}><div className="message__bubble"><p>Earlier conversation context.</p><p>We explored the options and checked how each would affect the experience.</p><p data-previous={i===5?'':undefined}>This final line should still be visible above the new message.</p></div><div className="message__footer">Copy · Branch · 10:30 AM</div></article>)}{sent&&<div data-sent><article className="message message--user"><div className="message__bubble">Let's take this in another direction.</div></article><p>Thinking...</p></div>}</div><div ref={space} className="conversation__reply-space"/></section><header style={{position:'absolute',top:0,left:0,right:0,height:54,background:'var(--surface)',padding:'16px 32px',boxSizing:'border-box'}}>Outpost · Conversation</header><button style={{position:'absolute',bottom:24,right:32}} onClick={()=>setSent(true)}>Send</button></div>};createRoot(document.getElementById('root')).render(<Fixture/>);`,resolveDir:new URL('..',import.meta.url).pathname,loader:'jsx'},bundle:true,minify:true,outfile:join(directory,'bundle.js'),jsx:'automatic',loader:{'.woff2':'dataurl','.png':'dataurl','.svg':'dataurl'}});
 await writeFile(join(directory,'index.html'),'<link rel="stylesheet" href="bundle.css"><div id="root"></div><script src="bundle.js"></script>');
 await writeFile(join(directory,'main.cjs'),`const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({width:1000,height:800}).loadFile(${JSON.stringify(join(directory,'index.html'))}));`);
 app=await electron.launch({executablePath:electronPath,args:[join(directory,'main.cjs'), '--user-data-dir='+directory+'/profile']});
 const page=await app.firstWindow();
 await page.emulateMedia({reducedMotion:'no-preference'});
 assert.equal(await page.locator('.conversation').evaluate(n=>getComputedStyle(n).getPropertyValue('--duration-fast').trim()),'.25s');
 await page.evaluate(()=>{window.scrollSamples=[];document.querySelector('button').addEventListener('click',()=>{const start=performance.now();function sample(){window.scrollSamples.push(document.querySelector('.conversation').scrollTop);if(performance.now()-start<600)requestAnimationFrame(sample)}requestAnimationFrame(sample)})});
 await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.waitForFunction(()=>{const n=document.querySelector('[data-sent]'),s=document.querySelector('.conversation');return n&&Math.abs(n.getBoundingClientRect().top-s.getBoundingClientRect().top-150)<2;});
 await page.waitForTimeout(350);
 assert.ok(await page.evaluate(()=>new Set(window.scrollSamples.map(Math.round)).size>5),'minified production CSS must still animate over multiple frames');
 const previous=await page.locator('[data-previous]').evaluate(n=>({top:n.getBoundingClientRect().top,bottom:n.getBoundingClientRect().bottom}));
 assert.ok(previous.top>=54 && previous.bottom<150,'previous answer text is visible between header and new turn');
 await page.screenshot({path:'/tmp/orbit-send-scroll.png'});
 } finally {await app?.close();await rm(directory,{recursive:true,force:true});}
});
