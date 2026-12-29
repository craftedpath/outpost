import test from "node:test";
import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildImageLibrary,
  collectChatImages,
  imageDisplaySrc,
  inlineImageRef,
  libraryImageRef,
  setImagesDeleted,
} from "../src/imageLibrary.js";
import { generatedImageCalls, imageGroupSummary } from "../src/generatedImages.js";
import { createImageLibrary } from "../electron/workspace/workspace-images.mjs";
import { skipElectron } from "./fixtures/electron-gate.mjs";
import { createWorkspaceMediaStore } from "../electron/workspace/workspace-media-store.mjs";
import { sweepChatStorage } from "../electron/ai/chat-storage-sweep.mjs";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const USER_DATA = "/Users/test/Library/Application Support/Orbit";
const SHOT = "a".repeat(64);
const shotUrl = pathToFileURL(`${USER_DATA}/workspace-state/media/${SHOT}.png`).href;
const generatedPath = `${USER_DATA}/generated-images/moon-1.png`;

function workspace() {
  const screenshot = { id: "a1", kind: "image", name: "crash.png", dataUrl: shotUrl };
  return [
    {
      id: "agent",
      name: "Agent",
      chatTitle: "Outpost crashing",
      messages: [
        { id: "m1", author: "user", createdAt: "2026-10-21T10:00:00.000Z", attachments: [screenshot], images: [screenshot] },
        { id: "m2", author: "bot", createdAt: "2026-10-21T10:01:00.000Z", work: { items: [{ id: "t1", type: "tool", status: "completed", image: { prompt: "A moon", size: "1024x1024", path: generatedPath } }] } },
      ],
      previousChats: [{ id: "p1", chatTitle: "Homepage hero", messages: [{ id: "m3", author: "user", createdAt: "2026-10-20T09:00:00.000Z", attachments: [{ ...screenshot, id: "a2" }] }] }],
      chatArchives: [{ id: "x1", chatTitle: "Old chat", messages: [{ id: "m4", author: "user", createdAt: "2026-10-01T09:00:00.000Z", attachments: [{ id: "a3", kind: "text", name: "notes.txt" }] }] }],
    },
  ];
}

const files = [
  { kind: "media", name: `${SHOT}.png`, bytes: 3_000_000, modifiedAt: Date.parse("2026-10-21T10:00:05Z") },
  { kind: "generated", name: "moon-1.png", bytes: 2_000_000, modifiedAt: Date.parse("2026-10-21T10:01:30Z") },
  { kind: "media", name: `${"b".repeat(64)}.jpg`, bytes: 500_000, modifiedAt: Date.parse("2026-09-01T00:00:00Z") },
];

test("library refs come from file URLs and paths in the two folders, and load through orbit-media", () => {
  assert.deepEqual(libraryImageRef(shotUrl), { kind: "media", name: `${SHOT}.png` });
  assert.deepEqual(libraryImageRef(generatedPath), { kind: "generated", name: "moon-1.png" });
  assert.equal(libraryImageRef("/Users/test/project/shot.png"), null, "project files are not library images");
  assert.equal(imageDisplaySrc(shotUrl), `orbit-media://image/media/${SHOT}.png`);
  assert.equal(imageDisplaySrc("data:image/png;base64,AAAA"), "data:image/png;base64,AAAA", "inline data stays as it is");
});

test("each file is listed once with the chats that show it; files no chat shows are unused", () => {
  const images = buildImageLibrary(collectChatImages(workspace()), files);
  const shot = images.find((image) => image.fileName === `${SHOT}.png`);
  assert.equal(shot.name, "crash.png", "attachments show their own name");
  assert.deepEqual(shot.usedIn.map((use) => [use.name, use.state, use.messageId]), [["Outpost crashing", "live", "m1"], ["Homepage hero", "parked", "m3"]]);
  assert.equal(shot.createdAt, "2026-10-20T09:00:00.000Z", "dated by the first message that shows it");
  assert.deepEqual(shot.urls, [shotUrl]);
  const moon = images.find((image) => image.kind === "generated");
  assert.equal(moon.prompt, "A moon");
  assert.equal(moon.source, "generated");
  const orphan = images.find((image) => image.fileName.startsWith("b"));
  assert.deepEqual(orphan.usedIn, [], "a file from a deleted chat is Not in any chat");
  assert.equal(images.length, 3, "a file missing from disk is not listed");
});

