import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { createCodexAppServer } from "../electron/ai/codex-app-server.mjs";
import {
  CODEX_PROVIDER_ID,
  codexEffort,
  codexModelOptions,
  codexServiceTier,
  codexThreadId,
  codexToolSignature,
  createCodexStatusCache,
  parseCodexThreadId,
  readCodexStatus,
  withCodexStatus,
} from "../electron/ai/codex-provider.mjs";
import {
  activityForCodexItem,
  codexDynamicTools,
  codexMessage,
  codexFileChangeCall,
  codexToolName,
  codexToolNameMap,
  codexLimitResetsAt,
  codexShellCommand,
  completeWithCodex,
  createCodexEventAdapter,
  outpostToolResultToCodex,
  runCodexAgent,
} from "../electron/ai/codex-session.mjs";
import { applyGoalUpdate, currentGoal, goalCommandError, goalSuggestions, parseGoalCommand } from "../src/goalStatus.js";
import { USAGE_LIMIT_CODE } from "../electron/ai/model-fallback.mjs";

const CODEX_MODELS = [
  { id: "gpt-6.2-sol", displayName: "GPT-6.2-Sol", isDefault: true, hidden: false, inputModalities: ["text", "image"], serviceTiers: [{ id: "priority" }, { id: "ultrafast" }], supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }, { reasoningEffort: "high" }, { reasoningEffort: "xhigh" }, { reasoningEffort: "max" }] },
  { id: "gpt-6.1-terra", displayName: "GPT-6.1 Terra", hidden: false, inputModalities: ["text", "image"], serviceTiers: [{ id: "priority" }], supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }] },
  { id: "gpt-reserve", displayName: "GPT-Reserve", hidden: true, inputModalities: ["text"], serviceTiers: [] },
  { id: "gpt-text", displayName: "GPT-Text", hidden: false, inputModalities: ["text"], serviceTiers: [] },
];
const SIGNED_IN = { installed: true, signedIn: true, version: "0.169.0", account: { type: "chatgpt", email: "a@b.c", planType: "pro" }, models: CODEX_MODELS };

const piStatus = (overrides = {}) => ({
  providerId: "openrouter",
  providerLabel: "OpenRouter",
  configured: true,
  model: "openai/gpt-6.1-sol",
  models: [{ value: "openai/gpt-6.1-sol", label: "GPT-6.1 Sol" }],
  savedProviderIds: ["openrouter", "openai-codex"],
  providerGroups: [
    { id: "openai-codex", label: "Pi's copy", models: [{ value: "gpt-6.1-sol", label: "Stale" }] },
    { id: "openrouter", label: "OpenRouter", models: [{ value: "openai/gpt-6.1-sol", label: "GPT-6.1 Sol" }] },
  ],
  ...overrides,
});

test("Codex replaces Pi's ChatGPT group with the live Codex list, in Codex's order", () => {
  const status = withCodexStatus(piStatus(), SIGNED_IN, { providerId: "openrouter" });
  assert.deepEqual(status.providerGroups.map((group) => group.id), [CODEX_PROVIDER_ID, "openrouter"]);
  const codex = status.providerGroups[0];
  assert.equal(codex.label, "OpenAI Codex");
  assert.deepEqual(codex.models.map((option) => option.value), ["gpt-6.2-sol", "gpt-6.1-terra", "gpt-text"], "hidden models stay out and the order is Codex's");
  assert.deepEqual(codex.models.map((option) => option.label), ["GPT-6.2 Sol", "GPT-6.1 Terra", "GPT-Text"]);
  assert.equal(codex.models[0].supportsFast, true);
  assert.equal(codex.models[2].supportsFast, false);
  assert.equal(codex.models[2].supportsImageInput, false);
  assert.equal(status.savedProviderIds.filter((id) => id === CODEX_PROVIDER_ID).length, 1);
  assert.equal(status.providerId, "openrouter", "another saved default is left alone");
  assert.equal(status.codex.planType, "pro");
});

test("a signed-out Codex leaves no ChatGPT group, and a saved Codex default falls back", () => {
  const signedOut = withCodexStatus(piStatus({ providerId: "openai-codex", model: "gpt-6.2-sol" }), { installed: true, signedIn: false }, { providerId: "openai-codex", model: "gpt-6.2-sol" });
  assert.deepEqual(signedOut.providerGroups.map((group) => group.id), ["openrouter"]);
  assert.ok(!signedOut.savedProviderIds.includes(CODEX_PROVIDER_ID));
  assert.equal(signedOut.providerId, "openrouter");
  assert.equal(signedOut.configured, true);

  const ready = withCodexStatus(piStatus({ providerId: "openai-codex" }), SIGNED_IN, { providerId: "openai-codex", model: "retired-model" });
  assert.equal(ready.providerId, CODEX_PROVIDER_ID);
  assert.equal(ready.configured, true);
  assert.equal(ready.model, "gpt-6.2-sol", "a model Codex no longer lists moves to Codex's default");
  assert.equal(ready.modelLabel, "GPT-6.2 Sol");
  assert.equal(withCodexStatus(piStatus({ providerId: "openai-codex" }), SIGNED_IN, { providerId: "openai-codex", model: "gpt-6.1-terra" }).model, "gpt-6.1-terra");
});

