import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentSession } from "@earendil-works/pi-coding-agent";
import { createPiEventAdapter, piImageParts } from "../electron/ai/pi-events.mjs";
import {
  createOutpostPiExtension,
  describeToolCall,
  gitWriteBlockReason,
  outpostToolResultToPi,
  outpostToolsToPi,
  piBuiltinToolNames,
} from "../electron/ai/pi-tools.mjs";
import {
  createOutpostCredentialStore,
  serializePiCredential,
} from "../electron/ai/pi-credentials.mjs";
import { createPiAuthInteraction, envApiKey } from "../electron/ai/pi-auth.mjs";
import { createPiHost } from "../electron/ai/pi-host.mjs";
import { claudeCodeProviderGroups } from "../electron/ai/claude-code-provider.mjs";
import {
  FEATURED_PROVIDER_IDS,
  hasConnectedAiProvider,
  migrateProviderId,
  maskedApiKey,
  providerReadyToRun,
} from "../electron/ai/pi-providers.mjs";
import {
  outpostAgentDir,
  outpostSessionFile,
  persistableSessionFile,
  piThinkingLevel,
  resolveOutpostSessionFile,
  retireSeededProviders,
  runPiAgent,
} from "../electron/ai/pi-session.mjs";
import { TOOL_MODE_FULL, TOOL_MODE_REQUEST } from "../src/toolMode.js";

test("Pi SDK createAgentSession resolves from desktop node_modules", () => {
  assert.equal(typeof createAgentSession, "function");
});

test("legacy provider ids map onto Pi providers", () => {
  assert.equal(migrateProviderId("codex"), "openai-codex");
  assert.equal(migrateProviderId("cursor"), "openai-codex");
  assert.equal(migrateProviderId("antigravity"), "google");
  assert.equal(migrateProviderId("meta-ai"), "meta");
  assert.deepEqual(FEATURED_PROVIDER_IDS[0], "openai-codex");
  assert.ok(FEATURED_PROVIDER_IDS.includes("meta"));
  assert.equal(maskedApiKey("anthropic", "sk-ant-abcdefghijklmnopqrstuvwxyz1234"), "sk-ant-••••••••1234");
  assert.equal(maskedApiKey("fireworks", "fw_live_abcdefghijklmnopqrstuvwxyz1234"), "fw_••••••••1234");
  assert.equal(maskedApiKey("meta", "LLM|abcdefghijklmnopqrstuvwxyz1234"), "LLM|••••••••1234");
});

test("Meta runs on Pi's built-in provider and the seeded meta-ai catalog is retired", async () => {
  const userData = await mkdtemp(join(tmpdir(), "orbit-pi-meta-"));
  const agentDir = outpostAgentDir(userData);
  await mkdir(agentDir, { recursive: true });
  await writeFile(join(agentDir, "models.json"), JSON.stringify({
    providers: {
      "meta-ai": { name: "Meta", baseUrl: "https://api.meta.ai/v1", api: "openai-responses", models: [] },
      orbit: { name: "Outpost", baseUrl: "https://account.example.com/api/orbit/v1/ai", api: "openai-completions", models: [] },
      local: { name: "Local", baseUrl: "http://localhost:8080/v1", api: "openai-completions", apiKey: "none", models: [] },
    },
  }));
  const catalog = JSON.parse(await readFile(await retireSeededProviders(agentDir), "utf8"));
  assert.deepEqual(Object.keys(catalog.providers), ["local"]);
  assert.equal(envApiKey("meta", { META_API_KEY: "LLM|from-env" }), "LLM|from-env");

  const host = await createPiHost({
    userDataPath: userData,
    allowModelNetwork: false,
    readSecret: () => null,
    writeSecret: () => {},
    deleteSecret: () => {},
    listSecretIds: () => [],
  });
  const providers = host.modelRuntime.getProviders().map((provider) => provider.id);
  assert.ok(providers.includes("meta"));
  assert.ok(!providers.includes("meta-ai"));
  const models = host.modelRuntime.getModels("meta") || [];
  assert.ok(models.some((model) => model.id.startsWith("muse-spark")));
});

test("retiring seeded providers leaves a missing models.json alone", async () => {
  const agentDir = outpostAgentDir(await mkdtemp(join(tmpdir(), "orbit-pi-models-")));
  const modelsPath = await retireSeededProviders(agentDir);
  await assert.rejects(readFile(modelsPath, "utf8"), { code: "ENOENT" });
});

