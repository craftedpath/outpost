import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

// The production selection, virtual transcript, draft store, prompt builder and queue.
const harness = `
import React,{useRef,useState} from 'react';import {createRoot} from 'react-dom/client';
import {ChatSelectionAction} from './src/ChatSelectionAction.jsx';import {ChatQuotes} from './src/ChatQuotes.jsx';
import {MessageText} from './src/MessageText.jsx';import {WorkTranscript} from './src/WorkTranscript.jsx';
import {VirtualConversation} from './src/VirtualConversation.jsx';import {ComposerQueue} from './src/ComposerQueue.jsx';
import {normalizeChatQuotes,chatQuoteKey} from './src/chatQuotes.js';
import {composerDraftKey,readComposerDraft,writeComposerDraft} from './src/composerDrafts.js';
import {userMessagePrompt} from './src/userMessageEdit.js';import {userMessageFields} from './src/composerAttachments.js';
import {editQueuedMessageText} from './src/composerEntities.js';
import './src/styles.css';import './src/motion.css';
const messages=[{id:'user-source',author:'user',text:'My earlier question.'},{id:'reply-source',author:'bot',text:'A reply with **important words** and inline code.\\n\\nAnother paragraph in this reply.'},
{id:'work-source',author:'bot',work:{status:'completed',startedAt:1000,updatedAt:9000,items:[{id:'tool',type:'tool',kind:'command',label:'Ran command',detail:'test',status:'completed',output:'Private tool output',startedAt:1000},{id:'answer',type:'message',phase:'final',text:'The final answer can be quoted.',startedAt:8000}]}}];
window.delivered=[];
function Harness(){
 const [thread,setThread]=useState('a'),[drafts,setDrafts]=useState({}),[blocked,setBlocked]=useState(false),[queue,setQueue]=useState([]),[sent,setSent]=useState([]);
 const root=useRef(null),turns=useRef(null),controller=useRef(null),input=useRef(null);
 const key=composerDraftKey('agent',thread),saved=readComposerDraft(drafts,key);
 const change=(patch)=>setDrafts(current=>writeComposerDraft(current,key,{...readComposerDraft(current,key),...patch}));
 const add=(quote)=>{setDrafts(current=>{const draft=readComposerDraft(current,key);return writeComposerDraft(current,key,{...draft,quotes:normalizeChatQuotes([...(draft.quotes||[]),quote])})});input.current.focus()};
 const submit=(event)=>{event.preventDefault();const message={id:'queued-'+queue.length,text:saved.text,quotes:saved.quotes||[],time:'Now'};message.prompt=userMessagePrompt(message);setQueue(current=>[...current,message]);change({text:'',quotes:[]})};
 return <div style={{maxWidth:725,margin:'0 auto'}}>
 <button onClick={()=>setThread(thread==='a'?'b':'a')}>Switch thread</button><button onClick={()=>setBlocked(!blocked)}>Toggle blocked</button><span role="status">Thread {thread}</span>
 <section ref={root} className="conversation" style={{height:390,position:'relative',padding:'20px 0',overflow:'auto'}}>
 <VirtualConversation key={thread} identity={thread} messages={messages} scrollerRef={root} turnsRef={turns} controllerRef={controller}>
 {message=><article className={'message message--'+message.author}><div className="message__bubble" data-chat-quote-source={message.id} data-chat-quote-author={message.author}>{message.work?<WorkTranscript message={message} bots={[]}/>:<MessageText message={message}/>}</div></article>}
 </VirtualConversation>
 <ChatSelectionAction key={thread} rootRef={root} onAdd={add} disabled={blocked}/>
 </section>
 <ComposerQueue items={queue} working onRemove={id=>setQueue(current=>current.filter(item=>item.id!==id))} onSaveEdit={(id,text)=>setQueue(current=>current.map(item=>item.id===id?editQueuedMessageText(item,text):item))} onSendNow={id=>{const item=queue.find(item=>item.id===id);window.delivered.push(item);setSent(current=>[...current,{author:'user',...userMessageFields(item)}]);setQueue(current=>current.filter(item=>item.id!==id))}} onClear={()=>setQueue([])} onMoveToFront={()=>{}}/>
 <form className="composer" onSubmit={submit}><ChatQuotes quotes={saved.quotes} onRemove={quote=>change({quotes:saved.quotes.filter(item=>chatQuoteKey(item)!==chatQuoteKey(quote))})}/><div className="composer__input-wrap"><textarea ref={input} value={saved.text} onChange={event=>change({text:event.target.value})} aria-label="Message Outpost"/></div><button disabled={!saved.text.trim()||blocked}>Queue message</button></form>
 <div aria-label="Sent messages">{sent.map((message,index)=><div key={index}><ChatQuotes quotes={message.quotes}/><p>{message.text}</p></div>)}</div>
 </div>;
}createRoot(document.getElementById('root')).render(<Harness/>);`;