test("automatic Codex selections follow a new default while explicit selections stay pinned", () => {
  const selection = { providerId: CODEX_PROVIDER_ID, model: null };
  const original = withCodexStatus(piStatus(), SIGNED_IN, selection);
  const updated = {
    ...SIGNED_IN,
    models: [
      ...SIGNED_IN.models.map(model => ({ ...model, isDefault: false })),
      { id: "new-default", displayName: "New default", isDefault: true },
    ],
  };
  assert.equal(withCodexStatus(piStatus(), updated, selection).model, "new-default");
  assert.equal(withCodexStatus(piStatus(), updated, { ...selection, model: original.model }).model, original.model);
});

test("Codex thread ids carry the tool signature and never match another runtime's", () => {
  const signature = codexToolSignature(["b", "a", "a"]);
  assert.equal(signature, codexToolSignature(["a", "b"]), "order and duplicates do not change the signature");
  assert.notEqual(signature, codexToolSignature(["a", "b", "c"]));
  const id = codexThreadId("019a", signature);
  assert.equal(id, `codex:019a#${signature}`);
  assert.deepEqual(parseCodexThreadId(id), { sessionId: "019a", toolSignature: signature });
  assert.deepEqual(parseCodexThreadId("claude-code:abc"), { sessionId: "", toolSignature: "" });
  assert.deepEqual(parseCodexThreadId("/Users/x/pi/sessions/chat.jsonl"), { sessionId: "", toolSignature: "" });
});

test("effort and speed map onto what each Codex model supports", () => {
  const [sol, terra, text] = codexModelOptions(CODEX_MODELS);
  assert.equal(codexEffort("xhigh", sol), "max", "Max uses Codex's max when the model has it");
  assert.equal(codexEffort("xhigh", terra), "high", "otherwise the strongest effort nearby");
  assert.equal(codexEffort("minimal", sol), "low");
  assert.equal(codexEffort("medium", terra), "low");
  assert.equal(codexEffort("", sol), undefined);
  assert.equal(codexServiceTier("fast", sol), "priority");
  assert.equal(codexServiceTier("standard", sol), "default");
  assert.equal(codexServiceTier(undefined, sol), undefined);
  assert.throws(() => codexServiceTier("fast", text), { code: "SPEED_UNAVAILABLE" });
});

test("status reads sign-in and models through the app server and keeps the last list offline", async () => {
  const calls = [];
  const client = {
    start: async () => ({ userAgent: "orbit/0.169.0 (Mac OS 27; arm64)" }),
    request: async (method) => {
      calls.push(method);
      if (method === "account/read") return { account: { type: "chatgpt", email: "a@b.c", planType: "pro" } };
      if (method === "model/list") return { data: CODEX_MODELS, nextCursor: null };
      throw new Error(method);
    },
  };
  const status = await readCodexStatus({ client, executable: "/bin/codex" });
  assert.equal(status.signedIn, true);
  assert.equal(status.version, "0.169.0");
  assert.equal(status.models.length, 4);
  assert.deepEqual(calls, ["account/read", "model/list"]);
  assert.equal((await readCodexStatus({ client, executable: "" })).installed, false);

  const saved = [];
  let offline = false;
  const cache = createCodexStatusCache({
    read: async () => (offline ? { ...SIGNED_IN, models: [], error: "offline" } : SIGNED_IN),
    retained: { load: () => [], save: (models) => saved.push(models) },
    ttlMs: 0,
  });
  await cache.refresh();
  assert.equal(saved.length, 1);
  offline = true;
  const later = await cache.refresh({ force: true });
  assert.equal(later.models.length, 4, "a failed list keeps the last one");
});

test("shell commands are judged without Codex's login-shell wrapper", () => {
  assert.equal(codexShellCommand("/bin/zsh -lc 'ls -la'"), "ls -la");
  assert.equal(codexShellCommand(`/bin/bash -c "echo \\"hi\\""`), 'echo "hi"');
  assert.equal(codexShellCommand("/bin/zsh -lc 'echo '\\''quoted'\\'''"), "echo 'quoted'");
  assert.equal(codexShellCommand("git status"), "git status");
  assert.deepEqual(codexFileChangeCall({ path: "/a.txt", kind: { type: "add" } }), { toolName: "write", input: { path: "/a.txt" } });
  assert.deepEqual(codexFileChangeCall({ path: "/a.txt", kind: { type: "update", move_path: null } }), { toolName: "edit", input: { path: "/a.txt" } });
});

test("Outpost tools become Codex dynamic tools and their results come back as content", () => {
  const runtime = { tools: [{ name: "list_teammates", description: "List", parameters: { type: "object", properties: { q: { type: "string" } } } }, { name: "ask_user", parameters: null }] };
  const tools = codexDynamicTools([{ runtime }, { runtime }]);
  assert.deepEqual(tools.map((tool) => tool.name), ["list_teammates", "ask_user"], "duplicates appear once");
  assert.deepEqual(tools[1].inputSchema, { type: "object", properties: {} });
  assert.deepEqual(outpostToolResultToCodex({ text: "done", imageDataUrl: "data:image/png;base64,AAA" }), {
    success: true,
    contentItems: [{ type: "inputText", text: "done" }, { type: "inputImage", imageUrl: "data:image/png;base64,AAA" }],
  });
  assert.equal(outpostToolResultToCodex({ text: "no", activity: { status: "failed" } }).success, false);
});

