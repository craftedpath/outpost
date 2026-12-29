import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createClaudeCodePermissionGate } from "../electron/ai/claude-code-session.mjs";
import { createOutpostPiExtension } from "../electron/ai/pi-tools.mjs";
import { buildToolCatalog, createGrantStore, withStandingGrants } from "../electron/ai/tool-policy.mjs";
import { livePermissionView } from "../src/choicePrompt.js";
import { addToolGrant, normalizeToolGrants, permissionPromptView, removeToolGrant, toolGrantKeys } from "../src/toolPermissionView.js";
import {
  PERMISSION_ALLOW_ALWAYS,
  PERMISSION_ALLOW_CHAT,
  createToolPermissionGate,
  permissionAllowedFromChoice,
  permissionRememberFromChoice,
} from "../src/toolMode.js";

const cwd = "/repos/alpha";
const catalog = buildToolCatalog({
  browser: { tools: [{ name: "browser_open" }] },
  mcp: { tools: [{ name: "mcp__github__create_issue", policy: { source: "mcp", server: "GitHub", serverId: "orbit:mcp:github", remoteName: "create_issue" } }] },
});

function piHook({ answer, grants, onPermissionRequest = () => {} }) {
  const handlers = {};
  createOutpostPiExtension({
    profile: "folder",
    cwd,
    catalog,
    permissionMode: "request",
    grants,
    onPermissionRequest,
    waitForPermission: async () => answer,
  }).factory({ on(name, fn) { handlers[name] = fn; } });
  return handlers.tool_call;
}

test("the gate carries Always allow separately from Allow for this chat", async () => {
  const gate = createToolPermissionGate();
  const always = gate.wait("run-1");
  gate.answer("run-1", true, { remember: PERMISSION_ALLOW_ALWAYS });
  assert.equal(await always, PERMISSION_ALLOW_ALWAYS);
  const chat = gate.wait("run-2");
  gate.answer("run-2", true, { remember: true });
  assert.equal(await chat, PERMISSION_ALLOW_CHAT);
  const once = gate.wait("run-3");
  gate.answer("run-3", true, { remember: false });
  assert.equal(await once, true);
  const denied = gate.wait("run-4");
  gate.answer("run-4", false, { remember: PERMISSION_ALLOW_ALWAYS });
  assert.equal(await denied, false);
});

test("choice labels map to the gate's allow and remember values", () => {
  const read = (answer, status = "answered") => [permissionAllowedFromChoice({ status, answer }), permissionRememberFromChoice({ status, answer })];
  assert.deepEqual(read("Allow"), [true, false]);
  assert.deepEqual(read("Allow for this chat"), [true, true]);
  assert.deepEqual(read("Always allow"), [true, PERMISSION_ALLOW_ALWAYS]);
  assert.deepEqual(read("Deny"), [false, false]);
  assert.deepEqual(read("Always allow", "dismissed"), [false, false]);
});

test("Pi sends the card data and grant, and Always allow stops repeat prompts", async () => {
  const asked = [];
  const grants = createGrantStore().for("run:1");
  const hook = piHook({ answer: PERMISSION_ALLOW_ALWAYS, grants, onPermissionRequest: (payload) => asked.push(payload) });
  assert.deepEqual(await hook({ toolName: "browser_open", input: { url: "https://www.meshy.ai/api-playground/image-to-3d" } }), {});
  assert.deepEqual(await hook({ toolName: "browser_open", input: { url: "https://example.com" } }), {});
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].choices, ["Allow", "Allow for this chat", "Always allow", "Deny"]);
  assert.equal(asked[0].category, "Browser use");
  assert.deepEqual(asked[0].rows[0], { label: "Origin", value: "https://www.meshy.ai", kind: "url" });
  assert.deepEqual(asked[0].grants.map((grant) => grant.key), ["tool|browser_open|browser|"]);
  assert.match(asked[0].grants[0].label, /browser_open/);
  assert.equal(asked[0].standing, true);
  assert.equal(asked[0].risky, false);
  assert.match(asked[0].permissionId, /^[0-9a-f-]{36}$/);
});

test("saved Always allow grants apply in a new chat on Pi and Claude Code", async () => {
  const saved = ["exec|/repos/alpha|npm test", "bash:execute"];
  const asked = [];
  const hook = piHook({ answer: false, grants: withStandingGrants(new Set(), saved), onPermissionRequest: (payload) => asked.push(payload) });
  assert.deepEqual(await hook({ toolName: "bash", input: { command: "npm test" } }), {});
  assert.equal(asked.length, 0);
  const blocked = await hook({ toolName: "bash", input: { command: "sudo rm -rf /" } });
  assert.equal(blocked.block, true, "a saved grant for commands does not cover destructive ones");
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].choices, ["Allow", "Deny"]);
  assert.deepEqual(asked[0].grants, []);
  assert.equal(asked[0].risky, true, "Enter cannot approve a destructive call");
  assert.equal((await hook({ toolName: "bash", input: { command: "npm run deploy" } })).block, true, "a saved grant for npm test does not cover other npm scripts");

  const questions = [];
  const claude = createClaudeCodePermissionGate({
    profile: "folder",
    permissionMode: "request",
    catalog: buildToolCatalog({}),
    cwd,
    grants: withStandingGrants(new Set(), saved),
    onPermissionRequest: (payload) => questions.push(payload),
    waitForPermission: async () => false,
  });
  assert.equal((await claude.decide("Bash", { command: "npm test" })).allowed, true);
  assert.equal(questions.length, 0);
});

