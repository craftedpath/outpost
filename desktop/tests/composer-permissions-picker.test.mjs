import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const picker = await readFile(new URL("../src/ComposerPermissionsPicker.jsx", import.meta.url), "utf8");
const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
const preload = await readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8");
const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
const piTools = await readFile(new URL("../electron/ai/pi-tools.mjs", import.meta.url), "utf8");
const permissionFlow = await readFile(new URL("../electron/ai/permission-flow.mjs", import.meta.url), "utf8");
const plugin = await readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8");
const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

test("the composer shield offers ChatGPT-style approval modes", () => {
  assert.match(picker, /label: "Ask for approval"/);
  assert.match(picker, /label: "Approve for me"/);
  assert.match(picker, /label: "Full access"/);
  assert.match(picker, /Icon: HandPalm/);
  assert.match(picker, /Icon: ShieldCheck/);
  assert.match(picker, /Icon: ShieldWarning/);
  assert.match(picker, /const TriggerIcon = selected\.Icon/);
  assert.doesNotMatch(picker, /Chat only/);
  assert.doesNotMatch(picker, /Request permission/);
  assert.match(app, /toolMode: "review"/);
  assert.match(app, /livePermission: event\.type === "tool\.permission"/);
  assert.match(app, /if \(message\.livePermission\)/);
  assert.match(app, /message\.livePermission\s*\?\s*conversation\.messages\.filter/);
  assert.match(preload, /answerPermission: \(request\) => ipcRenderer\.invoke\("outpost:answer-permission"/);
  assert.match(main, /ipcMain\.handle\("outpost:answer-permission"/);
  assert.match(piTools, /permissionRequestEvent\(/);
  assert.match(permissionFlow, /type: "tool\.permission"/);
  assert.match(plugin, /\/api\/ai\/answer-permission/);
  assert.match(plugin, /toolPermissions\.answer/);
  assert.match(styles, /grid-template-columns: 22px minmax\(0,1fr\) 18px/);
  assert.match(styles, /\.composer-permissions\.is-full \.composer-permissions__trigger \{ color: var\(--warning\); \}/);
});
