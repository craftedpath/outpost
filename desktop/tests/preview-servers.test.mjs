import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { buildToolCatalog, decideToolCall } from "../electron/ai/tool-policy.mjs";
import { buildRunInstructions } from "../electron/ai/outpost-harness.mjs";
import { createPreviewServers } from "../electron/code/preview-servers.mjs";
import { posixShQuote } from "../electron/code/terminal-session.mjs";
import { combineToolRuntimes } from "../electron/workspace/workspace-runtime.mjs";

const request = { codebase: { id: "folder" } };
const root = process.cwd();
const previewTest = process.platform === "win32" ? test.skip : test;

function setup(t, options) {
  const manager = createPreviewServers(options);
  t.after(() => manager.dispose());
  const turn = (folder = root) => combineToolRuntimes(manager.runtime(request, folder, root));
  const call = async (args, signal, runtime = turn()) => JSON.parse((await runtime.executeTool("preview_server", args, { signal })).text);
  return { manager, call, turn };
}

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

async function fixture() {
  const server = createServer();
  const origin = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  const js = 'require("http").createServer((q,r)=>{r.statusCode=q.url.startsWith("/review?")?200:404;r.end(q.url)}).listen(' + new URL(origin).port + ',"127.0.0.1")';
  return { url: origin + "/review?map=1#frame", command: posixShQuote(process.execPath) + " -e " + posixShQuote(js) };
}

async function assertDown(url) {
  for (let i = 0; i < 40; i++) {
    try { await (await fetch(url)).text(); } catch { return; }
    await delay(50);
  }
  assert.fail("Server still accepts connections");
}

previewTest("folder tools use shell permissions and folder prompts require verified URLs", (t) => {
  const { manager, turn } = setup(t);
  assert.equal(manager.runtime({}, root), null);
  const catalog = buildToolCatalog({ workspace: turn() });
  const decide = (input, overrides) => decideToolCall({ toolName: "preview_server", input }, { catalog, profile: "folder", mode: "request", cwd: root, ...overrides });
  assert.equal(decide({}).effect, "read");
  assert.equal(decide({ url: "http://localhost:3200/" }).effect, "network");
  assert.equal(decide({ command: "npm run dev" }).decision, "ask");
  assert.equal(decide({ command: "npm run dev" }, { mode: "full", rules: [{ tool: "bash", decision: "deny" }] }).decision, "deny");
  assert.equal(decide({ command: "npm run dev" }, { mode: "full", rules: [{ tool: "preview_server", decision: "deny" }] }).decision, "deny");
  assert.equal(decide({ command: "git push --force" }, { scheduled: { unattended: true } }).decision, "deny");
  assert.match(buildRunInstructions({ request }), /preview_server/);
  assert.doesNotMatch(buildRunInstructions({ request: {} }), /preview_server/);
});

previewTest("concurrent turns share a start, then turn cleanup leaves the verified page up", async (t) => {
  const { manager, call } = setup(t);
  const args = await fixture();
  const controller = new AbortController();
  const results = await Promise.all([call(args, controller.signal), call(args, controller.signal)]);
  assert.deepEqual(results.map((r) => r.reused).sort(), [false, true]);
  controller.abort();
  const origin = new URL(args.url).origin;
  assert.ok((await call({})).servers.some((s) => s.url === origin && s.managed));
  assert.deepEqual(await call({ url: args.url }), { managed: true, reused: true, status: 200, url: args.url });
  assert.equal(await (await fetch(args.url)).text(), "/review?map=1");
  await assert.rejects(call({ url: origin + "/wrong" }), /404/);
  manager.dispose();
  await assertDown(args.url);
});

previewTest("an existing server belongs to its folder and survives Outpost shutdown", async (t) => {
  const { call, manager, turn } = setup(t);
  const server = createServer((req, res) => res.end("existing"));
  t.after(() => server.close());
  const url = await listen(server);
  const verified = [];
  const runtime = manager.runtime(request, root, root, null, href => verified.push(href));
  const result = await call({ url, command: "exit 42" }, undefined, runtime);
  assert.deepEqual(verified, [url + "/"]);
  assert.equal(result.managed, false);
  assert.equal(result.reused, true);
  await assert.rejects(call({ url }, undefined, turn(join(root, ".."))), /another folder/);
  manager.dispose();
  assert.equal(await (await fetch(url)).text(), "existing");
});

previewTest("rejects unsafe destinations, failed launches and wrong pages", async (t) => {
  const { call } = setup(t);
  const args = await fixture();
  for (const url of ["http://localhost@outside.test:3030/", "http://user@localhost:3030/", "file:///tmp/page"]) {
    await assert.rejects(call({ url }), /loopback/);
  }
  await assert.rejects(call({ directory: ".." }), /outside/);
  await assert.rejects(call({ ...args, command: "exit 42" }), /exited with 42/);
  await assert.rejects(call({ ...args, url: new URL("/wrong", args.url).href }), /404/);
  await assertDown(args.url);
});

previewTest("a server can finish compiling after binding, and a redirect is never verified as the page", async (t) => {
  const { call } = setup(t);
  const { url } = await fixture();
  const js = 'let first=true;require("http").createServer((q,r)=>{r.statusCode=first?503:q.url==="/redirect"?302:200;first=false;r.end()}).listen(' + new URL(url).port + ',"127.0.0.1")';
  const command = posixShQuote(process.execPath) + " -e " + posixShQuote(js);
  assert.equal((await call({ url, command })).status, 200);
  await assert.rejects(call({ url: new URL("/redirect", url).href }), /302/);
});

previewTest("cancel and timeout release the port for a fresh start", async (t) => {
  const { call } = setup(t, { startupMs: 1000 });
  const args = await fixture();
  const controller = new AbortController();
  const waiting = call({ ...args, command: "sleep 5" }, controller.signal);
  await delay(300);
  controller.abort();
  await assert.rejects(waiting, /abort/i);
  await assert.rejects(call({ ...args, command: "sleep 5" }), /Timed out/);
  assert.equal((await call(args)).reused, false);
});