test("MCP tool names avoid the mcp__ names Codex reserves for its own servers", () => {
  assert.equal(codexToolName("mcp__marketing_tool__ad_creator_templates"), "outpost_mcp__marketing_tool__ad_creator_templates");
  assert.equal(codexToolName("mcp"), "outpost_mcp");
  assert.equal(codexToolName("mcp_notes"), "mcp_notes", "only the reserved mcp__ prefix changes");
  assert.equal(codexToolName("list_teammates"), "list_teammates");
  assert.equal(codexToolName("a.b c"), "a_b_c", "names match Codex's identifier pattern");
  assert.ok(codexToolName(`mcp__${"x".repeat(200)}`).length <= 128);
  const runtime = { tools: [{ name: "mcp__marketing_tool__ad_creator_templates" }, { name: "ask_user" }] };
  assert.deepEqual(codexDynamicTools([{ runtime }]).map((tool) => tool.name), ["outpost_mcp__marketing_tool__ad_creator_templates", "ask_user"]);
  assert.deepEqual([...codexToolNameMap([{ runtime }])], [
    ["outpost_mcp__marketing_tool__ad_creator_templates", "mcp__marketing_tool__ad_creator_templates"],
    ["ask_user", "ask_user"],
  ]);
});

test("Codex items become the activity rows Pi and Claude Code runs produce", () => {
  assert.deepEqual(activityForCodexItem({ type: "commandExecution", command: "/bin/zsh -lc 'npm test'" }), { kind: "command", label: "Ran command", detail: "npm test" });
  assert.equal(activityForCodexItem({ type: "fileChange", changes: [{ path: "/x/a.js", kind: { type: "add" } }] }).label, "Wrote file");
  assert.equal(activityForCodexItem({ type: "fileChange", changes: [{ path: "/x/a.js", kind: { type: "update" } }, { path: "/x/b.js", kind: { type: "update" } }] }).label, "Edited files");
  assert.equal(activityForCodexItem({ type: "dynamicToolCall", tool: "web_search", arguments: { objective: "news" } }).kind, "search");
  assert.deepEqual(activityForCodexItem({ type: "imageGeneration", revisedPrompt: "a fox" }, { imagePath: "/out/fox.png" }).image, { prompt: "a fox", size: "auto", path: "/out/fox.png" });
  assert.equal(activityForCodexItem({ type: "reasoning" }), null);
  const now = Math.floor(Date.now() / 1000);
  assert.equal(codexLimitResetsAt({ primary: { usedPercent: 40, resetsAt: now + 60 }, secondary: { usedPercent: 100, resetsAt: now + 3600 } }), (now + 3600) * 1000, "the full window decides when the plan is back");
  assert.equal(codexLimitResetsAt(null), null);
});

/**
 * A stand-in for the shared app server. `script(turnIndex, input)` returns the
 * notifications and requests Codex would send for that turn; requests wait for
 * the run's answer before the script goes on.
 */
function fakeClient({ scripts = [], resumeFails = false, goalRequest } = {}) {
  const listeners = new Set();
  const exits = new Set();
  const handlers = new Map();
  const calls = [];
  const answers = [];
  let turns = 0;
  const emit = (method, params) => { for (const listener of [...listeners]) listener(method, params); };
  async function play(threadId, turnId, steps) {
    for (const step of steps) {
      await new Promise((resolve) => setImmediate(resolve));
      if (step.request) {
        const answer = await handlers.get(threadId)(step.request, { threadId, turnId, ...step.params });
        answers.push({ method: step.request, answer });
      } else {
        emit(step.method, { threadId, turnId, ...step.params });
      }
    }
  }
  return {
    calls,
    answers,
    emit,
    start: async () => ({}),
    onNotification: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    onExit: (listener) => { exits.add(listener); return () => exits.delete(listener); },
    handleThread: (threadId, handler) => { handlers.set(threadId, handler); return () => handlers.delete(threadId); },
    async request(method, params) {
      calls.push({ method, params });
      if (method.startsWith("thread/goal/")) return goalRequest(method, params, emit);
      if (method === "thread/start") return { thread: { id: "thread-new" } };
      if (method === "thread/resume") {
        if (resumeFails) throw new Error("no rollout");
        return { thread: { id: params.threadId } };
      }
      if (method === "turn/start") {
        const index = turns++;
        const turnId = `turn-${index}`;
        const steps = scripts[index] || [{ method: "turn/completed", params: { turn: { id: turnId, status: "completed" } } }];
        setImmediate(() => play(params.threadId, turnId, steps.map((step) => (step.method === "turn/completed" ? { ...step, params: { turn: { id: turnId, ...step.params.turn } } } : step))));
        return { turn: { id: turnId } };
      }
      return {};
    },
  };
}

const reply = (id, text) => ({ method: "item/completed", params: { item: { type: "agentMessage", id, text, phase: "final_answer" } } });
const done = (status = "completed", extra = {}) => ({ method: "turn/completed", params: { turn: { status, ...extra } } });

async function runDir() {
  return mkdtemp(join(tmpdir(), "orbit-codex-"));
}