test("Claude Code adds an Always allow answer to the chat's grants", async () => {
  const chat = new Set();
  const questions = [];
  const claude = createClaudeCodePermissionGate({
    profile: "folder",
    permissionMode: "request",
    catalog: buildToolCatalog({}),
    cwd,
    grants: withStandingGrants(chat, []),
    onPermissionRequest: (payload) => questions.push(payload),
    waitForPermission: async () => PERMISSION_ALLOW_ALWAYS,
  });
  assert.equal((await claude.decide("Bash", { command: "npm test" })).allowed, true);
  assert.equal((await claude.decide("Bash", { command: "npm test -- --watch=false" })).allowed, true);
  assert.equal(questions.length, 1);
  assert.equal(questions[0].category, "Shell command");
  assert.deepEqual(questions[0].rows[0], { label: "Command", value: "npm test", kind: "code" });
  assert.equal(chat.has("exec|/repos/alpha|npm test"), true);
  assert.equal((await claude.decide("Bash", { command: "npm run lint" })).allowed, true);
  assert.equal(questions.length, 2, "Always allow for npm test does not cover npm run lint");
});

test("standing grants keep chat answers separate from saved keys", () => {
  const chat = new Set(["exec|/a|npm test"]);
  const grants = withStandingGrants(chat, ["tool|b|network|", "bash:execute"]);
  assert.equal(grants.has("exec|/a|npm test"), true);
  assert.equal(grants.has("tool|b|network|"), true);
  assert.equal(grants.has("bash:execute"), false, "keys saved before scoping are ignored");
  grants.add("write|/a");
  assert.deepEqual([...chat], ["exec|/a|npm test", "write|/a"]);
});

test("saved grants normalize, dedupe, and remove by key", () => {
  let grants = normalizeToolGrants([{ key: "exec|/a|npm test", label: "Run npm test in a" }, { key: "exec|/a|npm test" }, { key: "bash:execute", label: "old" }, { key: "" }, null]);
  assert.deepEqual(grants, [{ key: "exec|/a|npm test", label: "Run npm test in a" }], "old unscoped keys are dropped");
  grants = addToolGrant(grants, { key: "tool|browser_open|browser|", label: "browser_open" });
  assert.deepEqual(toolGrantKeys(grants), ["exec|/a|npm test", "tool|browser_open|browser|"]);
  assert.deepEqual(toolGrantKeys(removeToolGrant(grants, "exec|/a|npm test")), ["tool|browser_open|browser|"]);
});

test("prompt rows name the site, command, path, or connected tool", () => {
  assert.deepEqual(permissionPromptView({ toolName: "write", input: { path: "/tmp/a.txt" }, effect: "write-outside" }).rows, [{ label: "Path", value: "/tmp/a.txt", kind: "code" }]);
  const mcp = permissionPromptView({ toolName: "mcp__github__create_issue", input: { title: "x" }, effect: "external", server: "GitHub" });
  assert.equal(mcp.category, "Connected tool");
  assert.deepEqual(mcp.rows.map((row) => row.label), ["Server", "Tool"]);
});

test("stored permission view drops malformed rows", () => {
  const view = livePermissionView({ category: "", rows: [{ label: "Origin", value: "https://a.com", kind: "url" }, { label: "", value: "x" }, { label: "Odd", value: "y", kind: "html" }] });
  assert.equal(view.category, "Tool permission");
  assert.deepEqual(view.rows, [{ label: "Origin", value: "https://a.com", kind: "url" }, { label: "Odd", value: "y", kind: "text" }]);
});

test("a live permission replaces the composer instead of docking a DecisionWindow", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /pendingChoice\?\.livePermission \? \(\s*<PermissionPrompt/);
  assert.match(app, /pendingChoice && !pendingChoice\.livePermission \? \(\s*<DecisionWindow/);
  assert.match(app, /toolGrants: toolGrantKeys\(preferences\.toolGrants\)/);
});

test("the permission card is the ask_user question card", async () => {
  const card = await readFile(new URL("../src/PermissionPrompt.jsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(card, /className="composer-choice permission-ask"/);
  assert.match(card, /className=\{`decision-window\$\{picked \? " is-answering" : ""\}`\}/);
  assert.match(card, /scheduleMotionExit\(\(\) => onAnswer\(label\), "--decision-pick-dur"\)/, "a pick shows its check before the card answers");
  assert.match(card, /decision-window__badge[^]*choiceLetter\(index\)/, "answers are lettered rows");
  assert.match(card, /label: "Allow for this chat", scope: grantSummary/, "the saved grant shows under its row");
  assert.doesNotMatch(card, /PopupMenu/, "Allow for this chat is a row, not hidden in a menu");
  assert.doesNotMatch(styles, /\.permission-prompt\b/, "the old pill-button card's styles are gone");
});
