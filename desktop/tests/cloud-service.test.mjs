import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { mapPaths } from "../electron/cloud/cloud-agent.mjs";
import { cloudWorktree } from "../electron/cloud/cloud-main.mjs";
import { cloudPreviewRuntime, openPreview } from "../electron/cloud/cloud-preview.mjs";
import { createCloudService } from "../electron/cloud/cloud-service.mjs";
import { createCodexEngine, readCodexSignIn } from "../electron/cloud/codex-engine.mjs";
import { codexPlaceholder } from "../electron/cloud/codex-placeholder.mjs";
import { createCloudStore } from "../electron/cloud/cloud-store.mjs";
import { MACHINE_HOURLY_USD } from "../electron/cloud/e2b-provider.mjs";
import { readProjectSetup, setupHash } from "../electron/cloud/project-setup.mjs";
import { createTurnLink } from "../electron/cloud/turn-link.mjs";
import { cloudReady } from "../src/cloudClient.js";
import { threadWorktree, moveThread, shouldStartThreadOnBranch, threadRunPlace } from "../src/threadWorktrees.js";

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "outpost-cloud-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const HOUR = 3_600_000;
const until = async (check) => { for (let i = 0; i < 400 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5)); assert.ok(check()); };

test("running time is billed until a machine sleeps, and starts again each month", (t) => {
  let time = Date.parse("2026-12-10T10:00:00Z");
  const store = createCloudStore({ dir: scratch(t), now: () => time });
  store.setMachine("/a", { id: "m1" });
  store.runsUntil("/a", time + HOUR);
  time += HOUR / 2;
  assert.ok(Math.abs(store.monthUsd() - MACHINE_HOURLY_USD / 2) < 1e-9);
  time += 5 * HOUR;
  assert.ok(Math.abs(store.monthUsd() - MACHINE_HOURLY_USD) < 1e-9, "a sleeping machine costs nothing");
  assert.equal(store.machine("/a").running, undefined);
  time = Date.parse("2027-01-01T00:00:01Z");
  assert.equal(store.monthUsd(), 0);
});

test("a turn does not start without a key, a sign-in, or room under the monthly limit", async (t) => {
  let key = "";
  const service = createCloudService({ dir: scratch(t), readKey: async () => key, createProvider: () => assert.fail("no machine should start") });
  const worktree = { root: "/a", path: "/a", repo: "/r", branch: "b" };
  const claude = { engine: { id: "claude" } };
  await assert.rejects(service.open(worktree, claude), /Sign in to Claude/);
  await assert.rejects(service.open(worktree, { engine: { id: "codex" } }), /Turn on Codex/);
  service.store.state.base = { snapshotId: "s", at: 1 };
  service.setLimit(0);
  await assert.rejects(service.open(worktree, claude), /\$0 limit/);
  key = "k";
  assert.equal((await service.status()).hasKey, true);
});

test("project setup follows the lockfiles, and the project's own file wins", (t) => {
  const root = scratch(t);
  mkdirSync(join(root, "site"));
  writeFileSync(join(root, "composer.lock"), "{}");
  writeFileSync(join(root, "package-lock.json"), "{}");
  writeFileSync(join(root, "site", "pnpm-lock.yaml"), "x");
  writeFileSync(join(root, ".env"), "SECRET=1");
  const found = readProjectSetup(root);
  assert.equal(found.setup, "composer install --no-interaction --no-progress && npm ci --no-audit --no-fund && (cd 'site' && npx -y pnpm install --frozen-lockfile)");
  assert.deepEqual(found.files, [], "nothing private is copied unless the project asks");
  const before = setupHash(root, found, "base");
  writeFileSync(join(root, "package-lock.json"), "{ }");
  assert.notEqual(setupHash(root, found, "base"), before);

  mkdirSync(join(root, ".outpost"));
  writeFileSync(join(root, ".outpost", "cloud.json"), JSON.stringify({ setup: "make", files: [".env", "missing"], secrets: ["fal"] }));
  const own = readProjectSetup(root);
  assert.equal(own.setup, "make");
  assert.deepEqual(own.files, [".env"]);
  assert.deepEqual(own.secrets, ["fal"]);
  writeFileSync(join(root, ".outpost", "cloud.json"), JSON.stringify({ files: ["a/../../.ssh/id"] }));
  assert.throws(() => readProjectSetup(root), /only copy files inside/);
});