test("Codex can enable its native image tool in an isolated turn without enabling shell tools", async () => {
  const dir = await runDir();
  const client = fakeClient();
  await runCodexAgent({
    client, userDataPath: dir, workingDirectory: dir,
    request: { prompt: "Generate an image" },
    includeBuiltins: false, nativeImages: true, persistSession: false,
  });
  const start = client.calls.find(({ method }) => method === "thread/start").params;
  assert.equal(start.ephemeral, true);
  assert.equal(start.sandbox, "read-only");
  assert.equal(start.config["features.image_generation"], true);
  assert.equal(start.config["features.shell_tool"], false);
  assert.deepEqual(start.dynamicTools, []);

  const chat = fakeClient();
  await runCodexAgent({
    client: chat, userDataPath: dir, workingDirectory: dir,
    request: { prompt: "Generate with Antigravity" },
    imageRuntime: { tools: [{ name: "generate_image", parameters: { type: "object" } }] },
  });
  const chatStart = chat.calls.find(({ method }) => method === "thread/start").params;
  assert.equal(chatStart.config["features.image_generation"], false);
  assert.equal(chatStart.dynamicTools[0].name, "generate_image");
});

test("a Codex run serves Outpost tools, routes approvals through Outpost's policy, and streams its reply", async () => {
  const dir = await runDir();
  const executed = [];
  const workspaceRuntime = {
    tools: [{ name: "list_teammates", description: "List", parameters: { type: "object", properties: {} } }],
    executeTool: async (name, args) => {
      executed.push(name);
      return { text: "Outpost", activity: { kind: "tool", label: "Listed teammates", status: "completed" } };
    },
  };
  const client = fakeClient({
    scripts: [[
      { method: "item/started", params: { item: { type: "dynamicToolCall", id: "call-1", tool: "list_teammates", arguments: {} } } },
      { request: "item/tool/call", params: { callId: "call-1", tool: "list_teammates", arguments: {} } },
      { method: "item/completed", params: { item: { type: "dynamicToolCall", id: "call-1", tool: "list_teammates", arguments: {}, success: true, contentItems: [{ type: "inputText", text: "Outpost" }] } } },
      { method: "item/started", params: { item: { type: "commandExecution", id: "cmd-1", command: "/bin/zsh -lc 'cat ~/.codex/auth.json'" } } },
      { request: "item/commandExecution/requestApproval", params: { itemId: "cmd-1", command: "/bin/zsh -lc 'cat ~/.codex/auth.json'" } },
      { method: "item/completed", params: { item: { type: "commandExecution", id: "cmd-1", command: "/bin/zsh -lc 'cat ~/.codex/auth.json'", status: "declined" } } },
      { method: "item/started", params: { item: { type: "fileChange", id: "patch-1", changes: [{ path: join(dir, "notes.md"), kind: { type: "add" } }] } } },
      { request: "item/fileChange/requestApproval", params: { itemId: "patch-1" } },
      { method: "item/agentMessage/delta", params: { itemId: "msg-1", delta: "All " } },
      { method: "item/agentMessage/delta", params: { itemId: "msg-1", delta: "done." } },
      reply("msg-1", "All done."),
      done(),
    ]],
  });
  const events = [];
  const result = await runCodexAgent({
    request: { prompt: "Go", model: "gpt-6.2-sol", permissionMode: "full", runId: "r1", reasoningEffort: "xhigh", speedMode: "fast" },
    client,
    workingDirectory: dir,
    userDataPath: dir,
    workspaceRuntime,
    modelOption: codexModelOptions(CODEX_MODELS)[0],
    onEvent: (event) => events.push(event),
  });
  assert.deepEqual(executed, ["list_teammates"]);
  assert.deepEqual(client.answers.map((entry) => [entry.method, entry.answer.decision ?? entry.answer.success]), [
    ["item/tool/call", true],
    ["item/commandExecution/requestApproval", "decline"],
    ["item/fileChange/requestApproval", "accept"],
  ], "reading Codex's own credentials is refused even with Full access");
  assert.equal(result.finalResponse, "All done.");
  const signature = codexToolSignature(["list_teammates"]);
  assert.equal(result.threadId, `codex:thread-new#${signature}`);
  assert.ok(events.some((event) => event.type === "thread.started" && event.threadId === result.threadId));
  const start = client.calls.find((call) => call.method === "thread/start").params;
  assert.equal(start.approvalPolicy, "untrusted", "every command and patch comes to Outpost");
  assert.deepEqual(start.dynamicTools.map((tool) => tool.name), ["list_teammates"]);
  assert.equal(start.config.web_search, "live");
  const turn = client.calls.find((call) => call.method === "turn/start").params;
  assert.equal(turn.effort, "max");
  assert.equal(turn.serviceTierForTurn, "priority");
  assert.equal(turn.model, "gpt-6.2-sol");
  const rows = events.filter((event) => event.type === "activity").map((event) => [event.activity.label, event.activity.status]);
  assert.deepEqual(rows.filter(([, status]) => status !== "in_progress"), [["Listed teammates", "completed"], ["Ran command", "failed"]]);
  assert.ok(events.some((event) => event.type === "run.item" && event.item.phase === "final"));
  assert.ok(client.calls.some((call) => call.method === "thread/unsubscribe"));
});