test("production selection stays scoped, follows threads, respects decisions and carries context through the queue", { skip: skipElectron, timeout: 40000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-chat-selection-"));
  let app;
  try {
    await build({ stdin: { contents: harness, resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" }, bundle: true, outfile: join(directory, "bundle.js"), jsx: "automatic", define: { "import.meta.env.DEV": "false" }, resolveExtensions: [".mjs", ".js", ".ts", ".jsx", ".tsx", ".json"], loader: { ".svg": "dataurl", ".png": "dataurl", ".woff2": "dataurl" } });
    await writeFile(join(directory, "index.html"), '<link rel="stylesheet" href="bundle.css"><div id="root"></div><script src="bundle.js"></script>');
    await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({width:1100,height:900,show:false}).loadFile(${JSON.stringify(join(directory, "index.html"))}));`);
    app = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(5000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const action = page.getByRole("button", { name: "Add to chat", exact: true });
    const input = page.getByRole("textbox", { name: "Message Outpost" });
    const draftQuotes = page.locator(".composer .chat-quotes");
    const select = async (selector) => {
      await page.evaluate((selector) => {
        const node = document.querySelector(selector);
        const range = document.createRange();
        range.selectNodeContents(node);
        document.getSelection().removeAllRanges();
        document.getSelection().addRange(range);
      }, selector);
    };
    const reply = '[data-chat-quote-source="reply-source"] .message__markdown p';
    await input.fill("Keep my draft");
    await select(reply);
    await action.click();
    assert.equal(await draftQuotes.locator("p").innerText(), "A reply with important words and inline code.");
    assert.equal(await input.inputValue(), "Keep my draft");
    assert.equal(await input.evaluate((node) => document.activeElement === node), true);
    assert.equal(await page.locator(".composer-queue").count(), 0, "adding context never queues or sends");
    await select(reply);
    await action.click();
    assert.equal(await draftQuotes.locator("p").count(), 1);

    await select(reply);
    await action.waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Switch thread" }).click();
    await action.waitFor({ state: "hidden" });
    assert.equal(await draftQuotes.count(), 0);
    assert.equal(await input.inputValue(), "");
    await page.getByRole("button", { name: "Switch thread" }).click();
    assert.equal(await draftQuotes.locator("p").count(), 1);
    assert.equal(await input.inputValue(), "Keep my draft");

    await page.getByRole("button", { name: "Toggle blocked" }).click();
    await select(reply);
    assert.equal(await action.count(), 0);
    await page.getByRole("button", { name: "Toggle blocked" }).click();
    await select('[data-chat-quote-source="user-source"] p');
    await action.click();
    assert.equal(await draftQuotes.getByText("From your message", { exact: true }).count(), 1);
    await page.getByRole("button", { name: "Remove quote: My earlier question." }).click();
    assert.equal(await draftQuotes.locator("p").count(), 1);

    await select('[data-chat-quote-source="work-source"] .work-transcript__answer p');
    await action.click();
    assert.equal(await draftQuotes.locator("p").count(), 2, "real work-transcript final answers can be quoted");
    await page.getByRole("button", { name: "Remove quote: The final answer can be quoted." }).click();
    await page.evaluate(() => {
      const start = document.querySelector('[data-chat-quote-source="user-source"] p').firstChild;
      const end = document.querySelector('[data-chat-quote-source="reply-source"] p').firstChild;
      document.getSelection().setBaseAndExtent(start, 0, end, 5);
    });
    await action.waitFor({ state: "hidden" });
    await select('.composer button');
    await action.waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Queue message", exact: true }).click();
    assert.equal(await draftQuotes.count(), 0);
    assert.equal(await input.inputValue(), "");
    const queued = page.locator(".composer-queue");
    assert.equal(await queued.locator(".chat-quotes p").innerText(), "A reply with important words and inline code.");
    await queued.locator(".composer-queue__item").hover();
    await queued.getByRole("button", { name: /^Edit queued message:/ }).click();
    await page.getByRole("textbox", { name: "Edit queued message" }).fill("Updated follow-up");
    await queued.getByRole("button", { name: "Save", exact: true }).click();
    await queued.locator(".composer-queue__item").hover();
    await queued.getByRole("button", { name: "Steer", exact: true }).click();
    const delivered = await page.evaluate(() => window.delivered);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].text, "Updated follow-up");
    assert.match(delivered[0].prompt, /^Updated follow-up[\s\S]*> A reply with important words and inline code\./);
    assert.equal(delivered[0].quotes[0].messageId, "reply-source");
    assert.equal(await page.getByLabel("Sent messages").locator(".chat-quotes p").innerText(), delivered[0].quotes[0].text);
    assert.deepEqual(errors, []);
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