/** A machine whose event file is an array. Each stream delivers what is there, then waits. */
function fakeMachine(lines) {
  const files = {};
  const machine = {
    files, alive: true, streams: [], failWrites: 0,
    async stream(command, onOutput) {
      const from = Number(/tail -n \+(\d+)/.exec(command)[1]);
      let end;
      const done = new Promise((resolve, reject) => { end = { resolve, reject }; });
      done.catch(() => {});
      machine.streams.push({ from, push: onOutput, ...end });
      queueMicrotask(() => { const text = lines.slice(from - 1).map((line) => `${line}\n`).join(""); if (text) onOutput(text); });
      return { done, drop: async () => {} };
    },
    async run(command) {
      if (command.includes("kill -0")) return { stdout: machine.alive ? "alive" : "dead" };
      if (command.startsWith("tail")) return { stdout: lines.slice(Number(/\+(\d+)/.exec(command)[1]) - 1).map((line) => `${line}\n`).join("") };
      return { stdout: String(machine.streams.length ? machine.seen ?? 0 : 0) };
    },
    async write(path, data) {
      if (machine.failWrites-- > 0) throw new Error("offline");
      files[path] = JSON.parse(data);
    },
  };
  return machine;
}

test("a dropped connection resumes at the next unread event and delivers each once", async () => {
  const lines = ['{"type":"a"}', '{"type":"b"}'];
  const machine = fakeMachine(lines);
  const events = [];
  const connection = [];
  let refuse = 2;
  const link = createTurnLink({ machine, turnDir: "/t", retryMs: 2, onEvent: (event) => events.push(event.type), onConnection: (online) => connection.push(online),
    connect: async () => { if (refuse-- > 0) throw new Error("offline"); return machine; } });
  const followed = link.follow();
  await until(() => events.length === 2);
  machine.streams[0].push('{"type":"half');
  lines.push('{"type":"half way"}');
  machine.failWrites = 1;
  assert.equal(link.send({ type: "message" }), true);
  machine.streams[0].reject(new Error("socket closed"));
  await until(() => events.length === 3);
  assert.equal(machine.streams[1].from, 3);
  await until(() => Object.keys(machine.files).length === 1);
  machine.streams[0].push(' way"}\n');
  lines.push('{"type":"outpost.exit","code":0}');
  machine.streams[1].push(`${lines[3]}\n`);
  assert.equal(await followed, true);
  assert.deepEqual(events, ["a", "b", "half way", "outpost.exit"]);
  assert.deepEqual(connection, [false, true]);
  assert.deepEqual(machine.files, { "/t/inbox/1.json": { type: "message" } });
  assert.equal(link.send({ type: "message" }), false, "a finished turn takes no more messages");
});

test("a turn whose process died without finishing is reported", async () => {
  const machine = fakeMachine(['{"type":"a"}']);
  const link = createTurnLink({ machine, turnDir: "/t", retryMs: 2, connect: async () => machine, onEvent: () => {} });
  const followed = link.follow();
  await until(() => machine.streams.length === 1);
  machine.alive = false;
  machine.streams[0].resolve();
  await assert.rejects(followed, /stopped unexpectedly/);
});

test("quitting drops the connection at once and leaves the turn alone", async () => {
  const machine = fakeMachine([]);
  const link = createTurnLink({ machine, turnDir: "/t", connect: async () => machine, onEvent: () => {} });
  const followed = link.follow();
  await until(() => machine.streams.length === 1);
  link.drop();
  assert.equal(await followed, false);
  assert.deepEqual(machine.files, {});
});

