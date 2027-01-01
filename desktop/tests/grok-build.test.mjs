import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createGrokProvider, grokModelSelection, grokUsage } from "../electron/ai/grok-provider.mjs";
import { runGrokAgent } from "../electron/ai/grok-session.mjs";
import { runLocalGrok } from "../electron/ai/grok-worker.mjs";
import { migrateProviderId, providerDefinition, providerReadyToRun } from "../electron/ai/provider-registry.mjs";
import { modelEffortOptions } from "../src/modeModels.js";
import { summarizeUsage } from "../src/usageCheck.js";

const providerId = "grok-build";
const base = { providerId: "openrouter", savedProviderIds: ["openrouter"], providerGroups: [] };

test("browser login is isolated, verifies models before replacing the encrypted key, and never exposes it", async () => {
  let key;
  const provider = createGrokProvider({
    readKey: () => key, saveKey: value => { key = value; }, clearKey: () => { key = ""; },
    sdk: async () => ({ Cursor: {
      auth: { login: async options => {
        assert.equal(options.store, null);
        assert.equal(options.apiKeyName, "Outpost");
        return { apiKey: "test-login" };
      } },
      models: { list: async ({ apiKey }) => {
        if (apiKey === "invalid") throw new Error(apiKey);
        return [{ id: "first", displayName: "First" }, { id: "second", displayName: "Second",
          parameters: [{ id: "reasoning_effort", values: [{ value: "low" }, { value: "max" }] }] }];
      } },
    } }),
  });
  assert.equal(migrateProviderId("cursor"), "openai-codex");
  assert.equal(providerDefinition(providerId).label, "Grok Build");
  assert.equal(await provider.configure(), "first");
  const status = provider.status(base, { providerId, model: "second" });
  assert.equal(status.model, "second");
  assert.equal(provider.status(base, base).providerId, "openrouter");
  assert.equal(providerReadyToRun(status, providerId), true);
  assert.ok(!JSON.stringify(status).includes("test-login"));
  assert.deepEqual(modelEffortOptions({ providerId, ...status.models[0] }), []);
  assert.deepEqual(modelEffortOptions({ providerId, ...status.models[1] }).map(item => item.value), ["low", "xhigh"]);
  assert.deepEqual(grokModelSelection(status.models[1], "medium"), { id: "second" });
  assert.deepEqual(grokModelSelection(status.models[1], "xhigh"), { id: "second", params: [{ id: "reasoning_effort", value: "max" }] });
  await assert.rejects(provider.configure({ apiKey: "invalid" }), /Could not connect/);
  assert.equal(key, "test-login");
  await provider.configure({ apiKey: "replacement" });
  assert.equal(key, "replacement");
  await provider.configure({ action: "logout" });
  assert.equal(key, "");
  assert.equal(providerReadyToRun(provider.status(base, { providerId }), providerId), false);
});

test("dashboard exchanges keys without redirects and keeps tokens out of usage", async () => {
  const data = await grokUsage("test-key", async (url, opts) => {
    const exchange = url.endsWith("exchange_user_api_key");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.headers.Authorization, exchange ? "Bearer test-key" : "Bearer test-session");
    return Response.json(exchange ? { accessToken: "test-session" } :
      { planUsage: { totalPercentUsed: 0, apiPercentUsed: 35 }, billingCycleEnd: "1900000000000" });
  });
  assert.equal(data.windows[0].resetsAt, 1900000000);
  assert.deepEqual(summarizeUsage(providerId, data).rows.map(row => row.percent), [0, 35]);
  assert.doesNotMatch(JSON.stringify(data), /test-/);
});

test("Grok creates and resumes MCP-only sessions with turn-specific servers, images and no private thinking", async () => {
  const calls = [];
  const events = [];
  const agent = {
    agentId: "local",
    async send(message, options) {
      calls.push(message);
      assert.equal(options.mcpServers.outpost.url, "http://example.invalid");
      options.onDelta({ update: { type: "thinking-delta", text: "private" } });
      options.onDelta({ update: { type: "text-delta", text: "OK" } });
      return { wait: async () => ({ status: "finished", result: "OK" }) };
    }, close() {},
  };
  async function open(options) {
    assert.deepEqual(options.tools, ["mcp"]);
    assert.deepEqual(options.local.settingSources, []);
    const decide = options.local.onToolApproval;
    assert.equal((await decide({ kind: "shell" })).kind, "rejected");
    assert.equal((await decide({ kind: "mcp", serverName: "foreign" })).kind, "rejected");
    assert.equal((await decide({ kind: "mcp", serverName: "outpost" })).kind, "approved");
    return agent;
  }
  const sdk = { Agent: { create: open, resume: async (id, options) => {
    if (id === "missing") throw Object.assign(new Error(), { code: "agent_not_found" });
    return open(options);
  } }, JsonlLocalAgentStore: class {} };
  for (const previous of ["", "local", "missing"]) {
    await runLocalGrok({
      previous, prompt: "now", contextPrompt: "history", images: [{ data: "AA==", mimeType: "image/png" }],
      server: { url: "http://example.invalid" },
    }, { sdk, signal: new AbortController().signal, emit: e => events.push(e), setRun() {} });
  }
  assert.deepEqual(calls.map(c => c.text), ["history", "now", "history"]);
  assert.equal(calls[0].images[0].mimeType, "image/png");
  assert.doesNotMatch(JSON.stringify(events), /private/);
});

