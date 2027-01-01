import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  CLAUDE_CODE_PROVIDER_ID,
  claudeCodeEffort,
  claudeCodeModel,
  claudeCodeSessionId,
  claudeCodeThreadId,
  providerNotReadyMessage,
  refreshProviderStatus,
  sideJobProviderId,
  withClaudeCodeStatus,
  claudeCodeProviderGroups,
} from "../electron/ai/claude-code-provider.mjs";
import { claudeCodeModelNames, createClaudeCodeModelNamesReader, loadClaudeCodeModelNames } from "../electron/ai/claude-code-models.mjs";
import { claudeCodeCandidatePaths, createClaudeCodeStatusCache, createClaudeCodeUpdater, readClaudeCodeStatus, resolveClaudeCodeExecutable, updateClaudeCode } from "../electron/ai/claude-code-executable.mjs";
import {
  activityForClaudeTool,
  claudeCodeSkillCatalog,
  createClaudeCodeEventAdapter,
  createClaudeCodePermissionGate,
  createOutpostClaudeMcpServer,
  claudeCodeGoalCommand,
  claudeCodeGoalSetEvent,
  createPromptStream,
  jsonSchemaToZodShape,
  outpostToolCall,
  outpostToolResultToClaude,
  runClaudeCodeAgent,
  completeWithClaudeCode,
} from "../electron/ai/claude-code-session.mjs";
import { providerDefinition } from "../electron/ai/provider-registry.mjs";
import { reviewCompletedRun } from "../electron/learning/learning-reviewer.mjs";
import { buildToolCatalog } from "../electron/ai/tool-policy.mjs";
import { PERMISSION_ALLOW_CHAT } from "../src/toolMode.js";

test("Claude Code joins the provider list only when the user's own claude is installed and signed in", () => {
  const base = { providerGroups: [{ id: "openai-codex", models: [{ value: "gpt" }] }], savedProviderIds: ["openai-codex"] };
  const signedOut = withClaudeCodeStatus(base, { installed: true, signedIn: false });
  assert.deepEqual(signedOut.savedProviderIds, ["openai-codex"]);
  assert.equal(signedOut.providerGroups.some((group) => group.id === CLAUDE_CODE_PROVIDER_ID), false);
  assert.equal(signedOut.claudeCode.installed, true);

  const ready = withClaudeCodeStatus(base, { installed: true, signedIn: true, version: "2.1.280", authMethod: "claude.ai" });
  assert.deepEqual(ready.savedProviderIds, ["openai-codex", CLAUDE_CODE_PROVIDER_ID]);
  assert.equal(ready.providerGroups.at(-1).label, "Claude Code");
  assert.ok(ready.providerGroups.at(-1).models.some((model) => model.value === "opus"));
  assert.equal(providerDefinition(CLAUDE_CODE_PROVIDER_ID).label, "Claude Code");
  assert.equal(providerDefinition("anthropic").label, "Anthropic");
});

test("Claude Code can be the saved Work default and falls back to Pi when signed out", () => {
  const base = {
    providerId: "claude-code",
    providerLabel: "OpenAI Codex",
    configured: false,
    model: null,
    models: [],
    providerGroups: [{ id: "openai-codex", label: "OpenAI Codex", models: [{ value: "gpt", label: "GPT" }] }],
    savedProviderIds: ["openai-codex"],
  };
  const selection = { providerId: "claude-code", model: "opus" };

  const ready = withClaudeCodeStatus(base, { installed: true, signedIn: true }, selection);
  assert.equal(ready.providerId, CLAUDE_CODE_PROVIDER_ID);
  assert.equal(ready.providerLabel, "Claude Code");
  assert.equal(ready.configured, true);
  assert.equal(ready.model, "opus");
  assert.equal(ready.modelLabel, "Opus");
  assert.equal(sideJobProviderId(ready.providerId, ready), "openai-codex", "side jobs stay on Pi");

  const unknownModel = withClaudeCodeStatus(base, { installed: true, signedIn: true }, { providerId: "claude-code", model: "gpt" });
  assert.equal(unknownModel.model, "default");

  const signedOut = withClaudeCodeStatus(base, { installed: true, signedIn: false }, selection);
  assert.equal(signedOut.providerId, "openai-codex");
  assert.equal(signedOut.model, "gpt");
  assert.equal(signedOut.configured, true);

  const piDefault = withClaudeCodeStatus({ ...base, providerId: "openai-codex", model: "gpt", configured: true }, { installed: true, signedIn: true }, { providerId: "openai-codex", model: "gpt" });
  assert.equal(piDefault.providerId, "openai-codex");
  assert.equal(piDefault.model, "gpt");
});

