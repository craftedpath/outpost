import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

// A real Outpost preload, browser pane and Electron guest: permission prompts,
// shortcuts a focused page hands back, the page menu, failed loads, downloads,
// HTTP sign-in, zoom and Cmd+W only show their wiring end to end.
test("the inline browser asks before permissions, hands back shortcuts, and handles menus, errors, downloads and sign-in", { skip: skipElectron, timeout: 120000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-browser-pane-"));
  let application;
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {CodeBrowserPanel} from './src/CodeBrowserPanel.jsx';
      window.events = { urls: [], tabs: [], closed: 0, pages: [] };
      function Host() {
        const [url, setUrl] = React.useState(location.origin + '/guest');
        window.setHostUrl = setUrl;
        return <CodeBrowserPanel url={url}
          onUrlChange={(next) => { window.events.urls.push(next); if (next.startsWith(location.origin)) setUrl(next); }}
          onOpenTab={(next) => window.events.tabs.push(next)}
          onClose={() => { window.events.closed += 1; }}
          onPageState={(page) => window.events.pages.push(page)}
          searchEngine="duckduckgo" />;
      }
      createRoot(document.getElementById('root')).render(<Host />);`,
      resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" },
    bundle: true, write: false, format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" }, logLevel: "error",
  });
  const stylesheet = (await readFile(new URL("../src/styles.css", import.meta.url), "utf8")).replace(/^@import.*$/gm, "");
  const guestPage = `<!doctype html><title>Guest page</title><style>body{margin:30px;font:16px sans-serif}a{display:block;margin:20px 0}</style>
    <p>hello world, hello again</p><a id="link" href="/guest?next">Next page</a><a id="file" href="/file.txt">Report</a><input id="field" value="teh">`;
  const server = createServer((request, response) => {
    if (request.url === "/bundle.js") return response.end(bundle.outputFiles[0].text);
    if (request.url === "/styles.css") { response.setHeader("Content-Type", "text/css"); return response.end(stylesheet); }
    if (request.url.startsWith("/guest")) { response.setHeader("Content-Type", "text/html"); return response.end(guestPage); }
    if (request.url === "/file.txt") {
      response.setHeader("Content-Type", "text/plain");
      response.setHeader("Content-Disposition", 'attachment; filename="report.txt"');
      return response.end("quarterly numbers");
    }
    if (request.url === "/secret") {
      if (request.headers.authorization === `Basic ${Buffer.from("ada:lovelace").toString("base64")}`) {
        response.setHeader("Content-Type", "text/html");
        return response.end("<!doctype html><title>Staging</title><p id=ok>signed in</p>");
      }
      response.statusCode = 401;
      response.setHeader("WWW-Authenticate", 'Basic realm="Staging"');
      return response.end("no");
    }
    response.setHeader("Content-Type", "text/html");
    response.end(`<!doctype html><link rel="stylesheet" href="/styles.css"><style>.code-browser{width:900px;height:640px}</style><div id="root"></div><script src="/bundle.js"></script>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const downloads = join(directory, "downloads");
  const paneModule = pathToFileURL(new URL("../electron/computers/browser-pane.mjs", import.meta.url).pathname).href;
  const preload = new URL("../electron/preload.cjs", import.meta.url).pathname;
  await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow,session}=require('electron');const fs=require('fs');
    app.whenReady().then(async()=>{
      fs.mkdirSync(${JSON.stringify(downloads)},{recursive:true});
      const {createBrowserPane}=await import(${JSON.stringify(paneModule)});
      const w=new BrowserWindow({width:1100,height:900,webPreferences:{webviewTag:true,preload:${JSON.stringify(preload)},contextIsolation:true,sandbox:true}});
      const pane=createBrowserPane({browserSession:session.fromPartition('persist:orbit-code-browser'),userDataPath:${JSON.stringify(directory)},downloadsPath:()=>${JSON.stringify(downloads)},mainWindow:()=>w,isAgentGuest:()=>Boolean(globalThis.agentDriving)});
      globalThis.pane=pane;
      w.webContents.on('did-attach-webview',(_e,guest)=>pane.attachGuest(guest));
      app.on('login',(...args)=>pane.login(...args));
      w.loadURL(${JSON.stringify(origin)});
    });`);
  try {
    application = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await application.firstWindow();
    const guest = (code) => application.evaluate(async ({ webContents }, script) => {
      const contents = webContents.getAllWebContents().find((item) => item.getType() === "webview");
      if (!contents) throw new Error("Guest is not ready");
      return contents.executeJavaScript(script, true);
    }, code);
    const guestInput = (event) => application.evaluate(({ webContents }, input) => {
      const contents = webContents.getAllWebContents().find((item) => item.getType() === "webview");
      contents.focus();
      contents.sendInputEvent(input);
    }, event);
    // Hidden test windows throttle animation frames, so page waits poll on a timer.
    const polling = { polling: 100 };
    const ready = () => page.waitForFunction(() => { const g = document.querySelector("webview"); try { return Boolean(g.getURL()) && !g.isLoading() && g.getWebContentsId(); } catch { return false; } }, null, polling);
    await ready();

    // The tab strip learns the page title.
    await page.waitForFunction(() => window.events.pages.some((item) => item?.title === "Guest page"), null, polling);

    // Notifications: the site asks, the pane prompts, Allow is remembered, Reset asks again, Block refuses.
    const asked = guest("Notification.requestPermission()");
    const prompt = page.getByRole("alertdialog", { name: `${new URL(origin).host} permission request` });
    await prompt.waitFor();
    assert.match(await prompt.innerText(), /wants to[\s\S]*Show notifications/);
    await page.getByRole("button", { name: "Allow", exact: true }).click();
    assert.equal(await asked, "granted");
    assert.equal(await guest("Notification.permission"), "granted", "permission checks read the saved answer");
    assert.equal(await guest("Notification.requestPermission()"), "granted", "a remembered answer does not ask again");
    await page.locator(".code-browser__field").hover();
    await page.getByRole("button", { name: "View site information" }).click();
    await page.getByRole("button", { name: /Permissions\s*Notifications allowed/ }).click();
    await page.getByRole("button", { name: "Reset Notifications" }).click();
    await page.getByText(`${new URL(origin).host} has not asked for anything.`, { exact: false }).waitFor();
    await page.keyboard.press("Escape");
    const askedAgain = guest("Notification.requestPermission()");
    await prompt.waitFor();
    await page.getByRole("button", { name: "Block", exact: true }).click();
    assert.equal(await askedAgain, "denied");
    assert.equal(await guest("Notification.permission"), "denied");

    // Cmd+F inside the page reaches the pane: find in page opens, counts matches, and Escape closes it.
    await guestInput({ type: "keyDown", keyCode: "f", modifiers: [process.platform === "darwin" ? "meta" : "control"] });
    const find = page.getByRole("searchbox", { name: "Find in page" }).or(page.getByRole("textbox", { name: "Find in page" }));
    await find.waitFor();
    await find.fill("hello");
    await page.waitForFunction(() => document.querySelector(".code-browser__find-count")?.textContent === "1/2", null, polling);
    await find.press("Enter");
    await page.waitForFunction(() => document.querySelector(".code-browser__find-count")?.textContent === "2/2", null, polling);
    await find.press("Escape");
    assert.equal(await page.locator(".code-browser__find").count(), 0);

    // Right-clicking a link offers link actions; Open link in new tab hands the address to the pane.
    const linkBox = JSON.parse(await guest("JSON.stringify(document.getElementById('link').getBoundingClientRect())"));
    const point = { x: Math.round(linkBox.x + 10), y: Math.round(linkBox.y + linkBox.height / 2) };
    await guestInput({ type: "mouseDown", button: "right", clickCount: 1, ...point });
    await guestInput({ type: "mouseUp", button: "right", clickCount: 1, ...point });
    const menu = page.getByRole("menu", { name: "Page menu" });
    await menu.waitFor();
    // The menu opens at the pointer, not offset again by the webview's place in the window.
    const placement = await page.evaluate(() => {
      const view = document.querySelector("webview").getBoundingClientRect();
      const style = getComputedStyle(document.querySelector('[role="menu"][aria-label="Page menu"]'));
      return { viewLeft: view.left, viewTop: view.top, menuLeft: parseFloat(style.left), menuTop: parseFloat(style.top) };
    });
    assert.ok(placement.viewTop > 0, "the webview sits below the toolbar, so a doubled offset would show");
    assert.ok(Math.abs(placement.menuLeft - (placement.viewLeft + point.x)) <= 2, `menu left ${placement.menuLeft} should be at ${placement.viewLeft + point.x}`);
    assert.ok(Math.abs(placement.menuTop - (placement.viewTop + point.y)) <= 2, `menu top ${placement.menuTop} should be at ${placement.viewTop + point.y}`);
    const items = await menu.getByRole("menuitem").allInnerTexts();
    // macOS also selects the word under a right-click, which adds Copy and Search, as in Chrome.
    assert.deepEqual(items.slice(0, 3), ["Open link in new tab", "Open link in default browser", "Copy link address"]);
    assert.equal(items.at(-1), "Inspect");
    await menu.getByRole("menuitem", { name: "Open link in new tab" }).click();
    assert.deepEqual(await page.evaluate(() => window.events.tabs), [`${origin}/guest?next`]);

    // A download saves to the Downloads folder and shows in the toolbar list.
    await guest("document.getElementById('file').click(); true");
    const downloadsMenu = page.getByRole("menu", { name: "Downloads" });
    await downloadsMenu.waitFor();
    await downloadsMenu.getByRole("button", { name: "Show report.txt in Finder" }).waitFor();
    assert.equal(await readFile(join(downloads, "report.txt"), "utf8"), "quarterly numbers");
    await page.keyboard.press("Escape");

    // A download from a page an agent is driving waits over the page until the user allows it.
    await application.evaluate(() => { globalThis.agentDriving = true; });
    await guest("document.getElementById('file').click(); true");
    const downloadPrompt = page.getByRole("alertdialog", { name: "Download request" });
    await downloadPrompt.waitFor();
    assert.match(await downloadPrompt.innerText(), /report\.txt[\s\S]*127\.0\.0\.1[\s\S]*Started by the agent/);
    // A long site and file name wrap or truncate inside the bubble instead of pushing the buttons out.
    const overflow = await page.evaluate(() => {
      const card = document.querySelector(".code-browser__prompt");
      const copy = card.cloneNode(true);
      copy.querySelector(".code-browser__prompt-heading small").textContent = "itchio-mirror.cb031a832f44726753d6267436f3b414.r2.cloudflarestorage.com";
      copy.querySelector(".code-browser__prompt-file").textContent = "Sunnyside_World_ASSET_PACK_V2.1_with_an_extra_long_name_that_needs_more_than_two_lines.zip";
      card.parentElement.append(copy);
      const edge = copy.getBoundingClientRect().right;
      const outside = [...copy.querySelectorAll("strong, small, span, button")].filter((element) => element.getBoundingClientRect().right > edge + 0.5).map((element) => element.textContent);
      copy.remove();
      return outside;
    });
    assert.deepEqual(overflow, []);
    await page.waitForTimeout(500);
    assert.equal(existsSync(join(downloads, "report (1).txt")), false, "nothing is saved before Allow");
    if (!(await downloadsMenu.isVisible())) await page.getByRole("button", { name: /^Downloads/ }).click();
    await downloadsMenu.getByText("Waiting for your OK").waitFor();
    await downloadPrompt.getByRole("button", { name: "Allow" }).click();
    await page.waitForFunction(() => !document.querySelector(".code-browser__prompt"), null, polling);
    if (!(await downloadsMenu.isVisible())) await page.getByRole("button", { name: /^Downloads/ }).click();
    await downloadsMenu.getByRole("button", { name: "Show report (1).txt in Finder" }).waitFor();
    assert.equal(await readFile(join(downloads, "report (1).txt"), "utf8"), "quarterly numbers");

    // Cancel on the Downloads row drops a held download without saving it.
    await guest("document.getElementById('file').click(); true");
    await downloadPrompt.waitFor();
    if (!(await downloadsMenu.isVisible())) await page.getByRole("button", { name: /^Downloads/ }).click();
    await downloadsMenu.getByRole("button", { name: "Allow report.txt" }).waitFor();
    await downloadsMenu.getByRole("button", { name: "Cancel report.txt" }).click();
    await page.waitForFunction(() => !document.querySelector(".code-browser__prompt"), null, polling);
    await downloadsMenu.getByText("Canceled").waitFor();
    assert.equal(existsSync(join(downloads, "report (2).txt")), false);
    assert.deepEqual(readdirSync(join(directory, "held-downloads")), [], "a canceled download leaves nothing behind");
    await application.evaluate(() => { globalThis.agentDriving = false; });
    await page.keyboard.press("Escape");

    // HTTP sign-in asks in the pane and sends what was typed.
    await page.evaluate((next) => window.setHostUrl(next), `${origin}/secret`);
    const signIn = page.getByRole("dialog", { name: "Sign in" });
    await signIn.waitFor();
    assert.match(await signIn.innerText(), /Staging/);
    await signIn.getByLabel("Username").fill("ada");
    await signIn.getByLabel("Password").fill("lovelace");
    await signIn.getByRole("button", { name: "Sign in" }).click();
    await page.waitForFunction(async () => (await document.querySelector("webview").executeJavaScript("document.getElementById('ok')?.textContent || ''")) === "signed in", null, polling);

    // A dev server that is not running gets an explanation and Try again, not a blank page.
    const closed = createServer();
    await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const closedPort = closed.address().port;
    await new Promise((resolve) => closed.close(resolve));
    await page.evaluate((next) => window.setHostUrl(next), `http://127.0.0.1:${closedPort}/`);
    await page.getByText(`Nothing is running at 127.0.0.1:${closedPort}`).waitFor();
    await page.getByText("ERR_CONNECTION_REFUSED").waitFor();
    assert.equal(await page.getByRole("button", { name: "Try again" }).count(), 1);
    await page.evaluate((next) => window.setHostUrl(next), `${origin}/guest`);
    await ready();
    await page.waitForFunction(() => !document.querySelector(".code-browser__error"), null, polling);

    // Menu actions follow the focused page. macOS reports no focused contents while
    // another app is frontmost, so the page stands in as focused during the call.
    const menuActionWithPageFocused = (type) => application.evaluate(async ({ webContents }, action) => {
      const guestContents = webContents.getAllWebContents().find((item) => item.getType() === "webview");
      const focusedContents = webContents.getFocusedWebContents;
      webContents.getFocusedWebContents = () => guestContents;
      try {
        await globalThis.pane.menuAction(action, () => {});
      } finally {
        webContents.getFocusedWebContents = focusedContents;
      }
    }, type);

    // View > Zoom with the page focused zooms only the page, and the chip resets it.
    await menuActionWithPageFocused("zoom-in");
    await page.waitForFunction(() => document.querySelector(".code-browser__zoom")?.textContent === "110%", null, polling);
    const chip = page.getByRole("button", { name: "Zoom 110%, reset to 100%" });
    assert.equal(await page.evaluate(() => document.querySelector("webview").getZoomFactor()), 1.1);
    await chip.click();
    assert.equal(await page.evaluate(() => document.querySelector("webview").getZoomFactor()), 1);

    // File > Close with the page focused closes its tab.
    await menuActionWithPageFocused("close");
    await page.waitForFunction(() => window.events.closed === 1, null, polling);

    // Words in the address bar search instead of failing to load.
    const address = page.getByRole("combobox", { name: "Address" });
    await address.fill("orbit browser shortcuts");
    await address.press("Enter");
    await page.waitForFunction(() => window.events.urls.includes("https://duckduckgo.com/?q=orbit%20browser%20shortcuts"), null, polling);
    assert.equal(existsSync(join(directory, "browser-site-permissions.json")), true);
  } finally {
    await application?.close();
    server.close();
    await rm(directory, { recursive: true, force: true });
  }
});
