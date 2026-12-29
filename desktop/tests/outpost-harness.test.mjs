import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { PARALLEL_SEARCH_ID } from "../electron/plugins/parallel-search.mjs";
import { FEATURED_PROVIDER_IDS } from "../electron/ai/provider-registry.mjs";
import { usesBuiltInSearch, usesOpenRouterSearch } from "../electron/ai/search-provider.mjs";
import {
  buildRunInstructions,
  INLINE_CANVAS_INSTRUCTIONS,
  REPLY_BUTTON_INSTRUCTIONS,
  QA_PAGE_INSTRUCTIONS,
  permissionPolicyInstruction,
  agentPreamble,
  computerUseInstruction,
} from "../electron/ai/outpost-harness.mjs";

const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
const plugin = await readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8");
const session = await readFile(new URL("../electron/ai/pi-session.mjs", import.meta.url), "utf8");
const harness = await readFile(new URL("../electron/ai/outpost-harness.mjs", import.meta.url), "utf8");


const workRequest = {
  botName: "Outpost",
  botRole: "Works the list",
  teamworkEnabled: false,
  workspaceInstructions: "Remember the house style.",
  pluginInstructions: "Always-apply: unslop.",
  skillAudits: [{ id: "outpost-coding", name: "outpost-coding", status: "loaded" }],
  prompt: "Ship the report.",
};

test("the prompt uses the current agent name even for a saved request", () => {
  for (const botName of [undefined, "Orbit", " Orbit ", "Outpost"]) {
    const [identity] = agentPreamble({ botName });
    assert.match(identity, /^You are Outpost,/);
    assert.doesNotMatch(identity, /orbit/i);
  }
  assert.match(agentPreamble({ botName: "Assistant" })[0], /^You are Assistant,/);
});

test("the raw Fireworks/OpenRouter catchall is gone", () => {
  assert.doesNotMatch(harness, /ORBIT_RAW_HARNESS/);
  assert.doesNotMatch(harness, /RAW_HARNESS_PROVIDERS/);
});

