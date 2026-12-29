import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { _electron as electron } from 'playwright';
import electronPath from 'electron';
import { skipElectron } from "./fixtures/electron-gate.mjs";

/** Mirrors App's user-message markup: bubble or editor, then versions, pencil, and time. */
const harness = `import React, {useState} from 'react';import {createRoot} from 'react-dom/client';
 import {PencilSimple} from '@phosphor-icons/react';
 import {UserMessageEditor} from './src/UserMessageEditor.jsx';
 import {MessageVersionNav} from './src/MessageVersionNav.jsx';
 import {userMessageFields} from './src/composerAttachments.js';
 import {editableUserMessageId,lastEditableUserMessageId,messageVersions,replacedFileCheckpoints,rewindForEdit,switchMessageVersion} from './src/userMessageEdit.js';
 const checkpoint={root:'/repo',before:'a',after:'b'};
 let chat={id:'bot',kind:'codebase',workspace:'/repo',status:'working',runId:'r2',messages:[{id:'u1',author:'user',text:'First question',time:'9:00 AM'},{id:'a1',author:'bot',text:'First answer'},{id:'u2',author:'user',text:'Write a tagline',time:'9:01 AM'},{id:'a2',author:'bot',text:'Old reply',work:{status:'working',items:[]}}]};
 window.sent=[];window.stops=0;
 window.outpost={checkpointChanges:async()=>({ok:true,available:true,files:[{path:'src/tagline.js',status:'modified',changedSince:false},{path:'src/new-copy.md',status:'added',changedSince:false},{path:'README.md',status:'modified',changedSince:true}]})};
 function App(){const [,force]=useState(0);const [editing,setEditing]=useState(null);const rerender=()=>force(n=>n+1);
 const editable=editableUserMessageId(chat);const lastEditable=lastEditableUserMessageId(chat);const running=chat.status==='working';
 const startEditing=async(id)=>{if(running){window.stops+=1;await new Promise(r=>setTimeout(r,150));chat={...chat,status:'idle',runId:null,messages:chat.messages.map(m=>m.id==='a2'?{...m,work:{status:'stopped',items:[],fileCheckpoint:checkpoint}}:m)}}setEditing(id);rerender()};
 const send=(id,text,options)=>{const edit=rewindForEdit(chat,id,text,{id:'e'+window.sent.length});setEditing(null);if(!edit)return;window.sent.push({text:edit.message.text,...options});const n=window.sent.length;chat={...edit.conversation,messages:[...edit.conversation.messages,{id:'u-'+n,author:'user',time:'9:0'+(n+1)+' AM',...userMessageFields(edit.message)},{id:'r-'+n,author:'bot',text:'New reply '+n}]};rerender()};
 return <main className="conversation">{chat.messages.map(m=><article key={m.id} className={'message message--'+m.author}>{editing===m.id&&editable===m.id?<UserMessageEditor message={m} codeFiles={{path:chat.workspace,checkpoints:replacedFileCheckpoints(chat,m.id)}} onCancel={()=>setEditing(null)} onSend={(text,options)=>send(m.id,text,options)}/>:<div className="message__bubble">{m.text}</div>}
 {m.author==='user'&&!(editing===m.id&&editable===m.id)&&<span className="message__meta">{messageVersions(m)&&<MessageVersionNav {...messageVersions(m)} disabled={running} onSelect={(target)=>{chat=switchMessageVersion(chat,m.id,target);rerender()}}/>}{lastEditable===m.id&&<button type="button" className="icon-button message__edit" onClick={()=>startEditing(m.id)} aria-label={running?'Stop and edit message':'Edit message'}><PencilSimple size={14}/></button>}<span className="message__time">{m.time}</span></span>}</article>)}</main>}
 createRoot(document.getElementById('root')).render(<App/>);`;

test('stop-and-edit, file undo option, and version arrows behave like ChatGPT and Claude', { skip: skipElectron, timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-edit-ui-'));
  let app;
  try {
    await build({ stdin: { contents: harness, resolveDir: new URL('..', import.meta.url).pathname, loader: 'jsx' }, bundle: true, outfile: join(directory, 'bundle.js'), format: 'iife', jsx: 'automatic' });
    const css = (await readFile(new URL('../src/styles.css', import.meta.url), 'utf8')).replace(/^@import.*$/gm, '');
    await writeFile(join(directory, 'index.html'), `<style>${css}main{max-width:720px;margin:40px auto;padding:20px;display:flex;flex-direction:column}</style><div id="root"></div><script src="bundle.js"></script>`);
    await writeFile(join(directory, 'main.cjs'), `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>{const w=new BrowserWindow({width:1000,height:750});w.loadFile(${JSON.stringify(join(directory, 'index.html'))});});`);
    app = await electron.launch({ executablePath: electronPath, args: [join(directory, 'main.cjs'), '--user-data-dir=' + directory + '/profile'] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(5000);

    const stopAndEdit = page.getByRole('button', { name: 'Stop and edit message' });
    assert.equal(await stopAndEdit.count(), 1);
    assert.equal(await stopAndEdit.evaluate((button) => getComputedStyle(button).opacity), '0');
    await page.getByText('Write a tagline', { exact: true }).hover();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.message__edit')).opacity === '1');
    await stopAndEdit.click();
    const input = page.getByRole('textbox', { name: 'Edit message' });
    await input.waitFor();
    assert.equal(await page.evaluate(() => window.stops), 1);
    assert.equal(await input.inputValue(), 'Write a tagline');
    assert.equal(await input.evaluate((element) => element === document.activeElement), true);

    const undo = page.getByRole('checkbox', { name: "Undo the reply's changes to 3 files" });
    await undo.waitFor();
    assert.equal(await undo.isChecked(), true);
    assert.equal(await page.getByText('changed since, kept').count(), 1);
    await page.keyboard.press('Escape');
    assert.equal(await input.count(), 0);
    assert.equal(await page.getByText('Old reply', { exact: true }).count(), 1);

    await page.getByRole('button', { name: 'Edit message' }).click();
    await undo.waitFor();
    await input.fill('Write a shorter tagline');
    await page.keyboard.press('Shift+Enter');
    assert.equal(await input.inputValue(), 'Write a shorter tagline\n');
    await page.screenshot({ path: '/tmp/orbit-edit-ui.png' });
    await page.keyboard.press('Enter');
    await page.getByText('New reply 1', { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.sent[0]), { text: 'Write a shorter tagline', restoreFiles: true });
    assert.equal(await page.getByText('Old reply', { exact: true }).count(), 0);

    const versions = page.getByRole('group', { name: 'Message versions' });
    assert.equal(await versions.textContent(), '2/2');
    await page.screenshot({ path: '/tmp/orbit-edit-versions.png' });
    await page.getByRole('button', { name: 'Previous version' }).click();
    await page.getByText('Old reply', { exact: true }).waitFor();
    assert.equal(await page.getByText('Write a tagline', { exact: true }).count(), 1);
    assert.equal(await page.getByText('New reply 1', { exact: true }).count(), 0);
    assert.equal(await versions.textContent(), '1/2');
    assert.equal(await page.getByRole('button', { name: 'Previous version' }).isDisabled(), true);
    await page.getByRole('button', { name: 'Next version' }).click();
    await page.getByText('New reply 1', { exact: true }).waitFor();

    await page.getByRole('button', { name: 'Edit message' }).click();
    await page.getByText("Files the reply changed stay as they are.").waitFor();
    await input.fill('Unchecked undo');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.getByText('New reply 2', { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.sent[1]), { text: 'Unchecked undo', restoreFiles: false });
    assert.equal(await versions.textContent(), '3/3');
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
