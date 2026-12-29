import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findUnderRoot, inspectLocalPath, listInstalledEditors, resolveLocalPath } from "../electron/code/local-paths.mjs";
import { inlineCodeMenuItems, pathInsideRoot } from "../src/inlineCodeMenu.js";
import { readAppIcon } from "../electron/code/app-icons.mjs";

test("resolveLocalPath expands home, strips line suffixes and file URLs, and resolves against the chat folder", () => {
  assert.equal(resolveLocalPath("/tmp/fieldwork-reel/render.log"), "/tmp/fieldwork-reel/render.log");
  assert.equal(resolveLocalPath("~/Desktop/a.txt", "", "/Users/test"), "/Users/test/Desktop/a.txt");
  assert.equal(resolveLocalPath("src/App.jsx:4933", "/Users/test/app"), "/Users/test/app/src/App.jsx");
  assert.equal(resolveLocalPath("src/App.jsx:12:4", "/Users/test/app"), "/Users/test/app/src/App.jsx");
  assert.equal(resolveLocalPath("./notes.md", "/Users/test/app"), "/Users/test/app/notes.md");
  assert.equal(resolveLocalPath("file:///Users/test/My%20File.md"), "/Users/test/My File.md");
  assert.equal(resolveLocalPath("src/App.jsx"), "", "a relative path without a chat folder stays unresolved");
  assert.equal(resolveLocalPath("https://example.com/a.js"), "");
});

test("inspectLocalPath reports files, folders, and missing paths", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-paths-"));
  await mkdir(join(root, "src"));
  await writeFile(join(root, "src", "app.js"), "1\n");
  assert.deepEqual(await inspectLocalPath("src/app.js:3", root), { path: join(root, "src", "app.js"), exists: true, kind: "file" });
  assert.deepEqual(await inspectLocalPath("src", root), { path: join(root, "src"), exists: true, kind: "dir" });
  assert.deepEqual(await inspectLocalPath("gone.log", root), { path: join(root, "gone.log"), exists: false, kind: "" });
});

test("inspectLocalPath finds a bare file name deeper in the chat folder and prefers the newest copy", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-paths-"));
  const older = join(root, "audio", "auditions", "gary-alistair.mp3");
  const newer = join(root, "audio", "auditions", "v4-tagged", "gary-alistair.mp3");
  await mkdir(join(root, "audio", "auditions", "v4-tagged"), { recursive: true });
  await writeFile(older, "old");
  await writeFile(newer, "new");
  await utimes(older, new Date("2026-01-01"), new Date("2026-01-01"));
  assert.deepEqual(await inspectLocalPath("gary-alistair.mp3", root), { path: newer, exists: true, kind: "file" });
  assert.deepEqual(await inspectLocalPath("auditions/gary-alistair.mp3", root), { path: older, exists: true, kind: "file" }, "a partial path matches only files ending with it");

  await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
  await mkdir(join(root, ".cache"));
  await writeFile(join(root, "node_modules", "pkg", "hidden.mp3"), "dependency");
  await writeFile(join(root, ".cache", "hidden.mp3"), "cache");
  assert.equal((await inspectLocalPath("hidden.mp3", root)).exists, false, "dependency and hidden folders are not searched");
  assert.equal((await inspectLocalPath("../gary-alistair.mp3", join(root, "audio"))).exists, false, "paths that leave the chat folder are not searched for");
});

test("findUnderRoot stops at its folder budget", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-paths-"));
  await mkdir(join(root, "a", "b", "c"), { recursive: true });
  await writeFile(join(root, "a", "b", "c", "deep.txt"), "1");
  assert.deepEqual(await findUnderRoot("deep.txt", root), [join(root, "a", "b", "c", "deep.txt")]);
  assert.deepEqual(await findUnderRoot("deep.txt", root, { maxFolders: 2 }), []);
});