test("a Codex run calls direct Outpost workspace MCP tools under their unreserved Codex names", async () => {
  const dir = await runDir();
  const executed = [];
  const mcpName = "mcp__outpost_data__outpost_records";
  const codexName = `outpost_${mcpName}`;
  const mcpRuntime = {
    tools: [{ name: mcpName, description: "Records", parameters: { type: "object", properties: {} }, policy: { source: "mcp", server: "outpost_data", managed: true, workspaceProvider: true } }],
    servers: [{ id: "orbitos:workspace", name: "outpost_data", status: "connected", toolCount: 1, toolPrefix: "mcp__outpost_data__", managed: true }],
    unavailable: [],
    executeTool: async (name) => {
      executed.push(name);
      return { text: "templates" };
    },
  };
  const client = fakeClient({
    scripts: [[
      { method: "item/started", params: { item: { type: "dynamicToolCall", id: "call-1", tool: codexName, arguments: {} } } },
      { request: "item/tool/call", params: { callId: "call-1", tool: codexName, arguments: {} } },
      { method: "item/completed", params: { item: { type: "dynamicToolCall", id: "call-1", tool: codexName, arguments: {}, success: true, contentItems: [{ type: "inputText", text: "templates" }] } } },
      reply("msg-1", "Done."),
      done(),
    ]],
  });
  const events = [];
  await runCodexAgent({
    request: { prompt: "Go", model: "gpt-6.2-sol", permissionMode: "full", runId: "r-mcp", mcpCatalog: [{ id: "orbitos:workspace", name: "outpost_data" }] },
    client,
    workingDirectory: dir,
    userDataPath: dir,
    mcpRuntime,
    modelOption: codexModelOptions(CODEX_MODELS)[0],
    onEvent: (event) => events.push(event),
  });
  const start = client.calls.find((call) => call.method === "thread/start").params;
  assert.deepEqual(start.dynamicTools.map((tool) => tool.name), [codexName]);
  assert.ok(start.developerInstructions.includes(`(${codexName.replace("outpost_records", "")}*)`), "the instructions name the tools Codex has");
  assert.deepEqual(executed, [mcpName], "Outpost runs the tool under its own name");
  assert.equal(client.answers[0].answer.success, true);
  const labels = events.filter((event) => event.type === "activity").map((event) => event.activity.label);
  assert.ok(labels.length && labels.every((label) => !label.startsWith("orbit_")), "activity rows show Outpost's tool name");
});

test("Ask for approval waits for the user, and a no blocks the command", async () => {
  const dir = await runDir();
  const asked = [];
  const client = fakeClient({
    scripts: [[
      { request: "item/commandExecution/requestApproval", params: { itemId: "cmd-1", command: "/bin/zsh -lc 'rm -rf build'" } },
      reply("msg-1", "Skipped."),
      done(),
    ]],
  });
  await runCodexAgent({
    request: { prompt: "Clean", permissionMode: "request", runId: "r2" },
    client,
    workingDirectory: dir,
    userDataPath: dir,
    onPermissionRequest: (request) => asked.push(request.question),
    waitForPermission: async () => null,
  });
  assert.equal(asked.length, 1);
  assert.match(asked[0], /rm -rf build/);
  assert.equal(client.answers[0].answer.decision, "decline");
});

test("a thread resumes with the same tools and starts fresh with the chat history when they change", async () => {
  const dir = await runDir();
  const runtime = { tools: [{ name: "a" }], executeTool: async () => ({}) };
  const signature = codexToolSignature(["a"]);
  const same = fakeClient();
  await runCodexAgent({ request: { prompt: "Next", threadId: `codex:thread-old#${signature}`, permissionMode: "full", messages: [{ author: "user", text: "Earlier" }] }, client: same, workingDirectory: dir, userDataPath: dir, workspaceRuntime: runtime });
  assert.ok(same.calls.some((call) => call.method === "thread/resume" && call.params.threadId === "thread-old"));
  assert.equal(same.calls.find((call) => call.method === "turn/start").params.input[0].text, "Next", "a resumed thread already has its history");

  const changed = fakeClient();
  const result = await runCodexAgent({ request: { prompt: "Next", threadId: "codex:thread-old#000000000000", permissionMode: "full", messages: [{ author: "user", text: "Earlier" }, { author: "bot", text: "Reply" }] }, client: changed, workingDirectory: dir, userDataPath: dir, workspaceRuntime: runtime });
  assert.ok(!changed.calls.some((call) => call.method === "thread/resume"));
  assert.match(changed.calls.find((call) => call.method === "turn/start").params.input[0].text, /Recent Outpost context/);
  assert.equal(result.threadId, `codex:thread-new#${signature}`);

  const gone = fakeClient({ resumeFails: true });
  await runCodexAgent({ request: { prompt: "Next", threadId: `codex:thread-old#${signature}`, permissionMode: "full", messages: [{ author: "user", text: "Earlier" }] }, client: gone, workingDirectory: dir, userDataPath: dir, workspaceRuntime: runtime });
  assert.ok(gone.calls.some((call) => call.method === "thread/start"), "a session Codex lost starts over");
});

test("follow-ups run as later turns in the same run, and steering joins the active turn", async () => {
  const dir = await runDir();
  const client = fakeClient({ scripts: [[reply("m1", "First."), done()], [reply("m2", "Second."), done()]] });
  let ready;
  const sessionReady = new Promise((resolve) => { ready = resolve; });
  const running = runCodexAgent({ request: { prompt: "One", permissionMode: "full" }, client, workingDirectory: dir, userDataPath: dir, onSession: ready });
  const session = await sessionReady;
  await session.followUp("Two");
  await session.steer("Faster");
  const result = await running;
  const turns = client.calls.filter((call) => call.method === "turn/start");
  assert.equal(turns.length, 2);
  assert.equal(turns[1].params.input[0].text, "Two");
  assert.ok(client.calls.some((call) => call.method === "turn/steer" && call.params.input[0].text === "Faster"));
  assert.equal(result.finalResponse, "First.\n\nSecond.");
});