/** What `supportedModels()` returns: a `default` row that names no model, then the aliases. */
const SUPPORTED_MODELS = [
  { value: "default", resolvedModel: "claude-fable-5-2", displayName: "Default (recommended)", description: "Fable 5.2" },
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", description: "For complex work and everyday tasks" },
  { value: "fable", resolvedModel: "claude-fable-5-2", displayName: "Fable 5.2", description: "For your toughest challenges" },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet 5.5", description: "Most efficient for simpler tasks" },
  { value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku 5.5", description: "Fastest for quick answers" },
  { value: "claude-opus-5", resolvedModel: "claude-opus-5", displayName: "Opus 5", description: "Best for everyday, complex tasks" },
];

test("Claude Code model choices carry the version claude resolves them to", () => {
  const modelNames = claudeCodeModelNames(SUPPORTED_MODELS);
  assert.deepEqual(modelNames, { default: "Fable 5.2", fable: "Fable 5.2", opus: "Opus 5.5", sonnet: "Sonnet 5.5", haiku: "Haiku 5.5" });

  const [group] = claudeCodeProviderGroups({ installed: true, signedIn: true, modelNames });
  assert.deepEqual(group.models.map((model) => [model.value, model.label]), [
    ["default", "Fable 5.2 (default)"],
    ["fable", "Fable 5.2"],
    ["opus", "Opus 5.5"],
    ["sonnet", "Sonnet 5.5"],
    ["haiku", "Haiku 5.5"],
  ]);
  assert.equal(group.models[0].name, "Fable 5.2", "the composer button has room for the model, not the (default) mark");

  const saved = withClaudeCodeStatus({ providerGroups: [], savedProviderIds: [] }, { installed: true, signedIn: true, modelNames }, { providerId: "claude-code", model: "default" });
  assert.equal(saved.modelLabel, "Fable 5.2 (default)");
  assert.equal(saved.claudeCode.modelNames.opus, "Opus 5.5");

  const [unread] = claudeCodeProviderGroups({ installed: true, signedIn: true });
  assert.deepEqual(unread.models.map((model) => model.label), ["Claude Code default", "Fable", "Opus", "Sonnet", "Haiku"], "before claude reports, the alias labels stand");
});

test("the default model's name survives older and unexpected model lists", () => {
  assert.deepEqual(claudeCodeModelNames([{ value: "default", displayName: "Default (recommended)", description: "Opus 4.7" }]), { default: "Opus 4.7" }, "no resolvedModel: a short description names it");
  assert.deepEqual(claudeCodeModelNames([{ value: "default", displayName: "Default", description: "Use the default model (currently Sonnet 4.5) · $3/$15 per Mtok" }]), {}, "a sentence is not a model name");
  assert.deepEqual(claudeCodeModelNames([{ value: "default", resolvedModel: "claude-x", displayName: "Default", description: "" }, { value: "opus", displayName: " " }]), {});
  assert.deepEqual(claudeCodeModelNames(null), {});
});

test("model names come from claude without sending a prompt, and are read once per version", async () => {
  let closed = 0;
  let options = null;
  const prompts = [];
  const query = ({ prompt, options: given }) => {
    options = given;
    void (async () => { for await (const message of prompt) prompts.push(message); })();
    return { supportedModels: async () => SUPPORTED_MODELS, close: () => { closed += 1; } };
  };
  const names = await loadClaudeCodeModelNames({ executablePath: "/bin/claude", query, env: {}, appVersion: "1.2.3" });
  assert.equal(names.default, "Fable 5.2");
  assert.equal(closed, 1);
  assert.deepEqual(options.settingSources, [], "the same setting sources as a run, so the default matches what a run gets");
  assert.deepEqual(options.tools, []);
  assert.equal(options.env.CLAUDE_AGENT_SDK_CLIENT_APP, "outpost/1.2.3");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(prompts, [], "no prompt reaches a model");
  assert.deepEqual(await loadClaudeCodeModelNames({ executablePath: "", query }), {});
  await assert.rejects(loadClaudeCodeModelNames({ executablePath: "/bin/claude", timeoutMs: 5, query: () => ({ supportedModels: () => new Promise(() => {}), close() {} }) }), /in time/);

  let time = 0;
  let loads = 0;
  let fail = false;
  const read = createClaudeCodeModelNamesReader({
    load: async () => {
      loads += 1;
      if (fail) throw new Error("claude hung");
      return { default: `Fable 5.${loads}` };
    },
    ttlMs: 1000,
    retryMs: 100,
    now: () => time,
  });
  const status = { installed: true, signedIn: true, executable: "/bin/claude", version: "2.1.280", authMethod: "claude.ai" };
  assert.deepEqual(await read({ ...status, signedIn: false }), {});
  assert.equal(loads, 0, "a signed-out claude is not asked");
  assert.deepEqual(await read(status), { default: "Fable 5.1" });
  time = 999;
  assert.deepEqual(await read(status), { default: "Fable 5.1" });
  assert.equal(loads, 1);
  assert.deepEqual(await read({ ...status, version: "2.1.281" }), { default: "Fable 5.2" }, "an updated claude is asked again");
  fail = true;
  time = 2500;
  assert.deepEqual(await read({ ...status, version: "2.1.281" }), { default: "Fable 5.2" }, "a failed read keeps the last names");
  time = 2550;
  await read({ ...status, version: "2.1.281" });
  assert.equal(loads, 3, "and waits before asking again");
  time = 2700;
  await read({ ...status, version: "2.1.281" });
  assert.equal(loads, 4);

  const withNames = await readClaudeCodeStatus({
    executable: "/bin/claude",
    execFile: (_file, args, _options, callback) => callback(null, args[0] === "--version" ? "2.1.280 (Claude Code)" : JSON.stringify({ loggedIn: true, authMethod: "claude.ai" }), ""),
    readModelNames: async (current) => ({ default: `Fable for ${current.version}` }),
  });
  assert.deepEqual(withNames.modelNames, { default: "Fable for 2.1.280" });
  const signedOut = await readClaudeCodeStatus({
    executable: "/bin/claude",
    execFile: (_file, args, _options, callback) => callback(null, args[0] === "--version" ? "2.1.280" : JSON.stringify({ loggedIn: false }), ""),
    readModelNames: async () => { throw new Error("must not be asked"); },
  });
  assert.deepEqual(signedOut.modelNames, {});
});

test("Claude Code threads, models, and effort map without touching Pi's", () => {
  assert.equal(claudeCodeThreadId("abc"), "claude-code:abc");
  assert.equal(claudeCodeSessionId("claude-code:abc"), "abc");
  assert.equal(claudeCodeSessionId("/Users/me/pi/sessions/chat.jsonl"), "", "a Pi session never resumes in Claude Code");
  assert.equal(claudeCodeModel("default"), undefined);
  assert.equal(claudeCodeModel("opus"), "opus");
  assert.equal(claudeCodeEffort("xhigh"), "xhigh");
  assert.equal(claudeCodeEffort("minimal"), "low");
  assert.equal(claudeCodeEffort("bogus"), undefined);
});

test("side jobs after a Claude Code run stay on a connected Pi provider", () => {
  assert.equal(sideJobProviderId("openrouter", { providerId: "meta" }), "openrouter");
  assert.equal(sideJobProviderId("claude-code", { providerId: "openrouter", savedProviderIds: ["meta", "claude-code"] }), "openrouter");
  assert.equal(sideJobProviderId("claude-code", { providerId: "claude-code", savedProviderIds: ["claude-code", "meta"] }), "meta");
  assert.equal(sideJobProviderId("claude-code", { providerId: "claude-code", savedProviderIds: ["claude-code"] }), "", "no Pi provider means no side job");
});

test("the learning review runs on the runtime it is given, not the Claude Code model", async () => {
  let reviewRequest = null;
  await reviewCompletedRun({
    request: { runId: "r1", botId: "b1", prompt: "From now on always send the weekly report as a table.", model: "default", workspaceProviderId: "orbitos" },
    finalResponse: "Done.",
    aiRuntime: { providerId: "openrouter", model: "~openai/gpt-luna-latest" },
    registry: { get: () => ({}) },
    skillEditor: { async target() { return { kind: "" }; } },
    runAgent: async (options) => { reviewRequest = options.request; },
  });
  assert.equal(reviewRequest?.providerId, "openrouter");
  assert.equal(reviewRequest?.model, "~openai/gpt-luna-latest");
});

test("Outpost finds the user's installed claude and never a bundled copy", () => {
  const present = new Set(["/Users/me/.local/bin/claude"]);
  const found = resolveClaudeCodeExecutable({ env: { PATH: "/usr/bin" }, home: "/Users/me", platform: "darwin", exists: (path) => present.has(path) });
  assert.equal(found, "/Users/me/.local/bin/claude");
  assert.equal(resolveClaudeCodeExecutable({ env: { PATH: "" }, home: "/nobody", exists: () => false }), "");
  assert.ok(claudeCodeCandidatePaths({ env: { PATH: "" }, home: "/h" }).every((path) => !path.includes("node_modules")));
});

test("status comes from claude auth status and drops account details", async () => {
  const calls = [];
  const execFile = (file, args, _options, callback) => {
    calls.push([file, ...args]);
    if (args[0] === "--version") callback(null, "2.1.280 (Claude Code)\n", "");
    else callback(null, JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "person@example.com", orgId: "org", subscriptionType: "max" }), "");
  };
  const status = await readClaudeCodeStatus({ executable: "/bin/claude", execFile });
  assert.deepEqual(status, { installed: true, signedIn: true, executable: "/bin/claude", version: "2.1.280", authMethod: "claude.ai", modelNames: {}, error: "" });
  assert.deepEqual(calls.map((call) => call.slice(1).join(" ")).sort(), ["--version", "auth status --json"]);

  let reads = 0;
  const cache = createClaudeCodeStatusCache({ read: async () => ({ installed: true, signedIn: Boolean(++reads) }), ttlMs: 1000, now: () => 0 });
  await Promise.all([cache.refresh(), cache.refresh()]);
  assert.equal(reads, 1, "concurrent checks share one run of claude");
});

