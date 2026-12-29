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
  "browser_record_proof records a real Electron tab's frames, steps and clicks, and saves the encoded clip",
  { skip: skipElectron, timeout: 90000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "orbit-record-proof-native-"));
    const mediaDir = join(directory, "workspace-state", "media");
    const server = createServer((_request, response) => {
      response.setHeader("Content-Type", "text/html");
      response.end(`<!doctype html><html><head><title>Menu demo</title><style>
  body { margin: 0; font-family: -apple-system, sans-serif; }
  #menu { display: none; margin: 20px; padding: 16px; background: #2563eb; color: #fff; width: 200px; }
  body.open #menu { display: block; }
  button { margin: 20px; font-size: 18px; }
</style></head><body>
  <button id="toggle" onclick="document.body.classList.toggle('open')">Open menu</button>
  <div id="menu">Menu items</div>
</body></html>`);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}/`;
    const browserUrl = new URL("../electron/computers/electron-browser.mjs", import.meta.url).href;
    const toolsUrl = new URL("../electron/computers/browser-tools.mjs", import.meta.url).href;
    await writeFile(
      join(directory, "main.mjs"),
      `import { app } from "electron";
import { createElectronBrowser } from ${JSON.stringify(browserUrl)};
import { createBrowserToolRuntime } from ${JSON.stringify(toolsUrl)};
app.whenReady().then(() => {
  globalThis.browser = createElectronBrowser({ enabled: () => true, mainWindow: () => null, agentWindowFallback: true });
  globalThis.tools = createBrowserToolRuntime(globalThis.browser.service, {
    turn: "run-1",
    mediaDirectory: ${JSON.stringify(mediaDir)},
    // The real encoder runs in Outpost's window; this one reports what it was given.
    encodeProofVideo: async (job) => {
      globalThis.job = { frames: job.frames.length, distinct: new Set(job.frames.map((frame) => frame.data)).size, steps: job.steps, clicks: job.clicks, viewport: job.viewport, duration: job.duration };
      return { video: new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), extension: "mp4", width: 640, height: 360, duration: job.duration, sheet: "" };
    },
  });
});`,
    );
    let application;
    try {
      application = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.mjs"), `--user-data-dir=${directory}/profile`] });
      const result = await application.evaluate(async (_electron, targetUrl) => {
        const call = async (name, args) => JSON.parse((await globalThis.tools.executeTool(name, args)).text);
        const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const opened = await call("browser_open", { url: targetUrl });
        await pause(400);
        await call("browser_record_proof", { tabId: opened.tabId, action: "start" });
        await pause(400);
        await call("browser_record_proof", { tabId: opened.tabId, action: "step", label: "Open the menu" });
        const page = await call("browser_inspect", { tabId: opened.tabId });
        const ref = /\[(e\d+)\] button "Open menu"/.exec(page.snapshot)[1];
        await call("browser_act", { tabId: opened.tabId, kind: "click", target: { ref }, observationId: page.observationId });
        await pause(600);
        const stopped = await call("browser_record_proof", { tabId: opened.tabId, action: "stop", caption: "The menu opens" });
        return { stopped, job: globalThis.job };
      }, url);

      assert.ok(result.job.frames >= 2, `frames arrived: ${result.job.frames}`);
      assert.ok(result.job.distinct >= 2, "the clip holds the page before and after the click");
      assert.deepEqual(result.job.steps.map((step) => step.label), ["Open the menu"]);
      assert.equal(result.job.clicks.length, 1);
      assert.ok(result.job.clicks[0].at >= result.job.steps[0].at, "the click lands after its step starts");
      assert.ok(result.job.duration > 1 && result.job.duration < 5);
      assert.ok(result.stopped.path.startsWith(mediaDir) && result.stopped.path.endsWith(".mp4"));
      assert.equal((await readFile(result.stopped.path)).length, 8);
      const title = /"(orbit-proof [^"]+)"\)$/.exec(result.stopped.markdown)[1];
      assert.equal(proofSource(title).url, url);
      assert.deepEqual(proofSource(title).steps.map((step) => step.label), ["Open the menu"]);
    } finally {
      // The browser window hides instead of closing while it has tabs, so shut the browser down first.
      await application?.evaluate(() => globalThis.browser?.dispose()).catch(() => {});
      await application?.close().catch(() => {});
      server.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
