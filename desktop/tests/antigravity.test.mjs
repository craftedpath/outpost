import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { link, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { antigravityLoginUrl, runAntigravityLogin, withAntigravityAcp } from "../electron/ai/antigravity-acp.mjs";
import { installAntigravity, managedAntigravityRelease } from "../electron/ai/antigravity-install.mjs";
import { antigravityAccount, antigravityModels, withAntigravityStatus } from "../electron/ai/antigravity-provider.mjs";
import { createAntigravityEventAdapter, runAntigravityAgent } from "../electron/ai/antigravity-session.mjs";
import { activityForPiTool } from "../electron/ai/pi-events.mjs";
import { createWorkMessage, steerWorkTranscript, updateWorkTranscript, workFinalText, workHistoryGroups, workStatusPresentation, workToolPresentation } from "../src/workTranscript.js";
import { geminiCompatibleSchema } from "../electron/ai/antigravity-tools.mjs";
import { migrateProviderId, providerDefinition, providerReadyToRun } from "../electron/ai/provider-registry.mjs";

const fixture = fileURLToPath(new URL("./fixtures/acp-agent.mjs", import.meta.url));
const loginFixture = fileURLToPath(new URL("./fixtures/agy-login.mjs", import.meta.url));
const login = (options, callbacks) => runAntigravityLogin(options, {
  ...callbacks,
  spawnImpl: (_command, args, settings) => {
    assert.deepEqual(args, ["acp", "--login"]);
    return spawn(process.execPath, [loginFixture], settings);
  },
});
const connect = (options, operation, callbacks) => withAntigravityAcp(options, operation, {
  ...callbacks,
  spawnImpl: (_command, _args, settings) => spawn(process.execPath, [fixture], settings),
});

async function temp(t) {
  const path = await mkdtemp(join(tmpdir(), "orbit-agy-test-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test("Antigravity is separate from Gemini API keys and preserves old provider migrations", () => {
  const providerId = "google-antigravity";
  const model = { value: "gemini-pro", label: "Gemini Pro" };
  const original = { providerId: "google", configured: true, savedProviderIds: ["google"], providerGroups: [] };
  const status = withAntigravityStatus(original, { models: [model], executable: "/path/to/agy" }, { providerId: "google" });
  assert.equal(status.providerId, "google");
  assert.equal(status.antigravity.executable, undefined);
  assert.equal(migrateProviderId("antigravity"), "google");
  assert.equal(providerDefinition(providerId).value, providerId);
  assert.equal(providerReadyToRun(status, providerId), true);
  assert.equal(withAntigravityStatus(original, { models: [model] }, { providerId }).model, "gemini-pro");
});

test("loads model groups and vision from ACP rather than hard-coding the Gemini catalog", () => {
  const models = antigravityModels({ configOptions: [{
    id: "model", type: "select", currentValue: "claude-sonnet",
    options: [{ group: "Claude", options: [{ name: "Claude Sonnet", value: "claude-sonnet" }] }],
  }] });
  assert.deepEqual(models, [{ value: "claude-sonnet", label: "Claude Sonnet", description: "", isDefault: true, supportsImageInput: false }]);
});

test("Google sign-in runs agy acp --login with the pasted code, then lists models over ACP in a private profile", async (t) => {
  const userDataPath = await temp(t);
  const profile = join(userDataPath, "antigravity-cli");
  const urls = [];
  const checkProfile = (options) => {
    assert.equal(options.env.HOME, profile);
    assert.equal(options.env.USERPROFILE, profile);
    assert.equal(options.env.SSH_CONNECTION, process.platform === "darwin" ? "outpost" : undefined);
  };
  const status = await antigravityAccount({ executable: "agy", userDataPath }, {
    action: "login",
    login(options, callbacks) {
      checkProfile(options);
      return login(options, callbacks);
    },
    connect(options, operation, callbacks) {
      checkProfile(options);
      return connect(options, operation, callbacks);
    },
    // Google's page shows the code after sign-in; the user pastes it into Outpost.
    onCodeRequest: (submit) => setTimeout(() => submit("good-code"), 10),
    openExternal: (url) => urls.push(new URL(url)),
  });
  assert.equal(urls[0]?.hostname, "accounts.google.com");
  assert.equal(urls[0]?.searchParams.get("redirect_uri"), "https://antigravity.google/oauth-callback");
  assert.deepEqual(status.models.map(({ value }) => value), ["gemini-flash", "gemini-pro"]);
  const settings = JSON.parse(await readFile(join(profile, ".gemini", "antigravity-cli", "settings.json"), "utf8"));
  assert.ok(settings.permissions.deny.includes("command(*)"));
  assert.ok(settings.permissions.deny.includes("write_file(*)"));
  assert.deepEqual(settings.permissions.allow, ["mcp(orbit/*)"]);
});

test("Antigravity sign-in reports a rejected code, refuses junk, and only trusts Google's link", async (t) => {
  const userDataPath = await temp(t);
  const options = { executable: "agy", cwd: userDataPath, env: { PATH: process.env.PATH } };
  await assert.rejects(login(options, {
    onCodeRequest: (submit) => {
      assert.throws(() => submit("two\nlines"), /Paste the code/);
      setTimeout(() => submit("wrong-code"), 10);
    },
  }), /Google didn't accept that code/);

  const controller = new AbortController();
  await assert.rejects(login(options, { signal: controller.signal, onCodeRequest: () => controller.abort(new Error("Antigravity setup canceled.")) }), /canceled/);

  assert.equal(antigravityLoginUrl("  https://unrelated.example/o/oauth2/auth?state=x"), "");
  assert.equal(antigravityLoginUrl("https://accounts.google.com/o/oauth2/auth?state=x&response_type=code&code_challenge=c&redirect_uri=http%3A%2F%2Fevil.example%2F"), "");
  assert.ok(antigravityLoginUrl("  https://accounts.google.com/o/oauth2/auth?state=x&response_type=code&code_challenge=c&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback"));
});

test("ACP streams replies and resumes only its own thread, with project tools approved by Outpost", async (t) => {
  const userDataPath = await temp(t);
  const cwd = join(userDataPath, "project");
  await mkdir(cwd);
  const events = [];
  const permissions = [];
  const options = {
    executablePath: "agy", workingDirectory: cwd, userDataPath, connect, permissionMode: "request",
    onEvent: (event) => events.push(event), onSession: () => {},
    onPermissionRequest: (permission) => permissions.push(permission),
  };
  const request = {
    runId: "agy-1", codebase: { name: "test" }, model: "gemini-pro", prompt: "First turn",
    messages: [{ author: "user", text: "Prior request" }],
  };
  const first = await runAntigravityAgent({ ...options, request, waitForPermission: () => false });
  assert.equal(first.threadId, "agy:native-session");
  assert.match(first.finalResponse, /^Denied gemini-pro: Recent Outpost context:/);
  assert.equal(permissions.length, 1);
  await assert.rejects(readFile(join(cwd, "created.txt")), { code: "ENOENT" });

  const second = await runAntigravityAgent({
    ...options, request: { ...request, runId: "agy-2", threadId: first.threadId, prompt: "Next turn" },
    waitForPermission: () => true,
  });
  assert.equal(second.finalResponse, "Wrote gemini-pro: Next turn");
  assert.equal(await readFile(join(cwd, "created.txt"), "utf8"), "gemini-pro");
  assert.ok(events.some(({ activity }) => activity?.status === "completed"));

  const shell = await runAntigravityAgent({
    ...options, request: { ...request, runId: "agy-shell", threadId: first.threadId, prompt: "Shell" },
    waitForPermission: () => false,
  });
  assert.match(shell.finalResponse, /^Denied/);
  assert.equal(permissions.at(-1).toolName, "bash");
  await assert.rejects(readFile(join(cwd, "shell.txt")), { code: "ENOENT" });

  const permissionCount = permissions.length;
  const read = await runAntigravityAgent({
    ...options, request: { ...request, runId: "agy-read", threadId: first.threadId, prompt: "Read" },
    waitForPermission: () => false,
  });
  assert.equal(read.finalResponse, "gemini-pro");
  assert.equal(permissions.length, permissionCount);
});

test("a rejected native file read continues through the Outpost MCP reader", async (t) => {
  const userDataPath = await temp(t);
  const cwd = join(userDataPath, "project");
  await mkdir(cwd);
  await writeFile(join(cwd, "created.txt"), "Read from the project.");
  const events = [];

  const run = (toolRules) => runAntigravityAgent({
    request: { runId: "recover-read", prompt: "Read after a native denial", toolRules },
    workingDirectory: cwd, userDataPath, executablePath: "agy", connect, permissionMode: "request",
    onEvent: (event) => events.push(event), onSession() {},
    onPermissionRequest: () => assert.fail("A project read should use the existing read policy"),
    waitForPermission: () => false,
    signal: AbortSignal.timeout(5_000),
  });

  assert.equal((await run()).finalResponse, "Read from the project.");
  assert.deepEqual(events.filter(({ activity }) => activity?.status === "failed").map(({ activity }) => activity.id), ["native-read"]);
  assert.ok(events.some(({ activity }) => activity?.status === "completed" && activity.filePath?.endsWith("/created.txt")));

  events.length = 0;
  await assert.rejects(run([{ tool: "read", decision: "deny" }]), /^Error: read: /);
  assert.equal(events.filter(({ activity }) => activity?.id === "native-read").length, 1);
  assert.ok(events.every(({ activity }) => activity?.status !== "completed"));
});

test("Stop cancels and cleans up a running ACP child", async (t) => {
  const userDataPath = await temp(t);
  let started;
  const waiting = new Promise((resolve) => { started = resolve; });
  const run = runAntigravityAgent({
    request: { runId: "stop", prompt: "Wait" },
    userDataPath, workingDirectory: userDataPath, executablePath: "agy", connect,
    onEvent: () => {}, onSession: started, waitForPermission: () => false,
  });
  (await waiting).abort();
  await assert.rejects(run, { name: "AbortError" });
});

test("AGY 1.5 steers the same session and waits for the latest prompt to finish", { timeout: 5_000 }, async (t) => {
  const userDataPath = await temp(t);
  let session;
  const steering = [];
  const result = await runAntigravityAgent({
    request: { runId: "steer", prompt: "Start steering test" },
    userDataPath, workingDirectory: userDataPath, executablePath: "agy", connect,
    signal: AbortSignal.timeout(4_000),
    onSession: (handle) => { session = handle; },
    onEvent(event) {
      if (event.text === "Original work") steering.push(session.steer("First steer"));
      if (event.text?.endsWith("First steer received")) {
        steering.push(session.steer("Second steer", [{ dataUrl: "data:image/png;base64,aGVsbG8=" }]));
      }
    },
    waitForPermission: () => false,
  });
  assert.deepEqual(steering, [true, true]);
  assert.equal(result.finalResponse, "Original work\n\nFirst steer received\n\nSecond steer received");
  assert.equal(session.steer("Late steer"), false);
});

test("managed installation rejects altered bytes without running the archive", async (t) => {
  const userDataPath = await temp(t);
  const release = managedAntigravityRelease(userDataPath, { platform: "darwin", arch: "arm64" });
  await assert.rejects(installAntigravity({ ...release, size: 7 }, {
    fetchImpl: async () => new Response("invalid"),
    validate: () => assert.fail("An invalid archive cannot execute"),
  }), /release checksum/);
});

test("tool schemas with numeric choices are rewritten so Gemini accepts them", () => {
  const schema = {
    type: "object",
    properties: {
      days: { anyOf: [{ const: 7, type: "number" }, { const: 30, type: "number" }, { const: 90, type: "number" }], default: 30, description: "Rolling UTC days." },
      platform: { anyOf: [{ const: "web" }, { const: "ios" }] },
      level: { type: "integer", enum: [1, 2] },
      mode: { type: "string", enum: ["a", "b"] },
      nested: { type: "array", items: { const: 5 } },
    },
  };
  assert.deepEqual(geminiCompatibleSchema(schema), {
    type: "object",
    properties: {
      days: { type: "integer", default: 30, description: "Rolling UTC days. One of 7, 30, 90." },
      platform: { type: "string", enum: ["web", "ios"] },
      level: { type: "integer", description: "One of 1, 2." },
      mode: { type: "string", enum: ["a", "b"] },
      nested: { type: "array", items: { description: "One of 5." } },
    },
  });
  assert.equal(JSON.stringify(geminiCompatibleSchema(schema)).includes("anyOf"), false);
});

test("AGY tool confirmations use the registered name, and empty or denied turns cannot silently succeed", async (t) => {
  const path = await temp(t);
  const run = (prompt) => runAntigravityAgent({
    request: { runId: "permission", prompt: "Find check.txt" }, executablePath: "agy",
    workingDirectory: path, userDataPath: path, onEvent() {},
    onSession(handle) { assert.equal(handle.steer, undefined); },
    connect: (_options, operate, callbacks) => operate({
      onCancel() {},
      async request(method, params) {
        if (method === "session/new") {
          const config = params._meta.antigravity;
          assert.ok(config.disabledTools.includes("read_file"));
          assert.ok(config.disabledTools.includes("run_command"));
          assert.match(config.systemPrompt.append, /mcp_outpost_read to read files/);
          assert.deepEqual(config.eagerMcpServers, ["outpost"]);
          assert.equal(params.mcpServers[0].name, "outpost");
          return { sessionId: "test" };
        }
        if (method === "session/prompt") return prompt(callbacks, params);
        return {};
      },
    }, { agentInfo: { version: "1.4.0" }, agentCapabilities: { mcpCapabilities: { http: true }, _meta: { antigravity: { systemPrompt: { append: true } } } } }),
  });
  const permission = (cb, name, extra = {}) => cb.onPermission({ sessionId: "test",
    toolCall: { name, kind: "other", title: "Run mcp_outpost_find", ...extra },
    options: [{ kind: "allow_always", optionId: "always" }, { kind: "allow_once", optionId: "once" }] });
  await assert.rejects(run(async (cb) => {
    assert.equal(await permission(cb, "mcp_outpost_find"), "once");
    assert.equal(await permission(cb, "search_web", { kind: "search", rawInput: { query: "latest release" } }), "once");
    assert.equal(await permission(cb, "call_mcp_tool", { rawInput: { ServerName: "outpost", ToolName: "find", Arguments: {} } }), "once");
    return { stopReason: "end_turn" };
  }), /without a reply/);
  for (const [name, extra] of [
    ["mcp_outpost_unknown", {}], ["mcp_outpost_find", { _meta: { mcpServerName: "foreign" } }],
    ["call_mcp_tool", { rawInput: { ServerName: "outpost", ToolName: "unknown" } }],
    ["call_mcp_tool", { rawInput: { ServerName: "foreign", ToolName: "find" } }],
  ]) {
    await assert.rejects(run(async (cb) => {
      assert.equal(await permission(cb, name, extra), null);
      return { stopReason: "end_turn" };
    }), /declined the Antigravity tool request/);
  }
  const recovered = await run(async (cb) => {
    assert.equal(await cb.onPermission({ sessionId: "test", toolCall: { name: "read_file", kind: "read" },
      options: [{ kind: "allow_once", optionId: "yes" }, { kind: "reject_once", optionId: "no" }] }), "no");
    assert.equal(await permission(cb, "mcp_outpost_read"), "once");
    cb.onUpdate({ sessionId: "test", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Read with Outpost." } } });
    return { stopReason: "end_turn" };
  });
  assert.equal(recovered.finalResponse, "Read with Outpost.");

  const prompts = [];
  const commandRecovered = await run(async (cb) => {
    prompts.push(prompts.length);
    if (prompts.length === 1) {
      assert.equal(await permission(cb, "run_command", { kind: "execute" }), null);
      return { stopReason: "end_turn" };
    }
    cb.onUpdate({ sessionId: "test", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Ran with Outpost." } } });
    return { stopReason: "end_turn" };
  });
  assert.equal(commandRecovered.finalResponse, "Ran with Outpost.");
  assert.equal(prompts.length, 2);

  // Every disabled file tool AGY still sends must continue with an Outpost equivalent.
  // Tools without an Outpost equivalent in this run get a plain continuation instead of failing.
  for (const [name, expected] of [
    ["write_file", /using mcp_outpost_write/], ["edit_file", /using mcp_outpost_edit/],
    ["list_directory", /using mcp_outpost_ls/], ["codebase_search", /using mcp_outpost_grep/],
    ["command", /using mcp_outpost_bash/], ["invoke_subagent", /native invoke_subagent tool is unavailable/],
    ["generate_image", /native generate_image tool is unavailable/],
  ]) {
    const continued = [];
    const writeRecovered = await run(async (cb, params) => {
      continued.push(params.prompt);
      if (continued.length === 1) {
        assert.equal(await permission(cb, name, { kind: "edit" }), null);
        return { stopReason: "end_turn" };
      }
      assert.match(JSON.stringify(params.prompt), expected, name);
      cb.onUpdate({ sessionId: "test", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done with Outpost." } } });
      return { stopReason: "end_turn" };
    });
    assert.equal(writeRecovered.finalResponse, "Done with Outpost.", name);
    assert.equal(continued.length, 2, name);
  }

  let attempts = 0;
  await assert.rejects(run(async (cb) => {
    attempts++;
    assert.ok(attempts <= 2);
    assert.equal(await permission(cb, "read_file", { kind: "read" }), null);
    return { stopReason: "end_turn" };
  }), /declined the Antigravity tool request for read_file/);
  assert.equal(attempts, 2);

  attempts = 0;
  await assert.rejects(run(async (cb) => {
    if (++attempts === 1) {
      cb.onUpdate({ sessionId: "test", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "I'll read the file." } } });
      assert.equal(await permission(cb, "read_file", { kind: "read" }), null);
    }
    return { stopReason: "end_turn" };
  }), /declined the Antigravity tool request for read_file/);
  assert.equal(attempts, 2);
});

test("ACP only permits canonical overflow files for the active session, subject to Outpost rules", async (t) => {
  const userDataPath = await realpath(await temp(t));
  const brain = join(userDataPath, "antigravity-cli", ".gemini", "antigravity-cli", "brain");
  const steps = join(brain, "test", ".system_generated", "steps");
  const artifact = (step) => join(steps, String(step), "output.txt");
  for (const step of [2, 3, 4]) await mkdir(join(steps, String(step)), { recursive: true });
  await writeFile(artifact(2), "Workspace tool response");
  const unrelated = join(userDataPath, "unrelated.txt");
  await writeFile(unrelated, "Unrelated file");
  await symlink(unrelated, artifact(3));
  await link(unrelated, artifact(4));
  const foreign = join(brain, "different-session", ".system_generated", "steps", "2");
  await mkdir(foreign, { recursive: true });
  await writeFile(join(foreign, "output.txt"), "Another session's response");

  async function run(path, toolRules, expected) {
    return runAntigravityAgent({
      request: { runId: "overflow", prompt: "Read the large workspace response", toolRules },
      workingDirectory: userDataPath, userDataPath, executablePath: "agy", permissionMode: "request",
      onEvent() {}, onSession() {},
      connect: (_options, operate, callbacks) => operate({
        onCancel() {},
        async request(method) {
          if (method === "session/new") return { sessionId: "test" };
          if (method === "session/prompt") {
            const decision = await callbacks.onPermission({
              sessionId: "test",
              toolCall: { name: "read_file", kind: "read", rawInput: { Path: path } },
              options: [
                { kind: "allow_always", optionId: "always" }, { kind: "allow_once", optionId: "once" },
                { kind: "reject_once", optionId: "reject" },
              ],
            });
            assert.equal(decision, expected);
            const text = decision === "once" ? await readFile(path, "utf8") : "Read blocked.";
            callbacks.onUpdate({ sessionId: "test", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } });
            return { stopReason: "end_turn" };
          }
          return {};
        },
      }, { agentCapabilities: { mcpCapabilities: { http: true }, _meta: { antigravity: { systemPrompt: { append: true } } } } }),
    });
  }

  assert.equal((await run(artifact(2), undefined, "once")).finalResponse, "Workspace tool response");
  await run(artifact(2), [{ tool: "read", decision: "deny" }], "reject");
  for (const path of [unrelated, join(foreign, "output.txt"), artifact(3), artifact(4), artifact(5)]) {
    await run(path, undefined, "reject");
  }
});

test("upstream errors in the current native turn override end_turn, and previous errors stay in their turn", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const { watchAntigravityOutcome } = await import("../electron/ai/antigravity-outcome.mjs");
  const home = await temp(t);
  const dir = join(home, ".gemini", "antigravity-cli", "conversations");
  await mkdir(dir, { recursive: true });
  const check = await watchAntigravityOutcome(home, "session");
  const db = new DatabaseSync(join(dir, "session.db"));
  t.after(() => db.close());
  db.exec("CREATE TABLE steps(idx INTEGER PRIMARY KEY, step_type INTEGER, step_payload BLOB)");
  db.prepare("INSERT INTO steps VALUES (1,17,?)").run(Buffer.from("Error 503, Message: unavailable, Status: UNAVAILABLE"));
  assert.match(await check(), /UNAVAILABLE.*503/);
  assert.equal(await (await watchAntigravityOutcome(home, "session"))(), null);
});

test("Antigravity quota combines unique windows, skips missing readings and falls back to model limits", async (t) => {
  const { loadAntigravityUsage } = await import("../electron/ai/antigravity-usage.mjs");
  const { writeFile } = await import("node:fs/promises");
  const { usageRows } = await import("../src/usageCheck.js");
  const home = await temp(t);
  const dir = join(home, "antigravity-cli", ".gemini", "antigravity-cli");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "antigravity-oauth-token"), JSON.stringify({ token: { access_token: "fixture", expiry: "2099-01-01" } }));
  const report = { groups: [{ displayName: "Gemini", buckets: [
    { bucketId: "g", window: "5h", remainingFraction: 0, resetTime: "2099-01-01" },
    { bucketId: "unknown" }, { bucketId: "off", disabled: true, remainingFraction: 1 },
  ] }] };
  const data = await loadAntigravityUsage(home, { fetchImpl: async (_, options) => {
    assert.equal(options.redirect, "error");
    return Response.json(report);
  } });
  const rows = usageRows("google-antigravity", data);
  assert.deepEqual(rows.map(({ name, percent }) => [name, percent]), [["Gemini · 5-hour", 100]]);
  assert.match(rows[0].note, /Resets/);
  const fallback = await loadAntigravityUsage(home, { fetchImpl: async (url) => Response.json(url.endsWith("fetchAvailableModels")
    ? { models: { gemini: { weeklyQuotaInfo: { remainingFraction: 1 } } } } : {}) });
  assert.deepEqual(fallback.windows.map(({ usedPercent }) => usedPercent), [0]);
  await assert.rejects(loadAntigravityUsage(home, { fetchImpl: async () => Response.json({}) }), /did not return/);
});

test("Antigravity streams run.item commentary, keeps one thinking phrase per stretch, and separates the final answer", () => {
  let conversation = { messages: [createWorkMessage("agy-work", 1000)], runId: "agy-work" };
  const events = [];
  const adapter = createAntigravityEventAdapter({
    onEvent(event) {
      events.push(event);
      conversation = updateWorkTranscript(conversation, { ...event, runId: "agy-work" }, 2000 + events.length * 100);
    },
    isOutpostTool: (name) => name === "mcp_outpost_read",
  });

  // Multiple thinking chunks in one stretch emit only one Thinking phase and never leak thought text into work history.
  adapter.handleUpdate({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Private step 1" } });
  const initialIndex = conversation.messages[0].work.thinkingIndex;
  adapter.handleUpdate({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Private step 2" } });
  adapter.handleUpdate({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Private step 3" } });
  assert.equal(events.filter((e) => e.type === "run.phase" && e.phase === "Thinking").length, 1);
  assert.equal(conversation.messages[0].work.thinkingIndex, initialIndex);
  assert.equal(JSON.stringify(conversation.messages[0]).includes("Private step"), false);

  // Public plan update surfaces in the live status line.
  adapter.handleUpdate({ sessionUpdate: "plan", entries: [{ content: "Inspect event adapter", status: "in_progress" }] });
  assert.equal(workStatusPresentation(conversation.messages[0].work).text, "Inspect event adapter");
  assert.deepEqual(conversation.messages[0].work.plan.steps, [{ title: "Inspect event adapter", status: "working" }]);

  // Progress commentary streams into WorkTranscript as a run.item.
  adapter.handleUpdate({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "Checking " } });
  adapter.handleUpdate({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "the adapter." } });
  assert.equal(conversation.messages[0].work.streamingText, true);

  // Outpost MCP tool activity separates pre-tool commentary from the final answer even if AGY omits messageId.
  adapter.noteToolActivity();
  const readStart = { type: "activity", activity: { id: "r1", kind: "tool", label: "Read file", detail: "desktop/electron/ai/antigravity-session.mjs", filePath: "desktop/electron/ai/antigravity-session.mjs", status: "in_progress" } };
  events.push(readStart);
  conversation = updateWorkTranscript(conversation, { ...readStart, runId: "agy-work" }, 3000);
  assert.equal(workStatusPresentation(conversation.messages[0].work).text, "Reading antigravity-session.mjs");
  // Outpost MCP ACP tool_call updates must not create duplicate rows.
  adapter.handleUpdate({ sessionUpdate: "tool_call", toolCallId: "acp-mcp-1", name: "mcp_outpost_read", status: "in_progress", _meta: { mcpServerName: "outpost" } });
  assert.equal(conversation.messages[0].work.items.filter((item) => item.type === "tool").length, 1);
  const readDone = { type: "activity", activity: { ...readStart.activity, status: "completed", durationMs: 50 } };
  events.push(readDone);
  conversation = updateWorkTranscript(conversation, { ...readDone, runId: "agy-work" }, 3100);

  // A second thinking stretch advances the waiting phrase once.
  adapter.handleUpdate({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Wrapping up" } });
  adapter.handleUpdate({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Still wrapping up" } });
  assert.equal(events.filter((e) => e.type === "run.phase" && e.phase === "Thinking").length, 2);

  // Final reply streams as a distinct run.item and becomes final when the turn finishes.
  adapter.handleUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Fixed the adapter." } });
  adapter.finishTurn();
  const groups = workHistoryGroups(conversation.messages[0].work);
  assert.deepEqual(groups.map((group) => group.type), ["message", "tools"]);
  assert.equal(groups[0].text, "Checking the adapter.");
  assert.equal(workFinalText(conversation.messages[0]), "Fixed the adapter.");
  assert.equal(adapter.text(), "Checking the adapter.\n\nFixed the adapter.");

  // Steering starts a new utterance id so post-steer text lands in the new live segment.
  conversation = steerWorkTranscript(conversation, "agy-work", { id: "u2", author: "user", text: "Also check tests" }, 4000);
  adapter.markNewMessage();
  adapter.handleUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Checking tests too." } });
  adapter.finishTurn();
  assert.equal(workFinalText(conversation.messages[0]), "Fixed the adapter.");
  assert.equal(workFinalText(conversation.messages[2]), "Checking tests too.");
});

test("Antigravity tracks native search_web activities with citations and settles unfinished searches", async (t) => {
  const path = await temp(t);
  let conversation = { messages: [createWorkMessage("search-run", 1000)], runId: "search-run" };
  const events = [];
  const result = await runAntigravityAgent({
    request: { runId: "search-run", prompt: "Look up ACP spec" },
    executablePath: "agy", workingDirectory: path, userDataPath: path, permissionMode: "full",
    onEvent(event) {
      events.push(event);
      conversation = updateWorkTranscript(conversation, { ...event, runId: "search-run" }, 2000 + events.length * 100);
    },
    onSession() {},
    connect: (_options, operate, callbacks) => operate({
      onCancel() {},
      async request(method) {
        if (method === "session/new") return { sessionId: "search-session" };
        if (method === "session/prompt") {
          const decision = await callbacks.onPermission({
            sessionId: "search-session",
            toolCall: { toolCallId: "web-1", name: "search_web", kind: "search", rawInput: { query: "ACP sessionUpdate spec" } },
            options: [{ kind: "allow_once", optionId: "allow" }, { kind: "reject_once", optionId: "reject" }],
          });
          assert.equal(decision, "allow");
          assert.equal(workStatusPresentation(conversation.messages[0].work).text, "Searching the web for ACP sessionUpdate spec");
          callbacks.onUpdate({
            sessionId: "search-session",
            update: {
              sessionUpdate: "tool_call_update",
              toolCallId: "web-1",
              status: "completed",
              rawOutput: { results: [{ title: "ACP Docs", url: "https://agentclientprotocol.com/spec" }] },
            },
          });
          // Second search allowed without a terminal tool_call_update must still settle when the reply streams.
          const second = await callbacks.onPermission({
            sessionId: "search-session",
            toolCall: { toolCallId: "web-2", name: "search_web", kind: "search", rawInput: { query: "Outpost ACP" } },
            options: [{ kind: "allow_once", optionId: "allow" }, { kind: "reject_once", optionId: "reject" }],
          });
          assert.equal(second, "allow");
          callbacks.onUpdate({ sessionId: "search-session", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Found the spec [1]." } } });
          return { stopReason: "end_turn" };
        }
        return {};
      },
    }, { agentCapabilities: { mcpCapabilities: { http: true }, _meta: { antigravity: { systemPrompt: { append: true } } } } }),
  });

  assert.equal(result.finalResponse, "Found the spec [1].");
  const tools = conversation.messages[0].work.items.filter((item) => item.type === "tool");
  assert.equal(tools.length, 2);
  assert.deepEqual(tools.map((item) => [item.id, item.status, item.detail]), [
    ["web-1", "completed", "ACP sessionUpdate spec"],
    ["web-2", "completed", "Outpost ACP"],
  ]);
  const citations = events.findLast((event) => event.type === "citations")?.citations || [];
  assert.equal(citations[0]?.url, "https://agentclientprotocol.com/spec");
  assert.equal(workFinalText(conversation.messages[0]), "Found the spec [1].");
});

test("connected tools surface AGY toolSummary details in WorkTranscript without breaking vague-detail stripping", () => {
  const withSummary = activityForPiTool("mcp__marketing_tool__google_ads_query", { toolSummary: "Check 30-day campaign spend" }, null, { server: "Marketing", title: "Google Ads query" });
  assert.equal(withSummary.detail, "Check 30-day campaign spend");
  assert.equal(workToolPresentation({ type: "tool", ...withSummary }).text, "Google Ads query · Check 30-day campaign spend");

  const withoutSummary = activityForPiTool("mcp__marketing_tool__google_ads_query", {}, null, { server: "Marketing", title: "Google Ads query" });
  assert.equal(withoutSummary.detail, "Using connected tool");
  assert.equal(workToolPresentation({ type: "tool", ...withoutSummary }).text, "Google Ads query");
});