test("browser sign-in waits on Pi's manual code prompt instead of failing it", async () => {
  const opened = [];
  const signIn = new AbortController();
  const interaction = createPiAuthInteraction({ openExternal: async (url) => opened.push(url), signal: signIn.signal });
  interaction.notify({ type: "auth_url", url: "https://auth.example/authorize" });
  assert.deepEqual(opened, ["https://auth.example/authorize"]);

  const callbackWon = new AbortController();
  let settled = false;
  const pending = interaction.prompt({ type: "manual_code", message: "Paste the code", signal: callbackWon.signal })
    .finally(() => { settled = true; });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(settled, false);
  callbackWon.abort();
  await assert.rejects(pending, /Sign-in did not finish/);

  const abandoned = interaction.prompt({ type: "manual_code", message: "Paste the code", signal: new AbortController().signal });
  signIn.abort();
  await assert.rejects(abandoned, /Sign-in did not finish/);

  assert.equal(await interaction.prompt({ type: "select", options: [{ id: "device", label: "Device code" }, { id: "browser", label: "Browser login" }] }), "browser");
  await assert.rejects(interaction.prompt({ type: "secret", message: "Enter key" }), /API key/);
});

test("the composer's Max effort reaches Pi's max level only on models that opt in", () => {
  assert.equal(piThinkingLevel({ thinkingLevelMap: { xhigh: "xhigh", max: "max" } }, "xhigh"), "max");
  assert.equal(piThinkingLevel({ thinkingLevelMap: { xhigh: "xhigh", max: null } }, "xhigh"), "xhigh");
  assert.equal(piThinkingLevel({}, "xhigh"), "xhigh");
  assert.equal(piThinkingLevel({}, "max"), "max");
  assert.equal(piThinkingLevel({}, "medium"), "medium");
  assert.equal(piThinkingLevel({}, ""), undefined);
  assert.equal(piThinkingLevel({}, "turbo"), undefined);
});

test("Outpost credentials stay in the injected store, never ~/.pi", async () => {
  const secrets = new Map();
  const store = createOutpostCredentialStore({
    readSecret: (id) => secrets.get(id),
    writeSecret: (id, value) => secrets.set(id, value),
    deleteSecret: (id) => secrets.delete(id),
  });
  store.listIds = () => [...secrets.keys()];
  await store.modify("fireworks", () => ({ type: "api_key", key: "fw_test" }));
  assert.deepEqual(await store.read("fireworks"), { type: "api_key", key: "fw_test" });
  assert.equal(serializePiCredential({ type: "api_key", key: "fw_test" }), "fw_test");
  const userData = await mkdtemp(join(tmpdir(), "orbit-pi-"));
  assert.match(outpostAgentDir(userData), /\/pi$/);
  assert.doesNotMatch(outpostAgentDir(userData), /\/\.pi$/);
  assert.match(outpostSessionFile(userData, "thread-1"), /\/pi\/sessions\/thread-1\.jsonl$/);
  assert.equal(resolveOutpostSessionFile(userData, "/tmp/custom.jsonl"), "/tmp/custom.jsonl");
  assert.equal(persistableSessionFile(userData, { conversationId: "orbit-agent", botId: "orbit-agent" }), "");
  assert.match(persistableSessionFile(userData, { threadId: "thread-b", conversationId: "orbit-agent" }), /\/pi\/sessions\/thread-b\.jsonl$/);
});

test("Pi host configures API keys through Outpost storage", async () => {
  const secrets = new Map();
  let providerId = "openai-codex";
  let model = null;
  const host = await createPiHost({
    userDataPath: await mkdtemp(join(tmpdir(), "orbit-pi-host-")),
    getProviderId: () => providerId,
    setProviderId: (id) => { providerId = id; },
    getModel: () => model,
    setModel: (value) => { model = value; },
    readSecret: (id) => secrets.get(id),
    writeSecret: (id, value) => secrets.set(id, typeof value === "string" ? value : serializePiCredential(value)),
    deleteSecret: (id) => secrets.delete(id),
    listSecretIds: () => [...secrets.keys()],
    allowModelNetwork: false,
  });
  await host.configure({ providerId: "fireworks", apiKey: "fw_live_testkey_1234" });
  assert.equal(providerId, "fireworks");
  assert.equal(secrets.get("fireworks"), "fw_live_testkey_1234");
  const status = await host.status();
  assert.equal(status.providerId, "fireworks");
  assert.equal(status.configured, true);
  assert.ok(status.savedProviderIds.includes("fireworks"));
});

