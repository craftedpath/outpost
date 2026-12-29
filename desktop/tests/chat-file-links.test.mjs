import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm, truncate } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";
import { isBinaryAsset } from "../electron/code/code-files.mjs";
import { chatFileKind } from "../electron/code/chat-file.mjs";
import { createChatMedia } from "../electron/code/chat-media.mjs";
import { rehypeMedia } from "../src/markdownMedia.js";
import { markdownFilePath } from "../src/codebaseFilePath.js";

test("chat links use their destination, including encoded filenames", () => {
  assert.equal(markdownFilePath("https://example.org/test.wav", "test.wav"), "");
  assert.equal(markdownFilePath("sounds/finish%20line.WAV"), "sounds/finish line.WAV");
  for (const [name, kind] of Object.entries({
    "finish.WAV": "audio", "intro.m4a": "audio", "recording.mov": "video",
    "art.svg": "image", "notes.PDF": "pdf", "main.swift": "source", "budget.xlsx": "external",
  })) assert.equal(chatFileKind(name), kind);
});

test("players follow the sentence while standalone clips and web links stay in place", () => {
  const link = href => ({ type: "element", tagName: "a", properties: { href }, children: [] });
  const paragraph = (...children) => ({ type: "element", tagName: "p", children });
  const text = value => ({ type: "text", value });
  const inline = paragraph(link("clip.wav"), text(". Hear the finish."), link("https://example.org/movie.mp4"));
  const clips = paragraph(link("first.wav"), text("\n"), link("second.mov"));
  rehypeMedia()({ children: [inline, clips] });
  assert.deepEqual(inline.children.map(child => child.properties?.["data-media"]), ["label", undefined, undefined, "controls"]);
  assert.equal(inline.children[3].properties.href, "clip.wav");
  assert.equal(clips.children.length, 3);
});