test("Claude Code status refreshes even when the Pi host fails to start", async () => {
  const cache = createClaudeCodeStatusCache({ read: async () => ({ installed: true, signedIn: true }), ttlMs: 1000, now: () => 0 });
  await assert.rejects(
    refreshProviderStatus({ claudeCodeStatus: cache, readPiSnapshot: async () => { throw new Error("pi down"); } }),
    /pi down/,
  );
  assert.equal(cache.current().signedIn, true, "a Pi failure must not leave Claude Code reading as signed out");

  const snapshot = await refreshProviderStatus({ claudeCodeStatus: cache, readPiSnapshot: async () => ({ providerId: "openai" }) });
  assert.deepEqual(snapshot, { providerId: "openai" });
});

test("a provider that is not ready explains the fix without saying teammate", () => {
  const messages = [
    providerNotReadyMessage(CLAUDE_CODE_PROVIDER_ID, "Claude Code", { installed: true, signedIn: false }),
    providerNotReadyMessage(CLAUDE_CODE_PROVIDER_ID, "Claude Code", {}),
    providerNotReadyMessage("openrouter", "OpenRouter"),
  ];
  assert.match(messages[0], /claude auth login/);
  assert.match(messages[1], /couldn't find Claude Code/);
  assert.match(messages[2], /Connect OpenRouter in Settings/);
  for (const message of messages) assert.doesNotMatch(message, /teammate/i);
});

test("Claude Code builtins map onto Outpost's policy names", () => {
  assert.deepEqual(outpostToolCall("Read", { file_path: "/r/a.js" }), { toolName: "read", input: { path: "/r/a.js" } });
  assert.deepEqual(outpostToolCall("Bash", { command: "ls" }), { toolName: "bash", input: { command: "ls" } });
  assert.deepEqual(outpostToolCall("mcp__outpost__list_todos", { q: 1 }), { toolName: "list_todos", input: { q: 1 } });
});

test("every Claude Code tool call goes through Outpost's permission table", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "orbit-claude-gate-"));
  const questions = [];
  const answers = [false, true, PERMISSION_ALLOW_CHAT];
  const gate = createClaudeCodePermissionGate({
    profile: "folder",
    permissionMode: "review",
    catalog: buildToolCatalog({}),
    cwd,
    protectedPaths: [join(cwd, "orbit-state.json")],
    onPermissionRequest: (payload) => questions.push(payload),
    waitForPermission: async () => answers.shift(),
  });
  const hook = (tool_name, tool_input, tool_use_id = "t") => gate.preToolUse({ tool_name, tool_input, tool_use_id }).then((out) => out.hookSpecificOutput.permissionDecision);

  assert.equal(await hook("Read", { file_path: join(cwd, "src/app.js") }), "allow");
  assert.equal(await hook("Bash", { command: "npm test" }), "allow");
  assert.equal(await hook("Bash", { command: "git push origin main" }), "allow", "a plain push follows the approval mode");
  assert.equal(await hook("Bash", { command: "git revert --no-edit HEAD" }), "allow", "other git changes follow the approval mode too");
  assert.equal(await hook("Read", { file_path: join(cwd, "orbit-state.json") }), "deny", "Outpost's own credentials are off limits");
  assert.equal(questions.length, 0);

  assert.equal(await hook("Bash", { command: "git push --force origin main" }), "deny", "a force push is destructive, so it asks, and the user said no");
  assert.equal(questions.length, 1);
  assert.match(questions[0].question, /looks destructive/);

  assert.equal(await hook("Read", { file_path: join(cwd, ".env") }), "allow", "secrets ask, and the user allowed it");
  assert.equal(questions.length, 2);
  assert.match(questions[1].question, /credentials or secret files/);
  assert.equal(await hook("TodoWrite", { todos: [] }), "allow");
  assert.equal(await hook("Agent", { description: "Find the gate", prompt: "Find it", subagent_type: "Explore" }), "allow", "starting a subagent is inert; its own calls hit this hook");
  assert.equal(await hook("Agent", { description: "Try it", prompt: "Try it", isolation: "worktree" }), "deny", "a worktree is a git write");
  assert.equal(await hook("Read", { file_path: join(cwd, "orbit-state.json") }, "sub-1"), "deny", "a subagent's call meets the same table");
});

test("Ask for approval waits for the user and denies when they say no", async () => {
  const gate = createClaudeCodePermissionGate({
    profile: "folder",
    permissionMode: "request",
    catalog: buildToolCatalog({}),
    cwd: "/repo",
    onPermissionRequest: () => {},
    waitForPermission: async () => false,
  });
  const out = await gate.preToolUse({ tool_name: "Edit", tool_input: { file_path: "/repo/a.js" }, tool_use_id: "1" });
  assert.deepEqual(out.hookSpecificOutput, { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "The user denied this tool call." });
  const late = await gate.canUseTool("Edit", { file_path: "/repo/a.js" }, { toolUseID: "1" });
  assert.equal(late.behavior, "deny");
});

test("Outpost tool schemas convert to Zod shapes the Agent SDK accepts", async () => {
  const shape = jsonSchemaToZodShape({
    type: "object",
    properties: { title: { type: "string", description: "Row title" }, limit: { type: "number" } },
    required: ["title"],
  });
  assert.equal(shape.title.safeParse("x").success, true);
  assert.equal(shape.title.safeParse(undefined).success, false);
  assert.equal(shape.limit.safeParse(undefined).success, true);

  const calls = [];
  const server = createOutpostClaudeMcpServer([{
    runtime: {
      tools: [{ name: "list_todos", description: "List todos", parameters: { type: "object", properties: { q: { type: "string" } } } }],
      executeTool: async (name, args) => { calls.push([name, args]); return { text: "ok" }; },
    },
  }]);
  assert.equal(server.type, "sdk");
  assert.equal(server.name, "outpost");
  assert.ok(server.instance);
});

