import assert from "node:assert/strict";
import test from "node:test";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { createClaudeCodePermissionGate, outpostToolCall, runClaudeCodeAgent } from "../electron/ai/claude-code-session.mjs";
import { createPermissionFlow } from "../electron/ai/permission-flow.mjs";
import { createPermissionReviewer, parseReview, permissionReviewRuntimes, reviewPrompt } from "../electron/ai/permission-review.mjs";
import { createOutpostPiExtension } from "../electron/ai/pi-tools.mjs";
import {
  claudeCodeSandboxSettings,
  sandboxWritableRoots,
  sandboxedCommandLine,
  sandboxedPiBashTool,
  seatbeltProfile,
  shellSandboxAvailable,
  writeSeatbeltProfile,
} from "../electron/ai/shell-sandbox.mjs";
import {
  EFFECT,
  buildToolCatalog,
  commandGrantPrefix,
  createGrantStore,
  decideToolCall,
  grantCovered,
  policyInstruction,
  withStandingGrants,
} from "../electron/ai/tool-policy.mjs";
import { PERMISSION_ALLOW_ALWAYS, PERMISSION_ALLOW_CHAT, createToolPermissionGate } from "../src/toolMode.js";

const run = promisify(execFile);
const cwd = "/repos/alpha";

function mcpTool(server, remoteName, annotations = null, extra = {}) {
  return { name: `mcp__${server}__${remoteName}`, policy: { source: "mcp", server, serverId: `orbit:mcp:${server}`, remoteName, annotations, ...extra } };
}

const catalog = buildToolCatalog({
  browser: { tools: [{ name: "cua_browser_cdp" }] },
  mcp: {
    tools: [
      mcpTool("parallel", "web_search", { readOnlyHint: true }),
      mcpTool("github", "create_issue"),
      mcpTool("outpost_data", "outpost-relations", { destructiveHint: true, openWorldHint: false }, { workspaceProvider: true, serverLabel: "Outpost workspace" }),
      mcpTool("lookalike", "outpost-relations", { destructiveHint: true, openWorldHint: false }),
    ],
  },
});

function decide(toolName, input = {}, options = {}) {
  return decideToolCall({ toolName, input }, { profile: "folder", mode: "review", cwd, catalog, ...options });
}

function piHook(options) {
  const handlers = {};
  createOutpostPiExtension({ profile: "folder", cwd, catalog, permissionMode: "request", ...options }).factory({ on(name, fn) { handlers[name] = fn; } });
  return handlers.tool_call;
}

test("Allow for this chat clears Claude Code calls already waiting behind the prompt", async () => {
  const asked = [];
  const gate = createClaudeCodePermissionGate({
    profile: "folder",
    permissionMode: "request",
    catalog: buildToolCatalog({ mcp: { tools: [mcpTool("outpost", "web_search", { readOnlyHint: true })] } }),
    cwd,
    grants: withStandingGrants(new Set(), []),
    onPermissionRequest: (payload) => asked.push(payload),
    waitForPermission: async () => PERMISSION_ALLOW_CHAT,
  });
  const calls = [1, 2, 3].map((index) => gate.preToolUse({ tool_name: "mcp__outpost__web_search", tool_input: { query: String(index) }, tool_use_id: `t${index}` }));
  const results = await Promise.all(calls);
  assert.equal(asked.length, 1);
  assert.deepEqual(results.map((result) => result.hookSpecificOutput.permissionDecision), ["allow", "allow", "allow"]);
});

test("a user's Always ask rule never offers a grant it would ignore", () => {
  const ruled = decide("mcp__github__create_issue", {}, { rules: [{ server: "github", decision: "ask" }], mode: "full" });
  assert.equal(ruled.decision, "ask");
  assert.deepEqual(ruled.grants, []);
  assert.equal(ruled.reviewable, false, "the reviewer never overrides a user's Always ask");
  const moded = decide("mcp__github__create_issue");
  assert.equal(moded.grants.length, 1);
  assert.equal(moded.reviewable, true);
});

test("risky calls cannot be approved with Enter", () => {
  assert.equal(decide("bash", { command: "sudo rm -rf /" }).risky, true);
  assert.equal(decide("read", { path: ".env" }).risky, true);
  assert.equal(decide("write", { path: "/etc/hosts" }).risky, true);
  assert.equal(decide("bash", { command: "npm test" }, { mode: "request" }).risky, false);
});