test("a preview adds the access header, and only opening the page wakes the machine", async (t) => {
  const { request } = await import("node:http");
  const upstream = createServer((incoming, response) => response.end(`${incoming.headers["e2b-traffic-access-token"]} ${incoming.url}`));
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  let awake = false;
  const preview = await openPreview({
    resolveTarget: async ({ wake }) => { awake ||= wake; return awake ? { host: "machine.example", headers: { "e2b-traffic-access-token": "token" } } : null; },
    send: (options, callback) => request({ ...options, host: "127.0.0.1", port: upstream.address().port }, callback),
  });
  t.after(() => { preview.close(); upstream.close(); });
  const url = `http://127.0.0.1:${preview.port}/a?b=1`;
  assert.equal((await fetch(url, { headers: { accept: "*/*" } })).status, 503);
  assert.equal(await (await fetch(url, { headers: { accept: "text/html" } })).text(), "token /a?b=1");
  const foreign = await new Promise((resolve) => request(url, { headers: { host: "evil.example" } }, resolve).end());
  assert.equal(foreign.statusCode, 403);
  const tool = cloudPreviewRuntime({ open: async () => preview });
  assert.equal(JSON.parse((await tool.executeTool("preview_server", { url: "http://localhost:5173/x" })).text).url, `http://127.0.0.1:${preview.port}/x`);
  await assert.rejects(tool.executeTool("preview_server", { url: "https://example.com" }), /localhost URL/);
});

test("paths are translated between the machine and the Mac at any depth", () => {
  assert.deepEqual(mapPaths({ a: ["/home/user/work/p/x.js", 1], b: { c: "see /home/user/work/p" } }, "/home/user/work/p", "/Users/e/p"), { a: ["/Users/e/p/x.js", 1], b: { c: "see /Users/e/p" } });
});

test("a folder set to the cloud gives new threads a cloud branch, and a thread can move back", () => {
  const folder = { kind: "codebase", workspace: "/r", runOn: "cloud", messages: [] };
  assert.equal(shouldStartThreadOnBranch(folder, folder, { runId: "r" }), true);
  assert.equal(shouldStartThreadOnBranch(folder, folder, { runId: "r", message: { scheduledRun: {} } }), false);
  assert.deepEqual(threadRunPlace(folder), { cloud: true, canChange: true });
  const worktree = { path: "/w", root: "/w", repo: "/r", branch: "outpost/x", base: "main", cloud: true };
  const thread = { ...folder, worktree, threadId: "claude-code:1", messages: [{}], status: "idle" };
  assert.equal(threadWorktree(thread).cloud, true, "saved threads stay in the cloud");
  assert.deepEqual(threadRunPlace({ ...thread, status: "working" }), { cloud: true, canChange: false });
  const moved = moveThread(thread, false);
  assert.equal(threadWorktree(moved).cloud, undefined);
  assert.equal(moved.threadId, null);
  assert.deepEqual(threadRunPlace({ ...folder, threadId: "claude-code:1", messages: [{}] }), { cloud: false, canChange: false }, "a thread started in the shared folder stays on the Mac");
  assert.equal(cloudWorktree({ codebase: { worktree } }), worktree);
  assert.equal(cloudWorktree({ codebase: { worktree: { ...worktree, cloud: undefined } } }), null);
});