test("SDK messages become Outpost run events that accumulate across tool rounds", () => {
  const events = [];
  const adapter = createClaudeCodeEventAdapter({ onEvent: (event) => events.push(event) });
  adapter.handle({ type: "system", subtype: "init", session_id: "s1" });
  adapter.handle({ type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: { id: "m1" } } });
  adapter.handle({ type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Look" } } });
  adapter.handle({ type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ing." } } });
  adapter.handle({ type: "assistant", parent_tool_use_id: null, message: { id: "m1", content: [{ type: "text", text: "Looking." }] } });
  adapter.handle({ type: "assistant", parent_tool_use_id: null, message: { id: "m1", content: [{ type: "tool_use", id: "tu1", name: "Bash", input: { command: "npm test" } }] } });
  adapter.handle({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: [{ type: "text", text: "pass" }] }] } });
  adapter.handle({ type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: { id: "m2" } } });
  adapter.handle({ type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Done." } } });
  adapter.handle({ type: "result", subtype: "success", is_error: false, result: "Done.", session_id: "s1" });

  assert.deepEqual(events[0], { type: "thread.started", threadId: "claude-code:s1" });
  const activity = events.filter((event) => event.type === "activity").map((event) => event.activity);
  assert.deepEqual(activity.map((item) => [item.id, item.status, item.label]), [["tu1", "in_progress", "Ran command"], ["tu1", "completed", "Ran command"]]);
  assert.equal(activity[1].output, "pass");
  assert.equal(events.filter((event) => event.type === "run.item" && event.item.text === "Looking.").length, 1, "a streamed block is not repeated");
  assert.equal(events.at(-1).item.phase, "final");
  assert.equal(adapter.finalResponse(), "Looking.\n\nDone.");
  assert.equal(adapter.error(), "");
});

test("an image Read keeps the image Claude Code saw, so a deleted scratch file still shows", () => {
  const events = [];
  const adapter = createClaudeCodeEventAdapter({ onEvent: (event) => events.push(event) });
  const read = (id, file_path, content, is_error = false) => {
    adapter.handle({ type: "assistant", parent_tool_use_id: null, message: { id: `m-${id}`, content: [{ type: "tool_use", id, name: "Read", input: { file_path } }] } });
    adapter.handle({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: id, is_error, content }] } });
  };
  read("shot", "/tmp/shots/dock.png", [{ type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } }]);
  read("code", "/repo/app.js", [{ type: "text", text: "1\tconst a = 1;" }]);
  read("gone", "/tmp/shots/missing.png", "File does not exist.", true);
  const done = Object.fromEntries(events.filter((event) => event.type === "activity" && event.activity.status !== "in_progress").map((event) => [event.activity.id, event.activity]));
  assert.equal(done.shot.dataUrl, "data:image/png;base64,iVBORw0KGgo=");
  assert.equal(done.shot.filePath, "/tmp/shots/dock.png");
  assert.equal("dataUrl" in done.code, false);
  assert.equal("dataUrl" in done.gone, false);
});

test("the Summarizing context status lasts as long as Claude Code is compacting", () => {
  const events = [];
  const adapter = createClaudeCodeEventAdapter({ onEvent: (event) => events.push(event) });
  const phases = () => events.filter((event) => event.type === "run.phase").map((event) => event.phase);
  // The order Claude Code 2.1.316 sends for one compaction.
  adapter.handle({ type: "system", subtype: "status", status: "compacting" });
  assert.deepEqual(phases(), ["Summarizing context"], "the status shows while the pass runs");
  adapter.handle({ type: "system", subtype: "status", status: null, compact_result: "success" });
  adapter.handle({ type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "auto", pre_tokens: 967000, post_tokens: 15000 } });
  assert.deepEqual(phases(), ["Summarizing context", "Thinking"], "the finished boundary does not bring the status back");

  adapter.handle({ type: "system", subtype: "status", status: null, permissionMode: "default" });
  adapter.handle({ type: "system", subtype: "status", status: "requesting" });
  assert.equal(phases().length, 2, "other status messages leave the phase alone");
});

test("a subagent's steps, progress, and report fill its Agent row without joining the reply", () => {
  const events = [];
  const adapter = createClaudeCodeEventAdapter({ onEvent: (event) => events.push(event) });
  // The order Claude Code 2.x sends for one foreground Explore subagent.
  adapter.handle({ type: "assistant", parent_tool_use_id: null, message: { id: "m1", content: [{ type: "tool_use", id: "ag1", name: "Agent", input: { description: "Find ActivityStack", prompt: "Find it", subagent_type: "Explore" } }] } });
  adapter.handle({ type: "system", subtype: "task_started", task_id: "t1", tool_use_id: "ag1", description: "Find ActivityStack", subagent_type: "Explore", task_type: "local_agent" });
  adapter.handle({ type: "user", parent_tool_use_id: "ag1", message: { content: [{ type: "text", text: "Find it" }] } });
  adapter.handle({ type: "system", subtype: "task_progress", task_id: "t1", tool_use_id: "ag1", description: "Searching for ActivityStack", usage: { total_tokens: 4351, tool_uses: 1, duration_ms: 1129 }, last_tool_name: "Grep" });
  adapter.handle({ type: "assistant", parent_tool_use_id: "ag1", message: { id: "s1", content: [{ type: "text", text: "Searching now." }, { type: "tool_use", id: "g1", name: "Grep", input: { pattern: "ActivityStack", path: "src" } }] } });
  adapter.handle({ type: "user", parent_tool_use_id: "ag1", message: { content: [{ type: "tool_result", tool_use_id: "g1", content: "Found 1 file" }] } });
  adapter.handle({ type: "assistant", parent_tool_use_id: "ag1", message: { id: "s2", content: [{ type: "tool_use", id: "r1", name: "Read", input: { file_path: "/repo/src/missing.jsx" } }] } });
  adapter.handle({ type: "user", parent_tool_use_id: "ag1", message: { content: [{ type: "tool_result", tool_use_id: "r1", is_error: true, content: "File does not exist." }] } });
  adapter.handle({ type: "system", subtype: "task_updated", task_id: "t1", patch: { status: "completed" } });
  adapter.handle({ type: "system", subtype: "task_notification", task_id: "t1", tool_use_id: "ag1", status: "completed", summary: "src/ActivityStackView.jsx", usage: { total_tokens: 5107, tool_uses: 2, duration_ms: 3586 } });
  adapter.handle({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "ag1", content: [{ type: "text", text: "[Subagent hand-back] The text below is the final report..." }] }] } });
  adapter.handle({ type: "assistant", parent_tool_use_id: null, message: { id: "m2", content: [{ type: "text", text: "It is src/ActivityStackView.jsx." }] } });
  adapter.handle({ type: "result", subtype: "success", is_error: false, result: "It is src/ActivityStackView.jsx.", session_id: "s1" });

  const rows = events.filter((event) => event.type === "activity").map((event) => event.activity);
  assert.ok(rows.every((row) => row.id === "ag1"), "the subagent's calls are steps, not rows of their own");
  assert.deepEqual([rows[0].kind, rows[0].detail, rows[0].agentType, rows[0].status], ["agent", "Find ActivityStack", "Explore", "in_progress"]);
  assert.ok(rows.some((row) => row.progress === "Searching for ActivityStack"));
  const done = rows.at(-1);
  assert.equal(done.status, "completed");
  assert.deepEqual(done.steps.map((step) => [step.id, step.label, step.status]), [["g1", "Grep", "completed"], ["r1", "Read file", "failed"]]);
  assert.equal(done.steps[1].error, "File does not exist.");
  assert.equal(done.output, "src/ActivityStackView.jsx", "the report replaces Claude Code's hand-back notice");
  assert.deepEqual(done.usage, { toolUses: 2, totalTokens: 5107, durationMs: 3586 });
  assert.equal(adapter.finalResponse(), "It is src/ActivityStackView.jsx.", "subagent prose never joins the reply");
});