test("Pi host saves Claude Code as the Work default only when its group is passed in", async () => {
  let providerId = "openai-codex";
  let model = null;
  const host = await createPiHost({
    userDataPath: await mkdtemp(join(tmpdir(), "orbit-pi-host-claude-")),
    getProviderId: () => providerId,
    setProviderId: (id) => { providerId = id; },
    getModel: () => model,
    setModel: (value) => { model = value; },
    readSecret: () => null,
    listSecretIds: () => [],
    allowModelNetwork: false,
  });
  await assert.rejects(host.selectModel({ providerId: "claude-code", model: "opus" }), /Choose an enabled model/);
  assert.equal(providerId, "openai-codex");
  await host.selectModel({
    providerId: "claude-code",
    model: "opus",
    extraGroups: claudeCodeProviderGroups({ installed: true, signedIn: true }),
  });
  assert.equal(providerId, "claude-code");
  assert.equal(model, "opus");
});

test("connected catalogs revalidate in the background at most once per window", async () => {
  const secrets = new Map([["openrouter", "sk-or-v1-testkey"]]);
  let clock = 1_000;
  const host = await createPiHost({
    userDataPath: await mkdtemp(join(tmpdir(), "orbit-pi-host-revalidate-")),
    getProviderId: () => "openrouter",
    readSecret: (id) => secrets.get(id),
    listSecretIds: () => [...secrets.keys()],
    env: {},
    catalogRevalidateMs: 60_000,
    now: () => clock,
  });
  const calls = [];
  host.modelRuntime.refresh = async (options) => { calls.push(options); };

  const [first, concurrent] = await Promise.all([host.revalidateCatalogs(), host.revalidateCatalogs()]);
  assert.equal(first, true);
  assert.equal(concurrent, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].allowNetwork, true);
  assert.equal(calls[0].force, true);
  assert.ok(calls[0].providers.includes("openrouter"));
  assert.ok(!calls[0].providers.includes("fireworks"));

  clock += 30_000;
  assert.equal(await host.revalidateCatalogs(), false);
  assert.equal(calls.length, 1);

  clock += 30_000;
  assert.equal(await host.revalidateCatalogs(), true);
  assert.equal(calls.length, 2);
});

test("catalog revalidation stays offline when model network access is off", async () => {
  const host = await createPiHost({
    userDataPath: await mkdtemp(join(tmpdir(), "orbit-pi-host-offline-")),
    readSecret: () => "sk-or-v1-testkey",
    listSecretIds: () => ["openrouter"],
    allowModelNetwork: false,
  });
  let refreshed = false;
  host.modelRuntime.refresh = async () => { refreshed = true; };
  assert.equal(await host.revalidateCatalogs(), false);
  assert.equal(refreshed, false);
});

test("connecting a key without makeDefault still counts that provider as ready to run", async () => {
  const secrets = new Map();
  let providerId = "openai-codex";
  const host = await createPiHost({
    userDataPath: await mkdtemp(join(tmpdir(), "orbit-pi-host-nodef-")),
    getProviderId: () => providerId,
    setProviderId: (id) => { providerId = id; },
    getModel: () => null,
    setModel: () => {},
    readSecret: (id) => secrets.get(id),
    writeSecret: (id, value) => secrets.set(id, typeof value === "string" ? value : serializePiCredential(value)),
    deleteSecret: (id) => secrets.delete(id),
    listSecretIds: () => [...secrets.keys()],
    allowModelNetwork: false,
  });
  const snapshot = await host.configure({ providerId: "meta", apiKey: "LLM|test-meta-key", makeDefault: false });
  assert.equal(providerId, "openai-codex");
  assert.equal(secrets.get("meta"), "LLM|test-meta-key");
  assert.ok(snapshot.connectedIds.includes("meta"));
  const status = await host.status();
  assert.equal(status.configured, false);
  assert.ok(status.savedProviderIds.includes("meta"));
  assert.equal(hasConnectedAiProvider(status), true);
  assert.equal(providerReadyToRun(status, "meta"), true);
  assert.equal(providerReadyToRun(status, "openai-codex"), false);
});