test("the real loopback MCP gate denies shell and edits, allows an approved write and preserves reply boundaries", async t => {
  const userDataPath = await mkdtemp(join(tmpdir(), "outpost-grok-"));
  t.after(() => rm(userDataPath, { recursive: true, force: true }));
  const workingDirectory = join(userDataPath, "project");
  await mkdir(workingDirectory);
  const permissions = [];
  const request = { runId: "test", codebase: { name: "test" }, threadId: "codex:another", prompt: "Write a file",
    messages: [{ author: "user", text: "Prior request" }] };
  const result = await runGrokAgent({
    request, userDataPath, workingDirectory, apiKey: "test-only", permissionMode: "request",
    onEvent() {}, onSession() {}, onPermissionRequest: p => permissions.push(p),
    waitForPermission: () => permissions.length === 3,
    async runWorker(input, { receive }) {
      assert.notEqual(input.cwd, workingDirectory);
      assert.equal(input.previous, "");
      assert.match(input.contextPrompt, /Prior request/);
      receive({ type: "opened", id: "local" });
      receive({ type: "text", text: "Checking" });
      const client = new Client({ name: "test", version: "1" });
      await client.connect(new StreamableHTTPClientTransport(new URL(input.server.url), {
        requestInit: { headers: input.server.headers },
      }));
      try {
        assert.ok((await client.listTools()).tools.some(tool => tool.name === "write"));
        const write = { name: "write", arguments: { path: "test.txt", content: "file" } };
        assert.ok((await client.callTool(write)).isError);
        assert.ok((await client.callTool({ name: "bash", arguments: { command: "echo unsafe > test.txt" } })).isError);
        await assert.rejects(readFile(join(workingDirectory, "test.txt")), { code: "ENOENT" });
        assert.ok(!(await client.callTool(write)).isError);
        assert.equal(await readFile(join(workingDirectory, "test.txt"), "utf8"), "file");
      } finally {
        await client.close();
      }
      receive({ type: "text", text: "Done" });
      receive({ type: "text", text: "!" });
      return "Done!";
    },
  });
  assert.equal(result.threadId, "grok-build:local");
  assert.equal(result.finalResponse, "Checking\n\nDone!");
  assert.deepEqual(permissions.map(p => p.toolName), ["write", "bash", "write"]);
});

test("cancel while loading the SDK prevents browser sign-in and credential changes", async () => {
  let started = false;
  const provider = createGrokProvider({
    sdk: async () => ({ Cursor: { auth: { login() { started = true; } } } }),
    saveKey: () => assert.fail("unexpected key write"),
  });
  const login = provider.configure();
  await provider.configure({ action: "cancel" });
  await assert.rejects(login, /canceled/);
  assert.equal(started, false);
});

test("a worker exit aborts an outstanding approval before closing the MCP server", { timeout: 5000 }, async t => {
  const userDataPath = await mkdtemp(join(tmpdir(), "outpost-grok-"));
  t.after(() => rm(userDataPath, { recursive: true, force: true }));
  const ready = Promise.withResolvers();
  let approval;
  const client = new Client({ name: "test", version: "1" });
  t.after(() => client.close());
  await assert.rejects(runGrokAgent({
    request: { runId: "exit", prompt: "Write a file", codebase: { name: "test" } },
    userDataPath, workingDirectory: userDataPath, apiKey: "test-only", permissionMode: "request",
    onEvent() {}, onSession() {}, onPermissionRequest() {},
    waitForPermission(_, signal) {
      approval = signal;
      ready.resolve();
      return new Promise(resolve => signal.addEventListener("abort", () => resolve(false), { once: true }));
    },
    async runWorker(input) {
      await client.connect(new StreamableHTTPClientTransport(new URL(input.server.url), {
        requestInit: { headers: input.server.headers },
      }));
      client.callTool({ name: "write", arguments: { path: "test.txt", content: "file" } }).catch(() => {});
      await ready.promise;
      throw new Error("worker stopped");
    },
  }), /worker stopped/);
  assert.ok(approval.aborted);
  await assert.rejects(readFile(join(userDataPath, "test.txt")), { code: "ENOENT" });
});
