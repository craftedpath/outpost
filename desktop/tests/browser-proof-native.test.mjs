import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";
import { proofSource } from "../src/markdownProof.js";

test(
  "browser_capture_proof scrolls to an off-screen card in Electron, crops it sharply, and saves proof media",
  { skip: skipElectron, timeout: 90000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-browser-proof-native-"));
    const mediaDir = join(directory, "media");
    const server = createServer((_request, response) => {
      response.setHeader("Content-Type", "text/html");
      response.end(`<!doctype html>
<html>
<head><title>Switch 2 Store</title><style>
  body { margin: 0; font-family: -apple-system, sans-serif; background: #ffffff; }
  .spacer { height: 2200px; background: #1e40af; color: #fff; padding: 24px; }
  .price-card { width: 320px; padding: 20px; margin: 40px; background: #dc2626; color: #ffffff; border-radius: 8px; }
  .price { font-size: 28px; font-weight: 700; }
  .tall { width: 240px; height: 1400px; background: #16a34a; color: #fff; padding: 16px; }
</style></head>
<body>
  <div class="spacer">Header banner above the fold</div>
  <section id="buybox" class="price-card">
    <h2>Nintendo Switch 2 + Mario Kart World</h2>
    <div class="price">$499.00</div>
    <p>In Stock · Ships from Amazon</p>
  </section>
  <div id="giant" class="tall">Very tall element</div>
</body>
</html>`);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}/dp/switch2`;
    const browserUrl = new URL("../electron/computers/electron-browser.mjs", import.meta.url).href;
    const toolsUrl = new URL("../electron/computers/browser-tools.mjs", import.meta.url).href;
    await writeFile(
      join(directory, "main.mjs"),
      `import { app } from "electron";
import { createElectronBrowser } from ${JSON.stringify(browserUrl)};
import { createBrowserToolRuntime } from ${JSON.stringify(toolsUrl)};
app.whenReady().then(() => {
  globalThis.browser = createElectronBrowser({ enabled: () => true, mainWindow: () => null, agentWindowFallback: true });
  globalThis.tools = createBrowserToolRuntime(globalThis.browser.service, { mediaDirectory: ${JSON.stringify(mediaDir)} });
});`,
    );
    let application;
    try {
      application = await electron.launch({
        executablePath: electronPath,
        args: [join(directory, "main.mjs"), `--user-data-dir=${directory}/profile`],
      });
      const result = await application.evaluate(async (_electron, targetUrl) => {
        const opened = JSON.parse((await globalThis.tools.executeTool("browser_open", { url: targetUrl })).text);
        const byText = await globalThis.tools.executeTool("browser_capture_proof", {
          tabId: opened.tabId,
          text: "$499.00",
          caption: "Store lists the Switch 2 bundle in stock at $499.00.",
        });
        const bySelector = await globalThis.tools.executeTool("browser_capture_proof", {
          tabId: opened.tabId,
          selector: "#giant",
          caption: "Tall element clipped to the viewport.",
        });
        let missingError = "";
        try {
          await globalThis.tools.executeTool("browser_capture_proof", {
            tabId: opened.tabId,
            text: "does not exist anywhere",
            caption: "Missing",
          });
        } catch (error) {
          missingError = error.message;
        }
        return {
          byText: { ...JSON.parse(byText.text), hasImage: Boolean(byText.imageDataUrl), activity: byText.activity },
          bySelector: JSON.parse(bySelector.text),
          missingError,
        };
      }, url);

      assert.equal(result.byText.hasImage, true);
      assert.equal(result.byText.url, url);
      assert.equal(result.byText.title, "Switch 2 Store");
      assert.match(result.byText.matched_text, /\$499\.00/);
      assert.match(result.byText.matched_text, /in stock/i);
      assert.equal(result.byText.clipped, undefined);
      assert.ok(result.byText.width >= 300 && result.byText.width <= 1600, `crop width should match card: ${result.byText.width}`);
      assert.ok(result.byText.height >= 120 && result.byText.height <= 900, `crop height should match card: ${result.byText.height}`);
      assert.ok(result.byText.path.startsWith(mediaDir));
      const saved = await readFile(result.byText.path);
      assert.equal(saved[0], 0xff, "saved file is a JPEG");
      assert.equal(saved[1], 0xd8, "saved file is a JPEG");
      assert.equal(result.byText.activity.label, "Captured proof");
      assert.equal(result.byText.activity.screenshot, true);
      assert.equal(result.byText.activity.detail, "Store lists the Switch 2 bundle in stock at $499.00.");
      const line = result.byText.markdown.match(/^!\[([^\]]*)\]\(<([^>]+)> "([^"]+)"\)$/);
      assert.ok(line, result.byText.markdown);
      assert.equal(line[1], "Store lists the Switch 2 bundle in stock at $499.00.");
      assert.equal(proofSource(line[3]).url, url);

      assert.match(result.bySelector.clipped || "", /taller or wider/);
      assert.match(result.missingError, /not visible/);
    } finally {
      // The browser window hides instead of closing while it has tabs, so shut the browser down first.
      await application?.evaluate(() => globalThis.browser?.dispose()).catch(() => {});
      await application?.close().catch(() => {});
      server.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