test("every run uses the agent harness and permission policy on every Pi provider", () => {
  for (const providerId of FEATURED_PROVIDER_IDS) {
    const instructions = buildRunInstructions({
      providerId,
      request: { ...workRequest, permissionMode: "safe" },
      modelCatalog: [],
      mcpDefinitions: [{ id: PARALLEL_SEARCH_ID }],
      prompt: workRequest.prompt,
    });
    assert.match(instructions, /You are Outpost, this workspace's Outpost agent/);
    assert.match(instructions, /Work the user's Todos, Projects, code, and requests/);
    assert.match(instructions, /Role: Works the list/);
    assert.match(instructions, /Remember the house style/);
    assert.match(instructions, /Always-apply: unslop/);
    assert.match(instructions, /verified the selected skill instructions/);
    assert.match(instructions, usesBuiltInSearch(providerId) ? /Live web search is built in/ : /Live web search is already attached \(Parallel\)/);
    assert.match(instructions, /Approve for me: use tools without asking/);
    assert.match(instructions, /Ship the report/);
    assert.doesNotMatch(instructions, /Outpost teammate/);
    assert.doesNotMatch(instructions, /apply_patch/);
    assert.doesNotMatch(instructions, /Finish the user's request with the tools in this turn/);
  }
});

test("Ask for approval and Full access change the prompt with or without a folder", () => {
  assert.match(permissionPolicyInstruction({ permissionMode: "request" }), /Ask for approval/);
  for (const providerId of ["openai-codex", "anthropic", "fireworks"]) {
    const work = buildRunInstructions({
      providerId,
      request: { ...workRequest, permissionMode: "request" },
      modelCatalog: [],
      prompt: workRequest.prompt,
    });
    assert.match(work, /Ask for approval: call tools to do the work the user already requested/);
    const full = buildRunInstructions({
      providerId,
      request: { ...workRequest, permissionMode: "full" },
      modelCatalog: [],
      prompt: workRequest.prompt,
    });
    assert.match(full, /Full access: use tools without asking/);
    const code = buildRunInstructions({
      providerId,
      request: { ...workRequest, codebase: { id: "codebase-alpha", name: "alpha" }, permissionMode: "chat" },
      workingDirectory: "/repos/alpha",
      canEditFiles: true,
      mcpDefinitions: [],
    });
    assert.match(code, /Ask for approval: call tools to do the work the user already requested/);
    assert.match(code, /This thread works in the alpha folder at \/repos\/alpha/);
  }
});

test("a folder run adds its folder lines to the same agent harness and workspace tools", () => {
  const instructions = buildRunInstructions({
    providerId: "anthropic",
    request: { ...workRequest, codebase: { id: "codebase-alpha", name: "alpha" }, botName: "Outpost" },
    workingDirectory: "/repos/alpha",
    canEditFiles: true,
    mcpDefinitions: [],
  });
  assert.match(instructions, /This thread works in the alpha folder at \/repos\/alpha/);
  assert.match(instructions, /load_skill with outpost-coding/);
  assert.match(instructions, /this workspace's Outpost agent/, "a folder thread is the same agent");
  assert.match(instructions, /list_routines, create_routine, update_routine, delete_routine, create_skill/, "and has the same workspace tools");
  assert.match(instructions, /Remember the house style/, "and the same workspace instructions");
  assert.doesNotMatch(instructions, /Outpost teammate/);
});

test("the agent harness names the running agent", () => {
  const preamble = agentPreamble({ botName: "Scout", botRole: "Research", teamworkEnabled: false }).join("\n");
  assert.match(preamble, /You are Scout, this workspace's Outpost agent/);
  assert.match(preamble, /Role: Research/);
  assert.match(preamble, /Do not use emoji/);
  assert.doesNotMatch(preamble, /an Outpost teammate/);
});

test("packaged and localhost runtimes compose instructions through the Pi host", () => {
  assert.match(main, /runPiAgent\(/);
  assert.match(plugin, /runPiAgent\(/);
  assert.match(session, /buildRunInstructions\(/);
  assert.match(session, /systemPromptOverride/);
  assert.match(plugin, /bundledSkillsRoot\(DESKTOP_ROOT\)/);
  assert.doesNotMatch(main, /createCodeHarness/);
  assert.doesNotMatch(plugin, /createCodeHarness/);
  assert.doesNotMatch(main, /runCodexBot|runCursorBot|runAntigravityBot|runResponsesBot/);
});

 test("browser instructions prefer page actions and scoped native fallback", () => {
  const instructions = buildRunInstructions({ request: { ...workRequest, browserAvailable: true } });
  assert.match(instructions, /browser_execute/);
  assert.match(instructions, /browser_capture_proof/);
  assert.match(instructions, /press with an explicit target/);
  assert.match(instructions, /Do not use the user's Chrome unless they ask for it/);
  assert.doesNotMatch(instructions, /cua_/, "Cua stays out of runs that did not ask for Chrome");
  assert.doesNotMatch(instructions, /For new web tasks, use cua_browser_open/);
  const chrome = buildRunInstructions({ request: { ...workRequest, browserAvailable: true, userChrome: true } });
  assert.match(chrome, /The user asked for Chrome/);
  assert.match(chrome, /separate Cua browser/);
  const off = buildRunInstructions({ request: { ...workRequest, browserAvailable: false } });
  assert.match(off, /Browser Use is off/, "the agent says so instead of quietly searching");
});

test("Cua-only browser runs use Cua's page command and native controls", () => {
  const instructions = buildRunInstructions({ request: { ...workRequest, browserAvailable: true, browserBackend: "cua" } });
  assert.match(instructions, /Cua Driver in an isolated browser profile/);
  assert.match(instructions, /cua_browser_cdp, one DevTools command at a time/);
  assert.doesNotMatch(instructions, /semantic_v2|cua_browser_(click|type|navigate|pointer)/, "Cua 0.85 removed these");
  assert.match(instructions, /native input for Enter, Tab/);
  assert.doesNotMatch(instructions, /Prefer browser_execute/);
});

test("the run's MCP state reaches the agent and stays out when there is nothing to say", () => {
  const server = { id: "plugin-marketing:mcp:marketing_tool", name: "marketing_tool", pluginId: "plugin-marketing", toolCount: 73, toolPrefix: "mcp__marketing_tool__" };
  const catalog = [{ id: server.id, name: "marketing_tool" }, { id: "cursor:mcp:docs", name: "docs" }];
  const attached = buildRunInstructions({ request: { ...workRequest, mcpCatalog: catalog }, mcpRuntime: { servers: [server], unavailable: [] } });
  assert.match(attached, /MCP servers:\n- marketing_tool: connected, 73 tools \(mcp__marketing_tool__\*\)\./);
  assert.match(attached, /Installed but not attached: docs\./);
  const failed = buildRunInstructions({ request: { ...workRequest, mcpCatalog: catalog }, mcpRuntime: { servers: [], unavailable: [{ id: server.id, name: "marketing_tool", error: "spawn ENOENT" }] } });
  assert.match(failed, /- marketing_tool: unavailable this run \(spawn ENOENT\)\./);
  const quiet = buildRunInstructions({ request: workRequest, mcpRuntime: { servers: [{ id: "workspace:orbitos", name: "orbitos" }], unavailable: [] } });
  assert.doesNotMatch(quiet, /MCP servers:/, "workspace and search servers add no noise");
  assert.doesNotMatch(buildRunInstructions({ request: workRequest }), /MCP servers:/);
  const deferred = buildRunInstructions({ request: { ...workRequest, mcpCatalog: catalog }, mcpRuntime: { servers: [{ ...server, deferred: true }, { id: "orbitos:google", name: "google", toolCount: 16, toolPrefix: "mcp__google__", deferred: true }], unavailable: [] } });
  assert.match(deferred, /- marketing_tool: connected, 73 tools \(mcp__marketing_tool__\*, on-demand\)\./);
  assert.match(deferred, /- google: connected, 16 tools \(mcp__google__\*, on-demand\)\./);
  assert.match(deferred, /search_mcp_tools.*call_mcp_tool/);
  assert.match(session, /mcpDefinitions: request\.mcpDefinitions,\s*mcpRuntime(?:: effectiveMcpRuntime)?,/, "the session passes its live MCP runtime so the prompt reports what actually connected");
});

test("every run is told to show compared numbers as inline canvas blocks, with the props to use", () => {
  for (const request of [{}, { teamworkEnabled: false }, { codebase: { id: "c", name: "repo" }, workingDirectory: "/tmp/repo" }]) {
    const instructions = buildRunInstructions({ providerId: "openai-codex", request });
    assert.ok(instructions.includes(INLINE_CANVAS_INSTRUCTIONS));
  }
  assert.match(INLINE_CANVAS_INSTRUCTIONS, /fenced code block whose language is canvas instead of a markdown table/);
  assert.match(INLINE_CANVAS_INSTRUCTIONS, /useDataset is not available inline/);
  assert.match(INLINE_CANVAS_INSTRUCTIONS, /series \[\{ name, data: \[numbers\] \}\]/);
  assert.match(INLINE_CANVAS_INSTRUCTIONS, /Use present_canvas instead when the visual is the deliverable/);
});

test("every run is told to put exact-phrase replies in a reply block", () => {
  for (const request of [{}, { codebase: { id: "c", name: "repo" }, workingDirectory: "/tmp/repo" }]) {
    assert.ok(buildRunInstructions({ providerId: "claude-code", request }).includes(REPLY_BUTTON_INSTRUCTIONS));
  }
  assert.match(REPLY_BUTTON_INSTRUCTIONS, /fenced code block whose language is reply/);
  assert.match(REPLY_BUTTON_INSTRUCTIONS, /Do not use it for commands, code, or prompts the user may want to copy elsewhere/);
});

test("folder runs open QA pages in the browser pane; Work runs get no QA instructions", () => {
  const folder = buildRunInstructions({ providerId: "claude-code", request: { codebase: { id: "c", name: "repo" }, workingDirectory: "/tmp/repo" } });
  const work = buildRunInstructions({ providerId: "claude-code", request: {} });
  assert.ok(folder.includes(QA_PAGE_INSTRUCTIONS));
  assert.ok(!work.includes(QA_PAGE_INSTRUCTIONS));
  assert.match(QA_PAGE_INSTRUCTIONS, /browser_open/);
  assert.match(QA_PAGE_INSTRUCTIONS, /side by side on one page/);
  assert.match(QA_PAGE_INSTRUCTIONS, /bare URL must show all of them/);
  assert.doesNotMatch(folder, /language is qa/);
});

test("computer use is described only when it is on, and on its own without Browser Use", () => {
  const off = buildRunInstructions({ request: { ...workRequest, browserAvailable: true, browserUse: true } });
  assert.doesNotMatch(off, /computer_/);
  const desktopOnly = buildRunInstructions({ request: { ...workRequest, browserAvailable: true, browserUse: false, computerUse: "on" } });
  assert.match(desktopOnly, /Browser Use is off/, "a desktop-only runtime does not claim browser tools");
  assert.match(desktopOnly, /computer_apps/);
  assert.match(desktopOnly, /computer_live/);
  assert.match(desktopOnly, /Outpost's own windows are off limits/);
  assert.match(computerUseInstruction({ computerUse: "Outpost needs Accessibility and Screen Recording in System Settings." }), /Settings > Computer use/);
  assert.equal(computerUseInstruction({ computerUse: "off" }), "");
});