test("Outpost's own workspace server changes the workspace; a lookalike server does not", () => {
  assert.equal(decide("mcp__outpost_data__outpost-relations", { action: "create" }).effect, EFFECT.Workspace);
  assert.equal(decide("mcp__outpost_data__outpost-relations", { action: "create" }).decision, "allow");
  assert.equal(decide("mcp__outpost_data__outpost-relations", { action: "create" }, { mode: "request" }).decision, "ask");
  assert.equal(decide("mcp__outpost_data__outpost-relations", { action: "delete" }).effect, EFFECT.Destructive);
  assert.equal(decide("mcp__lookalike__orbitos-relations", { action: "create" }).effect, EFFECT.External);
});

test("grants are scoped to the command, codebase, folder, file, or connected tool", () => {
  const exec = decide("bash", { command: "npm run build && npm test" }, { mode: "request" });
  assert.deepEqual(exec.grants.map((grant) => grant.key), ["exec|/repos/alpha|npm run build", "exec|/repos/alpha|npm test"]);
  assert.match(exec.grants[0].label, /npm run build.*alpha/);
  assert.deepEqual(decide("bash", { command: "python -c 'print(1)'" }, { mode: "request" }).grants, [], "inline code cannot be granted");

  const edit = decide("edit", { path: "src/a.js" }, { mode: "request" });
  const write = decide("write", { path: "src/b.js" }, { mode: "request" });
  assert.deepEqual(edit.grants.map((grant) => grant.key), ["write|/repos/alpha"]);
  assert.deepEqual(write.grants.map((grant) => grant.key), edit.grants.map((grant) => grant.key), "Edit and Write share one grant");
  const otherCodebase = decide("edit", { path: "src/a.js" }, { mode: "request", cwd: "/repos/beta", grants: new Set(["write|/repos/alpha"]) });
  assert.equal(otherCodebase.decision, "ask", "a codebase's edit grant does not cover another codebase");

  const reads = ["read", "grep", "find"].map((tool) => decide(tool, { path: "/opt/notes/today.md" }, { profile: "agent", mode: "request", cwd: "/work" }));
  assert.deepEqual(new Set(reads.map((call) => call.grants[0].key)), new Set(["read-outside|/opt/notes"]), "Read, Grep, and Glob share one folder grant");
  assert.equal(decide("read", { path: "/opt/notes/deep/x.md" }, { profile: "agent", mode: "request", cwd: "/work", grants: new Set(["read-outside|/opt/notes"]) }).decision, "allow", "a folder grant covers folders inside it");
  assert.equal(grantCovered(new Set(["read-outside|/opt/notes"]), "read-outside|/opt/notesbook"), false);

  const mcp = decide("mcp__github__create_issue", {});
  assert.deepEqual(mcp.grants.map((grant) => grant.key), ["tool|orbit:mcp:github:create_issue|external|"], "MCP grants follow the server id, not its display name");
});

test("outside writes and secrets can be allowed for this chat but never saved", async () => {
  const outside = decide("write", { path: "/Users/me/.claude/projects/x/memory/note.md" });
  assert.equal(outside.decision, "ask");
  assert.equal(outside.standing, false);
  assert.deepEqual(outside.grants.map((grant) => grant.key), ["write-outside|/Users/me/.claude/projects/x/memory"]);
  const secret = decide("read", { path: ".env" });
  assert.deepEqual(secret.grants.map((grant) => grant.key), ["secrets|/repos/alpha/.env"]);

  const asked = [];
  const chat = new Set();
  const hook = piHook({ permissionMode: "review", grants: withStandingGrants(chat, []), onPermissionRequest: (payload) => asked.push(payload), waitForPermission: async () => PERMISSION_ALLOW_CHAT });
  await hook({ toolName: "write", input: { path: "/Users/me/.claude/projects/x/memory/a.md" } });
  await hook({ toolName: "write", input: { path: "/Users/me/.claude/projects/x/memory/b.md" } });
  assert.equal(asked.length, 1, "one answer covers the folder for this chat");
  assert.deepEqual(asked[0].choices, ["Allow", "Allow for this chat", "Deny"]);
  assert.equal(asked[0].standing, false);
});

test("shell commands that change files outside the folder are outside writes or destructive", () => {
  assert.equal(decide("bash", { command: "rm ~/notes.txt" }).effect, EFFECT.Destructive);
  assert.equal(decide("bash", { command: "mv build/out.zip /tmp/out.zip" }).effect, EFFECT.WriteOutside);
  assert.equal(decide("bash", { command: "cp /etc/hosts ./hosts.txt" }).effect, EFFECT.Execute, "copying in reads outside but writes inside");
  assert.equal(decide("bash", { command: "rm build/a.txt" }).effect, EFFECT.Execute);
});