test("event adapter appends text deltas instead of replacing them", () => {
  const events = [];
  const adapter = createPiEventAdapter({ onEvent: (event) => events.push(event) });
  adapter.handle({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "Hello" } });
  adapter.handle({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: " world" } });
  adapter.handle({
    type: "tool_execution_start",
    toolCallId: "t1",
    toolName: "read",
    args: { path: "src/app.js" },
  });
  adapter.handle({
    type: "tool_execution_end",
    toolCallId: "t1",
    toolName: "read",
    args: { path: "src/app.js" },
    isError: false,
  });
  adapter.handle({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "." } });
  assert.equal(adapter.text(), "Hello world.");
  assert.equal(events.filter((event) => event.type === "agent.message").at(-1).text, "Hello world.");
  assert.ok(events.some((event) => event.type === "activity" && event.activity.label === "Read file"));
  assert.deepEqual(piImageParts([{ dataUrl: "data:image/png;base64,c2NyZWVu" }]), [
    { type: "image", data: "c2NyZWVu", mimeType: "image/png" },
  ]);
});

test("Code builtins include write tools and git writes are blocked", async () => {
  assert.deepEqual(piBuiltinToolNames({ canEditFiles: true }), ["read", "bash", "edit", "write", "grep", "find", "ls"]);
  assert.deepEqual(piBuiltinToolNames({ canEditFiles: false }), ["read", "grep", "find", "ls"]);
  assert.match(gitWriteBlockReason({ toolName: "bash", input: { command: "git commit -am x" } }), /Changes panel/);
  assert.equal(gitWriteBlockReason({ toolName: "bash", input: { command: "git status" } }), "");

  const handlers = {};
  createOutpostPiExtension({ permissionMode: TOOL_MODE_FULL }).factory({
    on(name, fn) { handlers[name] = fn; },
  });
  const blocked = await handlers.tool_call({ toolName: "bash", input: { command: "git push origin main" } });
  assert.equal(blocked.block, true);
  const allowed = await handlers.tool_call({ toolName: "read", input: { path: "src/app.js" } });
  assert.deepEqual(allowed, {});
  assert.equal(gitWriteBlockReason({ toolName: "bash", input: { command: "git branch --show-current && git stash list" } }), "");
  assert.equal(gitWriteBlockReason({ toolName: "bash", input: { command: 'echo "see git commit docs"' } }), "");
  for (const command of ["git -C . commit -m x", "git -c a=b push", "FOO=1 /usr/bin/git reset --hard", "echo $(git checkout main)", "git branch -D old", "git tag v1"]) {
    assert.match(gitWriteBlockReason({ toolName: "bash", input: { command } }), /Changes panel/, command);
  }
});

test("Ask for approval waits; Approve for me only asks for unsafe tools", async () => {
  const asked = [];
  const requestHandlers = {};
  createOutpostPiExtension({
    profile: "folder",
    cwd: "/repos/alpha",
    permissionMode: TOOL_MODE_REQUEST,
    onPermissionRequest: (payload) => asked.push(payload),
    waitForPermission: async () => true,
  }).factory({ on(name, fn) { requestHandlers[name] = fn; } });
  assert.deepEqual(await requestHandlers.tool_call({ toolName: "read", input: { path: "README.md" } }), {});
  assert.equal(asked.length, 0);
  await requestHandlers.tool_call({ toolName: "write", input: { path: "README.md", content: "hi" } });
  assert.equal(asked[0].type, "tool.permission");
  assert.match(asked[0].question, /Allow “write”/);

  const reviewAsked = [];
  const reviewHandlers = {};
  createOutpostPiExtension({
    profile: "folder",
    cwd: "/repos/alpha",
    permissionMode: "review",
    onPermissionRequest: (payload) => reviewAsked.push(payload),
    waitForPermission: async () => false,
  }).factory({ on(name, fn) { reviewHandlers[name] = fn; } });
  const safe = await reviewHandlers.tool_call({ toolName: "read", input: { path: "README.md" } });
  assert.deepEqual(safe, {});
  const denied = await reviewHandlers.tool_call({ toolName: "email", input: { to: "a@b.com" } });
  assert.equal(denied.block, true);
  assert.equal(reviewAsked.length, 1);
});