test("deleting marks every reference across live, parked, and archived chats, and Undo clears it", () => {
  const [bot] = workspace();
  const deleted = setImagesDeleted(bot, [shotUrl, generatedPath], true);
  assert.equal(deleted.messages[0].attachments[0].deleted, true);
  assert.equal(deleted.messages[0].images[0].deleted, true, "model input skips it too");
  assert.equal(deleted.messages[1].work.items[0].image.deleted, true);
  assert.equal(deleted.previousChats[0].messages[0].attachments[0].deleted, true);
  assert.equal(deleted.chatArchives, bot.chatArchives, "untouched chats keep their identity");
  assert.equal(collectChatImages([deleted]).size, 0, "deleted images leave the page");
  const restored = setImagesDeleted(deleted, [shotUrl, generatedPath], false);
  assert.deepEqual(restored.messages[0].attachments[0], bot.messages[0].attachments[0]);
  assert.deepEqual(restored.previousChats[0].messages[0], bot.previousChats[0].messages[0]);
  assert.equal(setImagesDeleted(bot, ["file:///elsewhere.png"], true), bot, "nothing to mark returns the same place");
});

test("inline data pasted since launch finds the file main saved it as", async () => {
  const bytes = Buffer.from("not really a png");
  const dataUrl = `data:image/png;base64,${bytes.toString("base64")}`;
  const ref = await inlineImageRef(dataUrl, webcrypto.subtle);
  assert.deepEqual(ref, { kind: "media", name: `${createHash("sha256").update(bytes).digest("hex")}.png` });
  const directory = await mkdtemp(join(tmpdir(), "outpost-inline-"));
  try {
    const stored = createWorkspaceMediaStore({ directory }).compact({ dataUrl });
    assert.ok(stored.dataUrl.endsWith(`/media/${ref.name}`), "the renderer and the media store agree on the name");
  } finally { await rm(directory, { recursive: true, force: true }); }
  const [bot] = workspace();
  bot.messages[0].attachments = [{ id: "a9", kind: "image", name: "new.png", dataUrl }];
  const images = buildImageLibrary(collectChatImages([bot]), [{ kind: "media", name: ref.name, bytes: 16, modifiedAt: 0 }], new Map([[dataUrl, ref]]));
  assert.equal(images[0].name, "new.png");
  assert.deepEqual(images[0].urls, [dataUrl]);
});

test("generated images deleted from the page read Image deleted and drop out of the reply", () => {
  const work = { items: [{ id: "t1", type: "tool", status: "completed", image: { prompt: "A moon", size: "1024x1024", path: generatedPath, deleted: true } }] };
  const [call] = generatedImageCalls(work);
  assert.equal(call.phase, "deleted");
  assert.equal(call.src, "");
  assert.equal(call.path, generatedPath, "the path still lets the reply skip its markdown");
  assert.equal(imageGroupSummary([call]), "1 deleted");
});

