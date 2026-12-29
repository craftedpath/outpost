import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { startTurn } from "../electron/cloud/machine-runner.mjs";
import { createPiEngine, piKeyTarget } from "../electron/cloud/pi-engine.mjs";
import { createCloudService } from "../electron/cloud/cloud-service.mjs";
import { cloudReady } from "../src/cloudClient.js";

const PI = join(dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))), "bundle", "cli.js");
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const MODEL = { id: "vendor/test-model", name: "Test", provider: "openrouter", api: "openai-completions", baseUrl: "https://openrouter.ai/api/v1", input: ["text"], reasoning: false, contextWindow: 100_000, maxTokens: 1_000, cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, headers: { "x-secret": "never" } };
const TOOL = { name: "todo", description: "Saves todos", parameters: { type: "object", properties: { items: { type: "array", items: { type: "string" } } } } };

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "outpost-cloud-pi-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function engineFor(request = {}, options = {}) {
  return createPiEngine({
    request: { providerId: "openrouter", model: MODEL.id, prompt: "hi", messages: [], ...request },
    modelRuntime: { getModel: (provider, id) => (provider === MODEL.provider && id === MODEL.id ? { ...MODEL, ...options.model } : undefined) },
    credentials: { read: async () => options.credential }, limitUsd: options.limitUsd,
  });
}

/** Answers like OpenRouter. `reply` gets the request and returns text, a tool call, or a promise of either. */
async function provider(t, reply) {
  const requests = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", async () => {
      requests.push({ body: JSON.parse(body), authorization: request.headers.authorization });
      const answer = await reply(requests.at(-1).body, requests.length);
      const chunk = (delta, more = {}) => response.write(`data: ${JSON.stringify({ id: "r", object: "chat.completion.chunk", model: MODEL.id, choices: [{ index: 0, delta, finish_reason: null }], ...more })}\n\n`);
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      if (answer.tool) chunk({ role: "assistant", tool_calls: [{ index: 0, id: `call_${requests.length}`, type: "function", function: { name: answer.tool, arguments: JSON.stringify(answer.args) } }] });
      else chunk({ role: "assistant", content: answer.text, ...(answer.annotations ? { annotations: answer.annotations } : {}) });
      chunk({}, { choices: [{ index: 0, delta: {}, finish_reason: answer.tool ? "tool_calls" : "stop" }], usage: { prompt_tokens: 1_000_000, completion_tokens: 0, total_tokens: 1_000_000 } });
      response.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { requests, url: `http://127.0.0.1:${server.address().port}/v1` };
}

/** Runs the engine's turn with the real Pi in a folder laid out like the machine. */
async function piTurn(t, { reply, request, limitUsd, home = scratch(t), session = "", record = {} }) {
  const api = await provider(t, reply);
  const engine = engineFor(request, { limitUsd });
  const machine = { run: async () => ({ exitCode: 0, stdout: "", stderr: "" }), write: async (path, text) => { const file = path.replace("/home/user", home); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); } };
  await engine.install(machine, { onPhase: () => {} });
  const models = join(home, ".outpost/pi/models.json");
  assert.ok(!readFileSync(models, "utf8").includes("never"), "a model's headers can hold a key");
  writeFileSync(models, readFileSync(models, "utf8").replaceAll(MODEL.baseUrl, api.url));
  copyFileSync(here("../electron/cloud/pi-extension.mjs"), join(home, ".outpost/pi-extension.mjs"));
  copyFileSync(here("../electron/ai/pi-tool-values.mjs"), join(home, ".outpost/pi-tool-values.mjs"));
  writeFileSync(join(home, ".outpost/instructions.md"), "You are the cloud test agent.");
  writeFileSync(join(home, "AGENTS.md"), "Repo rule: be brief.");
  const start = engine.resuming(engine.start({ cwd: "/home/user", instructionsFile: "/home/user/.outpost/instructions.md", runtimes: [{ runtime: { tools: [TOOL] } }], secretEnv: {}, remote: (value) => value }), session);
  start.message.uuid = "u1";
  const dir = mkdtempSync(join(home, "turn-"));
  mkdirSync(join(dir, "inbox"));
  writeFileSync(join(dir, "heartbeat"), "");
  const local = JSON.parse(JSON.stringify(start).replaceAll("/home/user", home));
  writeFileSync(join(dir, "start.json"), JSON.stringify({ ...local, command: process.execPath, args: [PI, ...local.args] }));
  const done = startTurn(dir, { tickMs: 10, offlineAfterMs: 60_000 });
  const events = () => existsSync(join(dir, "events.ndjson")) ? readFileSync(join(dir, "events.ndjson"), "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
  const until = async (check) => { for (;;) { const found = events().find(check); if (found) return found; await new Promise((resolve) => setTimeout(resolve, 10)); } };
  let sent = 0;
  const send = (command) => writeFileSync(join(dir, "inbox", `${++sent}.json`), JSON.stringify(command));
  /** What the Mac makes of everything the machine wrote. */
  const read = ({ activity } = {}) => {
    const shown = [];
    const adapter = engine.adapter({ toolInfo: () => null, onEvent: (event) => shown.push(event) });
    if (activity) adapter.recordActivity("todo", "call_1", activity);
    for (const event of events()) adapter.handle(event);
    engine.saveSession(record, adapter.sessionId());
    return { adapter, shown, threadId: engine.threadId(record, adapter.sessionId()) };
  };
  return { ...api, engine, home, record, done, events, until, send, read };
}