const HOUR_S = 3_600;
const fakeToken = (hours) => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + hours * HOUR_S, "https://api.openai.com/auth": { chatgpt_account_id: "acct", chatgpt_plan_type: "pro" } })).toString("base64url")}.s`;

test("Codex gets a temporary token, renewed on the Mac when it is about to run out", async () => {
  const asked = [];
  const client = (hours, method = "chatgpt") => ({ request: async (_method, params) => { asked.push(params.refreshToken); return { authMethod: method, authToken: fakeToken(params.refreshToken ? 240 : hours) }; } });
  const fresh = await readCodexSignIn(client(200));
  assert.deepEqual([fresh.chatgptAccountId, fresh.chatgptPlanType, Object.keys(fresh).length], ["acct", "pro", 3], "nothing that can renew the sign-in is sent");
  await readCodexSignIn(client(2));
  assert.deepEqual(asked, [false, false, true]);
  await assert.rejects(readCodexSignIn(client(200, "apikey")), /Sign in with ChatGPT/);
});

test("a Codex session resumes only on its own machine and with the same tools", () => {
  const runtimes = (name) => [{ runtime: { tools: [{ name, parameters: { type: "object", properties: {} } }] } }];
  const record = {};
  const engineFor = (threadId, tool) => { const engine = createCodexEngine({ request: { threadId, prompt: "hi", messages: [] }, client: {} }); engine.prepare(runtimes(tool)); return engine; };
  const first = engineFor("", "mcp__demo__ping");
  const start = first.start({ record, cwd: "/w", instructions: "i", runtimes: runtimes("mcp__demo__ping"), secretEnv: {}, remote: (value) => value });
  assert.equal(start.tools[0].name, "outpost_mcp__demo__ping");
  assert.equal(first.toolName("outpost_mcp__demo__ping"), "mcp__demo__ping");
  first.saveSession(record, "s1");
  const threadId = first.threadId(record, "s1");
  assert.equal(engineFor(threadId, "mcp__demo__ping").resumable(record), "s1");
  assert.equal(engineFor(threadId, "other").resumable(record), "");
  assert.equal(engineFor(threadId, "mcp__demo__ping").resumable({}), "");
  assert.equal(engineFor("claude-code:1", "mcp__demo__ping").resumable(record), "");
});

test("either agent makes the cloud available, and turning Codex off is remembered", async (t) => {
  const service = createCloudService({ dir: scratch(t), readKey: async () => "k" });
  assert.equal(cloudReady(await service.status()), false);
  service.setCodex(true);
  assert.equal(cloudReady(await service.status()), true);
  await service.setCodex(false);
  assert.equal((await service.status()).codexAt, null);
  assert.equal(cloudReady({ hasKey: true, signedInAt: 1 }), true);
});

test("a cloud machine gets a stand-in for the ChatGPT token, and turning Codex off deletes the real one", async (t) => {
  const calls = [];
  let offline = false;
  const provider = {
    saveSecret: async (name, value) => { calls.push(["save", name, value]); },
    deleteSecret: async (name) => { if (offline) throw new Error("offline"); calls.push(["delete", name]); },
    list: async () => [],
  };
  const machine = { signRequests: async (hosts, name) => { calls.push(["sign", hosts, name]); } };
  const service = createCloudService({ dir: scratch(t), readKey: async () => "k", createProvider: () => provider });
  const name = `outpost-codex-${service.store.state.installId}`;
  const real = { accessToken: `${fakeToken(200)}ecret-signature`, chatgptAccountId: "acct", chatgptPlanType: "pro" };
  const record = {};
  await assert.rejects(service.shareCodexSignIn(machine, record, real), /turned off/);
  await service.setCodex(true);
  const given = await service.shareCodexSignIn(machine, record, real);
  assert.deepEqual(given, codexPlaceholder(real));
  assert.ok(!JSON.stringify(given).includes("ecret-signature"));
  const claims = (token) => JSON.parse(Buffer.from(token.split(".")[1], "base64url"));
  assert.deepEqual(claims(given.accessToken), claims(real.accessToken), "Codex reads the account and end date from it");
  assert.equal(record.usesChatgpt, true);
  await service.shareCodexSignIn(machine, record, real);
  const sign = ["sign", ["chatgpt.com", "*.chatgpt.com"], name];
  assert.deepEqual(calls.splice(0), [["save", name, real.accessToken], sign, sign], "an unchanged token is stored once");

  offline = true;
  await service.setCodex(false);
  offline = false;
  await service.startUp();
  await service.startUp();
  assert.deepEqual(calls.splice(0), [["delete", name]], "a delete that failed is finished at the next start");
  await assert.rejects(service.shareCodexSignIn(machine, record, real), /turned off/, "a turn cannot bring it back");
});

test("the check before a merge wakes the machine briefly, and a machine that is gone has nothing to lose", async (t) => {
  const kept = [];
  let failure = null;
  const machine = { run: async () => ({ exitCode: 0, stdout: "./qa/page.jsx\n", stderr: "" }), keepFor: async (ms) => { kept.push(ms); } };
  const service = createCloudService({ dir: scratch(t), readKey: async () => "k", createProvider: () => ({ connect: async () => { if (failure) throw failure; return machine; } }) });
  assert.deepEqual(await service.ignoredFiles("/a"), []);
  service.store.setMachine("/a", { id: "m1", key: "k1", repo: "/r", branch: "b", remoteRoot: "/work" });
  assert.deepEqual(await service.ignoredFiles("/a"), ["qa/page.jsx"]);
  assert.deepEqual(kept, [600_000]);
  failure = new Error("offline");
  await assert.rejects(service.ignoredFiles("/a"), /offline/, "a failed check is not reported as nothing to lose");
  failure = Object.assign(new Error("not found"), { name: "SandboxNotFoundError" });
  assert.deepEqual(await service.ignoredFiles("/a"), []);
});
