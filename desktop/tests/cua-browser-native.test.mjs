import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import "./fixtures/quiet-electron.mjs";

// Opt in on a permission-granted macOS host. This opens a new Cua-owned profile.
test("Cua controls an isolated browser tab through Outpost's embedded service", { skip: process.env.ORBIT_CUA_NATIVE_BROWSER !== "1", timeout: 120_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-cua-browser-"));
  const saved = [];
  const server = createServer(async (request, response) => {
    if (request.url === "/save" && request.method === "POST") {
      let value = "";
      for await (const chunk of request) value += chunk;
      saved.push(value);
      response.end("saved");
      return;
    }
    response.setHeader("Content-Type", "text/html");
    response.end('<title>Cua form fixture</title><label>Name <input id="name"></label><button id="save" onclick="fetch(\'/save\',{method:\'POST\',body:document.querySelector(\'input\').value}).then(() => document.querySelector(\'output\').textContent=\'Saved\')">Save</button><output></output>');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const serviceUrl = new URL("../electron/computers/cua-service.mjs", import.meta.url).href;
  const binary = new URL(`../build/cua/darwin-${process.arch}/cua-driver`, import.meta.url).pathname;
  await writeFile(join(directory, "main.mjs"), `
    import {app} from 'electron';
    import {createCuaService} from ${JSON.stringify(serviceUrl)};
    globalThis.ready = app.whenReady().then(async () => {
      globalThis.service = createCuaService({binaryPath:${JSON.stringify(binary)},hostBundleId:'org.electronjs.Electron',enabled:()=>true,paused:()=>globalThis.paused===true,browserProfile:{mode:'isolated_new'}});
      globalThis.runtime = await service.runtime();
      return { ...(await service.status()), tools: runtime.tools.map((tool) => tool.name) };
    });
  `);
  let application;
  try {
    application = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.mjs"), `--user-data-dir=${directory}/profile`] });
    const status = await application.evaluate(() => globalThis.ready);
    assert.equal(status.ready, true, JSON.stringify(status));
    assert.equal(status.running, true, JSON.stringify(status));
    const call = (name, args = {}) => application.evaluate(async (_electron, { name, args }) => {
      const value = await globalThis.runtime.executeTool(name, args);
      return { ...value, imageDataUrl: value.imageDataUrl ? "present" : undefined };
    }, { name, args });
    const opened = JSON.parse((await call("cua_browser_open")).text);
    assert.equal(opened.isError, false, JSON.stringify(opened));
    assert.ok(Array.isArray(opened.windows), JSON.stringify(opened).slice(0, 3000));
    const bound = opened.windows[0];
    assert.ok(bound?.target_id, JSON.stringify(opened));
    const tab = bound.tabs.find((item) => item.active === true) || bound.tabs[0];
    assert.ok(tab?.tab_id, JSON.stringify(bound));
    const target = { target_id: bound.target_id, tab_id: tab.tab_id };
    const cdp = async (method, params = {}) => {
      const result = await call("cua_browser_cdp", { ...target, method, params });
      const value = JSON.parse(result.text);
      assert.equal(value.isError, false, JSON.stringify(value).slice(0, 3000));
      return { ...value, image: result.imageDataUrl };
    };
    const outline = async () => (await cdp("Accessibility.getFullAXTree")).result.outline;
    const nodeOf = (text, control) => {
      const id = Number(text.match(new RegExp(`\\[(\\d+)\\] ${control}`))?.[1]);
      assert.ok(id, text.slice(0, 3000));
      return id;
    };
    await cdp("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    let page = "";
    for (let attempt = 0; attempt < 20 && !/button "Save"/.test(page); attempt++) { page = await outline(); await new Promise((resolve) => setTimeout(resolve, 100)); }
    assert.match(page, /Cua form fixture/);
    assert.equal((await cdp("Page.captureScreenshot", { format: "png" })).image, "present");
    await cdp("DOM.focus", { backendNodeId: nodeOf(page, 'textbox "Name"') });
    await cdp("Input.insertText", { text: "Outpost native test" });
    page = await outline();
    assert.match(page, /textbox "Name".* value="Outpost native test"/);
    const { model } = (await cdp("DOM.getBoxModel", { backendNodeId: nodeOf(page, 'button "Save"') })).result;
    const point = { x: (model.content[0] + model.content[4]) / 2, y: (model.content[1] + model.content[5]) / 2, button: "left", clickCount: 1 };
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...point });
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...point });
    for (let attempt = 0; attempt < 20 && saved.length === 0; attempt++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(saved, ["Outpost native test"]);
    assert.match(await outline(), /textbox "Name".* value="Outpost native test"/);
    const refreshed = JSON.parse((await call("cua_get_browser_state", { target_id: target.target_id })).text);
    assert.equal(refreshed.target_id, target.target_id, JSON.stringify(refreshed));
    assert.ok(refreshed.tabs.some((item) => item.tab_id === target.tab_id && item.title === "Cua form fixture"), JSON.stringify(refreshed));
    const native = JSON.parse((await call("cua_get_window_state", { target_id: target.target_id })).text);
    assert.ok(native.elements?.length > 0, JSON.stringify(native).slice(0, 3000));
    assert.ok(native.elements.every((element) => element.element_token), "native elements carry tokens");
    await application.evaluate(() => { globalThis.paused = true; });
    await assert.rejects(cdp("Runtime.evaluate", { expression: "1" }), /paused/i);
    await application.evaluate(() => { globalThis.paused = false; });
  } finally {
    if (application) {
      await application.evaluate(() => globalThis.service?.dispose()).catch(() => {});
      await application.close();
    }
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});
