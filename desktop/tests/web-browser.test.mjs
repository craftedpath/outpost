import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWebBrowser, createWebBrowserScriptRunner } from "../electron/computers/web-browser.mjs";
import { createBrowserToolRuntime } from "../electron/computers/browser-tools.mjs";

async function chromiumInstalled() {
  try {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch();
    await browser.close();
    return true;
  } catch {
    return false;
  }
}
const skip = (await chromiumInstalled()) ? false : "Playwright Chromium is not installed";

test("a shared preview stays visible, reloads on revision and follows the next QA route in one tab", { skip, timeout: 30000 }, async () => {
  let revision = 1;
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(`<title>Tiles</title><h1>${request.url} revision ${revision}</h1><label>Name<input></label>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const first = origin + "/__qa/app-icon";
  const next = origin + "/__qa/icon-angles?angle=D7#tiles";
  const directory = await mkdtemp(join(tmpdir(), "outpost-preview-"));
  const web = createWebBrowser({ profileDir: join(directory, "profile") });
  const events = [];
  const stop = web.subscribe(message => events.push(message));
  const { service } = web;
  const open = async (turn, url) => {
    service.verifyPreview(turn, "tiles", url);
    return service.execute("open", { turn, scope: "folder", url }, { sandbox: "tiles" });
  };
  try {
    const { tabId } = await open("one", first);
    await open("one", origin + "/temporary");
    await service.endTurn("one", { reply: `[See the icons](${first})` });
    assert.deepEqual(service.list().tabs.map(tab => tab.id), [tabId]);
    assert.deepEqual(events.find(event => event.type === "preview"), { type: "preview", tabId, sandbox: "tiles" });
    revision++;
    const [a, b] = await Promise.all([open("two", first), open("two", first)]);
    assert.equal(a.tabId, tabId);
    assert.equal(b.tabId, tabId);
    assert.match(a.snapshot, /app-icon revision 2/);
    await service.endTurn("two", { reply: first });
    const moved = await open("three", next);
    assert.equal(moved.tabId, tabId);
    assert.match(moved.snapshot, /icon-angles/);
    await service.endTurn("three", { reply: next });
    assert.equal(events.filter(event => event.type === "open" && event.url.includes("/__qa/")).length, 1);
    assert.equal(events.filter(event => event.type === "preview").length, 3);
    assert.deepEqual(service.agentTabs(), {});
    await service.execute("act", { tabId, kind: "fill", target: { role: "textbox", name: "Name" }, text: "draft", observationId: moved.observationId });
    const fresh = await open("four", first);
    assert.notEqual(fresh.tabId, tabId, "leave unsaved input alone");
    assert.match((await service.execute("inspect", { tabId })).snapshot, /draft/);
  } finally {
    stop();
    await web.dispose();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test("the web build's agent browser streams a live tab, moves the cursor, and runs browser_execute", { skip, timeout: 60000 }, async () => {
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html");
    if (request.url === "/?editor") return response.end(`<title>Editor</title><script>addEventListener("beforeunload", event => event.preventDefault())</script>`);
    if (request.url === "/?temporary") return response.end('<title>Filters</title><input type="range"><input type="color">');
    response.end(`<title>Web fixture</title><label>Search<input></label><button onclick="document.querySelector('output').textContent='Clicked '+document.querySelector('input').value">Go</button><output></output>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const directory = await mkdtemp(join(tmpdir(), "orbit-web-browser-"));
  const web = createWebBrowser({ profileDir: join(directory, "profile") });
  const scripts = createWebBrowserScriptRunner(web.service, { timeoutMs: 20000 });
  const messages = [];
  const stop = web.subscribe((message) => messages.push(message));
  try {
    const tools = createBrowserToolRuntime(web.service, { scope: "pane-1", sandbox: "chat", turn: "first", scriptRunner: scripts });
    assert.ok(tools.tools.some((tool) => tool.name === "browser_execute"), "web runs get the batched script tool");
    const opened = JSON.parse((await tools.executeTool("browser_open", { url, group: "Travel" })).text);
    assert.equal(opened.error, undefined, opened.error);
    assert.equal(opened.source, "outpost-web");
    assert.equal(opened.scope, "pane-1");
    assert.deepEqual(messages.find((event) => event.type === "open"), { type: "open", tabId: opened.tabId, scope: "pane-1", url, title: "", group: { id: JSON.stringify(["chat", "travel"]), name: "Travel", automatic: false } });

    const result = await tools.executeTool("browser_execute", {
      code: `const tab = browser.getTab(); await tab.getByLabel('Search').fill('web'); await tab.getByRole('button', { name: 'Go' }).click(); text(await tab.getByText(/Clicked/).innerText());`,
    });
    assert.equal(result.error, undefined, result.error);
    assert.equal(result.text, "Clicked web");
    const pointers = messages.filter((message) => message.type === "pointer");
    assert.deepEqual(pointers.map((pointer) => pointer.kind), ["click", "click"]);
    assert.ok(messages.some((message) => message.type === "activity" && message.tabId === opened.tabId), "each action asks the pane to show the tab");
    const frame = messages.findLast((message) => message.type === "frame");
    assert.ok(frame?.data.length > 100 && frame.width > 0 && frame.height > 0, "the tab streams screencast frames");

    const offline = await tools.executeTool("browser_execute", { code: `text(typeof fetch === 'function' ? await fetch(${JSON.stringify(url)}).then(() => 'reached', () => 'blocked') : 'none');` });
    assert.equal(offline.text, "blocked", "scripts run offline, away from the dev server");

    const temp = await tools.executeTool("browser_open", { url: url + "?temporary" });
    await web.service.endTurn("first");
    assert.ok(messages.some(event => event.type === "close" && event.tabId === temp.observation.tabId));
    const next = createBrowserToolRuntime(web.service, { scope: "pane-1", sandbox: "chat", turn: "next", scriptRunner: scripts });
    const resumed = await next.executeTool("browser_execute", {
      code: `const page = await browser.open(${JSON.stringify(url)}); text(await page.getByLabel("Search").inputValue());`,
    });
    assert.equal(resumed.text, "web");
    assert.equal(web.service.list().tabs.length, 1);

    const grouped = await next.executeTool("browser_execute", {
      code: `const other = await browser.open(${JSON.stringify(url + "?more")}, {group:"Travel"});
        await other.keepOpen();
        await browser.group([${JSON.stringify(opened.tabId)}, other.id], "Trip notes");
        text((await browser.tabs()).tabs.map(t => t.group).join(","));`,
    });
    assert.equal(grouped.text, "Trip notes,Trip notes");
    assert.equal(messages.find(event => event.type === "group").tabIds.length, 2);
    assert.equal(messages.filter(event => event.type === "open").at(-1).group.name, "Travel");

    await web.service.endTurn("next");
    assert.equal(web.service.list().tabs.length, 2, "an explicit keep and a resumed draft survive cleanup");
    const editor = await web.service.execute("open", { url: url + "?editor", turn: "editor" });
    await web.service.endTurn("editor");
    assert.ok(web.service.list().tabs.some(tab => tab.id === editor.tabId), "a registered unload warning protects a custom editor");
    const replayed = [];
    web.subscribe((message) => replayed.push(message))();
    assert.equal(replayed[0].replay, true, "a reconnecting pane sees open tabs as replays");

    await tools.executeTool("browser_close", { tabId: opened.tabId }).catch(() => {});
    await web.service.execute("close", { tabId: opened.tabId }).catch(() => {});
    assert.ok(messages.some((message) => message.type === "close" && message.tabId === opened.tabId));
  } finally {
    stop();
    await scripts.dispose();
    await web.dispose();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test("the web dev server attaches Outpost's browser tools, not Playwright MCP", async () => {
  const plugin = await readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8");
  assert.match(plugin, /browserRuntime,\n\s*bundledSkillsRoot/);
  assert.match(plugin, /createBrowserToolRuntime\(webBrowser\.service/);
  assert.doesNotMatch(plugin, /browserUseSession/);
  assert.match(plugin, /web-browser-use\.json/, "Browser Use stays on across dev server restarts");
  assert.match(plugin, /\/api\/computer\/browser-events/);
});

test("wrapped links are clickable and truly covered controls name what covers them", { skip, timeout: 60000 }, async () => {
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html");
    if (request.url === "/row-actions") {
      // Like WordPress list tables: row actions sit at left:-9999em until the row is hovered,
      // and a fixed admin menu occupies the left edge of the viewport.
      response.end(`<title>Pages</title><style>.row-actions{position:relative;left:-9999em}tr:hover .row-actions{position:static}</style><div class="wp-menu-image" style="position:fixed;left:0;top:0;bottom:0;width:160px;background:#1d2327"></div><table style="margin-left:180px"><tr><td>Tennis<div class="row-actions"><a href="#" onclick="document.title='Duplicated';return false">Duplicate</a></div></td></tr></table>`);
      return;
    }
    if (request.url === "/covered") {
      response.end(`<title>Covered</title><button onclick="document.title='Clicked'">Under</button><div class="cookie-wall" style="position:fixed;inset:0;background:rgba(0,0,0,.2)">Accept cookies</div>`);
      return;
    }
    // "alpha" ends line one and "beta" starts line two, so the link's bounding box
    // center lands on the plain text before it, not on the link.
    response.end(`<title>Wrapped</title><p style="width:170px;font:16px/40px monospace;margin:0">xxxxxxxxxx <a href="#" onclick="document.title='Followed';return false">alpha beta</a> tail</p>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const directory = await mkdtemp(join(tmpdir(), "outpost-web-hit-"));
  const web = createWebBrowser({ profileDir: join(directory, "profile") });
  try {
    const wrapped = await web.service.execute("open", { url: `${origin}/wrapped`, scope: "hit" });
    const lines = await web.service.execute("query", { tabId: wrapped.tabId, target: { role: "link", name: "alpha beta" }, property: "count" });
    assert.equal(lines.value, 1);
    const followed = await web.service.execute("act", { tabId: wrapped.tabId, observationId: wrapped.observationId, kind: "click", target: { role: "link", name: "alpha beta" } });
    assert.equal(followed.error, undefined, followed.error);
    assert.equal(followed.title, "Followed");

    const covered = await web.service.execute("open", { url: `${origin}/covered`, scope: "hit" });
    const blocked = await web.service.execute("act", { tabId: covered.tabId, observationId: covered.observationId, kind: "click", target: { role: "button", name: "Under" } });
    assert.match(blocked.error, /covered by div\.cookie-wall "Accept cookies"/);
    assert.equal(blocked.title, "Covered", "a covered control is never clicked");

    const rows = await web.service.execute("open", { url: `${origin}/row-actions`, scope: "hit" });
    const hidden = await web.service.execute("act", { tabId: rows.tabId, observationId: rows.observationId, kind: "click", target: { role: "link", name: "Duplicate" } });
    assert.match(hidden.error, /off-screen, probably shown only on hover/, "an element parked off-screen is not blamed on the menu at the edge");
    assert.doesNotMatch(hidden.error, /covered by/);
    assert.equal(hidden.title, "Pages");
    const hovered = await web.service.execute("act", { tabId: rows.tabId, observationId: hidden.observationId, kind: "hover", target: { selector: "td" } });
    assert.equal(hovered.error, undefined, hovered.error);
    const duplicated = await web.service.execute("act", { tabId: rows.tabId, observationId: hovered.observationId, kind: "click", target: { role: "link", name: "Duplicate" } });
    assert.equal(duplicated.error, undefined, duplicated.error);
    assert.equal(duplicated.title, "Duplicated", "hovering the row reveals the action");
  } finally {
    await web.dispose();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});
