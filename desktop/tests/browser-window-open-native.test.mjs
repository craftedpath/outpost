import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

test(
  "a sign-in form posted to a new window reaches the new tab with its token",
  { skip: skipElectron, timeout: 60000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-window-open-"));
    const requests = [];
    const server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        response.setHeader("Content-Type", "text/html");
        if (request.url === "/wp-admin/") {
          requests.push({ method: request.method, body, referer: request.headers.referer || "" });
          response.end(`<h1>${request.method === "POST" && body === "token=one-time-sso" ? "Dashboard" : "Log in"}</h1>`);
          return;
        }
        response.end(
          `<!doctype html><title>Control panel</title><form method="post" action="/wp-admin/" target="_blank"><input type="hidden" name="token" value="one-time-sso"><button>WP Admin</button></form>`,
        );
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const moduleUrl = new URL("../electron/computers/electron-browser.mjs", import.meta.url).href;
    await writeFile(
      join(directory, "main.mjs"),
      `import {app} from 'electron';import {createElectronBrowser} from ${JSON.stringify(moduleUrl)};app.whenReady().then(()=>{globalThis.browser=createElectronBrowser({enabled:()=>true,mainWindow:()=>null,agentWindowFallback:true});});`,
    );
    let application;
    try {
      application = await electron.launch({
        executablePath: electronPath,
        args: [join(directory, "main.mjs"), `--user-data-dir=${directory}/profile`],
      });
      const execute = (operation, input = {}) =>
        application.evaluate(
          async (_electron, { operation, input }) => globalThis.browser.service.execute(operation, input),
          { operation, input },
        );
      const opened = await execute("open", { url: origin });
      const clicked = await execute("act", {
        tabId: opened.tabId,
        observationId: opened.observationId,
        kind: "click",
        target: { role: "button", name: "WP Admin" },
      });
      assert.equal(clicked.error, undefined, clicked.error);

      let tabs = [];
      for (let attempt = 0; attempt < 50 && tabs.length < 2; attempt++) {
        tabs = (await execute("tabs")).tabs;
        if (tabs.length < 2) await delay(100);
      }
      assert.equal(tabs.length, 2, "the posted form opens a second tab");
      const dashboard = await execute("inspect", { tabId: tabs.find((tab) => tab.id !== opened.tabId).id });
      assert.match(dashboard.snapshot, /Dashboard/);
      assert.deepEqual(requests.map(({ method, body }) => ({ method, body })), [{ method: "POST", body: "token=one-time-sso" }]);
      assert.equal(requests[0].referer, `${origin}/`);
    } finally {
      await application?.evaluate(async () => { await globalThis.browser?.dispose(); }).catch(() => {});
      await application?.close();
      server.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test("pane webviews allow popups so page-opened windows reach Outpost", async () => {
  const panel = await readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8");
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.match(panel, /partition: "persist:orbit-code-browser", allowpopups: ""/);
  assert.match(main, /did-attach-webview", \(_event, guest\) => \{\s*guest\.setWindowOpenHandler\(\(\) => \(\{ action: "deny" \}\)\);/);
});

test(
  "sign-in windows opened from an inline pane page open as pane tabs that are signed in",
  { skip: skipElectron, timeout: 60000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-window-open-inline-"));
    const requests = [];
    const server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        response.setHeader("Content-Type", "text/html");
        if (request.url.startsWith("/wp-admin/")) {
          requests.push({ method: request.method, url: request.url, body });
          const signedIn = (request.method === "POST" && body === "token=one-time-sso") || request.url.endsWith("?sso=scripted");
          response.end(`<title>${signedIn ? "Dashboard" : "Log in"}</title><h1>${signedIn ? "Dashboard" : "Log in"}</h1>`);
          return;
        }
        response.end(
          `<!doctype html><title>Control panel</title><form method="post" action="/wp-admin/" target="_blank"><input type="hidden" name="token" value="one-time-sso"><button>WP Admin</button></form><button id="scripted" onclick="setTimeout(() => window.open('/wp-admin/?sso=scripted'), 50)">Scripted WP Admin</button>`,
        );
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const moduleUrl = new URL("../electron/computers/electron-browser.mjs", import.meta.url).href;
    const preload = new URL("../electron/preload.cjs", import.meta.url).pathname;
    await writeFile(
      join(directory, "host.html"),
      `<!doctype html><div id="pane"></div><script>
        window.outpost.onBrowserCloseInline(({ webContentsId }) => [...document.querySelectorAll('webview')].find((node) => node.getWebContentsId() === webContentsId)?.remove());
        window.outpost.onBrowserOpenInline(async ({ requestId, scope, url, openerWebContentsId }) => {
          window.openerId = openerWebContentsId;
          await window.outpost.answerBrowserInline({ requestId, accepted: scope === 'pane' });
          if (scope !== 'pane') return;
          const guest = document.createElement('webview');
          guest.setAttribute('partition', 'persist:orbit-code-browser');
          guest.setAttribute('allowpopups', '');
          guest.style.cssText = 'width:800px;height:400px;display:block';
          guest.addEventListener('dom-ready', () => window.outpost.registerBrowserGuest({ webContentsId: guest.getWebContentsId(), scope, requestId }), { once: true });
          guest.src = url;
          document.querySelector('#pane').append(guest);
        });
      </script>`,
    );
    await writeFile(
      join(directory, "main.mjs"),
      `import {app,BrowserWindow} from 'electron';import {createElectronBrowser} from ${JSON.stringify(moduleUrl)};app.whenReady().then(()=>{ const main=new BrowserWindow({width:900,height:900,webPreferences:{webviewTag:true,preload:${JSON.stringify(preload)},sandbox:true,contextIsolation:true}});main.webContents.on('did-attach-webview',(_event,guest)=>guest.setWindowOpenHandler(()=>({action:'deny'})));globalThis.browser=createElectronBrowser({enabled:()=>true,mainWindow:()=>main});main.loadFile(${JSON.stringify(join(directory, "host.html"))}); });`,
    );
    let application;
    try {
      application = await electron.launch({
        executablePath: electronPath,
        args: [join(directory, "main.mjs"), `--user-data-dir=${directory}/profile`],
      });
      await application.firstWindow();
      const execute = (operation, input = {}) =>
        application.evaluate(
          async (_electron, { operation, input }) => globalThis.browser.service.execute(operation, input),
          { operation, input },
        );
      const waitForTabs = async (count) => {
        let tabs = [];
        for (let attempt = 0; attempt < 80 && tabs.length < count; attempt++) {
          tabs = (await execute("tabs")).tabs;
          if (tabs.length < count) await delay(100);
        }
        return tabs;
      };
      const panel = await execute("open", { url: origin, scope: "pane" });
      assert.equal(panel.source, "outpost-inline");

      let clicked = await execute("act", { tabId: panel.tabId, observationId: panel.observationId, kind: "click", target: { role: "button", name: "WP Admin" } });
      assert.equal(clicked.error, undefined, clicked.error);
      let tabs = await waitForTabs(2);
      assert.equal(tabs.length, 2, "the posted form opens a pane tab");
      const posted = tabs.find((tab) => tab.id !== panel.tabId);
      assert.equal(posted.source, "outpost-inline", "the sign-in window stays in the pane");
      let dashboard = await execute("inspect", { tabId: posted.id });
      for (let attempt = 0; attempt < 30 && !/Dashboard/.test(dashboard.snapshot); attempt++) {
        await delay(100);
        dashboard = await execute("inspect", { tabId: posted.id });
      }
      assert.match(dashboard.snapshot, /heading "Dashboard"/);
      assert.ok(requests.some((request) => request.method === "POST" && request.body === "token=one-time-sso"), "the token was posted to the new tab");

      clicked = await execute("act", { tabId: panel.tabId, observationId: clicked.observationId, kind: "click", target: { role: "button", name: "Scripted WP Admin" } });
      assert.equal(clicked.error, undefined, clicked.error);
      tabs = await waitForTabs(3);
      assert.equal(tabs.length, 3, "a scripted window.open also opens a pane tab");
      const host = await application.firstWindow();
      assert.equal(await host.evaluate(() => window.openerId), await host.evaluate(() => document.querySelector("webview").getWebContentsId()),
        "the renderer can place the new tab beside the page that opened it");
      const scripted = await execute("inspect", { tabId: tabs.find((tab) => ![panel.tabId, posted.id].includes(tab.id)).id });
      assert.match(scripted.snapshot, /heading "Dashboard"/);
      assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1, "no native popup window opens");
    } finally {
      await application?.evaluate(async () => { await globalThis.browser?.dispose(); }).catch(() => {});
      await application?.close();
      server.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test("window.open with window features and sign-in hosts open as real popups", async () => {
  const { opensAsPopup, popupWindowOptions } = await import("../electron/computers/browser-pane-rules.mjs");
  assert.equal(opensAsPopup({ url: "https://example.com/auth", disposition: "new-window" }), true);
  assert.equal(opensAsPopup({ url: "", disposition: "new-window" }), true);
  assert.equal(opensAsPopup({ url: "https://accounts.google.com/o/oauth2/v2/auth", disposition: "foreground-tab" }), true);
  assert.equal(opensAsPopup({ url: "https://login.microsoftonline.com/common/oauth2", disposition: "foreground-tab" }), true);
  assert.equal(opensAsPopup({ url: "https://example.com/wp-admin/", disposition: "foreground-tab" }), false);
  assert.equal(opensAsPopup({ url: "http://accounts.google.com/", disposition: "foreground-tab" }), false);
  const options = popupWindowOptions({ features: "width=500, height=600,popup=1" });
  assert.equal(options.width, 500);
  assert.equal(options.height, 600);
  assert.equal(options.webPreferences.sandbox, true);
  assert.equal(options.webPreferences.nodeIntegration, false);
  assert.equal(options.webPreferences.preload, undefined);
});

test(
  "a sign-in popup keeps window.opener, the session and window.close like Chrome",
  { skip: skipElectron, timeout: 60000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-window-open-popup-"));
    const server = createServer((request, response) => {
      response.setHeader("Content-Type", "text/html");
      if (request.url.startsWith("/popup")) {
        const signedIn = /(^|;\s*)sid=opener/.test(request.headers.cookie || "");
        response.end(
          `<!doctype html><title>Sign in</title><h1>${signedIn ? "Signed in" : "Signed out"}</h1><script>window.opener && window.opener.postMessage({ code: "auth-code-1" }, "*");</script><button onclick="window.close()">Done</button>`,
        );
        return;
      }
      response.end(`<!doctype html><title>App</title><p id="status">Ready</p><button id="go">Sign in with provider</button><script>
        document.cookie = "sid=opener; path=/";
        const status = document.querySelector("#status");
        addEventListener("message", (event) => { if (event.data && event.data.code) status.textContent += " Got " + event.data.code + "."; });
        document.querySelector("#go").onclick = () => {
          const popup = window.open("/popup", "signin", "width=500,height=600");
          if (!popup) { status.textContent = "Popup blocked"; return; }
          status.textContent = "Popup open.";
          const timer = setInterval(() => { if (popup.closed) { clearInterval(timer); status.textContent += " Popup closed."; } }, 100);
        };
      </script>`);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const moduleUrl = new URL("../electron/computers/electron-browser.mjs", import.meta.url).href;
    const preload = new URL("../electron/preload.cjs", import.meta.url).pathname;
    await writeFile(
      join(directory, "host.html"),
      `<!doctype html><div id="pane"></div><script>
        window.outpost.onBrowserOpenInline(async ({ requestId, scope, url }) => {
          await window.outpost.answerBrowserInline({ requestId, accepted: true });
          const guest = document.createElement('webview');
          guest.setAttribute('partition', 'persist:orbit-code-browser');
          guest.setAttribute('allowpopups', '');
          guest.style.cssText = 'width:800px;height:400px;display:block';
          guest.addEventListener('dom-ready', () => window.outpost.registerBrowserGuest({ webContentsId: guest.getWebContentsId(), scope, requestId }), { once: true });
          guest.src = url;
          document.querySelector('#pane').append(guest);
        });
      </script>`,
    );
    await writeFile(
      join(directory, "main.mjs"),
      `import {app,BrowserWindow} from 'electron';import {createElectronBrowser} from ${JSON.stringify(moduleUrl)};app.whenReady().then(()=>{ const main=new BrowserWindow({width:900,height:900,webPreferences:{webviewTag:true,preload:${JSON.stringify(preload)},sandbox:true,contextIsolation:true}});main.webContents.on('did-attach-webview',(_event,guest)=>guest.setWindowOpenHandler(()=>({action:'deny'})));globalThis.browser=createElectronBrowser({enabled:()=>true,mainWindow:()=>main});main.loadFile(${JSON.stringify(join(directory, "host.html"))}); });`,
    );
    let application;
    try {
      application = await electron.launch({
        executablePath: electronPath,
        args: [join(directory, "main.mjs"), `--user-data-dir=${directory}/profile`],
      });
      await application.firstWindow();
      const execute = (operation, input = {}) =>
        application.evaluate(
          async (_electron, { operation, input }) => globalThis.browser.service.execute(operation, input),
          { operation, input },
        );
      const waitFor = async (check) => {
        for (let attempt = 0; attempt < 80; attempt++) {
          const value = await check();
          if (value) return value;
          await delay(100);
        }
        return null;
      };
      const panel = await execute("open", { url: origin, scope: "pane" });
      const clicked = await execute("act", { tabId: panel.tabId, observationId: panel.observationId, kind: "click", target: { role: "button", name: "Sign in with provider" } });
      assert.equal(clicked.error, undefined, clicked.error);

      const tabs = await waitFor(async () => {
        const list = (await execute("tabs")).tabs;
        return list.length === 2 ? list : null;
      });
      assert.ok(tabs, "the popup is listed as a browser tab");
      const popup = tabs.find((tab) => tab.id !== panel.tabId);
      assert.equal(popup.source, "outpost-popup");
      assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 2, "the popup is a real window");

      const signedIn = await waitFor(async () => {
        const page = await execute("inspect", { tabId: popup.id });
        return /heading "Signed in"/.test(page.snapshot) ? page : null;
      });
      assert.ok(signedIn, "the popup shares the opener's session cookies");
      const opener = await waitFor(async () => {
        const page = await execute("inspect", { tabId: panel.tabId });
        return /Got auth-code-1/.test(page.snapshot) ? page : null;
      });
      assert.ok(opener, "the popup reached the page through window.opener");
      assert.doesNotMatch(opener.snapshot, /Popup blocked/);

      const done = await execute("act", { tabId: popup.id, observationId: signedIn.observationId, kind: "click", target: { role: "button", name: "Done" } });
      assert.ok(!done.error || /closed/i.test(done.error), done.error);
      const closed = await waitFor(async () => {
        const page = await execute("inspect", { tabId: panel.tabId });
        return /Popup closed/.test(page.snapshot) ? page : null;
      });
      assert.ok(closed, "window.close() closes the popup and the opener sees it closed");
      assert.ok(await waitFor(async () => (await execute("tabs")).tabs.length === 1), "the closed popup leaves the tab list");
      assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
    } finally {
      await application?.evaluate(async () => { await globalThis.browser?.dispose(); }).catch(() => {});
      await application?.close();
      server.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