test("listInstalledEditors finds known editor apps and skips other platforms", async () => {
  const apps = await mkdtemp(join(tmpdir(), "orbit-apps-"));
  await mkdir(join(apps, "Cursor.app"));
  await mkdir(join(apps, "Zed.app"));
  const editors = await listInstalledEditors({ platform: "darwin", folders: [apps] });
  assert.deepEqual(editors.map((editor) => editor.id), ["cursor", "zed"]);
  assert.equal(editors[0].appPath, join(apps, "Cursor.app"));
  assert.deepEqual(await listInstalledEditors({ platform: "linux", folders: [apps] }), []);
});

test("an existing file gets open, reveal, editor, copy, and add-to-message actions", () => {
  const items = inlineCodeMenuItems({
    text: "src/App.jsx",
    target: { path: "/Users/test/app/src/App.jsx", exists: true, kind: "file" },
    root: "/Users/test/app",
    editors: [{ id: "cursor", name: "Cursor" }],
    canOpenInOutpost: true,
    canAddToMessage: true,
  });
  assert.deepEqual(items.map((item) => item.label), ["Open", "Open in Outpost", "Reveal in Finder", "Open in Cursor", "Copy path", "Copy relative path", "Add to message"]);
  assert.equal(items.find((item) => item.id === "copy-path").value, "/Users/test/app/src/App.jsx");
  assert.equal(items.find((item) => item.id === "copy-relative-path").value, "src/App.jsx");
});

test("files outside the chat folder skip Open in Outpost and Copy relative path", () => {
  const items = inlineCodeMenuItems({
    text: "/tmp/fieldwork-reel/render.log",
    target: { path: "/tmp/fieldwork-reel/render.log", exists: true, kind: "file" },
    root: "/Users/test/app",
    editors: [{ id: "cursor", name: "Cursor" }, { id: "vscode", name: "VS Code" }],
    canOpenInOutpost: true,
    canAddToMessage: true,
  });
  assert.deepEqual(items.map((item) => item.label), ["Open", "Reveal in Finder", "Open in", "Copy path", "Add to message"]);
  assert.deepEqual(items.find((item) => item.id === "open-in").submenu.map((item) => item.label), ["Cursor", "VS Code"]);
});

test("folders open in Finder, missing paths copy only, and other code copies", () => {
  const folder = inlineCodeMenuItems({ text: "/tmp/reel", target: { path: "/tmp/reel", exists: true, kind: "dir" } });
  assert.deepEqual(folder.map((item) => item.label), ["Open in Finder", "Copy path"]);
  const missing = inlineCodeMenuItems({ text: "/tmp/gone.log", target: { path: "/tmp/gone.log", exists: false, kind: "" } });
  assert.deepEqual(missing.map((item) => [item.label, item.value]), [["Copy path", "/tmp/gone.log"]]);
  const command = inlineCodeMenuItems({ text: "npm run build" });
  assert.deepEqual(command.map((item) => [item.label, item.value]), [["Copy", "npm run build"]]);
});

test("absolute and home paths with spaces get the path menu when they exist", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit paths "));
  const file = join(root, "Acme LLC", "permission-request.pdf");
  await mkdir(join(root, "Acme LLC"));
  await writeFile(file, "pdf");
  assert.equal(resolveLocalPath("~/Docs/Acme LLC/a.pdf", "", "/Users/test"), "/Users/test/Docs/Acme LLC/a.pdf");
  const target = await inspectLocalPath(file);
  assert.deepEqual(target, { path: file, exists: true, kind: "file" });
  const items = inlineCodeMenuItems({ text: file, target, editors: [] });
  assert.deepEqual(items.map((item) => item.label), ["Open", "Reveal in Finder", "Copy path"]);
  const command = inlineCodeMenuItems({ text: "/usr/bin/env node", target: { path: "/usr/bin/env node", exists: false, kind: "" } });
  assert.deepEqual(command.map((item) => [item.label, item.value]), [["Copy", "/usr/bin/env node"]], "a missing spaced path is treated as plain code");
  assert.deepEqual(inlineCodeMenuItems({ text: "npm run build" }).map((item) => item.label), ["Copy"]);
});