const lastUser = (body) => { const content = body.messages.filter((message) => message.role === "user").at(-1).content; return typeof content === "string" ? content : content.map((part) => part.text).join(""); };

test("Pi: a turn calls an Outpost tool on the Mac, cites its search, and the next turn resumes it", { timeout: 60_000 }, async (t) => {
  const reply = (body, count) => (count === 1 ? { tool: "todo", args: { items: "[\"a\"]" } }
    : { text: "All done", annotations: [{ type: "url_citation", url_citation: { url: "https://example.com", title: "Example" } }] });
  const first = await piTurn(t, { reply, request: { prompt: "save it" } });
  const call = await first.until((event) => event.type === "outpost.tool");
  assert.deepEqual([call.name, call.callId, call.args], ["todo", "call_1", { items: ["a"] }], "a list sent as text is repaired");
  first.send({ type: "tool_result", id: call.id, result: { content: [{ type: "text", text: "nope" }], isError: true } });
  await first.done;
  const { body, authorization } = first.requests[0];
  assert.equal(authorization, "Bearer outpost-placeholder", "the machine holds no key");
  const system = JSON.stringify(body.messages[0]);
  assert.match(system, /cloud test agent/);
  assert.match(system, /Repo rule/);
  const names = body.tools.map((tool) => tool.function?.name || tool.type).sort();
  assert.deepEqual(names, ["bash", "edit", "grep", "ls", "openrouter:web_search", "read", "todo", "write"]);
  const { adapter, shown, threadId } = first.read({ activity: { kind: "tool", label: "Saved a todo", status: "failed" } });
  assert.equal(adapter.finalResponse(), "All done");
  assert.equal(adapter.error(), "");
  assert.deepEqual(shown.find((event) => event.type === "citations").citations.map((item) => item.url), ["https://example.com/"]);
  const activity = shown.filter((event) => event.type === "activity").at(-1).activity;
  assert.deepEqual([activity.label, activity.status], ["Saved a todo", "failed"]);
  assert.equal(first.events().at(-1).code, 0);

  const request = { threadId, prompt: "again", messages: [{ author: "user", text: "earlier words" }] };
  const session = engineFor(request).resumable(first.record);
  assert.ok(session);
  assert.equal(engineFor(request).resumable({}), "", "another machine does not have the session");
  const second = await piTurn(t, { reply: () => ({ text: "ok" }), request, home: first.home, session, record: first.record });
  await second.done;
  assert.equal(second.requests[0].body.messages.filter((message) => message.role === "user").length, 2);
  assert.equal(lastUser(second.requests[0].body), "again");
  const lost = await piTurn(t, { reply: () => ({ text: "ok" }), request, session: "gone" });
  await lost.done;
  assert.match(lastUser(lost.requests[0].body), /earlier words/, "a lost session starts over with the chat");
});

test("Pi: messages sent during a turn join it, and the turn waits for them", { timeout: 60_000 }, async (t) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const turn = await piTurn(t, { reply: async (body, count) => { if (count === 1) await held; return { text: `said ${lastUser(body)}` }; }, request: { prompt: "one" } });
  while (!turn.requests.length) await new Promise((resolve) => setTimeout(resolve, 10));
  turn.send({ type: "message", message: { uuid: "u2", priority: "next", text: "three", images: [] } });
  turn.send({ type: "message", message: { uuid: "u3", priority: "now", text: "two", images: [] } });
  await turn.until((event) => event.event?.type === "queue_update" && event.event.steering.length && event.event.followUp.length);
  release();
  await turn.done;
  const { adapter, shown } = turn.read();
  assert.equal(adapter.finalResponse(), "said one\n\nsaid two\n\nsaid three");
  assert.equal(shown.filter((event) => event.type === "steer.delivered").length, 1);
  assert.equal(turn.events().some((event) => event.type === "outpost.missed"), false);
});