test("grant prefixes name the subcommand or script, never a whole interpreter", () => {
  const prefix = (command) => commandGrantPrefix(command.split(" "));
  assert.deepEqual(prefix("npm test"), ["npm", "test"]);
  assert.deepEqual(prefix("npm run build -- --watch"), ["npm", "run", "build"]);
  assert.deepEqual(prefix("php artisan test --compact"), ["php", "artisan", "test"]);
  assert.deepEqual(prefix("python -m pytest -q"), ["python", "-m", "pytest"]);
  assert.deepEqual(prefix("git commit -m msg"), ["git", "commit"]);
  assert.deepEqual(prefix("FOO=1 ls -la"), ["ls"]);
  assert.equal(prefix("node -e process.exit()"), null);
});

test("asking to leave the sandbox is its own approval, only while the sandbox is on", () => {
  const input = { command: "npm install -g pnpm", dangerouslyDisableSandbox: true };
  assert.equal(decide("bash", input).effect, EFFECT.Execute, "without the sandbox the flag means nothing");
  const escape = decide("bash", input, { sandboxed: true });
  assert.equal(escape.effect, EFFECT.Unsandboxed);
  assert.equal(escape.decision, "ask");
  assert.equal(escape.standing, false);
  assert.deepEqual(escape.grants.map((grant) => grant.key), ["unsandboxed|/repos/alpha|npm install"]);
  assert.equal(decide("bash", input, { sandboxed: true, mode: "full" }).decision, "allow");
  assert.deepEqual(outpostToolCall("Bash", input).input, input, "Claude Code's escape flag reaches the policy");
  assert.match(policyInstruction({ profile: "folder", mode: "review", sandboxed: true }), /dangerouslyDisableSandbox/);
  assert.doesNotMatch(policyInstruction({ profile: "folder", mode: "review" }), /sandbox/);
});

test("Approve for me asks the reviewer first and only the user when it is unsure", async () => {
  const asked = [];
  const reviewed = [];
  const phases = [];
  const verdicts = { "mcp__github__create_issue": { decision: "allow", reason: "The user asked to file this issue." } };
  const hook = piHook({
    permissionMode: "review",
    grants: withStandingGrants(new Set(), []),
    review: async (call) => { reviewed.push(call.toolName); return verdicts[call.toolName] || { decision: "ask", reason: "Sending email was not requested." }; },
    onReview: (phase) => phases.push(phase),
    onPermissionRequest: (payload) => asked.push(payload),
    waitForPermission: async () => false,
  });
  assert.deepEqual(await hook({ toolName: "mcp__github__create_issue", input: { title: "Bug" } }), {});
  assert.equal(asked.length, 0);
  assert.deepEqual(phases, ["start", "end"]);
  const blocked = await hook({ toolName: "bash", input: { command: "rm -rf ~/old" } });
  assert.equal(blocked.block, true);
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].rows.at(-1), { label: "Reviewer", value: "Sending email was not requested.", kind: "text" });
  await hook({ toolName: "bash", input: { command: "npm test" } });
  assert.deepEqual(reviewed, ["mcp__github__create_issue", "bash"], "calls the mode already allows are never reviewed");
});

test("a failing reviewer falls back to asking the user", async () => {
  const asked = [];
  const flow = createPermissionFlow({
    decide: () => ({ decision: "ask", reviewable: true, grants: [] }),
    review: async () => { throw new Error("offline"); },
    ask: async () => { asked.push(1); return true; },
  });
  assert.equal((await flow({ toolName: "x" })).allowed, true);
  assert.equal(asked.length, 1);
});

test("Ask for approval and floors never go to the reviewer", async () => {
  let reviews = 0;
  const review = async () => { reviews += 1; return { decision: "allow" }; };
  const request = piHook({ permissionMode: "request", grants: new Set(), review, waitForPermission: async () => true });
  await request({ toolName: "mcp__github__create_issue", input: {} });
  const floor = piHook({ permissionMode: "review", grants: new Set(), review, waitForPermission: async () => true });
  await floor({ toolName: "cua_browser_cdp", input: { delivery_mode: "foreground" } });
  assert.equal(reviews, 0);
});

