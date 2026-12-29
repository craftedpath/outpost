import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listCodeDirectory, MAX_CODE_WRITE_CHARS, readCodeFile, readCodeImage, writeCodeFile } from "../electron/code/code-files.mjs";

async function folder() {
  const root = await mkdtemp(join(tmpdir(), "orbit-files-"));
  await writeFile(join(root, "README.md"), "# Demo\n");
  await mkdir(join(root, "src"));
  await writeFile(join(root, "src", "app.js"), "export const n = 1;\n");
  await mkdir(join(root, "node_modules"));
  await writeFile(join(root, "node_modules", "skip.js"), "nope\n");
  await mkdir(join(root, ".git"));
  await writeFile(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
  await writeFile(join(root, ".DS_Store"), "meta");
  return root;
}

test("listCodeDirectory skips ignored folders and sorts directories first", async () => {
  const root = await folder();
  const listed = await listCodeDirectory(root, ".");
  assert.equal(listed.path, ".");
  assert.deepEqual(listed.entries.map((entry) => entry.name), ["src", "README.md"]);
  assert.equal(listed.entries[0].kind, "dir");
  assert.equal(listed.entries[0].path, "src");
  assert.equal(listed.entries[1].kind, "file");
});

test("readCodeFile and writeCodeFile stay inside the opened codebase", async () => {
  const root = await folder();
  const read = await readCodeFile(root, "src/app.js");
  assert.equal(read.binary, false);
  assert.match(read.contents, /export const n = 1/);

  const written = await writeCodeFile(root, "notes.md", "hello\n");
  assert.equal(written.path, "notes.md");
  assert.equal(await readFile(join(root, "notes.md"), "utf8"), "hello\n");

  const nested = await listCodeDirectory(root, "src");
  assert.deepEqual(nested.entries.map((entry) => entry.path), ["src/app.js"]);

  await assert.rejects(() => readCodeFile(root, "../secret"), /outside the codebase/);
  await assert.rejects(() => listCodeDirectory(root, "../"), /outside the codebase/);
  await assert.rejects(() => listCodeDirectory(join(root, "missing-root"), "."), /That folder is missing/);
  await assert.rejects(() => writeCodeFile(root, "huge.txt", "x".repeat(MAX_CODE_WRITE_CHARS + 1)), /too large/);
});

test("binary files are not returned as editable text", async () => {
  const root = await folder();
  await writeFile(join(root, "icon.bin"), Buffer.from([0, 1, 2, 3, 0, 9]));
  const binary = await readCodeFile(root, "icon.bin");
  assert.equal(binary.binary, true);
  assert.equal(binary.contents, "");
});

test("readCodeImage returns images as data urls for chat previews", async () => {
  const root = await folder();
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  await mkdir(join(root, "art", "tracks"), { recursive: true });
  await writeFile(join(root, "art", "tracks", "reef.png"), png);

  const relative = await readCodeImage(root, "art/tracks/reef.png");
  assert.equal(relative.mimeType, "image/png");
  assert.equal(relative.dataUrl, `data:image/png;base64,${png.toString("base64")}`);

  const absolute = await readCodeImage("", join(root, "art", "tracks", "reef.png"));
  assert.equal(absolute.dataUrl, relative.dataUrl);

  await assert.rejects(() => readCodeImage(root, "README.md"), /not an image/);
  await assert.rejects(() => readCodeImage(root, "../reef.png"), /outside the codebase/);
  await assert.rejects(() => readCodeImage(root, "art/missing.png"), /No file/);
  await assert.rejects(() => readCodeImage("", "art/tracks/reef.png"), /Choose a codebase folder/);
});

test("previewing a huge file reads only its start", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-large-file-"));
  await writeFile(join(root, "huge.log"), "x".repeat(5_000_000));
  const read = await readCodeFile(root, "huge.log");
  assert.equal(read.truncated, true);
  assert.equal(read.size, 5_000_000);
  assert.equal(read.contents.length, 200_000);
  const small = await readCodeFile(root, "huge.log".replace("huge", "small")).catch(() => null);
  assert.equal(small, null);
  await writeFile(join(root, "small.txt"), "héllo");
  assert.deepEqual({ ...(await readCodeFile(root, "small.txt")) }, { path: "small.txt", binary: false, size: 6, contents: "héllo", truncated: false });
});
