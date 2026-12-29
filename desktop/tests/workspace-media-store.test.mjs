import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { createWorkspaceMediaStore } from "../electron/workspace/workspace-media-store.mjs";
import { createWorkspaceStateStore } from "../electron/workspace/workspace-state-store.mjs";
import { createWorkspaceDeltaTracker } from "../src/workspaceStateChunks.js";
import { skipElectron } from "./fixtures/electron-gate.mjs";

const image = { name: "pixel.png", kind: "image", mimeType: "image/png", dataUrl: "data:image/png;base64,aW1hZ2U=" };
const state = () => ({ selectedId: "a", bots: [{ id: "a", messages: [{ id: "u1", attachments: [image], images: [image] }], previousChats: [], chatArchives: [] }] });

async function withDirectory(run) {
  const directory = await mkdtemp(join(tmpdir(), "orbit-workspace-media-"));
  try { await run(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

test("chat images share one file, preserve bytes and resolve for both agent runtimes", async () => {
  await withDirectory(async (directory) => {
    const media = createWorkspaceMediaStore({ directory });
    const original = state();
    const compact = media.compact(original);
    const message = compact.bots[0].messages[0];
    assert.equal(message.images[0].dataUrl, message.attachments[0].dataUrl);
    assert.deepEqual(await readdir(join(directory, "media")), [message.images[0].dataUrl.split("/").at(-1)]);
    assert.equal((await readFile(fileURLToPath(message.images[0].dataUrl))).toString(), "image");
    assert.deepEqual(media.resolveImages(message.images), [image]);
    assert.deepEqual(media.resolveImages(message.attachments), [image]);
    assert.equal(original.bots[0].messages[0].images[0].dataUrl, image.dataUrl);
    assert.equal(media.compact(compact), compact, "references stay stable on later saves");
    assert.equal(compact.bots[0].previousChats, original.bots[0].previousChats);
  });
});

test("an image the agent viewed is stored as a file before its run event reaches the renderer", async () => {
  await withDirectory(async (directory) => {
    const media = createWorkspaceMediaStore({ directory });
    const event = { type: "activity", activity: { id: "shot", label: "Read file", filePath: "/tmp/shots/dock.png", dataUrl: image.dataUrl, status: "completed" } };
    const stored = media.compact(event);
    assert.match(stored.activity.dataUrl, /^file:\/\/.*\/media\/[a-f0-9]{64}\.png$/);
    assert.equal((await readFile(fileURLToPath(stored.activity.dataUrl))).toString(), "image");
    assert.equal(stored.activity.filePath, "/tmp/shots/dock.png");
    assert.equal(event.activity.dataUrl, image.dataUrl, "the adapter's event is not mutated");
  });
});

test("checkpoint and journal writes never embed image bytes and survive reload", async () => {
  await withDirectory(async (directory) => {
    const store = createWorkspaceStateStore({ directory });
    const original = state();
    store.save(original);
    const loaded = await store.loadAsync();
    assert.match(loaded.bots[0].messages[0].images[0].dataUrl, /^file:/);
    const tracker = createWorkspaceDeltaTracker({ incrementalMessages: true });
    const first = tracker.next(loaded); store.save(first.delta); first.commit();
    const updated = { ...loaded, bots: [{ ...loaded.bots[0], messages: [...loaded.bots[0].messages, { id: "u2", images: [image] }] }] };
    store.save(tracker.next(updated).delta);
    for (const file of (await readdir(directory)).filter((name) => /\.jsonl?$/.test(name))) {
      assert.doesNotMatch(await readFile(join(directory, file), "utf8"), /data:image/);
    }
    const restored = createWorkspaceStateStore({ directory }).load();
    assert.equal(restored.bots[0].messages.length, 2);
    assert.equal(restored.bots[0].messages[1].images[0].dataUrl, loaded.bots[0].messages[0].images[0].dataUrl);
  });
});

test("legacy checkpoints and patches compact during startup without rewriting history", async () => {
  await withDirectory(async (directory) => {
    const store = createWorkspaceStateStore({ directory });
    store.save(state());
    const name = (await readdir(directory)).find((name) => name.startsWith("chunk-") && name.endsWith(".json"));
    const checkpoint = JSON.parse(await readFile(join(directory, name), "utf8"));
    checkpoint.value = state().bots[0];
    await writeFile(join(directory, name), JSON.stringify(checkpoint));
    await writeFile(join(directory, `${name}l`), `${JSON.stringify({ epoch: checkpoint.epoch, revision: 1, metadata: { id: "a", previousChats: [], chatArchives: [] }, messages: { order: ["u1"], values: { u1: { id: "u1", images: [image] } } } })}\n`);
    const preview = await store.loadStartup();
    assert.match(preview.bots[0].messages[0].images[0].dataUrl, /^file:/);
    assert.deepEqual(await store.loadAsync(), store.load());
    assert.match(await readFile(join(directory, name), "utf8"), /data:image/, "startup preserves original checkpoints");
    assert.equal(preview.bots[0].messages[0].images[0].name, image.name);
  });
});

test("the first save after startup rewrites a legacy chunk without its inline images", async () => {
  await withDirectory(async (directory) => {
    createWorkspaceStateStore({ directory }).save(state());
    const name = (await readdir(directory)).find((name) => name.startsWith("chunk-") && name.endsWith(".json"));
    const checkpoint = JSON.parse(await readFile(join(directory, name), "utf8"));
    checkpoint.value = state().bots[0];
    await writeFile(join(directory, name), JSON.stringify(checkpoint));
    const store = createWorkspaceStateStore({ directory });
    const loaded = await store.loadAsync();
    const tracker = createWorkspaceDeltaTracker({ incrementalMessages: true });
    const updated = { ...loaded, bots: [{ ...loaded.bots[0], messages: [...loaded.bots[0].messages, { id: "u2", text: "next" }] }] };
    assert.equal(store.save(tracker.next(updated).delta).ok, true);
    assert.doesNotMatch(await readFile(join(directory, name), "utf8"), /data:image/);
    assert.equal(await readFile(join(directory, `${name}l`), "utf8"), "");
    const restored = createWorkspaceStateStore({ directory }).load();
    assert.deepEqual(restored.bots[0].messages.map((message) => message.id), ["u1", "u2"]);
    assert.deepEqual(createWorkspaceMediaStore({ directory }).resolveImages(restored.bots[0].messages[0].images), [image]);
  });
});

test("model image resolution refuses files outside media and damaged content", async () => {
  await withDirectory(async (directory) => {
    const media = createWorkspaceMediaStore({ directory });
    assert.throws(() => media.resolveImages([{ dataUrl: pathToFileURL(join(directory, "secret.png")).href }]), /outside/);
    const stored = media.compact(image);
    await writeFile(fileURLToPath(stored.dataUrl), "damaged");
    assert.throws(() => media.resolveImages([stored]), /damaged/);
  });
});

test("image-heavy legacy histories hydrate in a worker with a 128 MB heap", { timeout: 30_000 }, async () => {
  await withDirectory(async (directory) => {
    const keys = [];
    // More inline data than the worker's heap, spread over real legacy chunks.
    for (let index = 0; index < 32; index += 1) {
      const key = `bot/a/parked/${index}`;
      keys.push(key);
      const filename = `chunk-${createHash("sha256").update(key).digest("hex").slice(0, 32)}.json`;
      const attachment = { ...image, dataUrl: `data:image/png;base64,${Buffer.alloc(2 * 1024 * 1024, index).toString("base64")}` };
      await writeFile(join(directory, filename), JSON.stringify({ id: String(index), messages: [{ id: "u", attachments: [attachment], images: [attachment] }] }));
    }
    const botKey = "bot/a";
    const botFile = `chunk-${createHash("sha256").update(botKey).digest("hex").slice(0, 32)}.json`;
    await writeFile(join(directory, botFile), JSON.stringify({ id: "a", messages: [], previousChats: keys, chatArchives: [] }));
    await writeFile(join(directory, "core.json"), JSON.stringify({ bots: [botKey], chunkKeys: [botKey, ...keys] }));
    const worker = new Worker(new URL("../electron/workspace/workspace-state-worker.mjs", import.meta.url), { workerData: { directory }, resourceLimits: { maxOldGenerationSizeMb: 128 } });
    try {
      const result = await new Promise((resolve, reject) => {
        worker.once("error", reject);
        worker.once("exit", (code) => reject(new Error(`Worker exited ${code}`)));
        worker.once("message", resolve);
        worker.postMessage({ id: 1, method: "loadAsync" });
      });
      assert.equal(result.error, undefined);
      assert.equal(result.result.bots[0].previousChats.length, 32);
      assert.ok(JSON.stringify(result.result).length < 30_000, "IPC holds references instead of 170 MB of images");
    } finally { await worker.terminate(); }
  });
});

test("stored attachments display and remain copyable in a sandboxed Electron renderer", { skip: skipElectron, timeout: 30_000 }, async () => {
  await withDirectory(async (directory) => {
    const { _electron } = await import("playwright");
    const { default: electronPath } = await import("electron");
    const media = createWorkspaceMediaStore({ directory });
    const stored = media.compact({ ...image, dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=" });
    await writeFile(join(directory, "index.html"), "<!doctype html><title>Attachment test</title>");
    await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron'); app.whenReady().then(()=>new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true}}).loadFile(${JSON.stringify(join(directory, "index.html"))}));`);
    const app = await _electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    try {
      const page = await app.firstWindow();
      const result = await page.evaluate(async (source) => {
        const image = new Image();
        image.crossOrigin = "anonymous";
        image.src = source;
        document.body.append(image);
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        canvas.getContext("2d").drawImage(image, 0, 0);
        return { width: image.naturalWidth, png: canvas.toDataURL("image/png") };
      }, stored.dataUrl);
      assert.equal(result.width, 1);
      assert.match(result.png, /^data:image\/png;base64,/);
    } finally { await app.close(); }
  });
});