test("a subagent started inside a subagent adds its steps to the top-level row", () => {
  const events = [];
  const adapter = createClaudeCodeEventAdapter({ onEvent: (event) => events.push(event) });
  adapter.handle({ type: "assistant", parent_tool_use_id: null, message: { id: "m1", content: [{ type: "tool_use", id: "ag1", name: "Agent", input: { description: "Plan", prompt: "Plan" } }] } });
  adapter.handle({ type: "assistant", parent_tool_use_id: "ag1", message: { id: "s1", content: [{ type: "tool_use", id: "ag2", name: "Agent", input: { description: "Look deeper", prompt: "Look" } }] } });
  adapter.handle({ type: "assistant", parent_tool_use_id: "ag2", message: { id: "s2", content: [{ type: "tool_use", id: "b1", name: "Bash", input: { command: "ls" } }] } });
  const last = events.filter((event) => event.type === "activity").at(-1).activity;
  assert.equal(last.id, "ag1");
  assert.deepEqual(last.steps.map((step) => step.id), ["ag2", "b1"]);
});

test("a failed Claude Code result surfaces as a run error", () => {
  const adapter = createClaudeCodeEventAdapter();
  adapter.handle({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["Not logged in"], session_id: "s" });
  assert.equal(adapter.error(), "Not logged in");
});

test("the prompt stream stays open for follow-ups and closes once every prompt is answered", async () => {
  let id = 0;
  const stream = createPromptStream({ type: "user", message: { content: "first" } }, { makeId: () => `u${++id}` });
  const iterator = stream[Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value.uuid, "u1");
  stream.push({ type: "user", message: { content: "second" } });
  stream.push({ type: "user", message: { content: "third" } });
  assert.equal((await iterator.next()).value.uuid, "u2");
  assert.equal((await iterator.next()).value.uuid, "u3");
  stream.turnFinished({ user_message_uuids: ["u1"] });
  const pending = iterator.next();
  stream.turnFinished({ user_message_uuids: ["u2", "u3"] });
  assert.equal((await pending).done, true, "a batched turn answers both queued prompts");
  assert.equal(stream.push({ type: "user" }), false);
});

test("skills reach Claude Code as a readable catalog", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-claude-skills-"));
  await mkdir(join(root, "bundled", "outpost-coding"), { recursive: true });
  await writeFile(join(root, "bundled", "outpost-coding", "SKILL.md"), "---\nname: outpost-coding\ndescription: Coding procedure\n---\nDo it well.");
  const skills = await claudeCodeSkillCatalog({
    request: { codebase: { id: "codebase-1", name: "site" }, skillLibrary: [{ name: "brand", description: "Brand voice", instructions: "Be plain.", serverBacked: true }] },
    cwd: root,
    bundledSkillsRoot: join(root, "bundled"),
    skillDir: join(root, "workspace-skills"),
  });
  assert.deepEqual(skills.map((skill) => skill.name), ["brand", "outpost-coding"]);
  assert.match(await readFile(skills[0].file, "utf8"), /Be plain\./);
});

test("runs drive the user's own claude with Outpost's policy and no added credentials", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "orbit-claude-run-"));
  let seen;
  const events = [];
  const query = ({ prompt, options }) => {
    seen = options;
    return (async function* run() {
      for await (const message of prompt) {
        seen.firstMessage = message;
        yield { type: "system", subtype: "init", session_id: "sess-2" };
        yield { type: "assistant", parent_tool_use_id: null, message: { id: "m", content: [{ type: "text", text: "Hi." }] } };
        yield { type: "result", subtype: "success", is_error: false, result: "Hi.", session_id: "sess-2", user_message_uuids: [message.uuid] };
      }
    })();
  };
  const result = await runClaudeCodeAgent({
    request: { codebase: { id: "codebase-1", name: "site" }, prompt: "Fix it", model: "opus", reasoningEffort: "high", threadId: "claude-code:sess-1", permissionMode: "review" },
    workingDirectory: cwd,
    userDataPath: cwd,
    executablePath: "/Users/me/.local/bin/claude",
    onEvent: (event) => events.push(event),
    query,
    env: { PATH: "/usr/bin", HOME: "/Users/me" },
  });

  assert.equal(result.threadId, "claude-code:sess-2");
  assert.equal(result.finalResponse, "Hi.");
  assert.equal(seen.pathToClaudeCodeExecutable, "/Users/me/.local/bin/claude");
  assert.equal(seen.resume, "sess-1");
  assert.equal(seen.model, "opus");
  assert.equal(seen.effort, "high");
  assert.deepEqual(seen.settingSources, [], "project settings and hooks never load");
  assert.equal(seen.strictMcpConfig, true);
  assert.equal(seen.permissionMode, "default");
  assert.equal(seen.allowDangerouslySkipPermissions, undefined);
  assert.ok(seen.tools.includes("Bash") && seen.tools.includes("Agent") && seen.tools.includes("WebSearch") && seen.tools.includes("WebFetch") && !seen.tools.includes("Workflow"));
  assert.equal(typeof seen.hooks.PreToolUse[0].hooks[0], "function");
  assert.deepEqual(Object.keys(seen.env).sort(), ["CLAUDE_AGENT_SDK_CLIENT_APP", "CLAUDE_CODE_DISABLE_AUTO_MEMORY", "CLAUDE_CODE_DISABLE_BACKGROUND_TASKS", "HOME", "PATH"], "Outpost adds no credentials to Claude Code's environment");
  assert.equal(seen.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, "1", "background shells would die with this turn's claude process");
  assert.equal(seen.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, "1", "Outpost is the only memory");
  assert.match(seen.systemPrompt.append, /nohup/, "long jobs detach so they outlive the turn");
  assert.equal(seen.firstMessage.message.content.at(-1).text, "Fix it", "a resumed session gets only the new prompt");
  assert.match(seen.systemPrompt.append, /running inside Outpost on Claude Code/);
  assert.ok(events.some((event) => event.type === "thread.started"));
});