test("listInstalledEditors lists Finder, editors, then terminals with their kind", async () => {
  const apps = await mkdtemp(join(tmpdir(), "orbit-apps-"));
  for (const name of ["Terminal.app", "Ghostty.app", "Visual Studio Code.app", "Finder.app"]) await mkdir(join(apps, name));
  const found = await listInstalledEditors({ platform: "darwin", folders: [apps] });
  assert.deepEqual(found.map((item) => [item.id, item.kind]), [["finder", "finder"], ["vscode", "editor"], ["ghostty", "terminal"], ["terminal", "terminal"]]);
});

test("Open in skips Finder everywhere and terminals for files", () => {
  const apps = [{ id: "finder", name: "Finder", kind: "finder" }, { id: "vscode", name: "VS Code", kind: "editor" }, { id: "ghostty", name: "Ghostty", kind: "terminal" }];
  const file = inlineCodeMenuItems({ text: "src/App.jsx", target: { path: "/Users/test/app/src/App.jsx", exists: true, kind: "file" }, root: "/Users/test/app", editors: apps });
  assert.ok(file.some((item) => item.label === "Open in VS Code"), "one editor left, so it gets a direct row");
  assert.ok(!file.some((item) => item.id === "open-in"));
  const folder = inlineCodeMenuItems({ text: "/tmp/reel", target: { path: "/tmp/reel", exists: true, kind: "dir" }, editors: apps });
  assert.deepEqual(folder.find((item) => item.id === "open-in").submenu.map((item) => item.label), ["VS Code", "Ghostty"]);
});

test("Ghostty opens a new window started in the folder; other apps get the folder as a document", async () => {
  const source = await readFile(new URL("../electron/code/local-paths.mjs", import.meta.url), "utf8");
  assert.match(source, /editor\.id === "ghostty" \? \["-na", editor\.appPath, "--args", `--working-directory=\$\{path\}`\] : \["-a", editor\.appPath, path\]/);
});

test("pathInsideRoot only matches paths under the folder", () => {
  assert.equal(pathInsideRoot("/Users/test/app/src/a.js", "/Users/test/app/"), "src/a.js");
  assert.equal(pathInsideRoot("/Users/test/app-2/a.js", "/Users/test/app"), "");
  assert.equal(pathInsideRoot("/Users/test/app/a.js", ""), "");
});

test("inline code in chat replies opens the path menu and chats can add paths to the composer", async () => {
  const [messageText, app, main, preload] = await Promise.all([
    readFile(new URL("../src/MessageText.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8"),
  ]);
  assert.match(messageText, /onContextMenu=\{menu\.openMenu\}/);
  assert.match(messageText, /await inspectLocalPath\(\{ path: text, root: fileRoot \}\)/, "the path is checked before the menu opens");
  assert.match(messageText, /\{menu\.element\}/, "the menu renders beside the code so its clicks do not reach the code's open handler");
  assert.match(app, /<MessageCodeActionsContext\.Provider value=\{messageCodeActions\}>/);
  assert.match(main, /ipcMain\.handle\("outpost:reveal-local-path"/);
  assert.match(main, /shell\.showItemInFolder\(target\.path\)/);
  assert.match(main, /openLocalPathWithEditor\(target\.path, request\.editorId\)/, "editors open by id so the renderer cannot launch arbitrary apps");
  assert.match(preload, /inspectLocalPath: \(request\) => ipcRenderer\.invoke\("outpost:inspect-local-path", request\)/);
});

test("readAppIcon draws the real app icon on macOS and returns nothing elsewhere", async () => {
  assert.equal(await readAppIcon("/Applications/Anything.app", { platform: "linux" }), "");
  assert.equal(await readAppIcon("", { platform: "darwin" }), "");
  const source = await readFile(new URL("../electron/code/app-icons.mjs", import.meta.url), "utf8");
  assert.match(source, /NSWorkspace\.sharedWorkspace\.iconForFile\(argv\[0\]\)/, "the same icon Finder and the Dock show");
});