test("a ChatGPT plan limit fails the run as a usage limit with Codex's reset time", async () => {
  const dir = await runDir();
  const resetsAt = Math.floor(Date.now() / 1000) + 3600;
  const client = fakeClient({ scripts: [[done("failed", { error: { message: "You've hit your usage limit.", codexErrorInfo: "usageLimitExceeded" } })]] });
  client.emit("account/rateLimits/updated", { rateLimits: { primary: { usedPercent: 100, resetsAt } } });
  const running = runCodexAgent({ request: { prompt: "Go", model: "gpt-6.2-sol", permissionMode: "full" }, client, workingDirectory: dir, userDataPath: dir });
  setImmediate(() => client.emit("account/rateLimits/updated", { rateLimits: { primary: { usedPercent: 100, resetsAt } } }));
  await assert.rejects(running, (error) => {
    assert.equal(error.code, USAGE_LIMIT_CODE);
    assert.equal(error.usageLimit.providerId, CODEX_PROVIDER_ID);
    assert.equal(error.usageLimit.model, "gpt-6.2-sol");
    assert.equal(error.usageLimit.resetsAt, resetsAt * 1000);
    return true;
  });
});

test("stopping interrupts the Codex turn", async () => {
  const dir = await runDir();
  const controller = new AbortController();
  const client = fakeClient({ scripts: [[{ method: "item/agentMessage/delta", params: { itemId: "m", delta: "Working" } }]] });
  const running = runCodexAgent({ request: { prompt: "Go", permissionMode: "full" }, client, workingDirectory: dir, userDataPath: dir, signal: controller.signal });
  await new Promise((resolve) => setTimeout(resolve, 20));
  controller.abort();
  await assert.rejects(running, /Run stopped/);
  assert.ok(client.calls.some((call) => call.method === "turn/interrupt"));
});

test("side jobs get one answer from a tool-less, unsaved Codex thread", async () => {
  const client = fakeClient({ scripts: [[reply("m", "Sourdough at Home"), done()]] });
  const text = await completeWithCodex({ client, model: "gpt-5.6-luna", reasoning: "minimal", instructions: "Title it.", prompt: "Bread" });
  assert.equal(text, "Sourdough at Home");
  const start = client.calls.find((call) => call.method === "thread/start").params;
  assert.equal(start.ephemeral, true);
  assert.equal(start.baseInstructions, "Title it.");
  assert.equal(start.config["features.shell_tool"], false);
  assert.equal(start.config["features.image_generation"], false);
  assert.equal(client.calls.find((call) => call.method === "turn/start").params.effort, "low");

  const failing = fakeClient({ scripts: [[done("failed", { error: { message: "Model not found" } })]] });
  await assert.rejects(completeWithCodex({ client: failing, prompt: "x" }), /Model not found/);
});

/** A fake `codex app-server` process that answers each request with `respond`. */
function fakeProcess(respond) {
  const proc = new EventEmitter();
  proc.stdin = new PassThrough();
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.kill = () => proc.emit("exit", 0);
  let buffer = "";
  proc.stdin.on("data", (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const message = JSON.parse(buffer.slice(0, index));
      buffer = buffer.slice(index + 1);
      if (message.id != null && message.method) respond(message, proc);
      else if (message.id != null) proc.emit("answer", message);
    }
  });
  return proc;
}

test("the app server client starts Codex in Outpost's home, answers its requests by thread, and restarts after it exits", async () => {
  const spawned = [];
  const home = await runDir();
  const client = createCodexAppServer({
    codexHome: join(home, "codex"),
    resolveExecutable: () => "/bin/codex",
    spawnImpl: (command, args, options) => {
      const proc = fakeProcess((message, self) => {
        const send = (payload) => self.stdout.write(`${JSON.stringify(payload)}\n`);
        if (message.method === "initialize") send({ id: message.id, result: { userAgent: "orbit/0.169.0" } });
        else if (message.method === "ping") {
          send({ method: "thread/status/changed", params: { threadId: "t1" } });
          send({ id: 900, method: "item/tool/call", params: { threadId: "t1", tool: "x" } });
          send({ id: 901, method: "item/tool/call", params: { threadId: "other", tool: "x" } });
          send({ id: message.id, result: { pong: true } });
        } else send({ id: message.id, error: { code: -32601, message: "nope" } });
      });
      spawned.push({ command, args, env: options.env, proc });
      return proc;
    },
  });
  const notes = [];
  client.onNotification((method, params) => notes.push([method, params.threadId]));
  const unhandle = client.handleThread("t1", async (method) => ({ handled: method }));
  const answers = [];
  assert.deepEqual(await client.request("ping"), { pong: true });
  spawned[0].proc.on("answer", (message) => answers.push(message));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(spawned[0].command, "/bin/codex");
  assert.deepEqual(spawned[0].args, ["app-server"]);
  assert.equal(spawned[0].env.CODEX_HOME, join(home, "codex"));
  assert.deepEqual(notes, [["thread/status/changed", "t1"]]);
  await assert.rejects(client.request("unknown"), /nope/);
  unhandle();

  spawned[0].proc.emit("exit", 1);
  assert.equal(client.isRunning(), false);
  assert.deepEqual(await client.request("ping"), { pong: true });
  assert.equal(spawned.length, 2, "the next request starts Codex again");

  const missing = createCodexAppServer({ resolveExecutable: () => "" });
  await assert.rejects(missing.request("ping"), { code: "CODEX_MISSING" });
});