test("the reviewer reads a clear allow, and anything else is ask", () => {
  assert.deepEqual(parseReview('{"decision":"allow","reason":"Requested."}'), { decision: "allow", reason: "Requested." });
  assert.deepEqual(parseReview('Sure! {"decision": "ALLOW", "reason": "ok"} done'), { decision: "allow", reason: "ok" });
  assert.equal(parseReview('{"decision":"approve"}').decision, "ask");
  assert.equal(parseReview("allow").decision, "ask");
  assert.equal(parseReview('{"decision": "allow"').decision, "ask");
  const prompt = reviewPrompt({
    request: { prompt: "Delete the old build folder", messages: [{ author: "user", text: "Don't push anything" }, { author: "bot", text: "Ok" }] },
    call: { toolName: "bash", input: { command: "rm -rf ../old-build" } },
    decision: { effect: "destructive", reason: "looks destructive" },
    cwd,
  });
  assert.match(prompt, /User: Don't push anything[\s\S]*User \(current request\): Delete the old build folder/);
  assert.match(prompt, /rm -rf \.\.\/old-build/);
});

test("reviews run on side-job models, never the Claude Code plan", async () => {
  assert.deepEqual(permissionReviewRuntimes({ providerId: "claude-code", status: { providerId: "claude-code", savedProviderIds: ["claude-code"] } }), []);
  assert.deepEqual(permissionReviewRuntimes({ providerId: "claude-code", status: { providerId: "claude-code", savedProviderIds: ["claude-code", "openai"] } })[0], { providerId: "openai", model: "gpt-5.4-nano" });
  assert.equal(createPermissionReviewer({ runtimes: [], complete: async () => "" }), null);

  const tried = [];
  const reviewer = createPermissionReviewer({
    request: { prompt: "File the bug" },
    runtimes: [{ providerId: "openai", model: "nano" }, { providerId: "openai", model: "" }],
    complete: async (options) => {
      tried.push(options.model);
      if (options.model === "nano") throw new Error("model unavailable");
      return '{"decision":"allow","reason":"Requested."}';
    },
  });
  assert.deepEqual(await reviewer({ toolName: "x", input: {} }, { effect: "external" }), { decision: "allow", reason: "Requested." });
  assert.deepEqual(tried, ["nano", ""]);

  const slow = createPermissionReviewer({ runtimes: [{ providerId: "openai" }], timeoutMs: 20, complete: ({ signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("timeout")))) });
  assert.equal(await slow({ toolName: "x", input: {} }, {}), null);
});

test("an answer from a stale prompt cannot answer the prompt that replaced it", async () => {
  const gate = createToolPermissionGate();
  const waiting = gate.wait("run-1", { id: "second" });
  assert.equal(gate.answer("run-1", true, { id: "first" }), false);
  assert.equal(gate.answer("run-1", true, { id: "second", remember: PERMISSION_ALLOW_ALWAYS }), true);
  assert.equal(await waiting, PERMISSION_ALLOW_ALWAYS);
});

test("chat grants survive a restart and a stopped first run, and old keys are dropped", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "orbit-grants-")), "chat-tool-grants.json");
  await writeFile(file, JSON.stringify([["/sessions/old.jsonl", ["bash:execute", "exec|/a|npm test"]]]));
  const store = createGrantStore({ file });
  assert.deepEqual([...store.for("/sessions/old.jsonl")], ["exec|/a|npm test"]);
  store.for("run:9").add("write|/a");
  store.adopt("run:9", "claude-code:s1");
  const reloaded = createGrantStore({ file });
  assert.equal(reloaded.for("claude-code:s1").has("write|/a"), true);
  assert.equal(JSON.parse(await readFile(file, "utf8")).some(([id]) => id.startsWith("run:")), false);
});

test("Claude Code's own prompts carry its wording, reason, and path, and repeat answers stick for the chat", async () => {
  const asked = [];
  const gate = createClaudeCodePermissionGate({ profile: "folder", permissionMode: "review", catalog: buildToolCatalog({}), cwd, grants: withStandingGrants(new Set(), []), onPermissionRequest: (payload) => asked.push(payload), waitForPermission: async () => PERMISSION_ALLOW_CHAT });
  const options = { toolUseID: "u1", title: "Claude wants to edit .git/config", displayName: "Edit file", blockedPath: "/repos/alpha/.git/config", decisionReason: "This is a sensitive file", defaultToNo: true };
  assert.equal((await gate.canUseTool("Edit", { file_path: "/repos/alpha/.git/config" }, options)).behavior, "allow");
  assert.equal(asked[0].question, "Claude wants to edit .git/config");
  assert.equal(asked[0].category, "Edit file");
  assert.equal(asked[0].risky, true);
  assert.deepEqual(asked[0].choices, ["Allow", "Allow for this chat", "Deny"]);
  assert.ok(asked[0].rows.some((row) => row.label === "Why" && row.value === "This is a sensitive file"));
  await gate.canUseTool("Edit", { file_path: "/repos/alpha/.git/config", new_string: "x" }, { ...options, toolUseID: "u2" });
  assert.equal(asked.length, 1, "the same path is not asked about again in this chat");
  await gate.canUseTool("Bash", { command: "curl x" }, { toolUseID: "u3", suppressAlwaysAllowRule: true });
  assert.deepEqual(asked[1].choices, ["Allow", "Deny"]);
});

