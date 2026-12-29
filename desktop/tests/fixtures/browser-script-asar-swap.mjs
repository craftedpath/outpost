// Electron main process for browser-script-electron.test.mjs. It reproduces Outpost.app
// being replaced while it runs: the browser script runtime loads from an asar, the
// archive is overwritten with a build whose files sit 5 bytes later, and new script
// windows are created afterwards. Prints one JSON line prefixed with RESULT.
import { app, BrowserWindow, ipcMain } from "electron";
import originalFs from "original-fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [workDirectory] = process.argv.slice(-1);
const sourceDirectory = join(fileURLToPath(new URL(".", import.meta.url)), "../../electron/computers");
const FILES = ["browser-script-api.mjs", "browser-script-preload.cjs", "browser-script-runner.mjs", "browser-script-source.mjs", "browser-script.html", "browser-script.mjs"];
const PREFIX = "Error invoking remote method 'outpost-browser:script-operation': ";

/** A minimal asar writer: an 8-byte size pickle, a JSON header pickle, then file bytes. */
function asar(files) {
  let offset = 0;
  const entries = {};
  const bodies = [];
  for (const [name, body] of files) {
    entries[name] = { size: body.length, offset: String(offset) };
    bodies.push(body);
    offset += body.length;
  }
  const json = Buffer.from(JSON.stringify({ files: { electron: { files: { computers: { files: entries } } } } }));
  const padded = Math.ceil(json.length / 4) * 4;
  const header = Buffer.alloc(8 + padded);
  header.writeUInt32LE(4 + padded, 0);
  header.writeUInt32LE(json.length, 4);
  json.copy(header, 8);
  const size = Buffer.alloc(8);
  size.writeUInt32LE(4, 0);
  size.writeUInt32LE(header.length, 4);
  return Buffer.concat([size, header, ...bodies]);
}
const build = (padding) =>
  asar([
    ["a-padding.mjs", Buffer.from(`//${"x".repeat(padding)}\n`)],
    ...FILES.map((name) => [name, originalFs.readFileSync(join(sourceDirectory, name))]),
  ]);

const archive = join(workDirectory, "app.asar");
const computers = join(archive, "electron/computers");
originalFs.writeFileSync(archive, build(500));
const { createBrowserScriptRunner } = await import(join(computers, "browser-script.mjs"));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** What a window built straight from the archive's preload sees, as Outpost's runner did before. */
async function rawBridge() {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { preload: join(computers, "browser-script-preload.cjs"), sandbox: true, contextIsolation: true, partition: `raw-${Math.random()}` },
  });
  let crashed = false;
  window.webContents.on("render-process-gone", () => { crashed = true; });
  await window.loadURL("data:text/html,<title>raw</title>");
  const probe = window.webContents
    .executeJavaScript(`(async () => { try { await window.outpostBrowserScript.invoke("not-a-run", "tabs", {}); return "resolved"; } catch (error) { return error.message; } })()`)
    .catch((error) => `rejected: ${error.message}`);
  const outcome = await Promise.race([probe, wait(3000).then(() => (crashed ? "renderer crashed" : "hung"))]);
  window.destroy();
  return crashed ? "renderer crashed" : outcome;
}

app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const events = [];
  const runner = createBrowserScriptRunner({ execute: async () => ({ enabled: true, paused: false, busy: false, tabs: [] }) }, {
    timeoutMs: 8000,
    log: (event, details) => events.push({ event, ...details }),
  });
  const probe = "const state = await browser.tabs(); text('tabs ' + state.tabs.length);";
  const run = (scope) => runner.execute(probe, { scope }).then((result) => result.text, (error) => `THROWN ${error.message}`);
  const result = { before: await run("before"), rawBefore: await rawBridge() };
  originalFs.writeFileSync(archive, build(505));
  result.rawAfter = await rawBridge();
  result.afterNewWindow = await run("after");
  result.afterAnotherWindow = await run("after-2");
  result.resets = events.filter((entry) => entry.event === "runtime-reset").length;
  result.prefix = PREFIX;
  runner.dispose();
  ipcMain.removeHandler("outpost-browser:script-operation");
  process.stdout.write(`RESULT${JSON.stringify(result)}\n`);
  app.exit(0);
});
