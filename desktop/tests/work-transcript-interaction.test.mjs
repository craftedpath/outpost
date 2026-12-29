import assert from "node:assert/strict";
import { THINKING_PHRASES } from "../src/workTranscript.js";
import test from "node:test";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

test("work transcript expands live, collapses on final answer and restores ordered history", { skip: skipElectron, timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-work-transcript-"));
  let app;
  try {
    await build({
      stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
        import {WorkTranscript} from './src/WorkTranscript.jsx';
        import {createWorkMessage,updateWorkTranscript} from './src/workTranscript.js';
        let bot={messages:[createWorkMessage('run',Date.now()-52000)]}; let active=true;
        const root=createRoot(document.getElementById('root'));
        function render(){root.render(<article className="message message--bot"><div className="message__bubble"><WorkTranscript key={bot.messages[0].work.startedAt} message={bot.messages[0]} active={active}/></div></article>)}
        window.send=(event)=>{bot=updateWorkTranscript(bot,{...event,runId:'run'});render()};
        window.finish=()=>{window.send({type:'run.item',item:{id:'final',type:'message',phase:'final',text:'Added Max. Both checks passed.',startedAt:Date.now()}});window.send({type:'run.completed'});active=false;render()};
        window.startFresh=()=>{bot={messages:[createWorkMessage('run')]};active=true;render()};
        window.directAnswer=()=>{bot={messages:[createWorkMessage('run')]};window.finish()};
        window.restore=()=>{bot=JSON.parse(JSON.stringify(bot));render()};
        window.remount=()=>new Promise(resolve=>{root.render(null);setTimeout(()=>{render();resolve()},30)});
        window.send({type:'run.item',item:{id:'p1',type:'message',phase:'progress',text:'I’ll inspect the picker.'}});
        window.send({type:'activity',activity:{id:'read',kind:'tool',label:'Read file',detail:'ComposerModelPicker.jsx',status:'completed'}});
        window.send({type:'run.item',item:{id:'p2',type:'message',phase:'progress',text:'The picker omits Max. I’m adding it.'}});
        window.send({type:'activity',activity:{id:'test',kind:'command',label:'Ran command',detail:'node --test',status:'completed'}});
      `, resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" },
      bundle: true, outfile: join(directory, "bundle.js"), format: "iife", jsx: "automatic", loader: { ".svg": "dataurl", ".png": "dataurl", ".woff2": "dataurl" }, resolveExtensions: [".mjs", ".js", ".mts", ".ts", ".jsx", ".tsx", ".json"],
      define: { "import.meta.env.DEV": "false" },
    });
    const styles = (await Promise.all(["styles.css", "motion-tokens.css", "motion.css", "planCard.css"].map((file) => readFile(new URL(`../src/${file}`, import.meta.url), "utf8")))).join("\n").replace(/^@import.*$/gm, "");
    await writeFile(join(directory, "index.html"), `<style>${styles}body{background:var(--surface-0)}#root{max-width:800px;margin:48px auto;padding:24px}</style><div id="root"></div><script src="bundle.js"></script>`);
    await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>{const w=new BrowserWindow({width:1100,height:850});w.loadFile(${JSON.stringify(join(directory, "index.html"))});});`);
    app = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    const toggle = page.locator('.work-transcript__toggle');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.match(await toggle.textContent(), /Working for/);
    assert.ok(THINKING_PHRASES.includes(await page.getByRole('status').textContent()));
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    assert.equal(await page.locator('.work-transcript__status > span').evaluate(el => getComputedStyle(el).animationName), 'status-shimmer');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.locator('.work-transcript__status > span').evaluate(el => getComputedStyle(el).animationName), 'none');
    assert.deepEqual(await page.locator('.work-transcript__history > :not([role="status"])').allTextContents(), [
      'I’ll inspect the picker.', 'Read a fileRead ComposerModelPicker.jsxNo output recorded for this action.',
      'The picker omits Max. I’m adding it.', 'Ran a commandRan node --testNo output recorded for this action.',
    ]);
    if (process.env.ORBIT_WORK_SCREENSHOT_DIR) await page.screenshot({path:join(process.env.ORBIT_WORK_SCREENSHOT_DIR,'work-live.png')});
    await page.evaluate(() => window.finish());
    await page.getByText('Added Max. Both checks passed.').waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.match(await toggle.textContent(), /Worked for/);
    assert.equal(await page.locator('.work-transcript__history').evaluate((node) => Boolean(node.closest('[inert]'))), true);
    await page.waitForFunction(() => document.querySelector('.work-transcript .t-acc-panel').getBoundingClientRect().height < 1);
    assert.equal(await page.locator('.work-transcript__status').count(), 0);
    if (process.env.ORBIT_WORK_SCREENSHOT_DIR) await page.screenshot({path:join(process.env.ORBIT_WORK_SCREENSHOT_DIR,'work-complete.png')});
    await toggle.focus();
    await page.keyboard.press('Enter');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    await page.getByText('I’ll inspect the picker.').waitFor({state:'visible'});
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.work-transcript .t-acc-panel-inner')).opacity === '1');
    await page.locator('.work-transcript__tools > summary').first().click();
    assert.equal(await page.getByText('Read ComposerModelPicker.jsx', {exact:true}).isVisible(), true);
    await page.evaluate(() => window.restore());
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('.work-transcript__answer').count(), 1);
    if (process.env.ORBIT_WORK_SCREENSHOT_DIR) await page.screenshot({path:join(process.env.ORBIT_WORK_SCREENSHOT_DIR,'work-expanded.png')});
    // Further updates must not override a deliberate disclosure choice.
    await toggle.click();
    await page.evaluate(() => window.restore());
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(overflow, false);
    await page.evaluate(() => window.directAnswer());
    await toggle.waitFor({state:'detached'});
    assert.equal(await page.getByText('Added Max. Both checks passed.').isVisible(), true);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.work-transcript__answer')).paddingTop === '0px');
    await page.evaluate(() => window.startFresh());
    await page.getByRole('status').waitFor();
    await page.evaluate(() => window.send({type:'run.item',item:{id:'streaming',type:'message',phase:'progress',text:'Here is'}}));
    await page.getByText('Here is', {exact:true}).waitFor();
    assert.equal(await page.getByRole('status').count(), 0);
    await page.evaluate(() => window.send({type:'run.item',item:{id:'streaming',type:'message',phase:'progress',text:'Here is the response '.repeat(20)}}));
    assert.equal(await page.getByRole('status').count(), 0);

    await page.evaluate(() => window.send({type:'activity',activity:{id:'live',kind:'command',label:'Ran command',detail:'npm test',status:'in_progress'}}));
    await page.getByRole('status').getByText('Running npm test', {exact:true}).waitFor();
    assert.equal(await page.getByRole('status').locator('svg').count(), 1);
    await page.evaluate(() => window.startFresh());
    assert.equal(await toggle.count(), 0);
    await page.waitForTimeout(5100);
    assert.equal(await toggle.count(), 0);
    await page.evaluate(() => window.send({type:'activity',activity:{id:'delayed',label:'Read file',status:'completed'}}));
    await toggle.waitFor({state:'visible'});
    assert.match(await toggle.textContent(), /Working for [5-7]s/);
    await page.evaluate(() => {window.startFresh();window.send({type:'activity',activity:{id:'fast',label:'Read file',status:'completed'}});window.finish()});
    await page.getByRole('button',{name:'Activity',exact:true}).waitFor();
    await page.evaluate(() => {window.startFresh();window.send({type:'run.item',item:{id:'commentary',type:'message',phase:'progress',text:'Let me consider that.'}});window.finish()});
    await toggle.waitFor({state:'detached'});
    assert.equal(await page.getByText('Let me consider that.', {exact:true}).count(), 0);
    assert.equal(await page.getByText('Added Max. Both checks passed.').isVisible(), true);
    await page.evaluate(() => {
      window.startFresh();
      for (let i=0;i<12;i++) window.send({type:'activity',activity:{id:'tool-'+i,kind:'command',label:'Ran command',detail:'echo '+i,status:i===2?'failed':'completed',output:'result '+i,error:i===2?'Command failed':undefined,durationMs:100}});
    });
    assert.equal(await page.locator('.work-transcript__tools > summary').textContent(), 'Ran 12 commands, 1 failed');
    await page.locator('.work-transcript__tools > summary').click();
    assert.equal(await page.locator('.work-transcript__tool').count(),8);
    await page.getByRole('button',{name:'Show all 12 actions',exact:true}).click();
    assert.equal(await page.locator('.work-transcript__tool').count(),12);
    await page.getByRole('button',{name:'Show failed actions',exact:true}).click();
    assert.equal(await page.locator('.work-transcript__tool').count(),1);
    await page.locator('.work-transcript__tool > summary').click();
    await page.getByText('result 2',{exact:true}).waitFor();
    await page.evaluate(() => window.remount());
    await page.getByText('result 2',{exact:true}).waitFor();
    await page.evaluate(() => window.finish());
    await page.getByText('Added Max. Both checks passed.', {exact:true}).waitFor();
    // The run finished, so its failed step reads as history: a gray warning, no red count to review.
    if (await toggle.getAttribute('aria-expanded') === 'true') await toggle.click();
    assert.equal(await page.getByRole('button', {name:/action failed/}).count(), 0);
    await toggle.click();
    assert.equal(await page.locator('.work-transcript__tool.is-quiet').getByRole('img', {name:'Error'}).count(), 1);
    assert.deepEqual(await page.locator('.work-transcript').evaluate(el => ({
      expanded: el.querySelector('.work-transcript__toggle').getAttribute('aria-expanded'),
      group: el.querySelector('.work-transcript__tools').open,
      tool: el.querySelector('.work-transcript__tool').open,
    })), {expanded:'true', group:true, tool:true});
    await page.getByText('result 2',{exact:true}).waitFor();
    await page.evaluate(() => { window.startFresh(); window.send({type:'run.phase',phase:'Summarizing context'}); });
    await page.getByRole('status').getByText('Summarizing context',{exact:true}).waitFor();
    await page.evaluate(() => window.send({type:'tool.permission'}));
    await page.getByRole('status').getByText('Waiting for approval',{exact:true}).waitFor();
    await page.evaluate(() => {window.send({type:'run.item',item:{id:'partial',type:'message',phase:'progress',text:'Partial answer stays here.'}});window.send({type:'run.failed',error:'Run stopped'});});
    await page.getByText('Partial answer stays here.',{exact:true}).waitFor();
    await page.getByText('Response interrupted',{exact:true}).waitFor();
    await page.getByText('Your partial response is preserved.',{exact:true}).waitFor();
    const code = 'const answer = 42;\n  console.log(answer);\n';
    await page.evaluate((code) => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.copiedCode = text; } } });
      window.startFresh();
      window.send({type:'run.item',item:{id:'code',type:'message',phase:'final',text:'Example:\n\n```js\n' + code + '```\n\nInline `value`.'}});
    }, code);
    const copyCode = page.getByRole('button', {name:'Copy code', exact:true});
    await copyCode.click();
    assert.equal(await page.evaluate(() => window.copiedCode), code);
    assert.equal(await copyCode.textContent(), 'Copied');
    assert.equal(await copyCode.count(), 1, 'inline code has no copy control');
    await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('denied'); }; });
    await copyCode.click();
    await page.getByText('Try again', {exact:true}).waitFor();
    await page.evaluate(() => {window.startFresh();window.send({type:'run.item',item:{id:'stream-code',type:'message',phase:'progress',text:'```js\nconst n = 1;'}});});
    await page.locator('.message__code-block pre').waitFor();
    await page.getByText('const n = 1;', {exact:true}).waitFor();
    await page.evaluate(() => {window.originalCodeNode=document.querySelector('.message__code-block pre');window.send({type:'run.item',item:{id:'stream-code',type:'message',phase:'progress',text:'```js\nconst n = 1;\nconsole.log(n);\n```'}});});
    await page.getByText('console.log(n);',{exact:false}).waitFor();
    assert.equal(await page.evaluate(() => window.originalCodeNode === document.querySelector('.message__code-block pre')),true,'streaming retains the same code DOM');
    assert.equal(await page.getByRole('status').count(),0);

    await page.evaluate(() => {
      window.startFresh();
      window.plan = (n) => window.send({type:'run.plan',steps:['Inspect','Edit','Test'].map((title,i) => ({
        title, status:i<n?'done':i===n?'working':'pending'
      }))});
      window.plan(1);
      window.send({type:'activity',activity:{id:'read',label:'Read file',detail:'app.js',status:'in_progress'}});
    });
    const plan = page.getByRole('region', {name:"Outpost's plan"});
    const header = plan.getByRole('button');
    await header.getByText('Reading app.js', {exact:true}).waitFor();
    assert.equal(await plan.locator('ol ~ *').count(), 0);
    assert.equal(await plan.locator('[aria-current=step]').textContent(), 'Edit');
    assert.equal(await plan.evaluate(el => getComputedStyle(el, '::before').animationName), 'none');
    await header.click();
    await page.evaluate(() => {window.plan(2);window.restore()});
    await header.filter({hasText:'2 of 3 done'}).waitFor();
    assert.equal(await header.getAttribute('aria-expanded'), 'false');
    await header.click();
    assert.equal(await plan.locator('[aria-current=step]').textContent(), 'Test');
    await page.evaluate(() => window.send({type:'tool.permission'}));
    await header.getByText('Waiting for approval').waitFor();
    await page.evaluate(() => {window.plan(3);window.finish()});
    await header.filter({hasText:'Done · 3 steps'}).waitFor();
    assert.equal(await header.getAttribute('aria-expanded'), 'false');
    await header.click();
    assert.equal(await plan.getByRole('img',{name:'Completed'}).count(),3);
    await page.evaluate(() => window.remount());
    await plan.getByRole('list').waitFor();
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