test("only registered local audio and video can stream, and closing revokes access", async () => {
  const media = createChatMedia();
  assert.equal(media.register("relative.mp3"), "");
  assert.equal(media.register("/tmp/code.js"), "");
  const root = await mkdtemp(join(tmpdir(), "orbit-chat-media-"));
  try {
    const path = join(root, "example.mp3");
    await writeFile(path, "123456");
    assert.equal(await isBinaryAsset(path), false);
    const asset = join(root, "data.bin");
    await writeFile(asset, Buffer.from([1, 0, 2]));
    assert.equal(chatFileKind(asset), "unknown");
    assert.equal(await isBinaryAsset(asset), true);
    const url = media.register(path);
    assert.ok(!url.includes(path));
    const request = new Request(url, { headers: { range: "bytes=2-4" } });
    const response = await media.response(request);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(response.headers.get("content-range"), "bytes 2-4/6");
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    assert.equal(await response.text(), "345");
    // A sparse file larger than a JS buffer should still start immediately.
    await truncate(path, 5 * 1024 ** 3);
    const large = await media.response(new Request(url));
    assert.equal(large.headers.get("content-length"), String(5 * 1024 ** 3));
    const reader = large.body.getReader();
    const first = await reader.read();
    assert.ok(first.value.byteLength <= 256 * 1024);
    await reader.cancel();
    media.release(url);
    assert.equal(media.response(request), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function silentWav() {
  const wav = Buffer.alloc(44 + 80000);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  return wav;
}

test("local media is embedded paused, plays and seeks alongside image and code links", { skip: skipElectron, timeout: 35000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-link-test-"));
  let app;
  try {
    const message = { author: "bot", text: "[Listen to the effects preview](clip%20one.wav). It runs from launch through the finish fanfare.\n\n[Video](clip.webm)\n\n[Missing](gone.wav)\n\n[Image](art.png) · [Code](main.js) · [PDF](notes.pdf) · [Document](letter.docx) · [Web](https://example.org/demo.mp4)" };
    const contents = `
      import {createRoot} from "react-dom/client";
      import {MessageText, MessageFileRootContext} from "./src/MessageText.jsx";
      import "./src/styles.css";
      import "./src/motion.css";
      createRoot(document.querySelector("main")).render(
        <MessageFileRootContext.Provider value={${JSON.stringify(root)}}>
          <MessageText message={${JSON.stringify(message)}} onOpenCodeFile={path => window.code = path} />
        </MessageFileRootContext.Provider>
      );`;
    await build({ stdin: { contents, resolveDir: new URL("..", import.meta.url).pathname, loader: "jsx" },
      bundle: true, outfile: join(root, "bundle.js"), jsx: "automatic", define: { "import.meta.env.DEV": "false" },
      resolveExtensions: [".mjs", ".js", ".ts", ".jsx", ".tsx", ".json"], loader: { ".svg": "dataurl", ".png": "dataurl", ".woff2": "dataurl" } });
    await writeFile(join(root, "index.html"), '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><meta name="description" content="Preview a local file in Outpost chat."><title>Outpost file links</title><link rel="stylesheet" href="bundle.css"><main class="message__bubble" style="padding:16px"></main><script src="bundle.js"></script></html>');
    await writeFile(join(root, "clip one.wav"), silentWav());
    await writeFile(join(root, "clip.webm"), "unplayable");
    await writeFile(join(root, "notes.pdf"), "");
    await writeFile(join(root, "letter.docx"), "");
    await writeFile(join(root, "art.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"));
    const base = new URL("../electron/", import.meta.url);
    await writeFile(join(root, "main.cjs"), `
      const {app, BrowserWindow, ipcMain, protocol} = require("electron");
      protocol.registerSchemesAsPrivileged([{scheme:"orbit-media",privileges:{standard:true,secure:true,stream:true,supportFetchAPI:true,corsEnabled:true}}]);
      app.whenReady().then(async () => {
        const {createChatMedia} = await import("${base}code/chat-media.mjs");
        const {inspectLocalPath} = await import("${base}code/local-paths.mjs");
        const {readCodeImage} = await import("${base}code/code-files.mjs");
        const media = createChatMedia();
        protocol.handle("orbit-media", req => media.response(req) ?? new Response("", {status:404}));
        ipcMain.handle("outpost:inspect-local-path", (_, req) => inspectLocalPath(req.path, req.root));
        let previewPdf, openDocument;
        global.pdf = new Promise(resolve => { previewPdf = resolve; });
        global.opened = new Promise(resolve => { openDocument = resolve; });
        ipcMain.handle("outpost:preview-chat-file", (_, path) => {
          if (!path.endsWith(".pdf")) return media.register(path);
          previewPdf(path);
          return "quick-look";
        });
        ipcMain.on("outpost:release-chat-media", (_, url) => media.release(url));
        ipcMain.handle("outpost:code-image", (_, req) => readCodeImage(req.path, req.file));
        ipcMain.handle("outpost:open-path", (_, path) => { openDocument(path); return true; });
        new BrowserWindow({show:false, width:500, height:400, webPreferences:{preload:${JSON.stringify(new URL("preload.cjs", base).pathname)}}}).loadFile(${JSON.stringify(join(root, "index.html"))});
      });`);
    app = await electron.launch({ executablePath: electronPath, args: [join(root, "main.cjs"), `--user-data-dir=${root}/profile`] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(5000);
    const click = (name) => page.getByRole("button", { name, exact: true }).click();
    const audio = page.locator("audio").first();
    await page.waitForFunction(() => document.querySelector("audio")?.duration === 5);
    assert.equal(await audio.evaluate(node => node.paused && node.controls && !node.autoplay), true);
    assert.equal(await page.getByRole("button", { name: "Listen to the effects preview" }).count(), 0);
    assert.equal(await page.locator("p").first().innerText().then(text => text.trim()), "Listen to the effects preview. It runs from launch through the finish fanfare.");
    assert.equal(await page.getByRole("link", { name: "Web" }).count(), 1);
    await audio.evaluate(node => node.play());
    await page.waitForFunction(() => document.querySelector("audio")?.currentTime > 0);
    await audio.evaluate(node => { node.pause(); node.currentTime = 3; });
    await page.waitForFunction(() => document.querySelector("audio").currentTime === 3 && !document.querySelector("audio").seeking);
    await page.setViewportSize({ width: 320, height: 500 });
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
    await page.setViewportSize({ width: 640, height: 480 });

    await page.getByText("Listen to the effects preview").click({ button: "right" });
    for (const name of ["Open in default app", "Show in Finder", "Copy path"]) await page.getByRole("menuitem", {name}).waitFor();
    await page.keyboard.press("Escape");
    await click("Code");
    assert.equal(await page.evaluate(() => window.code), "main.js");

    await page.getByText("File not found.").waitFor();
    await page.getByText(/play this video/).waitFor();
    const clip = await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      const recorder = new MediaRecorder(canvas.captureStream(10), { mimeType: "video/webm" });
      const result = new Promise(resolve => { recorder.ondataavailable = event => resolve(event.data); });
      recorder.start();
      for (let i = 1; i <= 6; i++) {
        context.fillRect(0, 0, i * 20, 50);
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      recorder.stop();
      return Array.from(new Uint8Array(await (await result).arrayBuffer()));
    });
    await writeFile(join(root, "clip.webm"), Buffer.from(clip));
    await page.getByRole("status").filter({ hasText: "play this video" }).getByText("Retry").click();
    const video = page.locator("video");
    await page.waitForFunction(() => document.querySelector("video")?.videoWidth > 0);
    assert.equal(await video.evaluate(node => node.paused && node.controls && !node.autoplay), true);
    await page.setViewportSize({ width: 320, height: 640 });
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
    await page.setViewportSize({ width: 640, height: 480 });
    await audio.evaluate(node => node.play());
    await video.evaluate(node => node.play());
    await page.waitForFunction(() => document.querySelector("video")?.currentTime > 0);
    assert.equal(await audio.evaluate(node => node.paused), true);
    await click("Image");
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({state:"detached"});
    await click("PDF");
    assert.equal(await app.evaluate(() => global.pdf), join(root, "notes.pdf"));
    await click("Document");
    assert.equal(await app.evaluate(() => global.opened), join(root, "letter.docx"));
  } finally {
    await app?.close();
    await rm(root, {recursive:true, force:true});
  }
});
