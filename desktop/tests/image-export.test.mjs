import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyImageToClipboard, numberedImageName, resolveExportImage, saveImagesToFolder } from "../electron/code/image-export.mjs";

test("numberedImageName keeps the extension", () => {
  assert.equal(numberedImageName("bear.png", 1), "bear.png");
  assert.equal(numberedImageName("bear.png", 3), "bear 3.png");
});

test("saveImagesToFolder copies images without overwriting existing files", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-image-export-"));
  try {
    const first = join(root, "a", "bear.png");
    const second = join(root, "b", "bear.png");
    await mkdir(join(root, "a"));
    await mkdir(join(root, "b"));
    await mkdir(join(root, "out"));
    await writeFile(first, "first");
    await writeFile(second, "second");
    await writeFile(join(root, "out", "bear.png"), "already here");

    const saved = await saveImagesToFolder([first, second], join(root, "out"));

    assert.deepEqual(saved, [join(root, "out", "bear 2.png"), join(root, "out", "bear 3.png")]);
    assert.equal(await readFile(join(root, "out", "bear.png"), "utf8"), "already here");
    assert.equal(await readFile(saved[0], "utf8"), "first");
    assert.equal(await readFile(saved[1], "utf8"), "second");
    assert.deepEqual((await readdir(join(root, "out"))).sort(), ["bear 2.png", "bear 3.png", "bear.png"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("resolveExportImage only accepts existing image files", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-image-export-"));
  try {
    await writeFile(join(root, "bear.png"), "png");
    await writeFile(join(root, "notes.md"), "text");
    assert.equal(await resolveExportImage(root, "bear.png"), join(root, "bear.png"));
    assert.equal(await resolveExportImage("", join(root, "bear.png")), join(root, "bear.png"));
    await assert.rejects(resolveExportImage(root, "notes.md"), /not an image/);
    await assert.rejects(resolveExportImage(root, "missing.png"), /No image/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("copyImageToClipboard writes the image as one PNG clipboard item", async () => {
  const written = [];
  class ClipboardItem {
    constructor(items) {
      this.items = items;
    }
  }
  const electron = {
    nativeImage: { createFromPath: (path) => ({ isEmpty: () => path !== "bear.png", toPNG: () => Buffer.from("png bytes") }) },
    clipboard: { write: async (items) => written.push(...items) },
    ClipboardItem,
  };

  await copyImageToClipboard("bear.png", electron);

  assert.equal(written.length, 1);
  const blob = written[0].items["image/png"];
  assert.equal(blob.type, "image/png");
  assert.equal(Buffer.from(await blob.arrayBuffer()).toString(), "png bytes");
  await assert.rejects(copyImageToClipboard("missing.png", electron), /Could not read that image/);
  assert.equal(written.length, 1);
});
