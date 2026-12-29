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

test("mobile view shows the page in a phone-sized viewport with a mobile user agent", { skip: skipElectron, timeout: 60000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-mobile-view-"));
  let application;
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {CodeBrowserPanel} from './src/CodeBrowserPanel.jsx';
      window.outpost = { registerBrowserGuest: async () => "tab", onBrowserMobileGuest: (callback) => { window.__mobileGuest = callback; return () => {}; } };
      createRoot(document.getElementById('root')).render(<CodeBrowserPanel url={location.origin + '/guest'} />);`,
      resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" },
    bundle: true, write: false, format: "iife", jsx: "automatic",
  });
  const stylesheet = (await readFile(new URL("../src/styles.css", import.meta.url), "utf8")).replace(/^@import.*$/gm, "");
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", request.url === "/bundle.js" ? "text/javascript" : request.url === "/styles.css" ? "text/css" : "text/html");
    response.end(request.url === "/bundle.js" ? bundle.outputFiles[0].text : request.url === "/styles.css" ? stylesheet : request.url.startsWith("/guest") ? "<!doctype html><meta name=viewport content='width=device-width'><p>guest</p>" : `<!doctype html><link rel="stylesheet" href="/styles.css"><style>.code-browser{width:900px;height:950px}</style><div id="root"></div><script src="/bundle.js"></script>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron');
    app.whenReady().then(()=>{const w=new BrowserWindow({width:1000,height:1100,webPreferences:{webviewTag:true}});w.loadURL(${JSON.stringify(origin)});});`);
  try {
    application = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await application.firstWindow();
    const guest = (code) => application.evaluate(({ webContents }, script) => {
      const contents = webContents.getAllWebContents().find((item) => item.getType() === "webview");
      if (!contents) throw new Error("Guest is not ready");
      return contents.executeJavaScript(script);
    }, code);
    const ready = () => page.waitForFunction(() => { const g = document.querySelector("webview"); try { return !!g.getURL() && !g.isLoading(); } catch { return false; } });
    const toggle = page.getByRole("button", { name: "Mobile view", exact: true });
    await toggle.waitFor();
    await ready();
    assert.ok(await guest("innerWidth") > 800, "desktop view fills the panel");

    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    await page.waitForFunction(() => Math.round(document.querySelector("webview").getBoundingClientRect().width) <= 390);
    await ready();
    await page.waitForFunction(() => document.querySelector("webview").getUserAgent().includes("iPhone"));
    assert.equal(await guest("innerWidth"), 390, "phone viewport is 390 CSS pixels wide");
    assert.match(await guest("navigator.userAgent"), /iPhone/);

    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-pressed"), "false");
    await page.waitForFunction(() => !document.querySelector("webview").getUserAgent().includes("iPhone"));
    await ready();
    assert.ok(await guest("innerWidth") > 800, "leaving mobile view restores the full width");
    assert.doesNotMatch(await guest("navigator.userAgent"), /iPhone/);

    // The guest lays out at its new size a moment after the frame resizes.
    const guestWidth = async (wanted) => {
      let width = 0;
      for (let attempt = 0; attempt < 50 && !wanted(width); attempt++) {
        width = await guest("innerWidth").catch(() => 0);
        if (!wanted(width)) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return width;
    };
    // An agent's tab.setMobile reaches the pane as a request for this guest and moves the same toggle.
    const ask = (mobile) => page.evaluate((on) => window.__mobileGuest({ webContentsId: document.querySelector("webview").getWebContentsId(), mobile: on }), mobile);
    await page.evaluate(() => window.__mobileGuest({ webContentsId: -1, mobile: true }));
    assert.equal(await toggle.getAttribute("aria-pressed"), "false", "requests for other guests are ignored");
    await ask(true);
    await page.waitForFunction(() => document.querySelector("webview").getUserAgent().includes("iPhone"));
    await ready();
    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    assert.equal(await guestWidth((width) => width === 390), 390);
    await ask(true);
    assert.equal(await toggle.getAttribute("aria-pressed"), "true", "asking again leaves mobile view on");
    await ask(false);
    await page.waitForFunction(() => !document.querySelector("webview").getUserAgent().includes("iPhone"));
    await ready();
    assert.equal(await toggle.getAttribute("aria-pressed"), "false");
    assert.ok(await guestWidth((width) => width > 800) > 800);
  } finally {
    await application?.close();
    server.close();
    await rm(directory, { recursive: true, force: true });
  }
});