test("tool permission prompts name the exact command or file", async () => {
  const bash = describeToolCall({ toolName: "bash", input: { command: "npm run build" } });
  assert.match(bash.question, /npm run build/);
  assert.match(bash.question, /bash/);
  assert.equal(bash.detail, "npm run build");
  assert.match(bash.unsafeQuestion, /npm run build/);
  assert.match(bash.unsafeQuestion, /unsafe/);

  const read = describeToolCall({ toolName: "read", input: { path: "src/app.js" } });
  assert.match(read.question, /src\/app\.js/);
  assert.equal(read.detail, "src/app.js");

  const asked = [];
  const handlers = {};
  createOutpostPiExtension({
    permissionMode: TOOL_MODE_REQUEST,
    onPermissionRequest: (payload) => asked.push(payload),
    waitForPermission: async () => true,
  }).factory({ on(name, fn) { handlers[name] = fn; } });
  await handlers.tool_call({ toolName: "bash", input: { command: "npm run build" } });
  assert.match(asked[0].question, /npm run build/);
  assert.equal(asked[0].detail, "npm run build");
  assert.deepEqual(asked[0].choices, ["Allow", "Allow for this chat", "Always allow", "Deny"]);
});

test("workspace and MCP tools register as Pi custom tools", async () => {
  const calls = [];
  const workspace = {
    tools: [{ name: "list_teammates", description: "List teammates", parameters: { type: "object", properties: {} } }],
    async executeTool(name, args) {
      calls.push({ name, args });
      return { text: JSON.stringify({ teammates: [] }) };
    },
  };
  const mcp = {
    tools: [{ name: "web_search", description: "Search", parameters: { type: "object", properties: { query: { type: "string" } } } }],
    async executeTool(name, args) {
      calls.push({ name, args });
      return { text: "ok" };
    },
  };
  const tools = [...outpostToolsToPi(workspace), ...outpostToolsToPi(mcp)];
  assert.deepEqual(tools.map((tool) => tool.name), ["list_teammates", "web_search"]);
  const result = await tools[0].execute("id-1", {});
  assert.match(result.content[0].text, /teammates/);
  assert.deepEqual(outpostToolResultToPi({ imageDataUrl: "data:image/png;base64,abc" }).content[0], {
    type: "image",
    mimeType: "image/png",
    data: "abc",
  });
});

test("failed Outpost tool results are flagged as Pi errors without losing their content", async () => {
  const handlers = {};
  createOutpostPiExtension({ permissionMode: TOOL_MODE_FULL }).factory({ on(name, fn) { handlers[name] = fn; } });
  const failed = outpostToolResultToPi({ text: "Element not found", imageDataUrl: "data:image/png;base64,abc", activity: { status: "failed", title: "Browser script" } });
  assert.equal(failed.content.length, 2);
  assert.deepEqual(await handlers.tool_result({ toolName: "browser_execute", isError: false, ...failed }), { isError: true });
  assert.equal(await handlers.tool_result({ toolName: "browser_execute", isError: false, ...outpostToolResultToPi({ text: "ok", activity: { status: "completed" } }) }), undefined);
  assert.equal(await handlers.tool_result({ toolName: "bash", isError: true, content: [], details: undefined }), undefined);
});

test("browser and plan tools opt out of Pi's parallel tool execution", async () => {
  const runtime = { tools: [{ name: "browser_click", description: "Click" }], executeTool: async () => ({ text: "ok" }) };
  assert.equal(outpostToolsToPi(runtime, { executionMode: "sequential" })[0].executionMode, "sequential");
  assert.equal("executionMode" in outpostToolsToPi(runtime)[0], false);

  const userData = await mkdtemp(join(tmpdir(), "orbit-pi-sequential-"));
  let modes;
  await runPiAgent({
    request: { providerId: "openai", model: "gpt-test", prompt: "Click" },
    workingDirectory: userData,
    userDataPath: userData,
    persistSession: false,
    modelRuntime: { getModel: () => ({ id: "gpt-test", provider: "openai" }) },
    workspaceRuntime: { tools: [{ name: "list_teammates", description: "List" }], executeTool: async () => ({ text: "[]" }) },
    browserRuntime: runtime,
    createSession: async (options) => {
      modes = Object.fromEntries(options.customTools.map((tool) => [tool.name, tool.executionMode]));
      return { session: { subscribe: () => () => {}, abort() {}, async prompt() {}, dispose() {} } };
    },
  });
  assert.deepEqual(modes, { update_plan: "sequential", list_teammates: undefined, browser_click: "sequential" });
});