test("after an update Codex restarts on the new version, but only once its work ends", async () => {
  const spawned = [];
  let version = "0.180.0";
  const client = createCodexAppServer({
    resolveExecutable: () => "/bin/codex",
    spawnImpl: () => {
      const proc = fakeProcess((message, self) => self.stdout.write(`${JSON.stringify({ id: message.id, result: message.method === "initialize" ? { userAgent: `outpost/${version} (Mac OS)` } : {} })}\n`));
      spawned.push(version);
      return proc;
    },
  });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
  await client.request("ping");
  client.useVersion("0.180.0");
  assert.equal(client.isRunning(), true, "the same version keeps running");

  version = "0.181.0";
  let exits = 0;
  const unwatch = client.onExit(() => { exits += 1; });
  const release = client.hold();
  client.useVersion("0.181.0");
  await client.request("ping");
  unwatch();
  await tick();
  assert.equal(client.isRunning(), true, "a run or a held job keeps the old one");
  release();
  await tick();
  assert.equal(client.isRunning(), false);
  assert.equal(exits, 0, "no work saw Codex stop");
  await client.request("ping");
  assert.deepEqual(spawned, ["0.180.0", "0.181.0"]);

  client.useVersion("0.182.0");
  assert.equal(client.isRunning(), false, "an idle one restarts at once");
  await client.request("ping");
  client.useVersion("0.182.0");
  assert.equal(client.isRunning(), true, "a version that never matches is tried once");
  client.close();
});

