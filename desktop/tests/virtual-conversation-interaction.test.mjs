import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

test("long conversations bound rendering while preserving navigation, reading, selection, search and Activity", { skip: skipElectron, timeout: 90000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-virtual-conversation-"));
  let app;
  try {
    await build({ stdin: { contents: `
      import React,{useState,useRef,useLayoutEffect} from 'react';import {createRoot} from 'react-dom/client';
      import {VirtualConversation} from './src/VirtualConversation.jsx';
      import {ConversationThreadRail} from './src/ConversationThreadRail.jsx';
      import {ConversationFind} from './src/ConversationFind.jsx';
      import {useConversationViewport} from './src/useConversationViewport.js';
      import {MessageText} from './src/MessageText.jsx';
      import {WorkTranscript} from './src/WorkTranscript.jsx';
      import {ActivityStack} from './src/ActivityStackView.jsx';
      import {threadRailExchanges} from './src/conversationThreadRail.js';
      import './src/styles.css';import './src/motion-tokens.css';import './src/motion.css';
      const bots=[],activities=[{id:'legacy-tool',kind:'command',label:'Ran check',detail:'Legacy Activity output',status:'completed'}];
      const original=Array.from({length:2000},(_,i)=>({id:'m'+i,author:i%2?'bot':'user',text:'Turn '+i+'\\n\\n'+('A paragraph with **bold**, a [link](https://example.com), and inline code. ').repeat(i%5+1)}));
      original[801]={...original[801],runId:'run801',work:{startedAt:1000,updatedAt:10000,status:'completed',items:[{id:'tool',type:'tool',kind:'command',label:'Ran command',detail:'check history',status:'completed',output:'Retained tool output',startedAt:1000},{id:'final',type:'message',phase:'final',text:'Activity answer 801',startedAt:5000}]}};
      function Harness(){
        const [messages,setMessages]=useState(original),[mode,setMode]=useState('full'),[thread,setThread]=useState('a');
        const scroller=useRef(null),turns=useRef(null),controller=useRef(null);
        const viewport=useConversationViewport(scroller,turns,thread,true,messages,mode==='virtual'?controller:undefined);
        const renderTurn=(message)=><div data-thread-rail-id={message.id}><article className={'message message--'+message.author}><div className="message__bubble">{message.work?<WorkTranscript message={message} bots={bots}/>:<MessageText message={message} bots={bots}/>}</div>{message.id==='m803'&&<ActivityStack activities={activities} readingKey="activity:legacy803"/>}</article></div>;
        window.changeMode=(value)=>{window.started=performance.now();setMode(value)};
        window.jump=(id)=>viewport.jumpToMessage(id,{smooth:false});
        window.changeThread=(id)=>setThread(id);
        window.grow=()=>setMessages(current=>[...current.slice(0,-1),{...current.at(-1),text:current.at(-1).text+'\\n\\nStreaming text '.repeat(200)}]);
        window.rename=()=>setMessages(current=>current.map(message=>message.id==='m800'?{...message,text:'Renamed message 800'}:message));
        window.removeEarlier=()=>setMessages(current=>current.filter(message=>message.id!=='m100'));
        window.append=(text='New answer')=>setMessages(current=>[...current,{id:'appended'+current.length,author:'bot',text}]);
        useLayoutEffect(()=>{requestAnimationFrame(()=>requestAnimationFrame(()=>{window.renderMs=performance.now()-(window.started||window.boot);window.readyMode=mode}))},[mode]);
        return <div className="workspace" style={{height:750,position:'relative'}}>
          <section className="conversation" ref={scroller} style={{height:750}} tabIndex={0}>
            {mode==='full'?<div ref={turns} className="conversation__turns">{messages.map(message=><React.Fragment key={message.id}>{renderTurn(message)}</React.Fragment>)}</div>:
              <VirtualConversation key={thread} identity={thread} messages={messages} scrollerRef={scroller} turnsRef={turns} controllerRef={controller}>{renderTurn}</VirtualConversation>}
          </section>
          {mode==='virtual'&&<><ConversationThreadRail scrollerRef={scroller} exchanges={threadRailExchanges(messages)} controllerRef={controller} onNavigate={viewport.jumpToMessage}/><ConversationFind messages={messages} scrollerRef={scroller} onNavigate={viewport.jumpToMessage}/></>}
        </div>;
      }
      window.boot=performance.now();createRoot(document.getElementById('root')).render(<Harness/>);
    `, resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" }, bundle: true, minify: true, outfile: join(directory, "bundle.js"), jsx: "automatic", loader: { ".svg": "dataurl", ".png": "dataurl", ".woff2": "dataurl" } });
    await writeFile(join(directory, "index.html"), '<link rel="stylesheet" href="bundle.css"><div id="root"></div><script src="bundle.js"></script>');
    await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({width:1100,height:850,show:false}).loadFile(${JSON.stringify(join(directory, "index.html"))}));`);
    app = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => window.readyMode === "full");
    const baseline = await page.evaluate(() => ({ ms: window.renderMs, turns: document.querySelectorAll("[data-thread-rail-id]").length, nodes: document.querySelectorAll(".conversation *").length }));
    await page.evaluate(() => window.changeMode("virtual"));
    await page.waitForFunction(() => window.readyMode === "virtual");
    const virtual = await page.evaluate(() => ({ ms: window.renderMs, turns: document.querySelectorAll("[data-virtual-turn]").length, nodes: document.querySelectorAll(".conversation *").length }));
    assert.equal(baseline.turns, 2000);
    assert.ok(virtual.turns < 40, JSON.stringify(virtual));
    assert.ok(virtual.nodes < baseline.nodes / 20);
    console.log("Long-thread fixture:", JSON.stringify({ baseline, virtual }));

    const row = (id) => page.locator(`[data-thread-rail-id="${id}"]`);
    await page.evaluate(() => window.jump("m800"));
    await row("m800").waitFor();
    await page.waitForFunction(() => {
      const section = document.querySelector('.conversation');
      const row = section.querySelector('[data-thread-rail-id="m800"]');
      return row && Math.abs(row.getBoundingClientRect().top - section.getBoundingClientRect().top - parseFloat(getComputedStyle(section).scrollPaddingTop)) < 5;
    });
    const scrollTop = await page.locator('.conversation').evaluate((node) => node.scrollTop);
    await page.evaluate(() => window.grow());
    await page.waitForTimeout(80);
    assert.ok(Math.abs(await page.locator('.conversation').evaluate((node) => node.scrollTop) - scrollTop) < 5, "streaming below the fold must not move the reader");
    await page.evaluate(() => window.append('Answer while reading history'));
    await page.waitForTimeout(80);
    assert.ok(Math.abs(await page.locator('.conversation').evaluate((node) => node.scrollTop) - scrollTop) < 5, "appending below the fold must not move the reader");

    const activity = row("m801").locator('.work-transcript__toggle');
    await activity.click();
    await row("m801").getByText('Retained tool output').waitFor({ state: 'attached' });
    await row('m803').locator('.activity-stack__toggle').click();
    await page.locator('.conversation').click({ position: { x: 4, y: 4 } });
    await page.locator(".thread-rail__tick").nth(50).click();
    await row("m100").waitFor();
    assert.equal(await row("m801").count(), 0);
    await page.evaluate(() => window.jump("m800"));
    await activity.waitFor();
    assert.equal(await activity.getAttribute('aria-expanded'), 'true', "Activity disclosure survives virtualization");
    assert.equal(await row('m803').locator('.activity-stack__toggle').getAttribute('aria-expanded'), 'true');

    await page.evaluate(() => {
      const start=document.querySelector('[data-thread-rail-id="m804"] p').firstChild;
      const end=document.querySelector('[data-thread-rail-id="m806"] p').firstChild;
      const range=document.createRange();range.setStart(start,0);range.setEnd(end,end.textContent.length);
      const selection=document.getSelection();selection.removeAllRanges();selection.addRange(range);
    });
    await page.waitForTimeout(30);
    const selected = await page.evaluate(() => document.getSelection().toString());
    await page.locator('.conversation').evaluate((node) => { node.scrollTop += 18000; });
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(() => document.getSelection().toString()), selected);
    assert.ok(await row("m804").count());
    await page.evaluate(() => window.removeEarlier());
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(() => document.getSelection().toString()), selected, "selection follows message ids when earlier history changes");
    await page.evaluate(() => document.getSelection().removeAllRanges());

    await page.evaluate(() => window.jump("m600"));
    await row("m600").waitFor();
    await page.waitForTimeout(80);
    const remembered = await page.locator('.conversation').evaluate((node) => node.scrollTop);
    await page.evaluate(() => window.changeThread("b"));
    await page.waitForTimeout(80);
    await page.evaluate(() => window.changeThread("a"));
    await page.waitForTimeout(120);
    assert.ok(Math.abs(await page.locator('.conversation').evaluate((node) => node.scrollTop) - remembered) < 5, "returning to a thread restores the reading position");

    await page.keyboard.press('Meta+Shift+f');
    await page.getByRole('textbox', { name: 'Find in conversation' }).fill('Turn 40');
    await row("m40").waitFor();
    assert.equal(await page.getByRole('status').textContent(), '1 / 11');
    await page.getByRole('button', { name: 'Next match' }).click();
    await row("m400").waitFor();
    await page.getByRole('button', { name: 'Close find' }).click();
    await page.locator('.conversation').dispatchEvent('wheel', { deltaY: 100 });
    await page.locator('.conversation').evaluate((node) => { node.scrollTop = node.scrollHeight; });
    await page.waitForTimeout(80);
    await page.evaluate(() => window.append());
    await page.getByText('New answer', { exact: true }).waitFor();
    await page.waitForTimeout(80);
    assert.ok(await page.locator('.conversation').evaluate((node) => node.scrollHeight-node.scrollTop-node.clientHeight < 5), "readers at the end follow appended content");
    assert.ok(await page.locator('[data-virtual-turn]').count() < 40);
    await page.evaluate(() => window.rename());
    await page.getByRole('button', { name: 'Jump to Renamed message 800', exact: true }).waitFor();
  } finally { await app?.close(); await rm(directory, { recursive: true, force: true }); }
});