test("Pi: Stop ends the turn without starting a queued message", { timeout: 60_000 }, async (t) => {
  const turn = await piTurn(t, { reply: () => new Promise(() => {}), request: { prompt: "one" } });
  while (!turn.requests.length) await new Promise((resolve) => setTimeout(resolve, 10));
  turn.send({ type: "message", message: { uuid: "u2", priority: "next", text: "two", images: [] } });
  await turn.until((event) => event.event?.type === "queue_update" && event.event.followUp.length);
  turn.send({ type: "stop" });
  await turn.done;
  assert.equal(turn.requests.length, 1);
  assert.equal(turn.events().at(-1).stopped, true);
});

test("Pi: a message stops at its spending limit, but a finished reply is kept", { timeout: 60_000 }, async (t) => {
  const over = await piTurn(t, { limitUsd: 2, reply: () => ({ tool: "bash", args: { command: "true" } }), request: { prompt: "loop" } });
  await over.done;
  assert.equal(over.requests.length, 2, "each fake call costs $1");
  assert.match(over.read().adapter.error(), /reached the \$2 limit/);
  const fine = await piTurn(t, { limitUsd: 1, reply: () => ({ text: "done" }), request: { prompt: "once" } });
  await fine.done;
  assert.equal(fine.read().adapter.error(), "");
});

test("a key goes only in the header its provider reads, and other connections are refused", async () => {
  const model = (api, baseUrl) => ({ provider: "openai", api, baseUrl });
  assert.deepEqual(piKeyTarget(model("anthropic-messages", "https://api.anthropic.com")), { host: "api.anthropic.com", header: "x-api-key" });
  assert.deepEqual(piKeyTarget(model("google-generative-ai", "https://generativelanguage.googleapis.com/v1beta")).header, "x-goog-api-key");
  assert.deepEqual(piKeyTarget(MODEL), { host: "openrouter.ai", header: "Authorization" });
  for (const [api, url] of [["openai-completions", "http://localhost:1234/v1"], ["openai-completions", "https://{ACCOUNT}.example.com"], ["bedrock-converse-stream", "https://bedrock.amazonaws.com"], ["openai-completions", undefined]]) {
    assert.throws(() => piKeyTarget(model(api, url)), /cannot run in the cloud yet/);
  }
  const shared = [];
  const service = { sharePiKey: async (_machine, _record, value) => shared.push(value) };
  for (const credential of [undefined, { type: "oauth", access: "x" }, { type: "api_key", key: "sk-ant-oat-1" }]) {
    await assert.rejects(engineFor({}, { credential }).signIn(service, {}, {}), /need an API key/);
  }
  await engineFor({}, { credential: { type: "api_key", key: "k" } }).signIn(service, {}, {});
  assert.deepEqual(shared, [{ provider: "openrouter", key: "k", host: "openrouter.ai", header: "Authorization" }]);
  assert.throws(() => engineFor({ model: "gone" }), /no longer available/, "never another model on the user's key");
});

test("API keys reach E2B only when turned on, sign only during a turn, and are deleted with the key", async (t) => {
  const calls = [];
  let offline = false;
  const provider = { saveSecret: async (...args) => { calls.push(["save", ...args]); }, deleteSecret: async (name) => { if (offline) throw new Error("offline"); calls.push(["delete", name]); }, list: async () => [] };
  const machine = { signRequests: async (...args) => { calls.push(["sign", ...args]); } };
  const service = createCloudService({ dir: scratch(t), readKey: async () => "k", createProvider: () => provider });
  const name = (id) => `outpost-key-${id}-${service.store.state.installId}`;
  const key = (id, value = "secret") => ({ provider: id, key: value, host: "api.test", header: "x-api-key" });
  const record = {};
  await assert.rejects(service.sharePiKey(machine, record, key("a")), /turned off/);
  await assert.rejects(service.open({ root: "/a" }, { engine: { id: "pi" } }), /Turn on API keys/);
  assert.deepEqual(calls, []);
  await service.setPi(true);
  assert.equal(cloudReady(await service.status()), true);
  await service.sharePiKey(machine, record, key("a"));
  await service.sharePiKey(machine, record, key("a"));
  const sign = ["sign", ["api.test"], name("a"), "x-api-key"];
  assert.deepEqual(calls.splice(0), [["save", name("a"), "secret"], sign, sign]);
  await service.endSigning(machine, record);
  await service.endSigning(machine, record);
  assert.deepEqual(calls.splice(0), [["sign", []]]);
  await service.sharePiKey(machine, record, key("b"));
  calls.length = 0;

  offline = true;
  await service.forgetPiKey("a");
  offline = false;
  await service.startUp();
  assert.deepEqual(calls.splice(0), [["delete", name("a")]], "a delete that failed is finished at the next start, and the other key stays");
  await service.setPi(false);
  assert.deepEqual(calls.splice(0), [["delete", name("b")]]);
});
