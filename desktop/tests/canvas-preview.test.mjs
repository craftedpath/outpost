import assert from "node:assert/strict";
import test from "node:test";

test("saved canvases expand in chat, yield to the inspector and resize after replacement", { skip: process.env.ORBIT_ELECTRON_TESTS !== "1" }, async () => {
  const { build } = await import("esbuild");
  const { chromium } = await import("playwright");
  const bundle = await build({
    stdin: { loader: "jsx", resolveDir: new URL("../src/", import.meta.url).pathname, contents: `
      import { createRoot } from "react-dom/client";
      import { CanvasPreview } from "./CanvasPreview.jsx";
      import { CanvasPublishControl } from "./CanvasPublishControl.jsx";
      const root = createRoot(document.getElementById("root"));
      window.renderReport = (revision, active = false) => {
        const canvas = { title: "Report", kind: "canvas", file: { id: "report", revision } };
        root.render(<CanvasPreview message={{ id: "message", canvas }} active={active}
          onOpen={() => window.renderReport(revision, !active)}
          controls={<CanvasPublishControl title={canvas.title} />} />);
      };
      window.renderReport(1);
    ` },
    bundle: true, write: false, outdir: "out", platform: "browser", format: "iife", jsx: "automatic",
    loader: { ".woff2": "dataurl" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.setContent('<div id="root"></div>');
    await page.evaluate(() => {
      window.height = 700;
      window.outpost = {
        loadCanvas: async ({ id }) => ({
          canvas: { id, version: 1 },
          bundle: `
            document.documentElement.style.colorScheme = window.__ORBIT_CANVAS_BOOT__.theme.kind;
            document.getElementById("root").innerHTML = '<div class="outpost-canvas-root">' +
              '<div class="outpost-stack" style="background-color:#0c0c0c">' +
                '<div class="outpost-stack" style="background:#123456">Detail</div>' +
              '</div></div>';
            parent.postMessage({ type: "orbit:canvas-resize", canvasId: window.__ORBIT_CANVAS_BOOT__.canvasId, height: ${window.height} }, "*");
          `,
        }),
      };
    });
    await page.addStyleTag({ content: bundle.outputFiles.find((file) => file.path.endsWith(".css")).text });
    await page.addScriptTag({ content: bundle.outputFiles.find((file) => file.path.endsWith(".js")).text });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const frame = page.locator("iframe");
    await button("Show more").waitFor();
    assert.equal(await frame.getAttribute("sandbox"), "allow-scripts");
    assert.equal(await frame.evaluate((node) => node.style.colorScheme), "dark");
    const report = page.frameLocator("iframe").locator(".outpost-canvas-root > .outpost-stack");
    const background = (node) => node.evaluate((element) => getComputedStyle(element).backgroundColor);
    assert.equal(await background(report), "rgba(0, 0, 0, 0)", "the outer layout lets the preview card show through");
    assert.equal(await background(report.locator(".outpost-stack")), "rgb(18, 52, 86)", "nested fills survive");
    assert.equal(await button("Publish Report").count(), 1);
    assert.equal(await button("Full screen").count(), 0);
    const preview = page.locator(".canvas-preview");
    const collapsed = await preview.boundingBox();
    await button("Show more").click();
    assert.ok((await preview.boundingBox()).height > collapsed.height);
    await button("Open Report in side panel").click();
    await button("Close Report").waitFor();
    assert.equal(await frame.count(), 0);
    await button("Close Report").click();
    await button("Show less").click();
    await button("Show more").waitFor();
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "light";
      window.height = 100;
      window.renderReport(2);
    });
    await page.waitForSelector('iframe[style*="height: 100px"]');
    assert.equal(await frame.evaluate((node) => node.style.colorScheme), "light");
    assert.equal(await background(report), "rgba(0, 0, 0, 0)");
    await button("Show more").waitFor({ state: "detached" });
    assert.ok((await preview.boundingBox()).height < collapsed.height);
  } finally {
    await browser.close();
  }
});
