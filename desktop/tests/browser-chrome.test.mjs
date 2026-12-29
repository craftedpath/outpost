import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { createBrowserService } from "../electron/computers/browser-service.mjs";
import { createChromeBridge } from "../electron/computers/chrome-bridge.mjs";

test(
  "Chrome extension shares only selected tabs and performs real browser actions",
  { skip: existsSync(chromium.executablePath()) ? false : "Playwright Chromium is not installed", timeout: 90000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-chrome-test-"));
    const service = createBrowserService();
    const bridge = await createChromeBridge({ service });
    const pairing = JSON.parse(bridge.pairingCode());
    const server = createServer((_request, response) => {
      response.setHeader("Content-Type", "text/html");
      response.end(
        "<title>Shared fixture</title><label>Name<input id=\"name\"></label><button onclick=\"document.querySelector('output').textContent=document.querySelector('input').value\">Save</button><output></output>",
      );
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    let context;
    try {
      const unauthenticated = await fetch(pairing.url + "/poll", { method: "POST", body: '{"tabs":[]}' });
      assert.equal(unauthenticated.status, 401);
      const hostile = await fetch(pairing.url + "/poll", {
        method: "POST",
        headers: { Origin: "https://hostile.test", Authorization: `Bearer ${pairing.token}` },
        body: '{"tabs":[]}',
      });
      assert.equal(hostile.status, 403);
      // Chrome refuses an extension whose side panel page is missing, and a fresh checkout has not built it.
      const extension = join(directory, "extension");
      await cp(new URL("../electron/computers/chrome-extension/", import.meta.url), extension, { recursive: true });
      if (!existsSync(join(extension, "sidepanel", "index.html"))) {
        await mkdir(join(extension, "sidepanel"), { recursive: true });
        await writeFile(join(extension, "sidepanel", "index.html"), "<title>Outpost</title>");
      }
      context = await chromium.launchPersistentContext(join(directory, "profile"), {
        channel: "chromium",
        headless: true,
        args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
      });
      const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
      const extensionId = new URL(worker.url()).host;
      const shared = await context.newPage();
      await shared.goto(origin + "/shared");
      const privatePage = await context.newPage();
      await privatePage.goto(origin + "/private");
      assert.match(extensionId, /^[a-p]{32}$/);
      // The side panel talks to the worker the same way; the worker exposes its handler for tests.
      const send = (message) => worker.evaluate((message) => self.outpostHandle(message), message);
      assert.equal((await send({ type: "pair", code: bridge.pairingCode() })).ok, true);
      const tabs = await worker.evaluate(() => chrome.tabs.query({}));
      const tab = tabs.find((tab) => tab.url.endsWith("/shared"));
      assert.equal((await send({ type: "share", tabId: tab.id })).ok, true);
      for (let i = 0; i < 100 && !service.list().tabs.length; i++) await delay(50);
      assert.equal(service.list().tabs.length, 1);
      assert.equal(service.list().tabs[0].url, origin + "/shared");
      const tabId = service.list().tabs[0].id;
      // Shared Chrome tabs are only for runs whose message asks for Chrome.
      const observed = await service.execute("inspect", { tabId, screenshot: true, userChrome: true });
      assert.match(observed.snapshot, /textbox "Name"/);
      assert.match(observed.imageDataUrl, /^data:image\/jpeg;base64,/);
      const filled = await service.execute("act", {
        tabId,
        userChrome: true,
        observationId: observed.observationId,
        kind: "fill",
        target: { role: "textbox", name: "Name" },
        text: "Shared with Outpost",
      });
      assert.equal(filled.error, undefined, filled.error);
      const clicked = await service.execute("act", {
        tabId,
        userChrome: true,
        observationId: filled.observationId,
        kind: "click",
        target: { role: "button", name: "Save" },
      });
      assert.equal(clicked.error, undefined, clicked.error);
      assert.equal(await shared.locator("output").textContent(), "Shared with Outpost");
      assert.equal(await privatePage.locator("input").inputValue(), "");
      await send({ type: "unshare", tabId: tab.id });
      // An empty inventory must reach Outpost as soon as the last tab is unshared.
      for (let i = 0; i < 100 && service.list().tabs.length; i++) await delay(50);
      assert.equal(service.list().tabs.length, 0);
    } finally {
      await context?.close();
      await bridge.close();
      await new Promise((resolve) => server.close(resolve));
      await rm(directory, { recursive: true, force: true });
    }
  },
);