test("a run with no folder gets the same builtins and a fresh session seeds the transcript", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "orbit-claude-work-"));
  let seen;
  const query = ({ prompt, options }) => {
    seen = options;
    return (async function* run() {
      for await (const message of prompt) {
        seen.firstMessage = message;
        yield { type: "result", subtype: "success", is_error: false, result: "ok", session_id: "w1", user_message_uuids: [message.uuid] };
      }
    })();
  };
  await runClaudeCodeAgent({
    request: { prompt: "Plan the week", threadId: "/pi/sessions/old.jsonl", messages: [{ author: "user", text: "Earlier ask" }] },
    workingDirectory: cwd,
    userDataPath: cwd,
    executablePath: "/bin/claude",
    query,
    env: {},
  });
  assert.equal(seen.resume, undefined, "a Pi thread starts a new Claude Code session");
  assert.deepEqual(seen.tools, ["Read", "Write", "Edit", "Bash", "Grep", "Glob", "TodoWrite", "Agent", "WebSearch", "WebFetch"]);
  assert.match(seen.systemPrompt.append, /scratch space/, "and works in its own scratch folder");
  assert.doesNotMatch(seen.systemPrompt.append, /Repository instructions from/);
  assert.match(seen.firstMessage.message.content.at(-1).text, /Earlier ask[\s\S]*Plan the week/);
});

test("/goal reaches Claude Code as typed, and its goal events reach Outpost", async () => {
  assert.equal(claudeCodeGoalCommand("/goal tests pass\n\nUse the browser MCP server for this run."), "/goal tests pass", "Outpost's appended instructions stay out of the condition");
  assert.equal(claudeCodeGoalCommand("Set a /goal"), "");
  assert.throws(() => claudeCodeGoalCommand("/persistent do this"), /Try \/goal/);
  const draft = "/goal pass tests\n\nInclude mobile";
  assert.equal(claudeCodeGoalSetEvent(draft + "\n\nExtra instructions", 5, draft).value.condition, "pass tests\n\nInclude mobile");
  assert.deepEqual(claudeCodeGoalSetEvent("/goal tests pass", 5).value, { condition: "tests pass", iterations: 0, set_at: 5, tokens_at_start: 0 });
  assert.deepEqual(claudeCodeGoalSetEvent("/goal clear"), { type: "goal", value: null }, "clearing does not wait for Claude Code, which may no longer hold the goal");
  assert.deepEqual(claudeCodeGoalSetEvent("/goal Stop"), { type: "goal", value: null });
  assert.equal(claudeCodeGoalSetEvent("/goal"), null);

  const cwd = await mkdtemp(join(tmpdir(), "orbit-claude-goal-"));
  let firstMessage;
  const events = [];
  const query = ({ prompt }) => (async function* run() {
    for await (const message of prompt) {
      firstMessage = message;
      yield { type: "active_goal", value: { condition: "tests pass", iterations: 1, set_at: 5, tokens_at_start: 0, last_reason: "1 test fails" }, uuid: "g1", session_id: "goal-1" };
      yield { type: "active_goal", value: null, uuid: "g2", session_id: "goal-1" };
      yield { type: "result", subtype: "success", is_error: false, result: "Done.", session_id: "goal-1", user_message_uuids: [message.uuid] };
    }
  })();
  await runClaudeCodeAgent({
    request: { prompt: "/goal tests pass", messages: [{ author: "user", text: "Earlier ask" }] },
    workingDirectory: cwd,
    userDataPath: cwd,
    executablePath: "/bin/claude",
    onEvent: (event) => events.push(event),
    query,
    env: {},
  });
  assert.equal(firstMessage.message.content.at(-1).text, "/goal tests pass", "a fresh session does not wrap the command in earlier history");
  const goals = events.filter((event) => event.type === "goal");
  assert.equal(goals.length, 3);
  assert.equal(goals[0].value.condition, "tests pass", "the new goal is reported before Claude Code's first check");
  assert.equal(goals[1].value.last_reason, "1 test fails");
  assert.equal(goals[2].value, null, "a met or cleared goal is reported as null");
});

test("a Claude Code API error fails the run with its own text instead of joining the reply", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "orbit-claude-api-error-"));
  const events = [];
  const query = ({ prompt }) => (async function* run() {
    for await (const message of prompt) {
      void message;
      yield { type: "assistant", message: { id: "m1", content: [{ type: "text", text: "Checking each piece." }] }, parent_tool_use_id: null, session_id: "api-1" };
      yield { type: "assistant", error: "unknown", message: { id: "m2", content: [{ type: "text", text: "API Error: Connection lost while your computer was asleep" }] }, parent_tool_use_id: null, session_id: "api-1" };
      throw new Error("Claude Code process exited with code 1");
    }
  })();
  await assert.rejects(
    runClaudeCodeAgent({ request: { prompt: "Fit the armour" }, workingDirectory: cwd, userDataPath: cwd, executablePath: "/bin/claude", onEvent: (event) => events.push(event), query, env: {} }),
    { message: "API Error: Connection lost while your computer was asleep" },
  );
  const replyText = events.filter((event) => event.type === "run.item").map((event) => event.item?.text || "").join("\n");
  assert.match(replyText, /Checking each piece\./);
  assert.doesNotMatch(replyText, /API Error/, "the error is not written into the reply");
});

test("a Claude Code plan limit fails the run as a usage limit with its reset time", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "orbit-claude-usage-limit-"));
  const resetsAt = Math.floor(Date.now() / 1000) + 3600;
  const query = ({ prompt }) => (async function* run() {
    for await (const message of prompt) {
      void message;
      yield { type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt, rateLimitType: "seven_day_opus", overageStatus: "rejected" }, session_id: "limit-1" };
      yield { type: "assistant", error: "rate_limit", message: { id: "m1", content: [{ type: "text", text: "You've hit your Opus limit · resets 3pm" }] }, parent_tool_use_id: null, session_id: "limit-1" };
      throw new Error("Claude Code process exited with code 1");
    }
  })();
  await assert.rejects(
    runClaudeCodeAgent({ request: { prompt: "Plan the release", model: "opus" }, workingDirectory: cwd, userDataPath: cwd, executablePath: "/bin/claude", onEvent: () => {}, query, env: {} }),
    (error) => {
      assert.equal(error.code, "USAGE_LIMIT_REACHED");
      assert.equal(error.message, "You've hit your Opus limit · resets 3pm");
      assert.deepEqual(error.usageLimit, { providerId: "claude-code", model: "opus", scope: "model", resetsAt: resetsAt * 1000 });
      return true;
    },
  );
});