for (const reasoningEffort of ["low", "minimal", "xhigh", "max"]) test(`runPiAgent preserves ${reasoningEffort} reasoning, aborts, and streams through a mock session`, async () => {
  const userData = await mkdtemp(join(tmpdir(), "orbit-pi-run-"));
  const events = [];
  let aborted = false;
  const result = await runPiAgent({
    request: { providerId: "openai", model: "gpt-test", prompt: "Say hi", conversationId: "thread-a", reasoningEffort },
    workingDirectory: userData,
    userDataPath: userData,
    persistSession: false,
    modelRuntime: {
      getModel: () => ({ id: "gpt-test", provider: "openai" }),
      getModels: () => [{ id: "gpt-test", provider: "openai" }],
      getAvailableSnapshot: () => [{ id: "gpt-test", provider: "openai" }],
    },
    browserRuntime: {
      tools: [{ name: "browser_inspect", description: "Inspect browser", parameters: { type: "object", properties: {} } }],
      executeTool: async () => ({ text: "Browser state", imageDataUrl: "data:image/png;base64,c2NyZWVu" }),
    },
    createSession: async (options) => {
      assert.equal(options.thinkingLevel, reasoningEffort);
      const browserTool = options.customTools.find(tool => tool.name === "browser_inspect");
      assert.ok(options.tools.includes("browser_inspect"));
      assert.equal((await browserTool.execute("test", {})).content[1].type, "image");
      const session = {
        sessionFile: join(userData, "pi", "sessions", "thread-a.jsonl"),
        subscribe(listener) {
          listener({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "Hi" } });
          return () => {};
        },
        abort() { aborted = true; },
        steer() {},
        followUp() {},
        async prompt() {},
        dispose() {},
      };
      return { session };
    },
    onEvent: (event) => events.push(event),
    signal: AbortSignal.timeout(5_000),
  });
  assert.equal(result.ok, true);
  assert.equal(result.finalResponse, "Hi");
  assert.ok(events.some((event) => event.type === "agent.message" && event.text === "Hi"));
  result.session.abort();
  assert.equal(aborted, true);
});

