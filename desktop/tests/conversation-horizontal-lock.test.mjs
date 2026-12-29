import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { _electron as electron } from 'playwright';
import electronPath from 'electron';
import { skipElectron } from "./fixtures/electron-gate.mjs";

test('the conversation viewport resets stray horizontal scroll offsets', { skip: skipElectron, timeout: 15000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-conversation-lock-'));
  let app;
  try {
    await build({ stdin: { contents: `import React,{useRef} from 'react';import {createRoot} from 'react-dom/client';import {useConversationViewport} from './src/useConversationViewport.js';function Fixture(){const node=useRef(),turns=useRef();useConversationViewport(node,turns,'a',true,1);return <div ref={node} style={{width:400,height:300,overflow:'auto'}}><div ref={turns}><div style={{width:2000,height:40}}>wide</div><div className="table-wrap" style={{width:300,overflowX:'auto'}}><table style={{width:1200}}><tbody><tr><td>wide table</td></tr></tbody></table></div><div style={{height:2000}}>tall</div></div></div>};createRoot(document.getElementById('root')).render(<Fixture/>);`, resolveDir: new URL('..', import.meta.url).pathname, loader: 'jsx' }, bundle: true, minify: true, outfile: join(dir, 'bundle.js'), jsx: 'automatic' });
    await writeFile(join(dir, 'index.html'), '<div id="root"></div><script src="bundle.js"></script>');
    await writeFile(join(dir, 'main.cjs'), `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({width:800,height:700,show:false}).loadFile(${JSON.stringify(join(dir, 'index.html'))}));`);
    app = await electron.launch({ executablePath: electronPath, args: [join(dir, 'main.cjs'), '--user-data-dir=' + dir + '/profile'] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(4000);
    await page.waitForSelector('[style*="width: 2000"]');
    // A stray diagonal trackpad scroll, focus scroll, or scrollTo must not shift the thread sideways.
    await page.evaluate(() => document.querySelector('[style*="width: 400"]').scrollTo({ left: 120 }));
    await page.waitForFunction(() => document.querySelector('[style*="width: 400"]').scrollLeft === 0);
    // Content growth (streaming, resizing) also self-heals a stuck offset without any scroll event.
    await page.evaluate(() => {
      const scroller = document.querySelector('[style*="width: 400"]');
      scroller.scrollLeft = 90;
      scroller.firstChild.insertAdjacentHTML('beforeend', '<div style="height:10px"></div>');
    });
    await page.waitForFunction(() => document.querySelector('[style*="width: 400"]').scrollLeft === 0);
    // Horizontal-dominant trackpad wheel input must not pan the thread at all.
    await page.evaluate(() => {
      document.querySelector('[style*="width: 400"]').dispatchEvent(new WheelEvent('wheel', { deltaX: 140, deltaY: 0, cancelable: true }));
    });
    await page.waitForFunction(() => document.querySelector('[style*="width: 400"]').scrollLeft === 0);
    // A sideways swipe over a scrollable table reaches the table, and the thread stays put.
    const tableKept = await page.evaluate(() => {
      const event = new WheelEvent('wheel', { deltaX: 140, deltaY: 0, cancelable: true, bubbles: true });
      document.querySelector('.table-wrap td').dispatchEvent(event);
      return !event.defaultPrevented;
    });
    assert.equal(tableKept, true);
    // Once the table reaches its edge, the swipe is cancelled again so the thread cannot drift.
    const edgeCancelled = await page.evaluate(() => {
      const wrap = document.querySelector('.table-wrap');
      wrap.scrollLeft = wrap.scrollWidth;
      const event = new WheelEvent('wheel', { deltaX: 140, deltaY: 0, cancelable: true, bubbles: true });
      wrap.querySelector('td').dispatchEvent(event);
      return event.defaultPrevented;
    });
    assert.equal(edgeCancelled, true);
    // Vertical scrolling still works.
    await page.evaluate(() => document.querySelector('[style*="width: 400"]').scrollTo({ top: 200 }));
    await page.waitForFunction(() => document.querySelector('[style*="width: 400"]').scrollTop > 0);
  } finally { await app?.close(); await rm(dir, { recursive: true, force: true }); }
});