test("a rejected Claude Code limit with extra usage turned on is not a usage limit", () => {
  const adapter = createClaudeCodeEventAdapter();
  adapter.handle({ type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour", overageStatus: "allowed" }, session_id: "limit-2" });
  assert.equal(adapter.usageLimit(), null);
  adapter.handle({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", rateLimitType: "five_hour" }, session_id: "limit-2" });
  assert.equal(adapter.usageLimit(), null);
});

test("Claude Code runs get Outpost's image tool so generated images show in the chat", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "orbit-claude-image-"));
  let seen;
  const query = ({ prompt, options }) => {
    seen = options;
    return (async function* run() {
      for await (const message of prompt) {
        yield { type: "result", subtype: "success", is_error: false, result: "ok", session_id: "i1", user_message_uuids: [message.uuid] };
      }
    })();
  };
  const imageRuntime = {
    tools: [{ name: "generate_image", description: "Generate an image", parameters: { type: "object", properties: { prompt: { type: "string" } }, required: ["prompt"] }, policy: { source: "image", effect: "network" } }],
    executeTool: async () => ({ text: "saved" }),
  };
  await runClaudeCodeAgent({
    request: { prompt: "Draw a reef", permissionMode: "full" },
    workingDirectory: cwd,
    userDataPath: cwd,
    executablePath: "/bin/claude",
    imageRuntime,
    query,
    env: {},
  });
  assert.equal(seen.mcpServers.outpost?.type, "sdk", "the image tool alone still mounts Outpost's tool server");
  const decision = await seen.hooks.PreToolUse[0].hooks[0]({ tool_name: "mcp__outpost__generate_image", tool_input: { prompt: "reef" }, tool_use_id: "img1" });
  assert.equal(decision.hookSpecificOutput.permissionDecision, "allow");
});

test("a run stopped during setup never starts claude", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "orbit-claude-stopped-"));
  const controller = new AbortController();
  controller.abort();
  let started = false;
  await assert.rejects(runClaudeCodeAgent({
    request: { codebase: { id: "codebase-1", name: "site" }, prompt: "Give me tests" },
    workingDirectory: cwd,
    userDataPath: cwd,
    executablePath: "/bin/claude",
    signal: controller.signal,
    query: () => { started = true; return (async function* run() {})(); },
    env: {},
  }), /Run stopped/);
  assert.equal(started, false, "a closed prompt stream would still hand claude its first prompt");
});

test("output claude emits after a stop is not forwarded", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "orbit-claude-abort-"));
  const controller = new AbortController();
  const events = [];
  const query = () => (async function* run() {
    yield { type: "system", subtype: "init", session_id: "sess-3" };
    controller.abort();
    yield { type: "assistant", parent_tool_use_id: null, message: { id: "m", content: [{ type: "text", text: "Late reply." }] } };
    yield { type: "result", subtype: "success", is_error: false, result: "Late reply.", session_id: "sess-3" };
  })();
  await assert.rejects(runClaudeCodeAgent({
    request: { codebase: { id: "codebase-1", name: "site" }, prompt: "Give me tests" },
    workingDirectory: cwd,
    userDataPath: cwd,
    executablePath: "/bin/claude",
    signal: controller.signal,
    onEvent: (event) => events.push(event),
    query,
    env: {},
  }), /Run stopped/);
  assert.ok(events.some((event) => event.type === "thread.started"));
  assert.equal(events.some((event) => event.type === "run.item" || event.type === "agent.message"), false);
});

test("without an installed claude, runs explain how to set it up", async () => {
  await assert.rejects(runClaudeCodeAgent({ request: {}, executablePath: "" }), /claude auth login/);
});

test("Claude Code modules never read Claude credentials or offer their own sign-in", async () => {
  const sources = await Promise.all([
    "../electron/ai/claude-code-provider.mjs",
    "../electron/ai/claude-code-executable.mjs",
    "../electron/ai/claude-code-session.mjs",
  ].map((path) => readFile(new URL(path, import.meta.url), "utf8")));
  const joined = sources.join("\n");
  assert.doesNotMatch(joined, /CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|security find-generic-password|oauth\/token/);
  assert.doesNotMatch(joined, /readFile[^\n]*\.credentials/, "credential files are only ever listed as protected");
  assert.ok(joined.includes(join(".claude", ".credentials.json").replace(/\\/g, "/")) || joined.includes('".claude", ".credentials.json"'));
  assert.ok(homedir());
});

test("updates run Claude Code's own updater and report the version change", async () => {
  const calls = [];
  const execFile = (file, args, _options, callback) => { calls.push([file, ...args]); callback(null, "Successfully updated\n", ""); };
  assert.deepEqual(await updateClaudeCode({ executable: "/bin/claude", execFile }), { ok: true, error: "" });
  assert.deepEqual(calls, [["/bin/claude", "update"]]);
  const failing = (_file, _args, _options, callback) => callback(Object.assign(new Error("exit 1"), { code: 1 }), "", "Installed with Homebrew. Run brew upgrade claude-code\n");
  assert.deepEqual(await updateClaudeCode({ executable: "/bin/claude", execFile: failing }), { ok: false, error: "Installed with Homebrew. Run brew upgrade claude-code" });

  const versions = ["2.1.280", "2.1.281"];
  const status = { refresh: async () => ({ installed: true, executable: "/bin/claude", version: versions[0] }) };
  const updater = createClaudeCodeUpdater({
    status,
    update: async () => { versions.shift(); return { ok: true, error: "" }; },
    now: () => 1000,
  });
  const state = await updater.check();
  assert.deepEqual(state, { checkedAt: 1000, updating: false, updated: true, fromVersion: "2.1.280", toVersion: "2.1.281", error: "" });
});

test("updates never run while Claude Code is working", async () => {
  let updates = 0;
  const updater = createClaudeCodeUpdater({
    status: { refresh: async () => ({ installed: true, executable: "/bin/claude", version: "1" }) },
    update: async () => { updates += 1; return { ok: true }; },
    isBusy: () => true,
  });
  assert.equal((await updater.check()).error, "", "the scheduled check skips quietly");
  assert.match((await updater.check({ manual: true })).error, /working on a run/);
  assert.equal(updates, 0);
});

test("Claude Code status carries the update result to Settings", () => {
  const status = withClaudeCodeStatus({}, { installed: true, signedIn: true, update: { checkedAt: 1, updated: false, toVersion: "2.1.280", error: "" } });
  assert.equal(status.claudeCode.update.toVersion, "2.1.280");
});

test("the run's Stop signal reaches Outpost tools, including a running browser script", async () => {
  const run = new AbortController();
  let received;
  const server = createOutpostClaudeMcpServer([{
    runtime: {
      tools: [{ name: "browser_execute", parameters: { type: "object", properties: { code: { type: "string" } } } }],
      executeTool: (_name, _args, options) => new Promise((resolve) => {
        received = options.signal;
        options.signal.addEventListener("abort", () => resolve({ text: "stopped" }), { once: true });
      }),
    },
    sequential: true,
  }], { signal: run.signal });
  const pending = server.instance._registeredTools.browser_execute.handler({ code: "await new Promise(() => {})" }, { signal: new AbortController().signal });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(received instanceof AbortSignal);
  run.abort();
  assert.deepEqual(await pending, { content: [{ type: "text", text: "stopped" }] });
});

test("Claude Code receives every screenshot a browser script shows", () => {
  const content = outpostToolResultToClaude({ text: "two shots", imageDataUrls: ["data:image/png;base64,AAA", "data:image/png;base64,BBB"], imageDataUrl: "data:image/png;base64,BBB" }).content;
  assert.deepEqual(content.filter((part) => part.type === "image").map((part) => part.data), ["AAA", "BBB"]);
  assert.equal(outpostToolResultToClaude({ imageDataUrl: "data:image/png;base64,ONE" }).content.filter((part) => part.type === "image").length, 1, "single-image results still work");
});