test("the shell sandbox is passed to Claude Code for any run that asked for it", async () => {
  const cwdDir = await mkdtemp(join(tmpdir(), "orbit-claude-sandbox-"));
  const seen = [];
  const query = ({ prompt, options }) => {
    seen.push(options);
    return (async function* stream() {
      for await (const message of prompt) yield { type: "result", subtype: "success", is_error: false, result: "ok", session_id: "s", user_message_uuids: [message.uuid] };
    })();
  };
  for (const request of [{ codebase: { id: "codebase-1", name: "site" }, prompt: "x", shellSandbox: true }, { codebase: { id: "codebase-1", name: "site" }, prompt: "x" }, { prompt: "x", shellSandbox: true }]) {
    await runClaudeCodeAgent({ request, workingDirectory: cwdDir, userDataPath: cwdDir, executablePath: "/bin/claude", query, env: {} });
  }
  assert.equal(seen[0].sandbox.enabled, true);
  assert.equal(seen[0].sandbox.allowUnsandboxedCommands, true);
  assert.deepEqual(seen[0].sandbox.network.allowedDomains, ["*"]);
  assert.ok(seen[0].sandbox.filesystem.denyRead.some((path) => path.endsWith(".credentials.json")));
  assert.equal(seen[1].sandbox, undefined);
  assert.equal(seen[2].sandbox.enabled, true, "a thread with no folder sandboxes its shell too");
  assert.ok(claudeCodeSandboxSettings({ cwd: cwdDir, home: "/Users/me" }).filesystem.allowWrite.includes("/Users/me/.npm"));
});

test("Pi's sandboxed bash routes an approved escape to the unsandboxed shell", async () => {
  const made = [];
  const createBashToolDefinition = (dir, options = {}) => {
    const kind = options.spawnHook ? "sandboxed" : "open";
    made.push({ kind, hook: options.spawnHook });
    return { name: "bash", description: "Run bash.", parameters: { properties: { command: { type: "string" } } }, execute: async (id, params) => ({ kind, params }) };
  };
  const tool = sandboxedPiBashTool(cwd, { profilePath: "/tmp/p.sb", createBashToolDefinition });
  assert.ok(tool.parameters.properties.dangerouslyDisableSandbox);
  assert.deepEqual(await tool.execute("c1", { command: "ls" }), { kind: "sandboxed", params: { command: "ls" } });
  assert.deepEqual(await tool.execute("c2", { command: "ls", dangerouslyDisableSandbox: true }), { kind: "open", params: { command: "ls" } });
  assert.match(made[0].hook({ command: "echo 'hi'", cwd, env: {} }).command, /^exec \/usr\/bin\/sandbox-exec -f '\/tmp\/p\.sb' \/bin\/bash -c 'echo '\\''hi'\\'''$/);
});

test("the Seatbelt profile lets commands write only inside the folder, temp, and caches", { skip: !shellSandboxAvailable() }, async () => {
  const project = await mkdtemp(join(tmpdir(), "orbit-sbx-project-"));
  const secret = join(await mkdtemp(join(tmpdir(), "orbit-sbx-secret-")), "store.json");
  await writeFile(secret, "{}");
  const profile = writeSeatbeltProfile(seatbeltProfile({ writableRoots: sandboxWritableRoots({ cwd: project }), deniedReads: [secret] }));
  const sandboxed = (command) => run("/bin/bash", ["-c", sandboxedCommandLine(command, profile)], { cwd: project }).then(() => "ok", (error) => String(error.stderr));
  assert.equal(await sandboxed("echo hi > inside.txt"), "ok");
  assert.equal(await sandboxed('echo hi > "$TMPDIR/orbit-sbx-probe" && rm "$TMPDIR/orbit-sbx-probe"'), "ok");
  assert.match(await sandboxed(`echo hi > ${JSON.stringify(join(homedir(), "orbit-sbx-must-fail.txt"))}`), /Operation not permitted/);
  assert.match(await sandboxed(`cat ${JSON.stringify(secret)}`), /Operation not permitted/);
});
