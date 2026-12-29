import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { readCodeImage } from "../electron/code/code-files.mjs";
import { skipElectron } from "./fixtures/electron-gate.mjs";

const harness = `
  import { createRoot } from "react-dom/client";
  import { MessageText } from "./src/MessageText.jsx";
  import "./src/styles.css";
  import "./src/motion-tokens.css";
  import "./src/motion.css";
  function picture(width) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = width / 2;
    canvas.getContext("2d").fillRect(0, 0, width, width / 2);
    return "![" + width + "](" + canvas.toDataURL() + ")";
  }
  window.galleryText = picture(320) + " " + picture(2400);
  const root = createRoot(document.getElementById("root"));
  window.showReplies = (messages) => root.render(
    <div style={{display:"grid", gridTemplateColumns:"220px 440px 1fr", height:"100vh"}}>
      <aside>Sidebar</aside>
      <section style={{contain:"paint", overflow:"auto"}}>
        {messages.map(message => <MessageText key={message.id} message={message} />)}
      </section>
      <webview src="about:blank" style={{height:"100%"}} />
    </div>
  );
`;

async function withGallery(check) {
  const directory = await mkdtemp(join(tmpdir(), "orbit-gallery-"));
  let app;
  try {
    await build({
      stdin: { contents: harness, resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" },
      bundle: true, outfile: join(directory, "bundle.js"), jsx: "automatic",
      define: { "import.meta.env.DEV": "false" },
      resolveExtensions: [".mjs", ".js", ".ts", ".jsx", ".tsx", ".json"],
      loader: { ".svg": "dataurl", ".png": "dataurl", ".woff2": "dataurl" },
    });
    await writeFile(join(directory, "index.html"), '<!doctype html><link rel="stylesheet" href="bundle.css"><div id="root"></div><script src="bundle.js"></script>');
    await writeFile(join(directory, "main.cjs"), `
      const {app, BrowserWindow} = require("electron");
      app.whenReady().then(() => new BrowserWindow({
        width:1200, height:850, webPreferences:{webviewTag:true}
      }).loadFile("index.html"));
    `);
    app = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(5000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => typeof window.showReplies === "function");
    await check({ page, app, directory });
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
}

test("a new reply shows the replacement image at the same path", { skip: skipElectron, timeout: 30000 }, async () => {
  await withGallery(async ({ page, directory }) => {
    const file = join(directory, "share.svg");
    const picture = (color) => `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="63"><rect width="120" height="63" fill="${color}"/></svg>`;
    let reads = 0;
    await page.exposeFunction("readImage", async (request) => {
      reads++;
      return { ok: true, ...await readCodeImage(request.path, request.file) };
    });
    await page.evaluate(() => { window.outpost = { readCodeImage: window.readImage }; });
    const first = { id: "first", author: "bot", text: `![Original](${file})` };
    await writeFile(file, picture("#f00"));
    await page.evaluate(message => window.showReplies([message]), first);
    const original = await page.locator('img[alt="Original"]').getAttribute("src");
    await writeFile(file, picture("#00f"));
    const expected = (await readCodeImage("", file)).dataUrl;
    assert.notEqual(original, expected);
    const next = { id: "next", author: "bot", text: `![Revised](${file})` };
    await page.evaluate(messages => window.showReplies(messages), [first, next]);
    assert.equal(await page.locator('img[alt="Revised"]').getAttribute("src"), expected);
    assert.equal(await page.locator('img[alt="Original"]').getAttribute("src"), original);
    const gallery = { id: "gallery", author: "bot", text: `![Slide](${file}) ![Other](${file})` };
    await page.evaluate(messages => window.showReplies(messages), [first, next, gallery]);
    for (const selector of [".message__gallery-slide", ".message__gallery-thumb"]) {
      assert.equal(await page.locator(`${selector} img`).first().getAttribute("src"), expected);
    }
    assert.equal(reads, 3, "the gallery shares one fresh read across slides and thumbnails");
    await page.locator(".message__gallery-open").click();
    assert.equal(await page.locator(".image-lightbox__image").getAttribute("src"), expected);
  });
});

test("Expand fits the selected gallery image over the sidebar, thread and browser pane", { skip: skipElectron, timeout: 30000 }, async () => {
  await withGallery(async ({ page, app }) => {
    await page.evaluate(() => window.showReplies([{ id: "gallery", author: "bot", text: window.galleryText }]));
    await page.locator(".message__gallery-stage").hover();
    await page.locator('.message__gallery-action[aria-label="View full size"]').click();
    const dialog = page.locator("dialog.image-lightbox:modal.is-shown");
    await dialog.waitFor();
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    assert.deepEqual(await dialog.boundingBox(), { x: 0, y: 0, ...viewport });
    const image = dialog.locator(".image-lightbox__image");
    await image.evaluate(node => node.decode());
    const first = await image.boundingBox();
    assert.ok(first.x < 220 && first.x + first.width > 660, JSON.stringify(first));
    await page.keyboard.press("ArrowRight");
    await image.evaluate(node => node.decode());
    assert.equal(await image.getAttribute("alt"), "2400");
    assert.deepEqual(await image.boundingBox(), first);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1000, 750));
    await page.waitForFunction(oldWidth => {
      const rect = document.querySelector(".image-lightbox__image").getBoundingClientRect();
      return rect.width < oldWidth && rect.left + rect.width / 2 === innerWidth / 2;
    }, first.width);
    await image.click();
    await page.locator("dialog.image-lightbox.is-zoomed").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("dialog.image-lightbox.is-shown:not(.is-zoomed)").waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".image-lightbox").waitFor({ state: "detached" });
    assert.equal(await page.locator(".message__gallery-slide.is-active img").getAttribute("alt"), "2400");
  });
});
