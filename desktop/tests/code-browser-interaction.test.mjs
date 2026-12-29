import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

// Use a real React renderer and Electron guest. Source assertions cannot catch
// missing refs, guest event routing, or screenshot failures.
test("select, queue, annotate, cancel, navigate, and recover capture in an Electron webview", { skip: skipElectron, timeout: 90000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-annotations-"));
  let application;
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {CodeBrowserPanel} from './src/CodeBrowserPanel.jsx';
      window.outpost = {}; window.sent = [];
      function Host() {
        const [url, setUrl] = React.useState(location.origin + '/guest');
        window.setHostUrl = setUrl;
        return <CodeBrowserPanel url={url} onUrlChange={setUrl} onDesignComment={payload => {if(window.failSend) throw new Error("Send failed. Try again."); window.sent.push(payload)}} />;
      }
      createRoot(document.getElementById('root')).render(<Host />);`,
      resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" },
    bundle: true, write: false, format: "iife", jsx: "automatic",
  });
  const stylesheet = (await readFile(new URL("../src/styles.css", import.meta.url), "utf8")).replace(/^@import.*$/gm, "");
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const server = createServer(async (request, response) => {
    response.setHeader("Content-Type", request.url === "/bundle.js" ? "text/javascript" : request.url === "/styles.css" ? "text/css" : "text/html");
    if (request.url === "/late-frame") {
      await delay(2000);
      response.end("<!doctype html><p>late frame</p>");
      return;
    }
    if (request.url === "/slow-guest") {
      await delay(400);
      response.end('<!doctype html><p>slow guest</p><iframe title="late frame" style="display:none"></iframe><script>window.addEventListener("load",function(){setTimeout(function(){document.querySelector("iframe").src="/late-frame"},300);});</script>');
      return;
    }
    response.end(request.url === "/bundle.js" ? bundle.outputFiles[0].text : request.url === "/styles.css" ? stylesheet : request.url.startsWith("/guest") ? `<!doctype html><style>body{margin:40px;height:2000px}button{display:block;width:200px;height:60px;margin:30px}#second{margin-top:800px}</style><button class="md:flex w-[320px]" id="first:button">First</button><button id="second">Second</button><script>window.actions=0; document.querySelector('button').addEventListener('pointerdown',()=>window.actions++);</script>` : `<!doctype html><link rel="stylesheet" href="/styles.css"><style>.code-browser{width:800px;height:550px}textarea{display:block}</style><div id="root"></div><script src="/bundle.js"></script>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron');
    app.whenReady().then(()=>{const w=new BrowserWindow({width:1100,height:1000,webPreferences:{webviewTag:true}});w.loadURL(${JSON.stringify(origin)});});`);
  try {
    application = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await application.firstWindow();
    await page.getByRole("button", { name: "Annotate this page", exact: true }).waitFor();
    const guest = async (code) => application.evaluate(async ({webContents}, script) => {
      const guest = webContents.getAllWebContents().find(contents => contents.getType() === "webview");
      if (!guest) throw new Error("Guest is not ready");
      return guest.executeJavaScript(script);
    }, code);
    await page.waitForFunction(() => {const g=document.querySelector('webview');try{return !!g.getURL()&&!g.isLoading()}catch{return false}});
    const pick = async (id) => {
      await page.waitForTimeout(80);
      await guest(`document.getElementById(${JSON.stringify(id)}).dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true})); document.getElementById(${JSON.stringify(id)}).dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})); true`);
      await page.getByRole("textbox", {name:"Comment on selected element"}).waitFor();
      await page.waitForFunction(() => document.activeElement === document.querySelector('.code-browser__comment-input'));
    };
    await page.getByRole("button", { name: "Annotate this page", exact: true }).click();
    await pick("first:button");
    assert.equal(await guest("window.actions"), 0, "selection must not activate the page");
    assert.equal(await guest("document.querySelector('[data-outpost-design-pins]').children.length"), 1);
    await guest("document.getElementById('first:button').style.marginTop='100px'; true");
    let pinsFollowLayout = false;
    for (let attempt = 0; attempt < 40 && !pinsFollowLayout; attempt++) {
      pinsFollowLayout = await guest("document.querySelector('[data-outpost-design-pins] > div').getBoundingClientRect().top === document.getElementById('first:button').getBoundingClientRect().top");
      if (!pinsFollowLayout) await page.waitForTimeout(50);
    }
    assert.equal(pinsFollowLayout, true, "pins follow layout shifts");
    await page.keyboard.type("Make this blue");
    assert.equal(await page.getByRole("textbox", {name:"Comment on selected element"}).inputValue(), "Make this blue", "typing goes straight into the newly selected comment");
    await page.locator('.code-browser__comment').evaluate(element => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array([137,80,78,71])], 'reference.png', {type:'image/png'}));
      element.dispatchEvent(new DragEvent('drop', {bubbles:true, cancelable:true, dataTransfer:transfer}));
    });
    await page.getByRole('img', {name:'reference.png', exact:true}).waitFor();
    await page.getByRole("button", {name:"Add another", exact:true}).click();
    await guest("scrollTo(0,700); true");
    await pick("second");
    await page.getByRole("textbox", {name:"Comment on selected element"}).fill("Make this wider");
    const bounds = await page.evaluate(() => {
      const stage=document.querySelector('.code-browser__stage').getBoundingClientRect();
      const bubble=document.querySelector('.code-browser__comment').getBoundingClientRect();
      return {within: bubble.left >= stage.left && bubble.right <= stage.right && bubble.top >= stage.top && bubble.bottom <= stage.bottom};
    });
    assert.equal(bounds.within, true, "comment editor stays inside the browser pane");
    assert.equal(await page.locator('.code-browser__comment-snippet').count(), 0, "comment editor does not expose DOM markup");
    if (process.env.ORBIT_ANNOTATION_SCREENSHOT) await page.screenshot({path:process.env.ORBIT_ANNOTATION_SCREENSHOT});
    await page.evaluate(() => {
      const g = document.querySelector('webview');
      const capture = g.capturePage.bind(g);
      window.captureRects = [];
      g.capturePage = async () => {
        window.captureRects.push(await g.executeJavaScript(`Array.from(document.querySelectorAll('[data-outpost-design-pins] > div')).map(el => ({top:el.getBoundingClientRect().top,bottom:el.getBoundingClientRect().bottom}))`));
        return capture();
      };
    });
    await page.getByRole("button", {name:"Send 2", exact:true}).click();
    await page.waitForFunction(() => window.sent.length === 1);
    const sent = await page.evaluate(() => window.sent[0]);
    assert.equal(sent.comments.length, 2);
    assert.equal(sent.comments[0].images[0].name, "reference.png");
    assert.match(sent.comments[0].images[0].dataUrl, /^data:image\/png;base64,/);
    assert.match(sent.comments[0].selection.selector, /first\\:button/);
    assert.equal(sent.screenshots.length, 2);
    const captureRects = await page.evaluate(() => window.captureRects);
    assert.ok(captureRects[0][0].top >= 0 && captureRects[0][0].bottom <= 500, "first screenshot includes the first target after scrolling");
    assert.ok(captureRects[1][1].top >= 0 && captureRects[1][1].bottom <= 500, "second screenshot includes the second target");
    assert.match(sent.screenshots[0].dataUrl, /^data:image\/png;base64,/);
    assert.equal(sent.screenshots[1].name, "annotation-2.png");
    assert.equal(sent.url, `${origin}/guest`);
    assert.equal(await guest("document.querySelector('[data-outpost-design-pins]') === null"), true);
    assert.equal(await page.getByRole('dialog', {name:'Inspected element'}).count(), 0);
    assert.equal(await page.getByRole('toolbar', {name:'Annotating page'}).count(), 0);

    await page.getByRole("button", { name: "Annotate this page", exact: true }).click();
    await pick("second");
    await page.getByRole("textbox", {name:"Comment on selected element"}).fill("Keep me if capture fails");
    await page.evaluate(() => { const g=document.querySelector('webview');window.capture=g.capturePage.bind(g);g.capturePage=async()=>{throw new Error('capture failed')}; });
    await page.getByRole("button", {name:"Send 1", exact:true}).click();
    await page.getByText("Could not capture the page.", {exact:false}).waitFor();
    assert.equal(await page.getByRole("textbox", {name:"Comment on selected element"}).inputValue(), "Keep me if capture fails");
    assert.equal(await page.evaluate(() => window.sent.length), 1);
    await page.evaluate(() => {document.querySelector('webview').capturePage=window.capture});
    await page.evaluate(() => {window.failSend=true});
    await page.getByRole("button", {name:"Retry", exact:true}).click();
    await page.getByText("Send failed. Try again.", {exact:false}).waitFor();
    assert.equal(await page.getByRole("textbox", {name:"Comment on selected element"}).inputValue(), "Keep me if capture fails");
    await page.evaluate(() => {window.failSend=false});
    await page.getByRole("button", {name:"Retry", exact:true}).click();
    await page.waitForFunction(() => window.sent.length === 2);
    await page.getByRole("button", {name:"Annotate this page",exact:true}).click();
    await pick("second");
    await page.getByRole("textbox", {name:"Comment on selected element"}).fill("Removed target");
    await guest("window.removed=document.getElementById('second'); window.removed.remove(); true");
    await page.getByRole("button", {name:"Send 1",exact:true}).click();
    await page.getByText("A selected element is no longer on the page.", {exact:false}).waitFor();
    assert.equal(await page.evaluate(() => window.sent.length), 2);
    await page.getByRole("button", {name:"Stop inspecting"}).click();
    await guest("document.body.appendChild(window.removed); true");

    await page.getByRole("button", {name:"Annotate this page",exact:true}).click();
    await guest("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); true");
    await page.waitForFunction(() => document.querySelector('[aria-label="Annotate this page"]').getAttribute('aria-pressed') === 'false');
    await page.evaluate(() => {const g=document.querySelector('webview');window.isLoading=g.isLoading.bind(g);g.isLoading=()=>true;});
    await page.getByRole("button", {name:"Annotate this page",exact:true}).click();
    await page.getByRole("button", {name:"Stop inspecting"}).click();
    await page.evaluate(() => {const g=document.querySelector('webview');g.isLoading=window.isLoading;g.dispatchEvent(new Event('dom-ready'));});
    await page.waitForTimeout(100);
    assert.equal(await guest("document.querySelector('[data-outpost-design-hover]') === null"), true, "cancelled load must not inject later");

    await page.getByRole("button", {name:"Annotate this page",exact:true}).click();
    await pick("second");
    await page.getByRole("textbox", {name:"Comment on selected element"}).fill("Old page");
    await guest("location.hash='new-page'; true");
    await page.waitForFunction(() => document.querySelector('[aria-label="Annotate this page"]').getAttribute('aria-pressed') === 'false');
    assert.equal(await page.getByRole("textbox", {name:"Comment on selected element"}).count(), 0);
    await page.getByRole("button", {name:"Annotate this page",exact:true}).click();
    await pick("second");
    await page.getByRole("textbox", {name:"Comment on selected element"}).fill("Original comment");
    await page.getByRole("button", {name:"Add another",exact:true}).click();
    await page.getByRole("button", {name:"1 comment",exact:true}).click();
    await page.getByRole("button", {name:"Edit comment 1",exact:true}).click();
    assert.equal(await page.getByRole("textbox", {name:"Comment on selected element"}).inputValue(), "Original comment");
    await page.getByRole("textbox", {name:"Comment on selected element"}).fill("Revised comment");
    await page.getByRole("button", {name:"Save comment",exact:true}).click();
    await page.getByRole("button", {name:"1 comment",exact:true}).click();
    await page.getByRole("button", {name:"Edit comment 1",exact:true}).click();
    assert.equal(await page.getByRole("textbox", {name:"Comment on selected element"}).inputValue(), "Revised comment");
    await page.getByRole("button", {name:"Attach images", exact:true}).focus();
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("textbox", {name:"Comment on selected element"}).count(), 0);
    assert.equal(await page.getByRole("button", {name:"Annotate this page",exact:true}).getAttribute("aria-pressed"), "true", "Escape from a draft keeps annotation mode active");
    await page.getByRole("button", {name:"Send 1",exact:true}).click();
    await page.waitForFunction(() => window.sent.length === 3);
    assert.equal(await page.evaluate(() => window.sent[2].comments[0].comment), "Revised comment");

    // The loading bar rides the main-frame navigation (the 400ms guest delay
    // keeps that window observable) and never flashes again when the page's
    // lazy iframe starts 300ms after load and streams for 2s. The assertion
    // at start+1300ms lands inside that late subframe's in-flight window.
    const navigationStartedAt = Date.now();
    await page.evaluate(() => window.setHostUrl(`${origin}/slow-guest`));
    await page.waitForFunction(() => document.querySelector('.code-browser__stage').classList.contains('is-loading'), null, { timeout: 5000 });
    await page.waitForFunction(() => !document.querySelector('.code-browser__stage').classList.contains('is-loading'), null, { timeout: 10000 });
    await page.waitForTimeout(Math.max(0, 1300 - (Date.now() - navigationStartedAt)));
    assert.equal(await page.evaluate(() => document.querySelector('.code-browser__stage').classList.contains('is-loading')), false, "late subframe loads do not bring the loading bar back");
    await page.waitForTimeout(2000);
    assert.equal(await page.evaluate(() => document.querySelector('.code-browser__stage').classList.contains('is-loading')), false, "the bar stays clear after the late frame finishes");
  } finally {
    await application?.close();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, {recursive:true, force:true});
  }
});

// The webview src stays on the last opened address while the guest follows
// links. Entering that same address again must still load it, and Enter on an
// unchanged address must reload the page.
test("entering the tab's original address after following a link loads it again", { skip: skipElectron, timeout: 60000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-browser-reenter-"));
  let application;
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {CodeBrowserPanel} from './src/CodeBrowserPanel.jsx';
      window.outpost = {};
      function Host() {
        const [url, setUrl] = React.useState(location.origin + '/guest');
        return <CodeBrowserPanel url={url} onUrlChange={setUrl} />;
      }
      createRoot(document.getElementById('root')).render(<Host />);`,
      resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" },
    bundle: true, write: false, format: "iife", jsx: "automatic",
  });
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", request.url === "/bundle.js" ? "text/javascript" : "text/html");
    response.end(request.url === "/bundle.js" ? bundle.outputFiles[0].text
      : request.url.startsWith("/guest") || request.url.startsWith("/other") ? "<!doctype html><p>guest</p>"
      : '<!doctype html><body><div id="root"></div><script src="/bundle.js"></script></body>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron');
    app.dock?.hide();
    app.whenReady().then(()=>{const w=new BrowserWindow({show:false,width:900,height:700,webPreferences:{webviewTag:true,backgroundThrottling:false}});w.loadURL(${JSON.stringify(origin)});});`);
  try {
    application = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await application.firstWindow();
    const guestUrl = () => page.evaluate(() => {try{const g=document.querySelector('webview');return g.isLoading()?'':g.getURL()}catch{return ''}});
    await page.waitForFunction(() => {const g=document.querySelector('webview');try{return !!g.getURL()&&!g.isLoading()}catch{return false}});
    await application.evaluate(({webContents}) => webContents.getAllWebContents().find(contents => contents.getType() === "webview").executeJavaScript("location.href='/other'; true"));
    await page.waitForFunction(() => {try{const g=document.querySelector('webview');return g.getURL().endsWith('/other')&&!g.isLoading()}catch{return false}});

    const address = page.getByRole("combobox", { name: "Address" });
    await address.fill(`${origin}/guest`);
    await address.press("Enter");
    await page.waitForFunction(() => {try{const g=document.querySelector('webview');return g.getURL().endsWith('/guest')&&!g.isLoading()}catch{return false}}, null, { timeout: 5000 });
    assert.equal(await guestUrl(), `${origin}/guest`);

    await application.evaluate(({webContents}) => webContents.getAllWebContents().find(contents => contents.getType() === "webview").executeJavaScript("window.marker=1; true"));
    await address.press("Enter");
    await page.waitForFunction(async () => {try{const g=document.querySelector('webview');return !g.isLoading()&&await g.executeJavaScript('window.marker===undefined')}catch{return false}}, null, { timeout: 5000 });
  } finally {
    await application?.close();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, {recursive:true, force:true});
  }
});

// Closing a Browser tab unmounts CodeBrowserPanel after React has already
// removed its <webview>. A detached webview throws from executeJavaScript
// synchronously ("must be attached to the DOM"), so a cleanup that calls it
// unguarded takes the whole React root down: the app goes blank.
test("closing a Browser tab that loaded a page leaves the app on screen", { skip: skipElectron, timeout: 60000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-browser-close-"));
  let application;
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {CodeBrowserPanel} from './src/CodeBrowserPanel.jsx';
      window.outpost = {}; window.uncaught = [];
      window.addEventListener('error', event => window.uncaught.push(event.message));
      function Host() {
        const [open, setOpen] = React.useState(true);
        const [url, setUrl] = React.useState(location.origin + '/guest');
        window.setHostUrl = setUrl;
        window.closeBrowser = () => setOpen(false);
        return open ? <CodeBrowserPanel url={url} onUrlChange={setUrl} /> : <p>Browser closed</p>;
      }
      createRoot(document.getElementById('root'), { onUncaughtError: error => window.uncaught.push(error.message) }).render(<Host />);`,
      resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" },
    bundle: true, write: false, format: "iife", jsx: "automatic",
  });
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", request.url === "/bundle.js" ? "text/javascript" : "text/html");
    response.end(request.url === "/bundle.js" ? bundle.outputFiles[0].text
      : request.url.startsWith("/guest") ? "<!doctype html><p>guest</p>"
      : '<!doctype html><body><div id="root"></div><script src="/bundle.js"></script></body>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron');
    app.dock?.hide();
    app.whenReady().then(()=>{const w=new BrowserWindow({show:false,width:900,height:700,webPreferences:{webviewTag:true,backgroundThrottling:false}});w.loadURL(${JSON.stringify(origin)});});`);
  try {
    application = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await application.firstWindow();
    await page.waitForFunction(() => {const g=document.querySelector('webview');try{return !!g.getURL()&&!g.isLoading()}catch{return false}});
    // Navigating re-runs the page effects while the webview is still attached.
    await page.evaluate(() => window.setHostUrl(`${location.origin}/guest?second`));
    await page.waitForFunction(() => {try{return document.querySelector('webview').getURL().endsWith('second')}catch{return false}});
    assert.equal(await page.evaluate(() => window.uncaught.length), 0, "navigating an attached webview is fine");
    await page.evaluate(() => window.closeBrowser());
    await page.waitForFunction(() => document.body.innerText.includes('Browser closed') || window.uncaught.length > 0, null, { timeout: 5000 });
    assert.deepEqual(await page.evaluate(() => window.uncaught), [], "unmounting the panel must not throw from a detached webview");
    assert.equal(await page.evaluate(() => document.body.innerText.includes('Browser closed')), true, "the app is still on screen after the Browser closes");
  } finally {
    await application?.close();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, {recursive:true, force:true});
  }
});