test("a message sent mid-run never turns a finished reply into Claude Code's diagnostic", () => {
  const diagnostic = "[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=null";
  const answered = createClaudeCodeEventAdapter();
  answered.handle({ type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: { id: "m1" } } });
  answered.handle({ type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Lava stays as is." } } });
  answered.handle({ type: "result", subtype: "success", is_error: false, result: "Lava stays as is.", session_id: "s" });
  answered.handle({ type: "result", subtype: "error_during_execution", is_error: true, result: diagnostic, session_id: "s" });
  assert.equal(answered.error(), "", "the extra step for the queued message is not a failure");
  assert.equal(answered.finalResponse(), "Lava stays as is.", "the reply the agent wrote stands");

  const inErrors = createClaudeCodeEventAdapter();
  inErrors.handle({ type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: { id: "m1" } } });
  inErrors.handle({ type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Done." } } });
  inErrors.handle({ type: "result", subtype: "error_during_execution", is_error: true, errors: [diagnostic], session_id: "s" });
  assert.equal(inErrors.error(), "", "the diagnostic in errors is recognized too");

  const answeredLater = createClaudeCodeEventAdapter();
  answeredLater.handle({ type: "result", subtype: "error_during_execution", is_error: true, result: diagnostic, session_id: "s" });
  answeredLater.handle({ type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: { id: "m2" } } });
  answeredLater.handle({ type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Back to R1-A then." } } });
  answeredLater.handle({ type: "result", subtype: "success", is_error: false, result: "Back to R1-A then.", session_id: "s" });
  assert.equal(answeredLater.error(), "", "a message that joins before the first reply ends the first turn empty, then gets its reply in the same run");
  assert.equal(answeredLater.finalResponse(), "Back to R1-A then.");

  const silent = createClaudeCodeEventAdapter();
  silent.handle({ type: "result", subtype: "error_during_execution", is_error: true, result: diagnostic, session_id: "s" });
  assert.match(silent.error(), /ended the turn without writing a reply/, "with no reply at all, the user gets a plain explanation");
  assert.doesNotMatch(silent.error(), /ede_diagnostic/);
});

test("one-shot Claude Code completions run with no tools, one turn, and no saved session", async () => {
  const calls = [];
  const query = ({ prompt, options }) => {
    calls.push({ prompt, options });
    return (async function* answer() {
      yield { type: "assistant", message: { content: [{ type: "text", text: "partial" }] } };
      yield { type: "result", subtype: "success", is_error: false, result: "```canvas\n<Stat label=\"Leads\" value={1} />\n```" };
    })();
  };
  const text = await completeWithClaudeCode({ instructions: "Fix the block.", prompt: "Broken block", model: "sonnet", executablePath: "/bin/claude", query, env: {} });
  assert.match(text, /<Stat label="Leads"/);
  assert.equal(calls[0].prompt, "Broken block");
  assert.deepEqual(calls[0].options.tools, []);
  assert.equal(calls[0].options.maxTurns, 1);
  assert.equal(calls[0].options.persistSession, false);
  assert.equal(calls[0].options.systemPrompt, "Fix the block.");
  assert.equal(calls[0].options.model, "sonnet");
  assert.deepEqual(calls[0].options.settingSources, []);

  const failing = () => (async function* answer() { yield { type: "result", subtype: "error_during_execution", is_error: true, result: "limit reached" }; })();
  await assert.rejects(completeWithClaudeCode({ prompt: "x", executablePath: "/bin/claude", query: failing, env: {} }), /limit reached/);
  await assert.rejects(completeWithClaudeCode({ prompt: "x", executablePath: "", query }), /Install Claude Code/);
});

test("Claude Code native WebSearch and WebFetch obey Outpost network policy, render as search, and extract citations", async () => {
  assert.deepEqual(outpostToolCall("WebSearch", { query: "latest release" }), { toolName: "web_search", input: { query: "latest release" } });
  assert.deepEqual(outpostToolCall("WebFetch", { url: "https://example.com/notes" }), { toolName: "web_fetch", input: { url: "https://example.com/notes" } });
  assert.deepEqual(activityForClaudeTool("WebSearch", { query: "latest release" }), { kind: "search", label: "Search the web", detail: "latest release" });
  assert.deepEqual(activityForClaudeTool("WebFetch", { url: "https://example.com/notes" }), { kind: "search", label: "Read page", detail: "example.com" });

  const gate = createClaudeCodePermissionGate({ cwd: "/repo", permissionMode: "review", onPermissionRequest: () => {}, waitForPermission: async () => ({ allow: false }) });
  const allowed = await gate.preToolUse({ tool_name: "WebSearch", tool_input: { query: "latest release" }, tool_use_id: "ws1" });
  assert.equal(allowed.hookSpecificOutput.permissionDecision, "allow");

  const events = [];
  const adapter = createClaudeCodeEventAdapter({ onEvent: (event) => events.push(event) });
  adapter.handle({ type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "ws1", name: "WebSearch", input: { query: "latest release" } }] } });
  adapter.handle({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "ws1", content: "See [Release Notes](https://example.com/releases)" }] } });
  const cited = events.find((event) => event.type === "citations");
  assert.deepEqual(cited?.citations?.map((item) => item.url), ["https://example.com/releases"]);
});

test("a Claude Code session follows its thread to a changed folder", async () => {
  const { adoptClaudeCodeSession, claudeCodeProjectDirName } = await import("../electron/ai/claude-code-session.mjs");
  const { realpath } = await import("node:fs/promises");
  const root = await realpath(await mkdtemp(join(tmpdir(), "orbit-claude-adopt-")));
  const configDir = join(root, "config");
  const oldFolder = join(root, "HiddenWord");
  const newFolder = join(root, "Cedar");
  await mkdir(newFolder, { recursive: true });
  const oldProject = join(configDir, "projects", claudeCodeProjectDirName(oldFolder));
  await mkdir(join(oldProject, "session-1", "subagents"), { recursive: true });
  await writeFile(join(oldProject, "session-1.jsonl"), "{\"type\":\"user\"}\n");
  await writeFile(join(oldProject, "session-1", "subagents", "agent-a.jsonl"), "{}\n");

  assert.equal(claudeCodeProjectDirName("/Users/me/Developer/iOS/Cedar"), "-Users-me-Developer-iOS-Cedar");
  assert.equal(await adoptClaudeCodeSession("session-1", newFolder, { configDir }), true);
  const newProject = join(configDir, "projects", claudeCodeProjectDirName(newFolder));
  assert.equal(await readFile(join(newProject, "session-1.jsonl"), "utf8"), "{\"type\":\"user\"}\n");
  assert.equal(await readFile(join(newProject, "session-1", "subagents", "agent-a.jsonl"), "utf8"), "{}\n");
  assert.equal(await readFile(join(oldProject, "session-1.jsonl"), "utf8"), "{\"type\":\"user\"}\n");
  assert.equal(await adoptClaudeCodeSession("session-1", newFolder, { configDir }), false);
  assert.equal(await adoptClaudeCodeSession("missing", newFolder, { configDir }), false);
  assert.equal(await adoptClaudeCodeSession("../escape", newFolder, { configDir }), false);
});