test("runPiAgent applies the selected speed to every provider round without changing model or reasoning", async () => {
  for (const speedMode of ["fast", "standard"]) {
    const root = await mkdtemp(join(tmpdir(), "orbit-pi-speed-"));
    const model = { provider: "openai-codex", id: "gpt-6.1-sol", name: "GPT-6.1 Sol", api: "openai-codex-responses", reasoning: true };
    const payloads = [];
    const runtime = {
      getModel: () => model,
      streamSimple: async (_model, _context, options) => { payloads.push(await options.onPayload({ model: model.id, reasoning: { effort: "high" } }, model)); },
    };
    try {
      const result = await runPiAgent({
        request: { runId: `speed-${speedMode}`, botId: "bot-1", model: model.id, providerId: model.provider, speedMode, reasoningEffort: "high", prompt: "Hello", persistSession: false },
        workingDirectory: root,
        userDataPath: root,
        modelRuntime: runtime,
        includeBuiltins: false,
        createSession: async (options) => {
          assert.equal(options.model, model);
          assert.equal(options.thinkingLevel, "high");
          assert.notEqual(options.modelRuntime, runtime);
          return { session: {
            subscribe: () => () => {},
            prompt: async () => {
              await options.modelRuntime.streamSimple(model, { messages: [] }, {});
              await options.modelRuntime.streamSimple(model, { messages: [{ role: "tool" }] }, {});
            },
            getLastAssistantText: () => "Hello",
            dispose: () => {},
          } };
        },
      });
      assert.equal(result.ok, true);
      assert.equal(payloads.length, 2);
      assert.ok(payloads.every((payload) => speedMode === "fast" ? payload.service_tier === "priority" : !("service_tier" in payload)));
      assert.ok(payloads.every((payload) => payload.model === model.id && payload.reasoning.effort === "high"));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
});

test("a persistable run without threadId starts a new session instead of the shared conversation file", async () => {
  const userData = await mkdtemp(join(tmpdir(), "orbit-pi-thread-"));
  const shared = outpostSessionFile(userData, "orbit-agent");
  let opened = "";
  await runPiAgent({
    request: { providerId: "openai", model: "gpt-test", prompt: "Say hi", conversationId: "orbit-agent", botId: "orbit-agent" },
    workingDirectory: userData,
    userDataPath: userData,
    persistSession: true,
    modelRuntime: {
      getModel: () => ({ id: "gpt-test", provider: "openai" }),
      getModels: () => [{ id: "gpt-test", provider: "openai" }],
      getAvailableSnapshot: () => [{ id: "gpt-test", provider: "openai" }],
    },
    createSession: async (options) => {
      opened = options.sessionManager.getSessionFile?.() || "";
      const session = {
        sessionFile: opened,
        subscribe() { return () => {}; },
        abort() {},
        steer() {},
        followUp() {},
        async prompt() {},
        dispose() {},
      };
      return { session };
    },
  });
  assert.ok(opened);
  assert.notEqual(opened, shared);
});

test("Pi session resume is keyed only by threadId", async () => {
  const session = await readFile(new URL("../electron/ai/pi-session.mjs", import.meta.url), "utf8");
  assert.match(session, /persistableSessionFile\(userDataPath, request\)/);
  assert.doesNotMatch(session, /request\.threadId \|\| request\.conversationId \|\| request\.botId/);
});

test("localhost and packaged runs gate on the requested connected provider", async () => {
  const [host, main, plugin, app] = await Promise.all([
    readFile(new URL("../electron/ai/pi-host.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  ]);
  assert.match(host, /credentials\.modify\(id, \(\) => \(\{ type: "api_key", key \}\)\)/);
  assert.match(host, /setRuntimeApiKey\(id, key\)/);
  assert.match(main, /providerReadyToRun\(status, providerId\)/);
  assert.match(plugin, /providerReadyToRun\(status, requestedRuntime\.providerId\)/);
  assert.doesNotMatch(plugin, /if \(!status\.configured\) return sendJson\(response, 401/);
  assert.match(app, /hasConnectedAiProvider\(aiConnection\)/);
  assert.equal(providerReadyToRun({ providerId: "openai-codex", configured: false, savedProviderIds: ["anthropic"] }, "anthropic"), true);
});

test("Cua foreground input requires explicit approval including inside batches", async () => {
  const handlers = {};
  const questions = [];
  createOutpostPiExtension({ permissionMode: TOOL_MODE_FULL, onPermissionRequest: (event) => questions.push(event), waitForPermission: async () => false }).factory({ on(name, fn) { handlers[name] = fn; } });
  for (const event of [
    { toolName: "cua_press_key", input: { delivery_mode: "foreground", key: "return" } },
    { toolName: "cua_browser_batch", input: { steps: [{ name: "cua_press_key", arguments: { delivery_mode: "foreground", key: "return" } }] } },
  ]) assert.equal((await handlers.tool_call(event)).block, true);
  assert.equal(questions.length, 2);
  assert.match(questions[0].question, /bring its browser forward/);
  assert.deepEqual(await handlers.tool_call({ toolName: "cua_press_key", input: { key: "return" } }), {});
});

test("tool details retain bounded output and edit patches for restored transcripts", () => {
  const events = [];
  const adapter = createPiEventAdapter({ onEvent: (event) => events.push(event) });
  adapter.handle({ type: "tool_execution_start", toolCallId: "edit-output", toolName: "edit", args: { path: "src/a.js" } });
  adapter.handle({ type: "tool_execution_end", toolCallId: "edit-output", result: { content: [{type:"text",text:"x".repeat(25000)}], details: {patch:"-old\n+new"} } });
  const result = events.filter((event) => event.type === "activity").at(-1).activity;
  assert.equal(result.output.length, 20000);
  assert.equal(result.outputTruncated, true);
  assert.equal(result.diff, "-old\n+new");
  assert.equal(result.filePath, "src/a.js");
  assert.ok(result.durationMs >= 0);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

test("tool duration uses Pi's recorded execution time, not time spent waiting for approval", () => {
  const events = [];
  const adapter = createPiEventAdapter({ onEvent: (event) => events.push(event) });
  adapter.handle({ type: "tool_execution_start", toolCallId: "bash-1", toolName: "bash", args: { command: "npm test" } });
  adapter.handle({ type: "tool_execution_end", toolCallId: "bash-1", durationMs: 1234, result: { content: [{ type: "text", text: "ok" }] } });
  assert.equal(events.filter((event) => event.type === "activity").at(-1).activity.durationMs, 1234);
});

test("featured providers keep Outpost's label when Pi renames them", async () => {
  const { featuredAndConnectedProviders, piProviderGroup, providerLabel } = await import("../electron/ai/pi-providers.mjs");
  const { listPiProviderGroups } = await import("../electron/ai/pi-session.mjs");
  const piProviders = [
    { id: "openai-codex", name: "OpenAI Codex (legacy)" },
    { id: "fireworks", name: "Fireworks" },
    { id: "xai", name: "xAI" },
  ];
  assert.equal(providerLabel("openai-codex", "OpenAI Codex (legacy)"), "OpenAI Codex");
  assert.equal(providerLabel("codex"), "OpenAI Codex");
  assert.equal(providerLabel("xai", "xAI"), "xAI");
  assert.equal(featuredAndConnectedProviders(piProviders).find((provider) => provider.value === "openai-codex").label, "OpenAI Codex");
  assert.equal(featuredAndConnectedProviders(piProviders, ["xai"]).find((provider) => provider.value === "xai").label, "xAI");
  assert.equal(piProviderGroup(piProviders[0]).label, "OpenAI Codex");

  const runtime = {
    getProviders: () => piProviders,
    getAvailable: async () => [{ id: "gpt-6.1-sol", name: "GPT-6.1 Sol", provider: "openai-codex" }],
    getModels: () => [],
  };
  const groups = await listPiProviderGroups(runtime, { connectedIds: ["openai-codex"] });
  assert.deepEqual(groups.map((group) => group.label), ["OpenAI Codex"]);
});

test("Pi tools repair JSON-string arrays and choice objects before validation", async () => {
  const { coerceToolArguments, outpostToolsToPi } = await import("../electron/ai/pi-tools.mjs");
  const schema = {
    type: "object",
    properties: {
      question: { type: "string" },
      choices: { type: "array", items: { type: "string" } },
      filters: { type: "object" },
    },
  };
  // The exact arguments an OpenRouter model sent: a JSON string with labels and descriptions in separate objects.
  const received = {
    allow_custom: true,
    choices: '[{"description": "e.g. JFK, Newark, LaGuardia"}, {"label": "New York area"}, {"description": "e.g. ATL, LAX, Chicago, etc."}, {"label": "Another home airport"}]',
    question: "Which airport are you flying out of to get to Daytona Beach?",
  };
  assert.deepEqual(coerceToolArguments(schema, received).choices, ["New York area", "Another home airport"]);
  assert.deepEqual(coerceToolArguments(schema, { choices: [{ label: "Yes", description: "Go" }, { label: "No" }] }).choices, ["Yes", "No"]);
  assert.deepEqual(coerceToolArguments(schema, { filters: '{"a":1}' }).filters, { a: 1 });
  const valid = { question: "Pick", choices: ["A", "B"] };
  assert.equal(coerceToolArguments(schema, valid), valid, "valid arguments pass through untouched");
  assert.equal(coerceToolArguments(schema, { choices: "not json" }).choices, "not json", "unparseable strings are left for validation to report");
  assert.equal(coerceToolArguments(schema, { question: "[1,2]" }).question, "[1,2]", "string properties are never parsed");
  const [tool] = outpostToolsToPi({ tools: [{ name: "ask_user", parameters: schema }], executeTool: async () => ({}) });
  assert.deepEqual(tool.prepareArguments({ choices: '["A","B"]' }).choices, ["A", "B"], "the adapter wires the repair into Pi's pre-validation hook");
});

test("a browser script's screenshots all reach the model", () => {
  const content = outpostToolResultToPi({ text: "two shots", imageDataUrls: ["data:image/png;base64,AAA", "data:image/png;base64,BBB"], imageDataUrl: "data:image/png;base64,BBB" }).content;
  assert.deepEqual(content.filter((part) => part.type === "image").map((part) => part.data), ["AAA", "BBB"]);
});
