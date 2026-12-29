import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { createCuaService } from "../electron/computers/cua-service.mjs";

// Opt in on a permission-granted macOS host. This opens only a new Cua-owned profile.
test("real Cua dropdown, date, save, edit and reload persist exact form values", { skip: process.env.ORBIT_CUA_WORKFLOWS !== "1", timeout: 120_000 }, async () => {
  const html = await readFile(new URL("./fixtures/cua-work-queue.html", import.meta.url));
  let records = [];
  let saves = 0;
  const server = http.createServer(async (request, response) => {
    if (request.url === "/records") {
      response.setHeader("Content-Type", "application/json");
      if (request.method === "POST") {
        let body = "";
        for await (const chunk of request) body += chunk;
        const record = JSON.parse(body);
        saves++;
        if (record.id === null) { record.id = records.length + 1; records.push(record); }
        else records = records.map((existing) => existing.id === record.id ? record : existing);
      }
      response.end(JSON.stringify(records));
    } else { response.setHeader("Content-Type", "text/html"); response.end(html); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  let paused = false;
  const service = createCuaService({ binaryPath: new URL(`../build/cua/darwin-${process.arch}/cua-driver`, import.meta.url).pathname, enabled: () => true, paused: () => paused, browserProfile: { mode: "isolated_new" } });
  try {
    const runtime = await service.runtime();
    const call = async (name, args) => {
      const result = JSON.parse((await runtime.executeTool(name, args)).text);
      assert.equal(result.isError, false, JSON.stringify(result));
      assert.notEqual(result.effect, "refused", JSON.stringify(result));
      return result;
    };
    const opened = await call("cua_browser_open");
    const window = opened.windows[0];
    const target = { target_id: window.target_id, tab_id: window.tabs[0].tab_id };
    const cdp = async (method, params = {}) => (await call("cua_browser_cdp", { ...target, method, params })).result;
    const outline = async () => (await cdp("Accessibility.getFullAXTree")).outline;
    /** The current backendNodeId of a control, read fresh for every action. */
    const node = async (name) => {
      for (let attempt = 0; attempt < 20; attempt++) {
        const found = (await outline()).split("\n").map((line) => line.match(/^\s*\[(\d+)\] (button|textbox|combobox|Date) (".*?")(?= |$)/)).find((match) => match && JSON.parse(match[3]) === name);
        if (found) return { backendNodeId: Number(found[1]) };
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.fail(`Missing control: ${name}\n${await outline()}`);
    };
    const run = async (name, functionDeclaration) => {
      const { object } = await cdp("DOM.resolveNode", await node(name));
      return (await cdp("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration, returnByValue: true })).result.value;
    };
    const click = (name) => run(name, "function () { this.click(); }");
    const fill = async (name, text) => { await run(name, "function () { this.focus(); this.select(); }"); await cdp("Input.insertText", { text }); };
    const keys = async (name, text) => {
      await cdp("DOM.focus", await node(name));
      for (const key of text) {
        await cdp("Input.dispatchKeyEvent", { type: "keyDown", key, text: key });
        await cdp("Input.dispatchKeyEvent", { type: "keyUp", key });
      }
    };
    await cdp("Page.navigate", { url });
    await click("New task");
    await fill("Title", "Review landing page");
    await keys("Owner", "Jordan");
    await keys("Priority", "High");
    await keys("Due date", "10052026");
    await fill("Notes", "Check mobile signup flow");
    await click("Save task");
    await click("Edit Review landing page");
    await fill("Notes", "Check mobile signup flow and confirmation email");
    await click("Save task");
    await cdp("Page.navigate", { url });
    await click("Edit Review landing page");
    const expected = { id: 1, title: "Review landing page", owner: "Jordan", priority: "High", due: "2026-10-05", notes: "Check mobile signup flow and confirmation email" };
    assert.deepEqual(records, [expected]);
    assert.equal(saves, 2);
    for (const [name, value] of [["Title", expected.title], ["Owner", expected.owner], ["Priority", expected.priority], ["Due date", expected.due], ["Notes", expected.notes]]) assert.equal(await run(name, "function () { return this.value; }"), value, name);
    paused = true;
    await assert.rejects(outline(), /paused/);
    paused = false;
    const controller = new AbortController(); controller.abort();
    await assert.rejects(runtime.executeTool("cua_browser_cdp", { ...target, method: "Page.navigate", params: { url } }, { signal: controller.signal }), /abort/i);
    await service.stop();
    await assert.rejects(runtime.executeTool("cua_get_browser_state", { target_id: target.target_id }), /exact target/);
  } finally { await service.dispose(); await new Promise((resolve) => server.close(resolve)); }
});