test("main lists, trashes, restores, and serves only images in the library folders", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-images-"));
  try {
    const library = createImageLibrary({ userDataPath: root });
    await mkdir(library.dirs.media, { recursive: true });
    await mkdir(library.dirs.generated, { recursive: true });
    await writeFile(join(library.dirs.media, `${SHOT}.png`), "png");
    await writeFile(join(library.dirs.generated, "moon-1.png"), "moon");
    await writeFile(join(library.dirs.generated, "notes.txt"), "not an image");
    const listed = (await library.list()).map(({ kind, name, bytes }) => [kind, name, bytes]).sort();
    assert.deepEqual(listed, [["generated", "moon-1.png", 4], ["media", `${SHOT}.png`, 3]]);

    assert.deepEqual(await library.trash([{ kind: "media", name: `${SHOT}.png` }, { kind: "media", name: "missing.png" }]), [{ kind: "media", name: `${SHOT}.png` }]);
    assert.deepEqual(await readdir(library.dirs.media), []);
    assert.deepEqual(await library.restore([{ kind: "media", name: `${SHOT}.png` }]), [{ kind: "media", name: `${SHOT}.png` }]);
    assert.deepEqual(await readdir(library.dirs.media), [`${SHOT}.png`]);

    assert.equal(library.pathForUrl(`orbit-media://image/generated/moon-1.png`), join(library.dirs.generated, "moon-1.png"));
    for (const url of ["orbit-media://image/media/..%2F..%2Fsecret.png", "orbit-media://image/other/a.png", "orbit-media://image/media/a.txt", "https://image/media/a.png", "orbit-media://image/media/a/b.png"]) {
      assert.equal(library.pathForUrl(url), "", url);
    }
    await assert.rejects(library.trash([{ kind: "media", name: "../core.json" }]), /not in Outpost's image library/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("the sweep clears attachment files no chat names and empties old trash", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-sweep-media-"));
  try {
    const library = createImageLibrary({ userDataPath: root });
    await mkdir(library.dirs.media, { recursive: true });
    const kept = `${"c".repeat(64)}.webp`;
    const orphan = `${"d".repeat(64)}.png`;
    await writeFile(join(library.dirs.media, kept), "kept");
    await writeFile(join(library.dirs.media, orphan), "orphan");
    await writeFile(join(root, "workspace-state", "core.json"), "{}");
    await writeFile(join(root, "workspace-state", "chunk-0123abcd.json"), JSON.stringify({ messages: [{ attachments: [{ dataUrl: pathToFileURL(join(library.dirs.media, kept)).href }] }] }));
    await library.trash([{ kind: "media", name: kept }]);
    await library.restore([{ kind: "media", name: kept }]);
    await mkdir(join(library.dirs.trash, "media"), { recursive: true });
    await writeFile(join(library.dirs.trash, "media", "old.png"), "old");
    const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    await utimes(join(library.dirs.media, orphan), old, old);

    const result = await sweepChatStorage({ userDataPath: root, now: Date.now() + 2 * 60 * 60 * 1000 });
    assert.deepEqual(await readdir(library.dirs.media), [kept], "referenced files stay, unreferenced old ones go");
    assert.deepEqual(await readdir(join(library.dirs.trash, "media")), [], "trash older than an hour is emptied");
    assert.ok(result.images.some((path) => path.endsWith(orphan)));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("runs skip images deleted from the page instead of failing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-resolve-"));
  try {
    const media = createWorkspaceMediaStore({ directory });
    const stored = media.compact({ name: "a.png", dataUrl: "data:image/png;base64,aW1hZ2U=" });
    const gone = media.compact({ name: "b.png", dataUrl: "data:image/png;base64,Z29uZQ==" });
    await rm(new URL(gone.dataUrl));
    const resolved = media.resolveImages([stored, { ...stored, deleted: true }, gone]);
    assert.deepEqual(resolved.map((image) => image.dataUrl), ["data:image/png;base64,aW1hZ2U="]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("the sidebar opens the Images page and threads show deleted images as a note", async () => {
  const [app, lazy, preload, mainProcess, attachments, styles] = await Promise.all([
    read("../src/App.jsx"), read("../src/lazyPanels.jsx"), read("../electron/preload.cjs"), read("../electron/main.mjs"), read("../src/MessageAttachments.jsx"), read("../src/styles.css"),
  ]);
  assert.match(app, /\{ id: "canvases", label: "Canvases",[^\n]*\n    \{ id: "images", label: "Images", Icon: Images, onSelect: \(\) => openShellPage\("images"\) \},/, "Images sits after Canvases in the sidebar pages");
  assert.match(app, /workspaceView\.kind === "images" \? \(\n          <ImagesLibrary bots=\{bots\} onSetDeleted=\{setImageReferencesDeleted\} onOpenChat=\{openImageChat\} \/>/);
  assert.match(lazy, /export const ImagesLibrary = lazyPanel\(\(\) => import\("\.\/ImagesPage\.jsx"\), "ImagesLibrary"\);/);
  for (const method of ["listImages", "trashImages", "restoreImages", "saveLibraryImage"]) assert.match(preload, new RegExp(`${method}: `));
  assert.match(mainProcess, /protocol\.registerSchemesAsPrivileged\(\[\{ scheme: IMAGE_LIBRARY_SCHEME, privileges: \{ standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true \} \}\]\);/);
  assert.match(mainProcess, /protocol\.handle\(IMAGE_LIBRARY_SCHEME, \(request\) => chatMedia\.response\(request\) \?\? imageLibraryResponse\(imageLibrary, request, net\.fetch\)\);/);
  assert.match(attachments, /Image deleted · \{file\.name\}/);
  assert.match(styles, /\.message-attachments__file\.is-deleted \{/);
});

test("orbit-media images load into an http page and their pixels stay readable", { skip: skipElectron, timeout: 30_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-media-scheme-"));
  try {
    const library = createImageLibrary({ userDataPath: root });
    await mkdir(library.dirs.media, { recursive: true });
    // A 1x1 opaque red PNG.
    await writeFile(join(library.dirs.media, `${SHOT}.png`), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"));
    const moduleUrl = new URL("../electron/workspace/workspace-images.mjs", import.meta.url).href;
    await writeFile(join(root, "main.cjs"), `
      const http = require("node:http");
      const { app, BrowserWindow, net, protocol } = require("electron");
      protocol.registerSchemesAsPrivileged([{ scheme: "orbit-media", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
      app.whenReady().then(async () => {
        const { createImageLibrary, imageLibraryResponse } = await import(${JSON.stringify(moduleUrl)});
        const library = createImageLibrary({ userDataPath: ${JSON.stringify(root)} });
        protocol.handle("orbit-media", (request) => imageLibraryResponse(library, request, net.fetch));
        const server = http.createServer((_request, response) => response.end("<!doctype html><title>Dev page</title>")).listen(0, "127.0.0.1", () => {
          new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } }).loadURL("http://127.0.0.1:" + server.address().port + "/");
        });
      });
    `);
    const { _electron } = await import("playwright");
    const { default: electronPath } = await import("electron");
    const app = await _electron.launch({ executablePath: electronPath, args: [join(root, "main.cjs"), `--user-data-dir=${root}/profile`] });
    try {
      const page = await app.firstWindow();
      await page.waitForLoadState("domcontentloaded");
      const result = await page.evaluate(async (source) => {
        const image = new Image();
        image.crossOrigin = "anonymous";
        image.src = source;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = 1;
        canvas.height = 1;
        canvas.getContext("2d").drawImage(image, 0, 0);
        const missing = await fetch(source.replace(/[a]{64}/, "f".repeat(64))).then((response) => response.status);
        const escape = await fetch("orbit-media://image/media/..%2Fmain.cjs").then((response) => response.status);
        return { pixel: [...canvas.getContext("2d").getImageData(0, 0, 1, 1).data], missing, escape };
      }, `orbit-media://image/media/${SHOT}.png`);
      assert.deepEqual(result.pixel.slice(0, 3), [255, 0, 0], "the canvas is not tainted");
      assert.equal(result.missing, 404);
      assert.equal(result.escape, 404, "only library files are served");
    } finally { await app.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
});
