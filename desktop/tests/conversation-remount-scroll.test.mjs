import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

// Opening a project page unmounts the conversation scroller. Coming back to a
// chat (the same one or another) must open at its latest message, not the top.
test("returning from a project page opens chats at the latest message", { skip: skipElectron, timeout: 40000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-remount-"));
  let app;
  try {
    await build({ stdin: { contents: `
      import React,{useState,useRef} from 'react';import {createRoot} from 'react-dom/client';
      import {VirtualConversation} from './src/VirtualConversation.jsx';
      import {useConversationViewport} from './src/useConversationViewport.js';
      import './src/styles.css';import './src/motion-tokens.css';import './src/motion.css';
      const chats={a:Array.from({length:300},(_,i)=>({id:'a'+i,author:i%2?'bot':'user',text:'Chat A turn '+i})),b:Array.from({length:300},(_,i)=>({id:'b'+i,author:i%2?'bot':'user',text:'Chat B turn '+i}))};
      function Harness(){
        const [view,setView]=useState('agent'),[chat,setChat]=useState('a');
        const scroller=useRef(null),turns=useRef(null),controller=useRef(null);
        const identity=JSON.stringify([chat,chats[chat][0].id]);
        useConversationViewport(scroller,turns,identity,view==='agent',chats[chat],controller);
        window.openProject=()=>setView('project');
        window.openChat=(id)=>{setChat(id);setView('agent')};
        return view==='agent'?<section id="scroll" className="conversation" ref={scroller} style={{height:600}} tabIndex={0}>
          <VirtualConversation key={identity} identity={identity} messages={chats[chat]} scrollerRef={scroller} turnsRef={turns} controllerRef={controller}>{(message)=><article className={'message message--'+message.author}><div className="message__bubble">{message.text}</div></article>}</VirtualConversation>
        </section>:<div id="project">Project page</div>;
      }
      createRoot(document.getElementById('root')).render(<Harness/>);
    `, resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" }, bundle: true, outfile: join(directory, "bundle.js"), jsx: "automatic", loader: { ".svg": "dataurl", ".png": "dataurl", ".woff2": "dataurl" } });
    await writeFile(join(directory, "index.html"), '<link rel="stylesheet" href="bundle.css"><div id="root"></div><script src="bundle.js"></script>');
    await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({width:900,height:700,show:false}).loadFile(${JSON.stringify(join(directory, "index.html"))}));`);
    app = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const gap = () => page.evaluate(() => { const n = document.querySelector("#scroll"); return n ? Math.round(n.scrollHeight - n.scrollTop - n.clientHeight) : null; });
    const settle = () => page.waitForTimeout(250);

    await page.waitForSelector("#scroll");
    const readToLatest = async () => { await page.evaluate(() => { const n = document.querySelector("#scroll"); n.scrollTop = n.scrollHeight; }); await settle(); };
    const viaProjectPage = async (chat) => { await page.evaluate(() => window.openProject()); await page.waitForSelector("#project"); await page.evaluate((id) => window.openChat(id), chat); await settle(); };
    await readToLatest();
    await page.evaluate(() => window.openChat("b"));
    await settle();
    await readToLatest();

    await viaProjectPage("a");
    assert.ok(await gap() < 2, `another chat opened from a project page starts at the latest message (gap ${await gap()}px)`);
    await viaProjectPage("a");
    assert.ok(await gap() < 2, `reopening the same chat from a project page starts at the latest message (gap ${await gap()}px)`);
    await viaProjectPage("b");
    assert.ok(await gap() < 2, `a chat left for a project page earlier starts at the latest message (gap ${await gap()}px)`);

    // A reader who scrolled up keeps their place across the project page.
    await page.mouse.move(400, 300);
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -300);
    await settle();
    const left = await page.evaluate(() => document.querySelector("#scroll").scrollTop);
    assert.ok(await gap() > 1000, "the reader scrolled well above the latest message");
    await viaProjectPage("b");
    const restored = await page.evaluate(() => document.querySelector("#scroll").scrollTop);
    assert.ok(Math.abs(restored - left) < 2, `a scrolled-up chat restores its reading position (left at ${left}, restored ${restored})`);
  } finally { await app?.close(); await rm(directory, { recursive: true, force: true }); }
});
