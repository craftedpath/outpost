import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

// A deep chat left right after sending (mid-lift), or after clicking inside it,
// must reopen at the latest message; a chat the reader scrolled up in still restores.
test("switching back to a deep chat opens at the latest message unless the reader scrolled up", { skip: skipElectron, timeout: 20000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-return-"));
  let app;
  try {
    await build({ stdin: { contents: `import React,{useRef,useState,useLayoutEffect} from 'react';import {createRoot} from 'react-dom/client';import {useConversationViewport} from './src/useConversationViewport.js';import {applyConversationReplySpace} from './src/conversationScroll.js';
      function Fixture(){const node=useRef(),turns=useRef(),spacer=useRef(),lifted=useRef(0);const [chat,setChat]=useState('a');const [sent,setSent]=useState(0);const [reply,setReply]=useState(0);const state=useConversationViewport(node,turns,chat,true,sent*1000+reply);window.send=()=>{setSent(n=>n+1);setReply(0)};window.grow=()=>setReply(n=>n+400);window.switchChat=(id)=>setChat(id);useLayoutEffect(()=>{if(!sent||chat!=='a')return;const turn=node.current.querySelector('[data-sent]');applyConversationReplySpace(node.current,turn,spacer.current);if(lifted.current!==sent){lifted.current=sent;state.liftTurn(turn)}},[sent,reply,chat]);return <div id="scroll" ref={node} style={{height:300,overflow:'auto',overflowAnchor:'none',scrollPaddingTop:78,paddingBottom:50,boxSizing:'border-box'}}><div ref={turns}>{Array.from({length:40},(_,i)=><div key={chat+i} style={{height:80}}>{chat} message {i}</div>)}{chat==='a'&&sent>0&&<div data-sent style={{height:40}}>Sent</div>}{chat==='a'&&sent>0&&<div data-reply style={{height:reply}}>Reply</div>}</div><div ref={spacer}/></div>};createRoot(document.getElementById('root')).render(<Fixture/>);`, resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" }, bundle: true, outfile: join(directory, "bundle.js"), jsx: "automatic" });
    await writeFile(join(directory, "index.html"), '<div id="root"></div><script src="bundle.js"></script>');
    await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({width:800,height:600}).loadFile(${JSON.stringify(join(directory, "index.html"))}));`);
    app = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: "reduce" });
    const gapToBottom = () => page.evaluate(() => { const n = document.querySelector("#scroll"); return Math.round(n.scrollHeight - n.scrollTop - n.clientHeight); });
    const atBottom = () => page.waitForFunction(() => { const n = document.querySelector("#scroll"); return n && Math.abs(n.scrollHeight - n.scrollTop - n.clientHeight) < 2; });
    await atBottom();

    // Send, let a long reply stream past the fold while the lift holds the sent message, then leave and return.
    await page.evaluate(() => window.send());
    await page.waitForFunction(() => { const n = document.querySelector("#scroll"), t = document.querySelector("[data-sent]"); return t && Math.abs(t.getBoundingClientRect().top - n.getBoundingClientRect().top - 78) < 2; });
    await page.evaluate(() => { window.grow(); window.grow(); });
    await page.waitForTimeout(100);
    assert.ok(await gapToBottom() > 100, "mid-lift the reply runs past the fold");
    await page.evaluate(() => window.switchChat("b"));
    await atBottom();
    await page.evaluate(() => window.switchChat("a"));
    await page.waitForTimeout(100);
    assert.ok(await gapToBottom() < 2, `returning after a send opens at the latest message (gap ${await gapToBottom()}px)`);

    // Send again, click inside the chat (ends the lift without scrolling), leave, return.
    await page.evaluate(() => window.send());
    await page.evaluate(() => window.grow());
    await page.waitForTimeout(100);
    await page.evaluate(() => { const n = document.querySelector("#scroll"); n.scrollTop = n.scrollHeight; });
    await page.locator("[data-reply]").click();
    await page.evaluate(() => window.switchChat("b"));
    await atBottom();
    await page.evaluate(() => window.switchChat("a"));
    await page.waitForTimeout(100);
    assert.ok(await gapToBottom() < 2, "a click inside the chat does not freeze the reading position");

    // A reader who scrolled up keeps their place.
    await page.evaluate(() => { document.querySelector("#scroll").scrollTop = 400; });
    await page.waitForTimeout(100);
    await page.evaluate(() => window.switchChat("b"));
    await atBottom();
    await page.evaluate(() => window.switchChat("a"));
    await page.waitForFunction(() => Math.abs(document.querySelector("#scroll").scrollTop - 400) < 2);
  } finally { await app?.close(); await rm(directory, { recursive: true, force: true }); }
});
