import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { chooseDevCodebaseFolder, chooseFolderDialogOptions, chooseFolderScript, chooseFolderWithOsascript, nearestExistingFolder, normalizeFolderPath, resolveCodebaseFolder } from "../electron/code/choose-folder.mjs";

test("folder paths drop trailing slashes", () => {
  assert.equal(normalizeFolderPath("/Users/me/Orbit/"), "/Users/me/Orbit");
  assert.equal(normalizeFolderPath("  /tmp/app  "), "/tmp/app");
});

test("resolveCodebaseFolder accepts existing absolute directories", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-folder-"));
  assert.equal(await resolveCodebaseFolder(`${root}/`), root);
  await assert.rejects(() => resolveCodebaseFolder("relative/path"), /absolute folder path/);
  const file = join(root, "readme.txt");
  await writeFile(file, "hi");
  await assert.rejects(() => resolveCodebaseFolder(file), /not a folder/);
});

test("osascript cancel is treated as no selection", async () => {
  const canceled = await chooseFolderWithOsascript({
    execFileImpl: async () => {
      const error = new Error("User canceled.");
      error.code = 1;
      throw error;
    },
  });
  assert.equal(canceled, null);
  const chosen = await chooseFolderWithOsascript({
    execFileImpl: async () => ({ stdout: "/Users/me/Orbit/\n" }),
  });
  assert.equal(chosen, "/Users/me/Orbit");
});

test("dev folder picker uses osascript on macOS and otherwise asks for a path", async () => {
  const mac = await chooseDevCodebaseFolder({
    platform: "darwin",
    choose: async () => "/Users/me/Orbit",
  });
  assert.deepEqual(mac, { path: "/Users/me/Orbit" });
  const canceled = await chooseDevCodebaseFolder({
    platform: "darwin",
    choose: async () => null,
  });
  assert.deepEqual(canceled, { path: "" });
  const linux = await chooseDevCodebaseFolder({ platform: "linux", choose: async () => "/tmp" });
  assert.deepEqual(linux, { needsPath: true });
});

test("vite serve exposes code folder and git endpoints", async () => {
  const vite = await readFile(new URL("../vite.config.mjs", import.meta.url), "utf8");
  const plugin = await readFile(new URL("../scripts/code-dev-plugin.mjs", import.meta.url), "utf8");
  const host = await readFile(new URL("../src/codeHost.js", import.meta.url), "utf8");
  assert.match(vite, /codeDevPlugin\(\)/);
  assert.match(plugin, /\/api\/code\/choose-workspace/);
  assert.match(plugin, /\/api\/code\/git-status/);
  assert.match(plugin, /\/api\/code\/list/);
  assert.match(plugin, /\/api\/code\/read/);
  assert.match(plugin, /\/api\/code\/write/);
  assert.match(host, /export async function pickCodebaseFolder/);
  assert.match(host, /\/api\/code\/choose-workspace/);
  assert.match(host, /export function listCodeDirectory/);
});

test("the folder picker opens at the closest folder that still exists", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-picker-"));
  assert.equal(await nearestExistingFolder(join(root, "Renamed", "Deeper")), root);
  assert.equal(await nearestExistingFolder(`${root}/`), root);
  assert.equal(await nearestExistingFolder("relative"), "");
  assert.deepEqual(await chooseFolderDialogOptions({ defaultPath: join(root, "Gone"), message: "Choose the new folder for Gone." }), {
    properties: ["openDirectory", "createDirectory"],
    defaultPath: root,
    message: "Choose the new folder for Gone.",
    buttonLabel: "Choose",
  });
  assert.deepEqual(await chooseFolderDialogOptions(), { properties: ["openDirectory", "createDirectory"] });

  assert.match(chooseFolderScript(), /choose folder with prompt "Open a codebase"\)/);
  assert.match(chooseFolderScript({ prompt: "Pick \"it\"", defaultPath: "/Users/me/iOS" }), /prompt "Pick \\"it\\"" default location \(POSIX file "\/Users\/me\/iOS"\)/);
  let script = "";
  await chooseFolderWithOsascript({ defaultPath: join(root, "Gone"), execFileImpl: async (_command, args) => { script = args[1]; return { stdout: "" }; } });
  assert.ok(script.includes(`default location (POSIX file "${root}")`));
  let passed = null;
  await chooseDevCodebaseFolder({ platform: "darwin", defaultPath: "/Users/me/iOS", message: "Pick", choose: async (options) => { passed = options; return "/x"; } });
  assert.deepEqual(passed, { defaultPath: "/Users/me/iOS", message: "Pick" });
});
