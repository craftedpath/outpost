import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { OFFLINE_MESSAGE, startTurn } from "../electron/cloud/machine-runner.mjs";

/** Stands in for `claude`: calls one Outpost tool per message, then prints a result. */
const FAKE_CLAUDE = `
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
const { mcpServers } = JSON.parse(readFileSync(process.argv[process.argv.indexOf("--mcp-config") + 1], "utf8"));
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  if (message.message.content === "hang") { console.log(JSON.stringify({ type: "hanging" })); continue; }
  const response = await fetch(mcpServers.outpost.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "todo", arguments: { text: message.message.content } } }) });
  console.log(JSON.stringify({ type: "result", said: (await response.json()).result.content[0].text, user_message_uuids: [message.uuid] }));
}`;

function turn(t, content, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "outpost-cloud-runner-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = join(dir, "claude.mjs");
  writeFileSync(script, FAKE_CLAUDE);
  mkdirSync(join(dir, "inbox"));
  writeFileSync(join(dir, "heartbeat"), "");
  writeFileSync(join(dir, "start.json"), JSON.stringify({ command: process.execPath, args: [script], cwd: dir, env: {}, tools: [{ name: "todo", inputSchema: { type: "object" } }], message: { type: "user", uuid: "u1", message: { role: "user", content } } }));
  const done = startTurn(dir, { tickMs: 10, offlineAfterMs: 60_000, ...options });
  const events = () => existsSync(join(dir, "events.ndjson")) ? readFileSync(join(dir, "events.ndjson"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  const until = async (type) => {
    for (;;) {
      const found = events().find((event) => event.type === type);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  const send = (index, command) => writeFileSync(join(dir, "inbox", `${index}.json`), JSON.stringify(command));
  return { dir, done, events, until, send };
}

test("a tool call reaches the Mac and a steered message joins the same turn", { timeout: 15_000 }, async (t) => {
  const { done, events, until, send } = turn(t, "first");
  const call = await until("outpost.tool");
  assert.deepEqual([call.name, call.args], ["todo", { text: "first" }]);
  send(1, { type: "message", message: { type: "user", uuid: "u2", message: { role: "user", content: "second" } } });
  await new Promise((resolve) => setTimeout(resolve, 60));
  send(2, { type: "tool_result", id: call.id, result: { content: [{ type: "text", text: "saved" }] } });
  let second;
  while (!(second = events().filter((event) => event.type === "outpost.tool")[1])) await new Promise((resolve) => setTimeout(resolve, 10));
  send(3, { type: "tool_result", id: second.id, result: { content: [{ type: "text", text: "saved too" }] } });
  await done;
  assert.deepEqual(events().filter((event) => event.type === "result").map((event) => event.said), ["saved", "saved too"]);
  assert.equal(events().at(-1).type, "outpost.exit");
  assert.equal(events().at(-1).code, 0);
});

test("the turn carries on when the Mac goes offline", { timeout: 15_000 }, async (t) => {
  const { done, events } = turn(t, "alone", { offlineAfterMs: 200 });
  await done;
  assert.equal(events().find((event) => event.type === "result").said, OFFLINE_MESSAGE);
});

test("a connected Mac keeps a waiting tool call open", { timeout: 15_000 }, async (t) => {
  const { dir, done, events, until, send } = turn(t, "slow", { offlineAfterMs: 200 });
  let stamp = 1;
  const beat = setInterval(() => utimesSync(join(dir, "heartbeat"), stamp, stamp++), 40);
  t.after(() => clearInterval(beat));
  const call = await until("outpost.tool");
  await new Promise((resolve) => setTimeout(resolve, 500));
  send(1, { type: "tool_result", id: call.id, result: { content: [{ type: "text", text: "late" }] } });
  await done;
  assert.equal(events().find((event) => event.type === "result").said, "late");
});

test("Stop ends the turn", { timeout: 15_000 }, async (t) => {
  const { done, events, until, send } = turn(t, "hang");
  await until("hanging");
  send(1, { type: "stop" });
  await done;
  assert.equal(events().at(-1).stopped, true);
});

/** Stands in for `codex app-server`: "tool" calls a tool, "wait" stays busy until steered or interrupted, "expire" asks for a new sign-in. */
const FAKE_CODEX = `
import { createInterface } from "node:readline";
const say = (message) => console.log(JSON.stringify(message));
const waiting = new Map();
const ask = (method, params) => new Promise((resolve) => { const id = "r" + waiting.size; waiting.set(id, resolve); say({ id, method, params }); });
let turn = 0, active = "";
const done = (text, status = "completed") => {
  say({ method: "item/completed", params: { threadId: "t", item: { type: "agentMessage", id: "m" + turn, text } } });
  say({ method: "turn/completed", params: { threadId: "t", turn: { id: active, status } } });
  active = "";
};
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result } = JSON.parse(line);
  if (!method) { waiting.get(id)?.(result); continue; }
  const reply = (value) => say({ id, result: value });
  if (method === "initialize") reply({});
  if (method === "account/login/start") { globalThis.token = params.accessToken; reply({ type: params.type }); }
  if (method === "thread/resume") say({ id, error: { message: "no such thread" } });
  if (method === "thread/start") reply({ thread: { id: "t" } });
  if (method === "thread/inject_items") reply({});
  if (method === "thread/goal/set") {
    const goal = { objective: params.objective, status: params.status, createdAt: 123 };
    reply({ goal });
    say({ method: "thread/goal/updated", params: { threadId: "t", goal } });
    active = "turn" + ++turn;
    done("step");
    setTimeout(() => {
      active = "turn" + ++turn;
      say({ method: "thread/goal/updated", params: { threadId: "t", goal: { ...goal, status: "complete", updatedAt: 127 } } });
      done("met");
    }, 20);
  }
  if (method === "turn/start") {
    active = "turn" + ++turn;
    reply({ turn: { id: active } });
    say({ method: "item/completed", params: { threadId: "subagent", item: { type: "agentMessage", id: "x", text: "hidden" } } });
    const text = params.input[0].text;
    if (params.effort === "persistent") done("persistent " + text);
    else if (text === "tool") ask("item/tool/call", { threadId: "t", callId: "c1", tool: "todo", arguments: { a: 1 } }).then((answer) => done(answer.success + " " + answer.contentItems[0].text));
    else if (text === "expire") ask("account/chatgptAuthTokens/refresh", { reason: "unauthorized" }).then((answer) => done(token + " then " + answer.accessToken));
    else if (text === "wait") say({ method: "item/started", params: { threadId: "t", item: { type: "commandExecution", id: "w" } } });
    else done("said " + text);
  }
  if (method === "turn/steer") { reply({}); done("steered " + params.input[0].text); }
  if (method === "turn/interrupt") { reply({}); done("", "interrupted"); }
}`;

function codexTurn(t, text, { payload = {}, ...options } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "outpost-cloud-codex-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "codex.mjs"), FAKE_CODEX);
  mkdirSync(join(dir, "inbox"));
  writeFileSync(join(dir, "heartbeat"), "");
  const input = (value) => [{ type: "text", text: value }];
  writeFileSync(join(dir, "start.json"), JSON.stringify({ engine: "codex", signIn: { accessToken: "first-token", chatgptAccountId: "a" }, command: process.execPath, args: [join(dir, "codex.mjs")], cwd: dir, env: { CODEX_HOME: join(dir, "home") }, tools: [], thread: {}, turn: {}, resume: "gone", message: { uuid: "u1", input: input("not the whole chat"), freshInput: input(text), ...payload } }));
  const done = startTurn(dir, { tickMs: 10, offlineAfterMs: 60_000, ...options });
  const events = () => existsSync(join(dir, "events.ndjson")) ? readFileSync(join(dir, "events.ndjson"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  const until = async (check) => { for (;;) { const found = events().find(check); if (found) return found; await new Promise((resolve) => setTimeout(resolve, 10)); } };
  const send = (index, command) => writeFileSync(join(dir, "inbox", `${index}.json`), JSON.stringify(command));
  const replies = () => events().filter((event) => event.method === "item/completed").map((event) => event.params.item.text);
  const message = (uuid, value, priority) => ({ type: "message", message: { uuid, priority, input: input(value) } });
  return { dir, done, events, until, send, replies, message };
}

test("Codex: the machine waits for automatic goal turns and records the result", { timeout: 15_000 }, async (t) => {
  const { done, events, replies } = codexTurn(t, "context", { payload: { goal: { kind: "set", condition: "Pass tests" } } });
  await done;
  assert.deepEqual(replies(), ["step", "met"]);
  assert.deepEqual(events().filter((event) => event.method === "thread/goal/updated").map((event) => event.params.goal.status), ["active", "complete"]);
});

test("Codex: the machine applies Persistent mode to the fresh turn", { timeout: 15_000 }, async (t) => {
  const { done, replies } = codexTurn(t, "task", { payload: { effort: "persistent" } });
  await done;
  assert.deepEqual(replies(), ["persistent task"]);
});

test("Codex: a lost session starts over with the chat, and a tool call reaches the Mac", { timeout: 15_000 }, async (t) => {
  const { dir, done, events, until, send, replies } = codexTurn(t, "tool");
  assert.equal(existsSync(join(dir, "home")), true, "Codex needs its home to exist");
  const call = await until((event) => event.type === "outpost.tool");
  assert.deepEqual([call.name, call.callId, call.args], ["todo", "c1", { a: 1 }]);
  send(1, { type: "tool_result", id: call.id, result: { content: [{ type: "text", text: "saved" }] } });
  await done;
  assert.deepEqual(replies(), ["true saved"], "a subagent's messages are left out");
  assert.equal(events().at(-1).code, 0);
});

test("Codex: a steer joins the turn and a follow-up starts the next one", { timeout: 15_000 }, async (t) => {
  const { done, until, send, replies, message } = codexTurn(t, "wait");
  await until((event) => event.method === "item/started");
  send(1, message("u2", "later", "next"));
  send(2, message("u3", "now", "now"));
  await done;
  assert.deepEqual(replies(), ["steered now", "said later"]);
});

test("Codex: Stop interrupts, and a message left over is handed back", { timeout: 15_000 }, async (t) => {
  const { done, events, until, send, message } = codexTurn(t, "wait");
  await until((event) => event.method === "item/started");
  send(1, message("u2", "later", "next"));
  send(2, { type: "stop" });
  await done;
  assert.equal(events().find((event) => event.type === "outpost.missed").uuid, "u2");
  assert.equal(events().at(-1).stopped, true);
});

test("Codex: an expired token is renewed by the Mac", { timeout: 15_000 }, async (t) => {
  const { done, until, send, replies } = codexTurn(t, "expire");
  const request = await until((event) => event.type === "outpost.sign_in");
  send(1, { type: "sign_in", id: request.id, result: { accessToken: "second-token", chatgptAccountId: "a" } });
  await done;
  assert.deepEqual(replies(), ["first-token then second-token"]);
});

test("Codex: tools say so when the Mac is offline", { timeout: 15_000 }, async (t) => {
  const { done, replies } = codexTurn(t, "tool", { offlineAfterMs: 200 });
  await done;
  assert.deepEqual(replies(), [`false ${OFFLINE_MESSAGE}`]);
});