test("main runs Codex and Antigravity beside Pi", async () => {
  const [main, piHost] = await Promise.all([
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/ai/pi-host.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(main, /const runAgent = antigravity[\s\S]*?runAntigravityAgent[\s\S]*?claudeCode[\s\S]*?runClaudeCodeAgent[\s\S]*?codex[\s\S]*?runCodexAgent[\s\S]*?runPiAgent;/);
  assert.match(main, /if \(isCodexProvider\(options\.providerId\)\) return \(await loadCodexSessionModule\(\)\)\.completeWithCodex\(\{ client: codexClient, \.\.\.options \}\);/);
  assert.match(main, /if \(isCodexProvider\(request\?\.providerId\)\) return configureCodexProvider/);
  assert.match(main, /if \(isCodexProvider\(request\.providerId\)\) return signOutCodexProvider\(\);/);
  assert.match(main, /withCodexStatus\(pi, \{ \.\.\.codexStatus\.current\(\), update: codexUpdater\.state\(\) \}, selection\)/);
  assert.match(piHost, /const NOT_ON_PI = new Set\(\["openai-codex", "google-antigravity", "grok-build"\]\);/);
});

test("Codex native webSearch items extract citations when results are present", async () => {
  const events = [];
  const adapter = createCodexEventAdapter({ onEvent: (event) => events.push(event) });
  await adapter.handle("item/started", { item: { id: "ws1", type: "webSearch", query: "Outpost pricing" } });
  await adapter.handle("item/completed", {
    item: {
      id: "ws1",
      type: "webSearch",
      query: "Outpost pricing",
      results: [{ title: "Outpost Pricing", url: "https://example.com/pricing" }],
    },
  });
  const cited = events.find((event) => event.type === "citations");
  assert.deepEqual(cited?.citations?.map((item) => item.url), ["https://example.com/pricing"]);
});

test("goal commands appear only at the start and only for supported providers and efforts", () => {
  const token = { trigger: "/", start: 0, query: "" };
  const model = { efforts: ["high", "persistent"] };
  const names = (provider, option = model, changes) => goalSuggestions({ ...token, ...changes }, provider, option).map((item) => item.name);
  assert.deepEqual(names("openai-codex"), ["/goal", "/persistent"]);
  assert.deepEqual(names("openai-codex", model, { query: "persistant" }), ["/persistent"]);
  assert.deepEqual(names("openai-codex", {}), ["/goal"]);
  assert.deepEqual(names("claude-code"), ["/goal"]);
  assert.deepEqual(names("openrouter"), []);
  assert.deepEqual(names("openai-codex", model, { start: 6 }), []);
  assert.match(goalCommandError(parseGoalCommand("/persistant run"), "claude-code", model), /Try \/goal/);
  assert.throws(() => codexMessage({ prompt: "/persistent run" }, {}), /Try \/goal/);
  assert.throws(() => codexMessage({ prompt: "/persistent" }, model), /Add a task/);
  for (const prompt of ["Explain /goal", "/goalkeeper", "/persistence", "/persistent-job"]) assert.equal(parseGoalCommand(prompt), null);
});

test("Codex Persistent mode uses the advertised effort for one turn, with history, attachments and normal follow-ups", async () => {
  const dir = await runDir();
  const modelOption = { efforts: ["high", "persistent"] };
  for (const command of ["/persistant", "/persistent", "/goal"]) {
    const client = fakeClient();
    const request = { prompt: command + " Fix tests\n\nInclude docs", messages: [{ author: "user", text: "Earlier" }], images: [{ dataUrl: "data:image/png;base64,YQ==" }], reasoningEffort: "high" };
    const modes = [];
    await runCodexAgent({ client, request, modelOption, workingDirectory: dir, userDataPath: dir, onSession: (session) => session.followUp("Next"),
      onEvent: (event) => { if (event.type === "run.persistent") modes.push(Boolean(event.since)); },
    });
    assert.deepEqual(modes, [true, false]);
    const turns = client.calls.filter(({ method }) => method === "turn/start").map(({ params }) => params);
    assert.deepEqual(turns.map((turn) => turn.effort), ["persistent", "high"]);
    assert.match(turns[0].input[0].text, /Earlier[\s\S]*Current request:\nFix tests\n\nInclude docs$/);
    assert.equal(turns[0].input[1].type, "image");
    assert.equal(turns[1].input[0].text, "Next");
  }
});

test("Codex owns goal turns until completion, without duplicate starts or cross-thread events", { timeout: 3000 }, async () => {
  const dir = await runDir();
  const condition = "Pass tests\n\nCheck docs";
  const client = fakeClient({ goalRequest(method, { threadId, objective, origin }) {
    assert.equal(method, "thread/goal/set");
    assert.equal(objective, condition);
    assert.equal(origin, "user");
    const goal = { threadId, objective, status: "active", createdAt: 123 };
    setImmediate(() => {
      client.emit("thread/goal/updated", { threadId, goal });
      client.emit("thread/goal/cleared", { threadId: "another" });
      client.emit("turn/completed", { threadId, turn: { status: "completed" } });
      setImmediate(() => {
        client.emit("thread/goal/updated", { threadId, goal: { ...goal, status: "complete", updatedAt: 130 } });
        client.emit("item/completed", { threadId, ...reply("final", "Verified").params });
        client.emit("turn/completed", { threadId, turn: { status: "completed" } });
      });
    });
    return { goal };
  } });
  let messages = [{ id: "stream", author: "bot" }];
  const request = { commandText: "/goal " + condition, prompt: "/goal " + condition + "\n\nUse browser", messages: [{ author: "user", text: "Earlier" }] };
  const result = await runCodexAgent({ client, request, workingDirectory: dir, userDataPath: dir, onEvent(event) {
    if (event.type === "goal") messages = applyGoalUpdate(messages, event.value, { replyId: "stream" });
  } });
  assert.equal(result.finalResponse, "Verified");
  assert.equal(client.calls.some(({ method }) => method === "turn/start"), false);
  assert.match(client.calls.find(({ method }) => method === "thread/inject_items").params.items[0].content[0].text, /Earlier[\s\S]*Use browser/);
  assert.equal(currentGoal(messages).status, "met");
  assert.equal(messages[0].goal.endedAt - messages[0].goal.setAt, 7000);
  const resumed = [...messages, { id: "later", author: "bot" }];
  assert.equal(applyGoalUpdate(resumed, { status: "met", condition, set_at: 123000 }, { replyId: "later" }), resumed);
  assert.equal(messages.filter((m) => m.text === "Goal set").length, 1);
});

test("Codex goal controls use native RPC even on a persistent-capable model", async () => {
  const dir = await runDir();
  const goal = { objective: "Finish", createdAt: 123, updatedAt: 124, status: "paused" };
  let messages = [];
  for (const arg of ["", " pause", " clear"]) {
    const client = fakeClient({ goalRequest: () => arg === " clear" ? { cleared: true } : { goal } });
    const result = await runCodexAgent({ client, request: { prompt: "/goal" + arg }, modelOption: { efforts: ["persistent"] }, workingDirectory: dir, userDataPath: dir, onEvent(event) {
      if (event.type === "goal") messages = applyGoalUpdate(messages, event.value);
    } });
    const rpc = client.calls.find(({ method }) => method.startsWith("thread/goal/"));
    assert.equal(rpc.method, "thread/goal/" + (arg === "" ? "get" : arg === " pause" ? "set" : "clear"));
    if (arg === "") assert.match(result.finalResponse, /Goal paused: Finish/);
    if (arg === " pause") assert.equal(rpc.params.status, "paused");
    assert.equal(client.calls.some(({ method }) => method === "turn/start"), false);
  }
  assert.equal(currentGoal(messages).status, "cleared");
  assert.equal(codexMessage({ prompt: "/goal resume" }).goal.kind, "resume");
});

test("Stop pauses the stored goal and interrupts its running turn", { timeout: 3000 }, async () => {
  const dir = await runDir();
  const controller = new AbortController();
  const client = fakeClient({ goalRequest(method, { threadId, status }) {
    assert.equal(method, "thread/goal/set");
    if (status === "active") setImmediate(() => {
      client.emit("turn/started", { threadId, turn: { id: "goal-turn" } });
      controller.abort();
    });
    return { goal: { status, objective: "Finish", createdAt: 123 } };
  } });
  await assert.rejects(runCodexAgent({
    client, request: { prompt: "/goal Finish" }, workingDirectory: dir, userDataPath: dir, signal: controller.signal,
  }), /Run stopped/);
  assert.deepEqual(client.calls.filter(({ method }) => method === "thread/goal/set").map(({ params }) => params.status), ["active", "paused"]);
  assert.equal(client.calls.find(({ method }) => method === "turn/interrupt").params.turnId, "goal-turn");
});
