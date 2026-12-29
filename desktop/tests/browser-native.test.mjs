import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";
test(
  "visible Outpost tabs support native input, snapshots, stale rejection and handoff",
  { skip: skipElectron, timeout: 90000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-browser-native-"));
    const server = createServer((request, response) => {
      if (request.url === "/embedded") {
        response.end("<h1>Embedded statement</h1><p>Invoice ZX-31 settled for $730.</p>");
        return;
      }
      if (request.url === "/slow-save") {
        setTimeout(() => response.end("saved"), 250);
        return;
      }
      response.setHeader("Content-Type", "text/html");
      response.end(
        request.url === "/next"
          ? "<h1>Finished</h1>"
          : `<!doctype html><title>Browser fixture</title><details><summary>Approval rules</summary><p>Finance approval required</p></details><iframe title="Statement" src="/embedded"></iframe><label>Paid<input type="checkbox"></label><button onclick="fetch('/slow-save').then(()=>document.querySelector('#result').textContent='Delayed save complete')">Delayed save</button><label>Email<input id="email"></label><button id="save">Save</button><button id="confirm" onclick="document.querySelector('output').textContent=confirm('Continue?')?'Accepted':'Cancelled'">Confirm</button><output id="result"></output><select aria-label="Color"><option value="red">Red</option><option value="blue">Blue</option></select><input type="date" aria-label="Due date"><input type="date" aria-label="Locked date" readonly><form onsubmit="event.preventDefault();document.querySelector('#result').textContent='Submitted '+this.querySelector('input').value"><input aria-label="Todo"><button>Submit todo</button></form><input type="file" aria-label="Attachment"><a href="/next">Next</a><script>document.querySelector('#save').onclick=()=>{document.querySelector('#result').textContent=document.querySelector('#email').value};</script>`,
      );
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const scriptUrl = new URL("../electron/computers/browser-script.mjs", import.meta.url).href;
    const moduleUrl = new URL("../electron/computers/electron-browser.mjs", import.meta.url).href;
    await writeFile(
      join(directory, "main.mjs"),
      `import {app} from 'electron';import {createBrowserScriptRunner} from ${JSON.stringify(scriptUrl)};import {createElectronBrowser} from ${JSON.stringify(moduleUrl)};app.whenReady().then(()=>{globalThis.browser=createElectronBrowser({enabled:()=>true,mainWindow:()=>null,agentWindowFallback:true});globalThis.runner=createBrowserScriptRunner(globalThis.browser.service,{timeoutMs:3000});});`,
    );
    let application;
    try {
      application = await electron.launch({
        executablePath: electronPath,
        args: [join(directory, "main.mjs"), `--user-data-dir=${directory}/profile`],
      });
      application.context().on("page", (page) => page.on("dialog", () => {}));
      const execute = (operation, input = {}) =>
        application.evaluate(
          async (_electron, { operation, input }) => globalThis.browser.service.execute(operation, input),
          { operation, input },
        );
      const opened = await execute("open", { url: origin, screenshot: true });
      assert.equal((await execute("tabs")).tabs.length, 1);
      assert.match(opened.snapshot, /textbox "Email/);
      assert.match(opened.snapshot, /Invoice ZX-31 settled for \$730/);
      assert.match(opened.imageDataUrl, /^data:image\/jpeg;base64,/);
      const apiChecks = await application.evaluate(async () => globalThis.runner.execute(`
        globalThis.tab = browser.getTab();
        text(await tab.getByRole('button', {name:/Save/i}).count());
        text('indexed='+await tab.getByRole('button', {name:/Save/i}).first().count());
        await tab.getByRole('textbox').first().fill('locator regression');
        text(await tab.getByLabel('Email').inputValue());
        text(await tab.locator('button').filter({hasText:'Save'}).count());
      `));
      assert.equal(apiChecks.error, undefined, apiChecks.text);
      assert.match(apiChecks.text, /locator regression/);
      assert.match(apiChecks.text, /^2\nindexed=1\n/);
      const pictured = await application.evaluate(async () => globalThis.runner.execute('image(await tab.screenshot());'));
      assert.match(pictured.imageDataUrl, /^data:image/);
      const visual = await application.evaluate(async () => globalThis.runner.execute('globalThis.tab = browser.getTab(tab.id); text(await tab.cua.click({x:5,y:5}));'));
      assert.equal(visual.error, undefined, visual.text);
      const staleVisual = await application.evaluate(async () => globalThis.runner.execute('await tab.cua.click({x:5,y:5});'));
      assert.match(staleVisual.error, /fresh screenshot/);
      const secondTab = await execute("open", {url:origin});
      const switchingStarted = Date.now();
      const originalTab = await execute("inspect", {tabId:opened.tabId});
      let result = await execute("act", {
        tabId: opened.tabId,
        observationId: originalTab.observationId,
        kind: "fill",
        target: { role: "textbox", name: "Email" },
        text: "orbit@example.test",
      });
      assert.equal(result.error, undefined, result.error);
      assert.ok(Date.now()-switchingStarted<3000, 'Input should activate its tab inside the background window without hidden-tab throttling.');
      const visibleValues = await application.evaluate(async ({BrowserWindow}) => Promise.all(
        BrowserWindow.getAllWindows().flatMap(window => window.contentView.children)
          .filter(view => view.webContents && view.getVisible())
          .map(view => {
            if (view.webContents.getBackgroundThrottling() !== false) throw new Error('Agent browser tabs must keep rendering while Outpost is in the background.');
            return view.webContents.executeJavaScript('document.querySelector("#email")?.value');
          }),
      ));
      assert.deepEqual(visibleValues, ['orbit@example.test']);
      await execute("close", {tabId:secondTab.tabId});
      result = await execute("act", {
        tabId: opened.tabId,
        observationId: result.observationId,
        kind: "click",
        target: { role: "button", name: "Save" },
        screenshot: true,
      });
      assert.equal(result.error, undefined, result.error);
      assert.match(result.snapshot, /orbit@example.test/);
      result = await execute("act", {
        tabId: opened.tabId,
        observationId: result.observationId,
        kind: "click",
        target: { role: "button", name: "Delayed save" },
      });
      assert.equal(result.completed, 1);
      assert.match(result.snapshot, /Delayed save complete/);
      const stale = await execute("act", {
        tabId: opened.tabId,
        observationId: opened.observationId,
        kind: "click",
        target: { role: "button", name: "Save" },
      });
      assert.match(stale.error, /Stale observation/);
      result = await execute("batch", {
        tabId: opened.tabId,
        observationId: stale.observationId,
        actions: [
          { kind: "fill", target: { role: "Date", name: "Due date" }, text: "2026-10-05" },
          { kind: "select", target: { role: "combobox", name: "Color" }, value: "Blue" },
          { kind: "fill", target: { role: "textbox", name: "Todo" }, text: "Background Enter" },
          { kind: "press", target: { role: "textbox", name: "Todo" }, key: "Enter" },
        ],
      });
      assert.equal(result.error, undefined, result.error);
      assert.equal(result.completed, 4);
      assert.match(result.snapshot, /Submitted Background Enter/);
      assert.match(result.snapshot, /2026-10-05/);
      const locked = await execute("act", {
        tabId: opened.tabId, observationId: result.observationId, kind: "fill",
        target: { role: "Date", name: "Locked date" }, text: "2026-10-05",
      });
      assert.match(locked.error, /read-only/);
      result = await execute("batch", {
        tabId: opened.tabId,
        observationId: locked.observationId,
        actions: [
          { kind: "select", target: { role: "combobox", name: "Color" }, value: "blue" },
          { kind: "click", target: { role: "link", name: "Next" } },
          { kind: "reload" },
        ],
      });
      assert.equal(result.error, undefined, result.error);
      assert.equal(result.completed, 2);
      assert.equal(result.remaining, 1);
      assert.match(result.snapshot, /Finished/);
      const browserWindow = application.windows().find((page) => page.url().includes("surface=browser"));
      assert.ok(browserWindow, "Outpost browser toolbar is loaded");
      await browserWindow.getByRole("button", { name: "Pause browser agent", exact: true }).click();
      await assert.rejects(execute("act", { tabId: opened.tabId, kind: "reload" }), /paused/);
      await browserWindow.getByRole("button", { name: "Resume browser agent", exact: true }).click();
      const script = (code) =>
        application.evaluate((_electron, code) => globalThis.runner.execute(code, { scope: "test" }), code);
      const scripted = await script(
        `globalThis.savedTab = browser.getTab(${JSON.stringify(opened.tabId)}); text(await savedTab.inspect()); text(typeof process);`,
      );
      assert.match(scripted.text, /Finished/);
      assert.match(scripted.text, /undefined/);
      assert.match((await script("text(await savedTab.inspect())")).text, /Finished/);
      const uploaded = join(directory, "attachment.txt");
      await writeFile(uploaded, "Outpost fixture");
      let form = await execute("act", { tabId: opened.tabId, kind: "navigate", url: origin });
      form = await execute("act", {
        tabId: opened.tabId,
        kind: "upload",
        observationId: form.observationId,
        target: { selector: 'input[type="file"]' },
        files: [uploaded],
      });
      assert.equal(form.error, undefined, form.error);
      assert.match(form.snapshot, /attachment.txt/);
      const noScreenshot = await execute("act", {
        tabId: opened.tabId,
        kind: "click",
        observationId: form.observationId,
        x: 10,
        y: 10,
      });
      assert.match(noScreenshot.error, /screenshot=true/);
      const confirmation = await execute("act", {
        tabId: opened.tabId,
        kind: "click",
        observationId: noScreenshot.observationId,
        target: { role: "button", name: "Confirm" },
      });
      assert.equal(confirmation.dialog?.message, "Continue?", JSON.stringify(confirmation));
      const accepted = await execute("act", { tabId: opened.tabId, kind: "dialog", accept: true });
      assert.equal(accepted.error, undefined, accepted.error);
      assert.match(accepted.snapshot, /Accepted/);
      const pageScript = await script(`
        const t = browser.getTab(${JSON.stringify(opened.tabId)});
        await t.getByLabel('Email').fill('script@example.test');
        await t.getByLabel('Paid').check();
        await t.getByLabel('Paid').check();
        text(await t.inspect());
      `);
      assert.match(pageScript.text, /script@example.test/);
      assert.match(JSON.parse(pageScript.text).snapshot, /checkbox "Paid" checked=true/);
      const expanded = await script(`await browser.getTab(${JSON.stringify(opened.tabId)}).getByText('Approval rules').click();`);
      assert.match(JSON.parse(expanded.text).snapshot, /Finance approval required/);
      const automaticObservation = await script(`await browser.getTab(${JSON.stringify(opened.tabId)}).getByLabel('Email').fill('automatic@example.test');`);
      assert.match(JSON.parse(automaticObservation.text).snapshot, /automatic@example.test/);
      const partial = await script(`await browser.getTab(${JSON.stringify(opened.tabId)}).getByRole('button',{name:'Save'}).click(); throw new Error('Stop after save');`);
      assert.equal(JSON.parse(partial.text).error, 'Stop after save');
      assert.ok(JSON.parse(partial.text).completedActions >= 1);
      assert.match(JSON.parse(partial.text).lastObservation.snapshot, /automatic@example.test/);
      const alteredReport = await script(`const observed = await browser.getTab(${JSON.stringify(opened.tabId)}).inspect(); observed.snapshot = 'Invented success'; text('Done');`);
      assert.match(alteredReport.observations[0].snapshot, /automatic@example.test/);
      assert.ok(!alteredReport.observation.snapshot.includes('Invented success'));
      const window = browserWindow;
      await window.screenshot({ path: "/tmp/orbit-browser-native.png" });
      assert.equal(
        (
          await script(
            `try { await fetch(${JSON.stringify(origin + "/blocked-script-network")}); text('allowed'); } catch { text('blocked'); }`,
          )
        ).text,
        "blocked",
      );
      await assert.rejects(script("while(true) {}"), /timed out/);
      assert.equal((await script("text(typeof savedTab)")).text, "undefined");
      await application.evaluate(() => globalThis.runner.dispose());
      await execute("close", { tabId: opened.tabId });
      assert.equal((await execute("tabs")).tabs.length, 0);
      await application.evaluate(() => globalThis.browser.dispose());
    } finally {
      await application
        ?.evaluate(async () => {
          globalThis.runner?.dispose();
          await globalThis.browser?.dispose();
        })
        .catch(() => {});
      await application?.close();
      await new Promise((resolve) => server.close(resolve));
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test(
  "Code preview registration gives the agent the exact visible guest and excludes the app",
  { skip: skipElectron, timeout: 60000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-browser-guest-"));
    const server = createServer((_request, response) => {
      response.setHeader("Content-Type", "text/html");
      response.end("<label>Preview field<input></label>");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}`;
    const moduleUrl = new URL("../electron/computers/electron-browser.mjs", import.meta.url).href;
    const preload = new URL("../electron/preload.cjs", import.meta.url).pathname;
    await writeFile(
      join(directory, "host.html"),
      `<webview style="width:800px;height:600px" src="${url}" partition="persist:orbit-code-browser"></webview>`,
    );
    await writeFile(
      join(directory, "main.mjs"),
      `import {app,BrowserWindow} from 'electron';import {createElectronBrowser} from ${JSON.stringify(moduleUrl)};app.whenReady().then(()=>{ const main=new BrowserWindow({webPreferences:{webviewTag:true,preload:${JSON.stringify(preload)},sandbox:true,contextIsolation:true}});globalThis.browser=createElectronBrowser({enabled:()=>true,mainWindow:()=>main});main.loadFile(${JSON.stringify(join(directory, "host.html"))}); });`,
    );
    let application;
    try {
      application = await electron.launch({
        executablePath: electronPath,
        args: [join(directory, "main.mjs"), `--user-data-dir=${directory}/profile`],
      });
      const page = await application.firstWindow();
      await page.waitForFunction(() => {
        try {
          return !!document.querySelector("webview")?.getURL();
        } catch {
          return false;
        }
      });
      const tabId = await page.evaluate(() =>
        window.outpost.registerBrowserGuest({
          webContentsId: document.querySelector("webview").getWebContentsId(),
          scope: "preview-test",
        }),
      );
      const observed = await application.evaluate(
        (_electron, tabId) => globalThis.browser.service.execute("inspect", { tabId }),
        tabId,
      );
      assert.equal(observed.source, "outpost-preview");
      assert.equal(observed.scope, "preview-test");
      const result = await application.evaluate(
        (_electron, { tabId, observationId }) =>
          globalThis.browser.service.execute("act", {
            tabId,
            observationId,
            kind: "fill",
            target: { role: "textbox", name: "Preview field" },
            text: "Same visible tab",
          }),
        { tabId, observationId: observed.observationId },
      );
      assert.equal(result.error, undefined, result.error);
      assert.equal(
        await page.evaluate(() =>
          document.querySelector("webview").executeJavaScript('document.querySelector("input").value'),
        ),
        "Same visible tab",
      );
      assert.equal(
        await page.evaluate(() => document.querySelector("webview").executeJavaScript("typeof window.outpost")),
        "undefined",
      );
      const mainId = await application.evaluate(
        ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.id,
      );
      await assert.rejects(
        page.evaluate((id) => window.outpost.registerBrowserGuest({ webContentsId: id }), mainId),
        /not an Outpost browser guest/,
      );
      await application.evaluate(() => globalThis.browser.dispose());
    } finally {
      await application
        ?.evaluate(async () => {
          globalThis.runner?.dispose();
          await globalThis.browser?.dispose();
        })
        .catch(() => {});
      await application?.close();
      await new Promise((resolve) => server.close(resolve));
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test(
  "agent tabs open inline in the Outpost window, draw a cursor, and leave the composer focused",
  { skip: skipElectron, timeout: 60000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-browser-inline-"));
    const server = createServer((_request, response) => {
      response.setHeader("Content-Type", "text/html");
      response.end(`<!doctype html><title>Inline fixture</title><label>Search<input></label><button onclick="document.querySelector('output').textContent='Clicked '+document.querySelector('input').value">Go</button><output></output>`);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}/`;
    const moduleUrl = new URL("../electron/computers/electron-browser.mjs", import.meta.url).href;
    const preload = new URL("../electron/preload.cjs", import.meta.url).pathname;
    await writeFile(
      join(directory, "host.html"),
      `<!doctype html><textarea id="composer"></textarea><div id="pane"></div><script>
        window.pointers = []; window.closedInline = [];
        window.outpost.onBrowserPointer(pointer => window.pointers.push(pointer));
        window.outpost.onBrowserCloseInline(request => { window.closedInline.push(request); document.querySelector('webview')?.remove(); });
        window.outpost.onBrowserOpenInline(async ({ requestId, scope, url }) => {
          if (!['inline-test', 'silent-pane', 'empty-pane'].includes(scope)) return window.outpost.answerBrowserInline({ requestId, accepted: false });
          await window.outpost.answerBrowserInline({ requestId, accepted: true });
          if (scope === 'empty-pane') return;
          if (scope === 'silent-pane') {
            // Like a pane that mounts the page but never sends its registration.
            const pageNode = document.createElement('div');
            pageNode.className = 'code-pane__page code-pane__page--browser';
            pageNode.dataset.codePaneKey = 'agent:codebase';
            pageNode.dataset.codePaneTab = 'browser:2';
            const silent = document.createElement('webview');
            silent.setAttribute('partition', 'persist:orbit-code-browser');
            silent.setAttribute('src', url);
            silent.style.cssText = 'width:400px;height:300px;display:block';
            pageNode.append(silent);
            document.body.append(pageNode);
            return;
          }
          const guest = document.createElement('webview');
          guest.setAttribute('partition', 'persist:orbit-code-browser');
          guest.style.cssText = 'width:800px;height:500px;display:block';
          guest.addEventListener('dom-ready', () => window.outpost.registerBrowserGuest({ webContentsId: guest.getWebContentsId(), scope, requestId }), { once: true });
          guest.src = url;
          document.querySelector('#pane').append(guest);
        });
        document.querySelector('#composer').focus();
      </script>`,
    );
    await writeFile(
      join(directory, "main.mjs"),
      `import {app,BrowserWindow} from 'electron';import {createElectronBrowser} from ${JSON.stringify(moduleUrl)};app.whenReady().then(()=>{ const main=new BrowserWindow({width:900,height:700,webPreferences:{webviewTag:true,preload:${JSON.stringify(preload)},sandbox:true,contextIsolation:true}});globalThis.hostNavigations=0;main.webContents.on('did-start-navigation',(details)=>{ if(details.isMainFrame && !details.isSameDocument) globalThis.hostNavigations++; });globalThis.browser=createElectronBrowser({enabled:()=>true,mainWindow:()=>main,inlineRegisterTimeoutMs:1500});main.loadFile(${JSON.stringify(join(directory, "host.html"))}); });`,
    );
    let application;
    try {
      application = await electron.launch({
        executablePath: electronPath,
        args: [join(directory, "main.mjs"), `--user-data-dir=${directory}/profile`],
      });
      const page = await application.firstWindow();
      await page.waitForFunction(() => document.activeElement?.id === "composer");
      const recovered = await application.evaluate(
        (_electron, url) => globalThis.browser.service.execute("open", { url, scope: "silent-pane" }),
        url,
      );
      assert.equal(recovered.error, undefined, recovered.error);
      assert.equal(recovered.source, "outpost-inline", "an attached page that never registered is recovered, not failed");
      assert.equal(recovered.title, "Inline fixture");
      await application.evaluate((_electron, tabId) => globalThis.browser.service.execute("close", { tabId }), recovered.tabId);
      const empty = await application.evaluate(
        (_electron, url) => globalThis.browser.service.execute("open", { url, scope: "empty-pane" }).catch((error) => ({ error: error.message })),
        url,
      );
      assert.match(empty.error, /no pane page has this URL/);
      assert.match(empty.error, /Registrations seen: none/);
      await page.waitForFunction(() => window.closedInline.length === 1, null, { timeout: 5000 });
      await page.evaluate(() => {
        document.querySelector(".code-pane__page--browser")?.remove();
        window.closedInline = [];
      });
      const opened = await application.evaluate(
        (_electron, url) => globalThis.browser.service.execute("open", { url, scope: "inline-test" }),
        url,
      );
      assert.equal(opened.error, undefined, opened.error);
      assert.equal(opened.source, "outpost-inline");
      assert.equal(opened.title, "Inline fixture");
      assert.equal(
        await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
        1,
        "no separate Outpost Browser window opens",
      );
      const result = await application.evaluate(
        (_electron, { tabId, observationId }) =>
          globalThis.browser.service.execute("batch", {
            tabId,
            observationId,
            actions: [
              { kind: "fill", target: { role: "textbox", name: "Search" }, text: "inline" },
              { kind: "click", target: { role: "button", name: "Go" } },
            ],
          }),
        { tabId: opened.tabId, observationId: opened.observationId },
      );
      assert.equal(result.error, undefined, result.error);
      assert.equal(
        await page.evaluate(() => document.querySelector("webview").executeJavaScript('document.querySelector("output").textContent')),
        "Clicked inline",
      );
      const pointers = await page.evaluate(() => window.pointers);
      assert.equal(pointers.length, 2, "the fill and the click each move the cursor");
      assert.deepEqual(pointers.map((pointer) => pointer.kind), ["click", "click"]);
      assert.ok(pointers.every((pointer) => pointer.durationMs > 0 && pointer.x > 0 && pointer.y > 0));
      assert.equal(await page.evaluate(() => document.activeElement?.id), "composer", "agent input never moves the user's focus");
      // Reloading an inline page must reload only that page. CDP Page.reload on a <webview> reloads the whole Outpost window.
      const hostNavigationsBefore = await application.evaluate(() => globalThis.hostNavigations);
      const reloaded = await application.evaluate(
        (_electron, tabId) => globalThis.browser.service.execute("act", { tabId, kind: "reload" }),
        opened.tabId,
      );
      assert.equal(reloaded.error, undefined, reloaded.error);
      assert.equal(reloaded.title, "Inline fixture", "the page reloaded and can be read");
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.equal(await application.evaluate(() => globalThis.hostNavigations), hostNavigationsBefore, "the Outpost window did not reload");
      // A hidden pane fails fast instead of hanging Page.captureScreenshot; a visible one captures at CSS size.
      await page.evaluate(() => { document.querySelector("#pane").style.visibility = "hidden"; });
      const hiddenStarted = Date.now();
      const hidden = await application.evaluate(
        (_electron, tabId) => globalThis.browser.service.execute("inspect", { tabId, screenshot: true }).catch((error) => ({ error: error.message })),
        opened.tabId,
      );
      assert.match(hidden.error, /not visible in Outpost/);
      assert.doesNotMatch(hidden.error, /tab\.focus\(\)/, "a failed screenshot never tells the agent to pull the user to its chat");
      assert.ok(Date.now() - hiddenStarted < 5000, "a hidden page does not stall the agent");
      await page.evaluate(() => { document.querySelector("#pane").style.visibility = ""; });
      const shown = await application.evaluate(
        (_electron, tabId) => globalThis.browser.service.execute("inspect", { tabId, screenshot: true }),
        opened.tabId,
      );
      assert.equal(shown.error, undefined, shown.error);
      const size = await application.evaluate(({ nativeImage }, dataUrl) => nativeImage.createFromDataURL(dataUrl).getSize(), shown.imageDataUrl);
      assert.deepEqual(size, { width: shown.width, height: shown.height }, "screenshot pixels match the CSS pixels coordinate input uses");
      const refused = await application.evaluate(
        (_electron, url) => globalThis.browser.service.execute("open", { url, scope: "work-chat" }).catch((error) => ({ error: error.message })),
        url,
      );
      assert.match(refused.error, /could not show this page in the chat's browser pane/, "agent tabs never fall back to a new window");
      assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
      const userOpened = await application.evaluate(
        (_electron, url) => globalThis.browser.service.execute("open", { url }, { user: true }),
        url,
      );
      assert.equal(userOpened.source, "outpost", "the user can still open the separate browser window");
      await application.evaluate(
        (_electron, tabId) => globalThis.browser.service.execute("close", { tabId }),
        opened.tabId,
      );
      await page.waitForFunction(() => window.closedInline.length === 1 && !document.querySelector("webview"));
      await application.evaluate(() => globalThis.browser.dispose());
    } finally {
      await application?.evaluate(async () => { await globalThis.browser?.dispose(); }).catch(() => {});
      await application?.close();
      await new Promise((resolve) => server.close(resolve));
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test(
  "indexed reads, diffs, key combinations, logs and turn cleanup work in real Chromium",
  { skip: skipElectron, timeout: 90000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-browser-ax-"));
    const server = createServer((request, response) => {
      if (request.url === "/missing") {
        response.statusCode = 404;
        response.end("missing");
        return;
      }
      response.setHeader("Content-Type", "text/html");
      if (request.url === "/frame") {
        response.setHeader("Content-Type", "text/html");
        response.end("<p>Frame content</p>");
        return;
      }
      // Like busy production pages: constant style mutations and an iframe that keeps navigating.
      response.end(`<!doctype html><title>Indexed fixture</title><div id="spinner"></div><iframe title="Tracker" src="/frame"></iframe><script>let turn=0;setInterval(()=>{document.querySelector('#spinner').style.transform='rotate('+(turn+=7)+'deg)'},16);setInterval(()=>document.querySelector('iframe').contentWindow.location.reload(),150);</script><label>Email<input id="email"></label><label>Notes<textarea id="notes">alpha beta</textarea></label><label>Preferred delivery time: <input type="time" id="delivery"></label><button id="save">Save</button><output id="result"></output><script>console.error('fixture ready'); fetch('/missing'); document.querySelector('#save').onclick=()=>{document.querySelector('#result').textContent='Saved '+document.querySelector('#email').value};</script>`);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const scriptUrl = new URL("../electron/computers/browser-script.mjs", import.meta.url).href;
    const moduleUrl = new URL("../electron/computers/electron-browser.mjs", import.meta.url).href;
    await writeFile(
      join(directory, "main.mjs"),
      `import {app} from 'electron';import {createBrowserScriptRunner} from ${JSON.stringify(scriptUrl)};import {createElectronBrowser} from ${JSON.stringify(moduleUrl)};app.whenReady().then(()=>{globalThis.browser=createElectronBrowser({enabled:()=>true,mainWindow:()=>null,agentWindowFallback:true});globalThis.runner=createBrowserScriptRunner(globalThis.browser.service,{timeoutMs:8000});});`,
    );
    let application;
    try {
      application = await electron.launch({
        executablePath: electronPath,
        args: [join(directory, "main.mjs"), `--user-data-dir=${directory}/profile`],
      });
      const run = (code, turn = "run-1") =>
        application.evaluate(async (_electron, { code, turn }) => globalThis.runner.execute(code, { turn }), { code, turn });
      const opened = await run(`
        globalThis.tab = await browser.open(${JSON.stringify(origin)});
        globalThis.research = await browser.open(${JSON.stringify(origin + "/?research")});
        await tab.getByLabel('Preferred delivery time').fill('19:30');
        await tab.ax.write();
      `);
      assert.equal(opened.error, undefined, opened.text);
      assert.match(opened.text, /^Tab outpost-[\w-]+: Indexed fixture\nURL: http/);
      const index = (label) => Number(opened.text.match(new RegExp(`\\[e(\\d+)\\] (?:textbox|button) "${label}`))[1]);
      const [email, notes, save] = [index("Email"), index("Notes"), index("Save")];

      const acted = await run(`
        await tab.ax.setValue(${email}, 'first@example.test');
        await tab.ax.pressKey(${email}, 'super+a');
        await tab.ax.typeText(null, 'orbit@example.test');
        await tab.ax.selectText(${notes}, 'beta');
        await tab.ax.typeText(null, 'gamma');
        await tab.ax.click(${save});
        await tab.ax.write();
      `);
      assert.equal(acted.error, undefined, acted.text);
      assert.match(acted.text, /Changes since the last observation:/);
      assert.match(acted.text, /Saved orbit@example\.test/);
      assert.doesNotMatch(acted.text, /\[e\d+\] button "Save"/, "unchanged elements are left out of the diff");
      const values = await application.evaluate(async ({ BrowserWindow }) => {
        const view = BrowserWindow.getAllWindows().flatMap((window) => window.contentView.children).find((child) => child.webContents?.getURL().endsWith("/"));
        return view.webContents.executeJavaScript("[document.querySelector('#email').value, document.querySelector('#notes').value, document.querySelector('#delivery').value]");
      });
      assert.deepEqual(values, ["orbit@example.test", "alpha gamma", "19:30"], "a time input is found by its label and filled");

      const unchanged = await run("await tab.ax.write();");
      // The fixture's iframe reloads constantly, so its unindexed lines may flicker; the page's own elements must not.
      assert.doesNotMatch(unchanged.text, /\[e\d+\]/);

      const logs = await run("text(await tab.logs({ levels: ['error', 'network'] }));");
      const entries = JSON.parse(logs.text).entries.map((entry) => `${entry.level} ${entry.text}`);
      assert.ok(entries.includes("error fixture ready"), entries.join("\n"));
      assert.ok(entries.some((entry) => /^network 404 .*\/missing$/.test(entry)), entries.join("\n"));

      await application.evaluate(async () => globalThis.browser.service.endTurn("run-1"));
      const kept = await application.evaluate(async () => globalThis.browser.service.list().tabs.map((item) => item.url));
      assert.deepEqual(kept, [`${origin}/`], "cleanup protects the edited form and removes research");
      const resumed = await run(`
        const page = await browser.open(${JSON.stringify(origin)});
        text([page.id === tab.id, await page.getByLabel("Email").inputValue(), (await browser.tabs()).tabs.length]);
      `, "run-2");
      assert.equal(resumed.error, undefined, resumed.text);
      assert.deepEqual(JSON.parse(resumed.text), [true, "orbit@example.test", 1], "resuming preserves the form");
      const discarded = await run(`const fresh = await browser.open(${JSON.stringify(origin + "/?fresh")}); await fresh.close();`, "run-2");
      assert.equal(discarded.error, undefined, discarded.text);
      const remaining = await application.evaluate(async () => globalThis.browser.service.list().tabs.map((item) => item.url));
      assert.deepEqual(remaining, [`${origin}/`], "the agent closes a tab when asked");
    } finally {
      await application
        ?.evaluate(async () => {
          globalThis.runner?.dispose();
          await globalThis.browser?.dispose();
        })
        .catch(() => {});
      await application?.close();
      await new Promise((resolve) => server.close(resolve));
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test(
  "two runs fill forms in their own inline tabs at the same time without mixing input",
  { skip: skipElectron, timeout: 90000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-browser-parallel-"));
    const server = createServer((_request, response) => {
      response.setHeader("Content-Type", "text/html");
      response.end(`<!doctype html><title>Parallel fixture</title><label>Name<input></label><label>Notes<textarea></textarea></label><button onclick="document.querySelector('output').textContent='Saved '+document.querySelector('input').value">Save</button><output></output>`);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}/`;
    const moduleUrl = new URL("../electron/computers/electron-browser.mjs", import.meta.url).href;
    const preload = new URL("../electron/preload.cjs", import.meta.url).pathname;
    await writeFile(
      join(directory, "host.html"),
      `<!doctype html><textarea id="composer"></textarea><div id="pane" style="display:flex"></div><script>
        window.outpost.onBrowserOpenInline(async ({ requestId, scope, url }) => {
          await window.outpost.answerBrowserInline({ requestId, accepted: true });
          const guest = document.createElement('webview');
          guest.setAttribute('partition', 'persist:orbit-code-browser');
          guest.dataset.scope = scope;
          guest.style.cssText = 'width:440px;height:400px;display:block';
          guest.addEventListener('dom-ready', () => window.outpost.registerBrowserGuest({ webContentsId: guest.getWebContentsId(), scope, requestId }), { once: true });
          guest.src = url;
          document.querySelector('#pane').append(guest);
        });
        document.querySelector('#composer').focus();
      </script>`,
    );
    await writeFile(
      join(directory, "main.mjs"),
      `import {app,BrowserWindow} from 'electron';import {createElectronBrowser} from ${JSON.stringify(moduleUrl)};app.whenReady().then(()=>{ const main=new BrowserWindow({width:960,height:600,webPreferences:{webviewTag:true,preload:${JSON.stringify(preload)},sandbox:true,contextIsolation:true}});globalThis.browser=createElectronBrowser({enabled:()=>true,mainWindow:()=>main,inlineRegisterTimeoutMs:5000});main.loadFile(${JSON.stringify(join(directory, "host.html"))}); });`,
    );
    let application;
    try {
      application = await electron.launch({
        executablePath: electronPath,
        args: [join(directory, "main.mjs"), `--user-data-dir=${directory}/profile`],
      });
      const page = await application.firstWindow();
      await page.waitForFunction(() => document.activeElement?.id === "composer");
      const results = await application.evaluate(async (_electron, url) => {
        const service = globalThis.browser.service;
        // Each run works like an agent script: open its tab, then fill, type key by key, and save, round after round.
        const run = async (scope, letter) => {
          const errors = [];
          const opened = await service.execute("open", { url, scope });
          const tabId = opened.tabId;
          let observationId = opened.observationId;
          const step = async (input) => {
            try {
              const result = await service.execute(input.actions ? "batch" : "act", { tabId, observationId, ...input });
              if (result.error) errors.push(result.error);
              if (result.observationId) observationId = result.observationId;
            } catch (error) {
              errors.push(error.message);
              observationId = (await service.execute("inspect", { tabId }).catch(() => ({}))).observationId || observationId;
            }
          };
          for (let round = 1; round <= 6; round++) {
            await step({ actions: [{ kind: "fill", target: { role: "textbox", name: "Name" }, text: `${scope}-${round}` }] });
            await step({ kind: "type", target: { role: "textbox", name: "Notes" }, text: `${letter}` });
            for (let key = 0; key < 4; key++) await step({ kind: "press", key: letter });
            await step({ kind: "click", target: { role: "button", name: "Save" } });
          }
          return { tabId, errors };
        };
        return Promise.all([run("chat-a", "a"), run("chat-b", "b")]);
      }, url);
      const read = (scope) => page.evaluate((scope) => document.querySelector(`webview[data-scope="${scope}"]`).executeJavaScript(
        `({ name: document.querySelector("input").value, notes: document.querySelector("textarea").value, saved: document.querySelector("output").textContent })`,
      ), scope);
      const [a, b] = [await read("chat-a"), await read("chat-b")];
      assert.deepEqual(results.map((result) => result.errors), [[], []], "neither run is refused or interrupted by the other");
      assert.deepEqual(a, { name: "chat-a-6", notes: "a".repeat(30), saved: "Saved chat-a-6" }, "chat A's tab holds only chat A's input");
      assert.deepEqual(b, { name: "chat-b-6", notes: "b".repeat(30), saved: "Saved chat-b-6" }, "chat B's tab holds only chat B's input");
      assert.equal(await page.evaluate(() => document.activeElement?.id), "composer", "the user's focus returns to the composer");
    } finally {
      await application?.evaluate(async () => { await globalThis.browser?.dispose(); }).catch(() => {});
      await application?.close();
      await new Promise((resolve) => server.close(resolve));
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test(
  "two runs screenshot different tabs of one pane at the same time",
  { skip: skipElectron, timeout: 90000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-browser-shots-"));
    const server = createServer((request, response) => {
      response.setHeader("Content-Type", "text/html");
      response.end(`<!doctype html><title>Shot ${request.url}</title><body style="margin:0;height:100vh;background:#eee"><h1>${request.url}</h1></body>`);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const moduleUrl = new URL("../electron/computers/electron-browser.mjs", import.meta.url).href;
    const preload = new URL("../electron/preload.cjs", import.meta.url).pathname;
    // Like a Code pane: tabs stack in one place and only the front one is visible.
    await writeFile(
      join(directory, "host.html"),
      `<!doctype html><textarea id="composer"></textarea><div id="pane" style="display:grid"></div><script>
        const show = (webContentsId) => { for (const node of document.querySelectorAll('#pane > div')) { const front = Number(node.dataset.id) === webContentsId; node.style.opacity = front ? '1' : '0'; front ? node.removeAttribute('inert') : node.setAttribute('inert', ''); } };
        window.outpost.onBrowserCloseInline(({ webContentsId }) => {
          document.querySelector('#pane > div[data-id="' + webContentsId + '"]')?.remove();
        });
        window.outpost.onBrowserGroupInline(({ webContentsIds, group }) => {
          window.lastGroup = group.id;
          for (const node of document.querySelectorAll('#pane > div')) {
            if (webContentsIds.includes(Number(node.dataset.id))) node.dataset.group = group.name;
          }
        });
        window.outpost.onBrowserOpenInline(async ({ requestId, scope, url, group }) => {
          await window.outpost.answerBrowserInline({ requestId, accepted: true });
          const page = document.createElement('div');
          page.dataset.group = group.name;
          page.style.cssText = 'grid-area:1/1';
          const guest = document.createElement('webview');
          guest.setAttribute('partition', 'persist:orbit-code-browser');
          guest.style.cssText = 'width:500px;height:360px;display:block';
          guest.addEventListener('dom-ready', () => { page.dataset.id = guest.getWebContentsId(); show(guest.getWebContentsId()); window.outpost.registerBrowserGuest({ webContentsId: guest.getWebContentsId(), scope, requestId }); }, { once: true });
          guest.src = url;
          page.append(guest);
          document.querySelector('#pane').append(page);
        });
        document.querySelector('#composer').focus();
      </script>`,
    );
    await writeFile(
      join(directory, "main.mjs"),
      `import {app,BrowserWindow} from 'electron';import {createElectronBrowser} from ${JSON.stringify(moduleUrl)};app.whenReady().then(()=>{ const main=new BrowserWindow({width:700,height:600,webPreferences:{webviewTag:true,preload:${JSON.stringify(preload)},sandbox:true,contextIsolation:true}});globalThis.browser=createElectronBrowser({enabled:()=>true,mainWindow:()=>main,inlineRegisterTimeoutMs:5000});main.loadFile(${JSON.stringify(join(directory, "host.html"))}); });`,
    );
    let application;
    try {
      application = await electron.launch({
        executablePath: electronPath,
        args: [join(directory, "main.mjs"), `--user-data-dir=${directory}/profile`],
      });
      const page = await application.firstWindow();
      await page.waitForFunction(() => document.activeElement?.id === "composer");
      const results = await application.evaluate(async (_electron, base) => {
        const service = globalThis.browser.service;
        const open = url => service.execute("open", { url, scope: "chat", turn: "one", group: "Sources" }, { sandbox: "chat" });
        const two = await open(`${base}/tab-2`);
        const four = await open(`${base}/tab-4`);
        const shoot = async (tabId) => {
          const outcomes = [];
          for (let round = 0; round < 5; round++) {
            try {
              const shot = await service.execute("inspect", { tabId, screenshot: true });
              outcomes.push(shot.imageDataUrl ? `ok ${shot.title}` : `no image ${shot.error || ""}`);
            } catch (error) {
              outcomes.push(`error ${error.message}`);
            }
          }
          return outcomes;
        };
        return Promise.all([shoot(two.tabId), shoot(four.tabId)]);
      }, base);
      assert.equal(await page.locator('[data-group="Sources"]').count(), 2);
      await application.evaluate(async () => {
        const service = globalThis.browser.service;
        await service.execute("group", { tabIds: service.list().tabs.map(tab => tab.id), group: "Pricing", turn: "one" }, { sandbox: "chat" });
      });
      await page.waitForFunction(() => document.querySelectorAll('[data-group="Pricing"]').length === 2);
      await page.evaluate(() => window.outpost.editBrowserGroup({ id: window.lastGroup, name: "Plans" }));
      const names = await application.evaluate(async () => {
        const state = await globalThis.browser.service.execute("tabs", {}, { sandbox: "chat" });
        return state.tabs.map(tab => tab.group);
      });
      assert.deepEqual(names, ["Plans", "Plans"]);
      assert.deepEqual(results, [Array(5).fill("ok Shot /tab-2"), Array(5).fill("ok Shot /tab-4")], "every screenshot captures its own tab");
      const held = await page.locator('#pane > div').first().getAttribute('data-id');
      const survivors = await application.evaluate(async (_electron, guestId) => {
        const browser = globalThis.browser;
        if (!browser.takeOverGuest(guestId, "one")) throw new Error("Take over failed");
        await browser.service.endTurn("one");
        return browser.service.list().tabs.map(t => t.url);
      }, Number(held));
      assert.deepEqual(survivors, [base + "/tab-2"], "only the held page taken over by the user remains");
      await page.waitForFunction(() => document.querySelectorAll('#pane webview').length === 1);
      assert.equal(await page.locator('#pane > div').getAttribute('data-id'), held);
    } finally {
      await application?.evaluate(async () => { await globalThis.browser?.dispose(); }).catch(() => {});
      await application?.close();
      await new Promise((resolve) => server.close(resolve));
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test(
  "a run's tab keeps working behind another run's tab and with the pane closed",
  { skip: skipElectron, timeout: 120000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-browser-painting-"));
    const server = createServer((request, response) => {
      response.setHeader("Content-Type", "text/html");
      response.end(`<!doctype html><title>Page ${request.url}</title><body style="margin:0;height:100vh;background:#f4f4f4"><label>Name<input></label><button onclick="document.querySelector('output').textContent='Saved '+document.querySelector('input').value">Save</button><output></output></body>`);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const moduleUrl = new URL("../electron/computers/electron-browser.mjs", import.meta.url).href;
    const preload = new URL("../electron/preload.cjs", import.meta.url).pathname;
    // The pane's real page and session-host rules, so the test proves the shipped CSS.
    const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
    const paneRules = styles.split("\n").filter((line) => /^\.(code-pane__page|code-sessions|outpost-shell\.has-inspector \.code-sessions\.is-showing)\b[^{]*\{.*\}$/.test(line) && !/canvas|--browser \{/.test(line)).join("\n");
    assert.match(paneRules, /\.code-pane__page\.is-inactive\.is-agent-painting \{ visibility: visible; opacity: 0; \}/);
    assert.match(paneRules, /\.code-sessions:not\(\.is-showing\) \.code-pane__page\.is-agent-painting \{ position: fixed;/);
    await writeFile(
      join(directory, "host.html"),
      `<!doctype html><style>
        :root { --shell-titlebar-height: 40px; --shell-frame-inset: 8px; --shell-card-radius: 10px; --inspector-width: 520px; --panel-open-dur: 0ms; --panel-close-dur: 0ms; --panel-ease: linear; }
        body { margin: 0; height: 100vh; }
        .outpost-shell { position: relative; height: 100vh; }
        ${paneRules}
        webview { width: 100%; height: 100%; display: block; }
      </style>
      <div class="outpost-shell has-inspector"><textarea id="composer"></textarea>
        <div class="code-sessions is-showing" id="host"><div class="code-sessions__stage" id="stage"></div></div>
      </div><script>
        window.runs = {}; window.front = 0; window.frontChanges = 0;
        document.addEventListener("focusin", event => { if (event.target.tagName === "WEBVIEW" && event.target.getWebContentsId() !== window.front) window.frontChanges++; });
        const pages = () => [...document.querySelectorAll('.code-pane__page')];
        const render = window.render = () => { for (const page of pages()) {
          const id = Number(page.dataset.id), active = id === window.front && document.querySelector('#host').classList.contains('is-showing');
          page.className = 'code-pane__page' + (active ? ' is-active' : ' is-inactive') + (!active && window.runs[id] ? ' is-agent-painting' : '');
          active ? page.removeAttribute('inert') : page.setAttribute('inert', '');
        } };
        window.outpost.onBrowserAgentGuests((guests) => { window.runs = guests || {}; render(); });
        window.outpost.onBrowserOpenInline(async ({ requestId, scope, url }) => {
          await window.outpost.answerBrowserInline({ requestId, accepted: true });
          const page = document.createElement('div');
          page.className = 'code-pane__page is-inactive';
          const guest = document.createElement('webview');
          guest.setAttribute('partition', 'persist:orbit-code-browser');
          guest.addEventListener('dom-ready', () => {
            page.dataset.id = guest.getWebContentsId();
            if (!window.front) window.front = guest.getWebContentsId();
            render();
            window.outpost.registerBrowserGuest({ webContentsId: guest.getWebContentsId(), scope, requestId });
          }, { once: true });
          guest.src = url;
          page.append(guest);
          document.querySelector('#stage').append(page);
          render();
        });
        document.querySelector('#composer').focus();
      </script>`,
    );
    await writeFile(
      join(directory, "main.mjs"),
      `import {app,BrowserWindow} from 'electron';import {createElectronBrowser} from ${JSON.stringify(moduleUrl)};app.whenReady().then(()=>{ const main=new BrowserWindow({width:900,height:640,webPreferences:{webviewTag:true,preload:${JSON.stringify(preload)},sandbox:true,contextIsolation:true}});globalThis.browser=createElectronBrowser({enabled:()=>true,mainWindow:()=>main,inlineRegisterTimeoutMs:5000});main.loadFile(${JSON.stringify(join(directory, "host.html"))}); });`,
    );
    let application;
    try {
      application = await electron.launch({
        executablePath: electronPath,
        args: [join(directory, "main.mjs"), `--user-data-dir=${directory}/profile`],
      });
      const page = await application.firstWindow();
      await page.waitForFunction(() => document.activeElement?.id === "composer");
      const work = (label) => application.evaluate(async (_electron, { base, label }) => {
        const service = globalThis.browser.service;
        globalThis.tabsOpened ||= {
          two: await service.execute("open", { url: `${base}/tab-2`, scope: "chat", turn: "run-a" }),
          four: await service.execute("open", { url: `${base}/tab-4`, scope: "chat", turn: "run-b" }),
        };
        const { two, four } = globalThis.tabsOpened;
        const run = async (opened, turn, name) => {
          const outcomes = [];
          for (let round = 1; round <= 4; round++) {
            try {
              const shot = await service.execute("inspect", { tabId: opened.tabId, screenshot: true, turn });
              outcomes.push(shot.imageDataUrl ? "shot" : `no image ${shot.error || ""}`);
              const done = await service.execute("batch", { tabId: opened.tabId, observationId: shot.observationId, turn, actions: [
                { kind: "fill", target: { role: "textbox", name: "Name" }, text: `${name}-${label}-${round}` },
                { kind: "click", target: { role: "button", name: "Save" } },
              ] });
              outcomes.push(done.error ? `act error ${done.error}` : "acted");
            } catch (error) {
              outcomes.push(`error ${error.message}`);
            }
          }
          return outcomes;
        };
        return Promise.all([run(two, "run-a", "a"), run(four, "run-b", "b")]);
      }, { base, label });
      const saved = () => page.evaluate(() => Promise.all([...document.querySelectorAll("webview")].map((view) => view.executeJavaScript('document.querySelector("output").textContent'))));
      // Recolors run B's tab, screenshots it, and names the color the screenshot shows, so a stale frame fails.
      const freshShot = (color) => application.evaluate(async ({ nativeImage, webContents }, color) => {
        const service = globalThis.browser.service;
        const { four } = globalThis.tabsOpened;
        const palette = { red: [230, 20, 20], green: [20, 200, 40], blue: [20, 40, 230], yellow: [240, 220, 20] };
        const guest = webContents.getAllWebContents().find((contents) => contents.getURL().endsWith("/tab-4"));
        await guest.executeJavaScript(`document.body.style.background = "rgb(${palette[color].join(",")})"`);
        await new Promise((resolve) => setTimeout(resolve, 250));
        const shot = await service.execute("inspect", { tabId: four.tabId, screenshot: true, turn: "run-b" });
        if (!shot.imageDataUrl) return `no image ${shot.error || ""}`;
        const image = nativeImage.createFromDataURL(shot.imageDataUrl);
        const { width, height } = image.getSize();
        const at = ((Math.floor(height * 0.85) * width) + Math.floor(width / 2)) * 4;
        const [b, g, r] = image.toBitmap().slice(at, at + 3);
        return Object.entries(palette).sort(([, one], [, two]) => Math.hypot(one[0] - r, one[1] - g, one[2] - b) - Math.hypot(two[0] - r, two[1] - g, two[2] - b))[0][0];
      }, color);
      const expected = Array(4).fill(["shot", "acted"]).flat();

      const showing = await work("open");
      assert.deepEqual(showing, [expected, expected], "both runs screenshot and act with the pane open");
      assert.deepEqual(await saved(), ["Saved a-open-4", "Saved b-open-4"], "each run's input reached its own tab");
      const state = await page.evaluate(() => ({ front: window.front, frontChanges: window.frontChanges, painting: document.querySelectorAll(".is-agent-painting").length, runs: window.runs, classes: [...document.querySelectorAll(".code-pane__page")].map((node) => node.dataset.id + ":" + node.className) }));
      assert.equal(state.frontChanges, 0, "the second run never pulled its tab over the first run's");
      assert.equal(state.painting, 1, "the run behind the front tab keeps painting");
      assert.equal(await freshShot("red"), "red", "a screenshot of the tab behind shows the page as it is now, right after the run acted");
      assert.equal(await freshShot("blue"), "blue");

      // The user switches to a third tab and starts editing. Neither run
      // may select its own page or redirect the user's next keystroke.
      await page.evaluate(async (base) => {
        const page = document.createElement("div");
        page.className = "code-pane__page";
        const guest = document.createElement("webview");
        guest.id = "personal";
        guest.setAttribute("partition", "persist:orbit-code-browser");
        const ready = new Promise(resolve => guest.addEventListener("dom-ready", resolve, { once: true }));
        guest.src = base + "/personal";
        page.append(guest);
        document.querySelector("#stage").append(page);
        await ready;
        window.front = guest.getWebContentsId();
        page.dataset.id = window.front;
        window.render();
        guest.focus();
        await guest.executeJavaScript('document.querySelector("input").focus()');
      }, base);
      const personalValue = () => page.evaluate(() => document.querySelector("#personal").executeJavaScript('document.querySelector("input").value'));
      await page.keyboard.type("before");
      assert.equal(await personalValue(), "before");
      // The person presses a letter just as each agent input is sent, the moment a run may hold the
      // window's focus. macOS gives a key to the focused page. Playwright's keys go through DevTools,
      // which skips before-input-event, so these are sent to that page the way a real press arrives.
      await application.evaluate(({ BrowserWindow, webContents }) => {
        const host = BrowserWindow.getAllWindows()[0].webContents;
        const sentence = "keep typing in this tab while both runs work ";
        globalThis.pressed = "";
        globalThis.stopPressing = [];
        for (const agent of webContents.getAllWebContents().filter((contents) => /\/tab-[24]$/.test(contents.getURL()))) {
          const sendCommand = agent.debugger.sendCommand;
          globalThis.stopPressing.push(() => { agent.debugger.sendCommand = sendCommand; });
          agent.debugger.sendCommand = async function (method, params) {
            if (method === "Input.insertText" || (method === "Input.dispatchMouseEvent" && /Pressed|Released/.test(params.type))) {
              const id = await host.executeJavaScript('document.activeElement.tagName === "WEBVIEW" ? document.activeElement.getWebContentsId() : 0');
              const letter = sentence[globalThis.pressed.length % sentence.length];
              globalThis.pressed += letter;
              for (const type of ["keyDown", "char", "keyUp"]) (id ? webContents.fromId(id) : host).sendInputEvent({ type, keyCode: letter === " " && type !== "char" ? "Space" : letter });
            }
            return sendCommand.call(this, method, params);
          };
        }
      });
      const edits = await work("editing");
      const sentence = await application.evaluate(() => {
        for (const stop of globalThis.stopPressing) stop();
        return globalThis.pressed;
      });
      assert.ok(sentence.length >= 16, "a letter was pressed during every click");
      assert.deepEqual(edits, [expected, expected]);
      assert.equal(await page.evaluate(() => document.activeElement.id), "personal");
      await page.keyboard.type("after");
      assert.equal(await personalValue(), "before" + sentence + "after", "the user's next keys still reach their own field");
      assert.deepEqual((await saved()).slice(0, 2), ["Saved a-editing-4", "Saved b-editing-4"]);
      await page.evaluate(() => {
        document.querySelector("#personal").parentElement.remove();
        document.querySelector("#composer").focus();
      });

      await page.evaluate(() => { document.querySelector("#host").classList.remove("is-showing"); window.render(); });
      assert.deepEqual(await page.evaluate(() => [document.querySelectorAll(".is-active").length, document.querySelectorAll(".is-agent-painting").length]), [0, 2], "with the pane closed both run tabs paint from outside its clip");
      const closed = await work("closed");
      assert.deepEqual(closed, [expected, expected], "both runs keep working with the pane closed");
      assert.deepEqual(await saved(), ["Saved a-closed-4", "Saved b-closed-4"]);
      assert.equal(await freshShot("red"), "red", "a screenshot with the pane closed shows the page as it is now");
      assert.equal(await freshShot("blue"), "blue");
      // You switch to another app or minimize Outpost: runs keep working.
      for (const [state, hide, show] of [["minimized", "minimize", "restore"], ["hidden", "hide", "show"]]) {
        await application.evaluate(async ({ BrowserWindow }, method) => { BrowserWindow.getAllWindows()[0][method](); await new Promise((resolve) => setTimeout(resolve, 1500)); }, hide);
        assert.deepEqual(await work(state), [expected, expected], `both runs keep working with Outpost ${state}`);
        assert.equal(await freshShot("green"), "green", `screenshots stay current with Outpost ${state}`);
        assert.equal(await freshShot("yellow"), "yellow");
        await application.evaluate(async ({ BrowserWindow }, method) => { BrowserWindow.getAllWindows()[0][method](); await new Promise((resolve) => setTimeout(resolve, 800)); }, show);
        assert.deepEqual(await saved(), [`Saved a-${state}-4`, `Saved b-${state}-4`]);
      }
      assert.equal(await page.evaluate(() => document.activeElement?.id), "composer", "the user's focus stays in the composer");
    } finally {
      await application?.evaluate(async () => { await globalThis.browser?.dispose(); }).catch(() => {});
      await application?.close();
      await new Promise((resolve) => server.close(resolve));
      await rm(directory, { recursive: true, force: true });
    }
  },
);
