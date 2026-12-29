import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createMcpToolRuntime } from "../electron/plugins/mcp-runtime.mjs";
import { createPluginAuthor } from "../electron/plugins/skill-authoring.mjs";
import { createTeammateWorkspaceBridge } from "../electron/workspace/teammate-bridge.mjs";
import {
  createTeammateRecord,
  createTeammateToolRuntime,
  isSharedWorkspaceProcedureRequest,
  OUTPOST_TEAMMATE_TOOLS,
  pickTeammateSettings,
  resolveTeammateModel,
  workspaceToolInstructions,
} from "../electron/workspace/teammate-tools.mjs";
import { combineToolRuntimes, createWorkspaceToolSession, mergeCodexOptions, workspaceCodexMcpOptions, workspaceSessionFromRequest } from "../electron/workspace/workspace-runtime.mjs";
import { applyRoutineUpdate, createRoutineFromToolArgs, moveRoutineBetweenOwners, nextOccurrence } from "../src/routineSchedule.js";
import { PRIMARY_AGENT_ROLE } from "../src/primaryAgent.js";

const maven = {
  id: "maven",
  name: "Maven",
  title: "General",
  role: "Coordinates day-to-day work.",
  color: "#f2a337",
  shape: "round",
  notifications: true,
};

const modelCatalog = [
  {
    id: "openai-codex",
    models: [
      { value: "gpt-5.6-sol", label: "GPT-5.6 Sol" },
      { value: "gpt-5.6-terra", label: "GPT-5.6 Terra" },
      { value: "gpt-5.6-luna", label: "GPT-5.6 Luna" },
    ],
  },
];

const SAMPLE_CANVAS_SOURCE = `
  import { H1, Stack, Stat } from "orbit/canvas";
  export default function Canvas() {
    return <Stack><H1>Usage</H1><Stat label="Calls" value="42" /></Stack>;
  }
`;

function createCanvasManagerMock() {
  const sources = new Map();
  const revisions = new Map();
  return {
    async save({ id, title, source }) {
      const revision = (revisions.get(id) || 0) + 1;
      revisions.set(id, revision);
      sources.set(id, source);
      return { id, title, fileName: `${id}.canvas.tsx`, revision, updatedAt: "2026-08-20T12:00:00.000Z" };
    },
    async source(id) { return sources.get(id) || ""; },
  };
}

function createWorkspaceSkillAuthorMock({ home } = {}) {
  const pluginAuthor = createPluginAuthor({ home });
  let nextId = 1;

  return {
    ownsSkill(entry = {}) {
      return entry.serverBacked === true && entry.archivable === true && entry.providerId === "orbitos" && Boolean(entry.workspaceSkillId);
    },
    async saveSkill(args = {}, { replace = false } = {}) {
      const name = String(args.name || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      const id = replace ? `skill-${Math.max(1, nextId - 1)}` : `skill-${nextId++}`;
      const revision = replace ? 2 : 1;
      const catalog = {
        id: `orbitos:workspace-skills:${id}`,
        skillId: id,
        workspaceSkillId: id,
        providerId: "orbitos",
        name,
        description: args.description,
        serverBacked: true,
        archivable: true,
        file: { id: `file-${id}`, path: "SKILL.md", revision },
        keys: [`orbitos:workspace-skills:${id}`, id, name],
      };
      return {
        kind: "skill",
        name,
        description: args.description,
        replaced: replace,
        catalog,
        skills: [catalog],
      };
    },
    async savePlugin(args, options) {
      return pluginAuthor.savePlugin(args, options);
    },
  };
}

test("workspace tools can create and update teammates", async () => {
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [maven, { id: "group-1", kind: "group", participantIds: ["maven"], name: "Maven, Researcher" }],
    modelCatalog,
    onMutation: (mutation) => mutations.push(mutation),
  });

  const listed = JSON.parse((await runtime.executeTool("list_teammates")).text);
  assert.deepEqual(listed.teammates.map((bot) => bot.id), ["maven"]);
  assert.match(listed.note, /full connected catalog/);
  assert.ok(listed.models.some((model) => model.id === "gpt-5.6-sol" && model.provider === "openai-codex"));
  assert.ok(Object.keys(listed)[0] === "note");
  assert.ok(Object.keys(listed)[1] === "models");

  const created = await runtime.executeTool("create_teammate", {
    name: "Researcher",
    role: "Finds and verifies useful information.",
    color: "#55C7B7",
    shape: "drop",
  });
  const createdTeammate = JSON.parse(created.text).created;
  assert.equal(createdTeammate.name, "Researcher");
  assert.equal(createdTeammate.color, "#55c7b7");
  assert.equal(createdTeammate.shape, "drop");
  assert.equal(created.activity.label, "Created teammate");
  assert.equal(mutations[0].type, "created");
  assert.equal(mutations[0].teammate.role, "Finds and verifies useful information.");
  assert.equal(mutations[0].teammate.status, "idle");

  const updated = await runtime.executeTool("update_teammate", {
    teammate_name: "Maven",
    name: "Guide",
    color: "#2787e5",
    shape: "cloud",
  });
  assert.equal(JSON.parse(updated.text).updated.name, "Guide");
  assert.deepEqual(mutations[1], {
    type: "updated",
    teammateId: "maven",
    changes: { name: "Guide", color: "#2787e5", shape: "cloud" },
  });

  const modeled = await runtime.executeTool("update_teammate", {
    teammate_id: "maven",
    model: "gpt-5.6-sol",
  });
  assert.equal(JSON.parse(modeled.text).updated.model, "gpt-5.6-sol");
  assert.equal(JSON.parse(modeled.text).updated.providerId, "openai-codex");
});

test("workspace tools reject duplicate names and invalid appearance values", async () => {
  const runtime = createTeammateToolRuntime({ teammates: [maven], modelCatalog });
  await assert.rejects(() => runtime.executeTool("create_teammate", { name: "maven", role: "Copy" }), /already exists/);
  await assert.rejects(() => runtime.executeTool("update_teammate", { teammate_id: "maven", color: "blue" }), /hex color/);
  await assert.rejects(() => runtime.executeTool("update_teammate", { teammate_id: "maven", shape: "star" }), /shape/);
  await assert.rejects(() => runtime.executeTool("update_teammate", { teammate_name: "Missing", name: "Other" }), /No teammate named/);
  await assert.rejects(() => runtime.executeTool("update_teammate", { teammate_id: "maven", model: "not-a-model" }), /connected model/);
});

test("workspace tools queue a teammate handoff with automatic completion delivery", async () => {
  const mutations = [];
  const researcher = { id: "researcher", name: "Researcher", role: "Finds sources", color: "#55c7b7", shape: "drop" };
  const runtime = createTeammateToolRuntime({
    teammates: [maven, researcher],
    requestedByBotId: "maven",
    onMutation: (mutation) => mutations.push(mutation),
  });
  const result = await runtime.executeTool("handoff_to_teammate", {
    teammate_name: "Researcher",
    brief: "Find the strongest supporting sources and return a concise evidence summary.",
  });
  const payload = JSON.parse(result.text);
  assert.equal(payload.status, "queued");
  assert.equal(payload.to.teammate_id, "researcher");
  assert.match(payload.completion, /automatically return/);
  assert.equal(result.activity.label, "Delegated work");
  assert.deepEqual(mutations[0], {
    type: "handoff_requested",
    handoffId: payload.handoff_id,
    sourceBotId: "maven",
    sourceBotName: "Maven",
    targetBotId: "researcher",
    targetBotName: "Researcher",
    brief: "Find the strongest supporting sources and return a concise evidence summary.",
  });
  await assert.rejects(
    () => runtime.executeTool("handoff_to_teammate", { teammate_id: "maven", brief: "Do this myself" }),
    /different teammate/,
  );
});

test("team handoff tools are not available", async () => {
  const runtime = createTeammateToolRuntime({ teammates: [maven], requestedByBotId: "maven" });
  await assert.rejects(() => runtime.executeTool("handoff_to_team", { brief: "Coordinate", members: [] }), /unavailable/);
  await assert.rejects(() => runtime.executeTool("complete_team_handoff", { status: "completed", summary: "Done." }), /unavailable/);
});

test("createTeammateRecord and setting patches stay conservative", () => {
  const bot = createTeammateRecord({ name: "Inbox", role: "Reads mail", existingCount: 2 });
  assert.equal(bot.color, "#c9b8e8");
  assert.equal(bot.shape, "square");
  assert.equal(bot.workspace, "~/Outpost/inbox");
  assert.deepEqual(pickTeammateSettings({ name: "  Guide  ", color: "nope", shape: "cloud", extra: true }), {
    name: "Guide",
    shape: "cloud",
  });
  assert.deepEqual(resolveTeammateModel({ model: "gpt-5.6-terra" }, modelCatalog), { providerId: "openai-codex", model: "gpt-5.6-terra" });
  const created = createTeammateRecord({ name: "Scout", role: "Research", model: "gpt-5.6-luna", providerId: "codex" });
  assert.equal(created.model, "gpt-5.6-luna");
  assert.equal(created.providerId, "openai-codex");
  assert.equal(created.skillsEnabled, true);
  assert.equal(created.allowedSkillIds, null);
  assert.equal(created.mcpEnabled, true);
  assert.equal(created.allowedMcpIds, null);
  assert.deepEqual(pickTeammateSettings({ skillsEnabled: false, allowedSkillIds: ["seo", ""] }), {
    skillsEnabled: false,
    allowedSkillIds: ["seo"],
  });
  assert.deepEqual(pickTeammateSettings({ mcpEnabled: false, allowedMcpIds: ["docs", ""] }), {
    mcpEnabled: false,
    allowedMcpIds: ["docs"],
  });
});

test("workspace tools can change teammate skill access", async () => {
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [maven],
    onMutation: (mutation) => mutations.push(mutation),
  });
  const updated = await runtime.executeTool("update_teammate", {
    teammate_id: "maven",
    skills_enabled: false,
    allowed_skills: ["summarize"],
  });
  const teammate = JSON.parse(updated.text).updated;
  assert.equal(teammate.skillsEnabled, false);
  assert.deepEqual(teammate.allowedSkillIds, ["summarize"]);
  assert.deepEqual(mutations[0].changes, { skillsEnabled: false, allowedSkillIds: ["summarize"] });
});

test("list_teammates includes the connected model catalog", async () => {
  const runtime = createTeammateToolRuntime({
    teammates: [maven],
    modelCatalog: [{
      id: "fireworks",
      models: [{ value: "accounts/fireworks/models/kimi-k2p6", label: "Kimi K2.6" }],
    }],
  });
  const listed = JSON.parse((await runtime.executeTool("list_teammates")).text);
  assert.deepEqual(listed.models, [{
    provider: "fireworks",
    id: "accounts/fireworks/models/kimi-k2p6",
    name: "Kimi K2.6",
  }]);
  assert.match(listed.note, /current assignments only/);
});

test("list_teammates reports Outpost account servers as signed in, not as connectors needing OAuth", async () => {
  const runtime = createTeammateToolRuntime({
    teammates: [maven],
    accountMcpServers: [{ id: "orbitos:workspace", name: "Outpost workspace", sourceLabel: "Outpost account", accountManaged: true, authorized: true }],
  });
  const listed = JSON.parse((await runtime.executeTool("list_teammates")).text);
  assert.deepEqual(listed.mcp_servers, [{
    id: "orbitos:workspace",
    name: "Outpost workspace",
    source: "Outpost account",
    signed_in_with: "Outpost account",
    authorized: true,
  }]);
});

test("workspace tool instructions include the live model catalog", () => {
  const prompt = workspaceToolInstructions([{
    id: "fireworks",
    models: [{ value: "accounts/fireworks/models/kimi-k2p6", label: "Kimi K2.6" }],
  }]);
  assert.match(prompt, /Available models you can assign/);
  assert.match(prompt, /accounts\/fireworks\/models\/kimi-k2p6 \[fireworks\] Kimi K2\.6/);
  assert.match(prompt, /Do not say you only see assigned models/);
  assert.match(prompt, /Sample reports and self-contained canvases do not need Browser Use/);
  assert.match(prompt, /Follow the canvas skill/);
  assert.match(prompt, /name the question the canvas answers, pick its shape/);
  assert.match(prompt, /Pass numbers as datasets and read them with useDataset/);
  assert.match(prompt, /Do not request a web search connector when live web search is already built in/);
  assert.doesNotMatch(prompt, /do not request Parallel on Codex/);
  assert.match(prompt, /reusable product or tool operating knowledge in the connected Outpost workspace/);
  assert.match(prompt, /edit_skill mode=propose in the same thread/);
  assert.match(prompt, /call edit_skill with mode=apply and small edits/);
  assert.match(prompt, /request authorizes this save/);
  assert.doesNotMatch(prompt, /Prefer markdown for prose/);
  assert.doesNotMatch(prompt, /Use sections\[\]/);
  assert.doesNotMatch(prompt, /gpt-5\.6-sol/);
});

test("shared procedure intent is distinct from explicit local skill authoring", () => {
  assert.equal(isSharedWorkspaceProcedureRequest("Update our shared procedure."), true);
  assert.equal(isSharedWorkspaceProcedureRequest("From now on, assign every action to an owner."), true);
  assert.equal(isSharedWorkspaceProcedureRequest("Create a local skill. From now on, use it for Acme work."), false);
});

test("workspace tools can configure another teammate's skills and MCP", async () => {
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [maven, { id: "researcher", name: "Researcher", role: "Finds sources", color: "#55c7b7", shape: "drop" }],
    requestedByBotId: "maven",
    skillCatalog: [{ id: "plugin-a:summarize", name: "summarize", sourceLabel: "Outpost", keys: ["summarize", "plugin-a:summarize"] }],
    mcpCatalog: [{ id: "cursor:mcp:docs", name: "docs", sourceLabel: "Cursor", keys: ["docs", "cursor:mcp:docs"] }],
    onMutation: (mutation) => mutations.push(mutation),
  });

  const listed = JSON.parse((await runtime.executeTool("list_teammates")).text);
  assert.deepEqual(listed.skills, [{ id: "plugin-a:summarize", name: "summarize", source: "Outpost" }]);
  assert.deepEqual(listed.mcp_servers, [{ id: "cursor:mcp:docs", name: "docs", source: "Cursor" }]);

  const updated = await runtime.executeTool("update_teammate", {
    teammate_name: "Researcher",
    skills_enabled: true,
    allowed_skills: ["summarize"],
    mcp_enabled: true,
    allowed_mcps: ["docs"],
  });
  const teammate = JSON.parse(updated.text).updated;
  assert.equal(teammate.id, "researcher");
  assert.deepEqual(teammate.allowedSkillIds, ["plugin-a:summarize"]);
  assert.deepEqual(teammate.allowedMcpIds, ["cursor:mcp:docs"]);
  assert.deepEqual(mutations[0], {
    type: "updated",
    teammateId: "researcher",
    changes: {
      skillsEnabled: true,
      allowedSkillIds: ["plugin-a:summarize"],
      mcpEnabled: true,
      allowedMcpIds: ["cursor:mcp:docs"],
    },
  });
});

test("workspace tools can change teammate MCP access", async () => {
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [maven],
    onMutation: (mutation) => mutations.push(mutation),
  });
  const created = JSON.parse((await runtime.executeTool("create_teammate", {
    name: "Scout",
    role: "Research",
    mcp_enabled: true,
    allowed_mcps: ["cursor:mcp:docs"],
  })).text).created;
  assert.equal(created.mcpEnabled, true);
  assert.deepEqual(created.allowedMcpIds, ["cursor:mcp:docs"]);
  const updated = await runtime.executeTool("update_teammate", {
    teammate_id: "maven",
    mcp_enabled: false,
    allowed_mcps: ["cursor:mcp:docs"],
  });
  const teammate = JSON.parse(updated.text).updated;
  assert.equal(teammate.mcpEnabled, false);
  assert.deepEqual(teammate.allowedMcpIds, ["cursor:mcp:docs"]);
  assert.deepEqual(mutations[1].changes, { mcpEnabled: false, allowedMcpIds: ["cursor:mcp:docs"] });
});

test("combined runtimes prefer the matching tool and merge Codex MCP servers", async () => {
  const workspace = createTeammateToolRuntime({ teammates: [maven] });
  const other = {
    tools: [{ type: "function", name: "echo", description: "Echo", parameters: { type: "object", properties: {} } }],
    executeTool: async (_name, args) => ({ text: args.text }),
  };
  const combined = combineToolRuntimes(workspace, other);
  assert.ok(combined.tools.some((tool) => tool.name === "create_teammate"));
  assert.ok(combined.tools.some((tool) => tool.name === "echo"));
  assert.equal((await combined.executeTool("echo", { text: "hi" })).text, "hi");

  const merged = mergeCodexOptions(
    { env: { A: "1" }, config: { tools: { web_search: false }, mcp_servers: { orbit_orgo: { command: "orgo" } } } },
    { env: { B: "2" }, config: { mcp_servers: { orbit_workspace: { command: "workspace" } } } },
  );
  assert.equal(merged.env.A, "1");
  assert.equal(merged.env.B, "2");
  assert.equal(merged.config.model_verbosity, "medium");
  assert.equal(merged.config.tools.web_search, false);
  assert.deepEqual(Object.keys(merged.config.mcp_servers), ["orbit_orgo", "orbit_workspace"]);
});

test("workspace MCP server creates a teammate through the local bridge", async () => {
  const events = [];
  const runtime = createWorkspaceToolSession({
    teammates: [maven],
    requestedByBotId: "maven",
    onEvent: (event) => events.push(event),
  });
  const bridge = await createTeammateWorkspaceBridge({ runtime });
  const mcp = await createMcpToolRuntime([{
    id: "orbit:workspace",
    name: "outpost_workspace",
    source: { id: "orbit", label: "Outpost" },
    transport: "stdio",
    command: process.execPath,
    args: [join(process.cwd(), "electron/workspace/teammate-mcp.mjs")],
    env: {
      ORBIT_WORKSPACE_BRIDGE_URL: bridge.url,
      ORBIT_WORKSPACE_BRIDGE_TOKEN: bridge.token,
    },
  }], { timeoutMs: 8_000 });
  try {
    assert.deepEqual(mcp.tools.map((tool) => tool.name).sort(), [
      "mcp__outpost_workspace__ask_user",
      "mcp__outpost_workspace__create_plugin",
      "mcp__outpost_workspace__create_routine",
      "mcp__outpost_workspace__create_skill",
      "mcp__outpost_workspace__create_teammate",
      "mcp__outpost_workspace__delete_routine",
      "mcp__outpost_workspace__delete_skill",
      "mcp__outpost_workspace__delete_teammate",
      "mcp__outpost_workspace__get_canvas",
      "mcp__outpost_workspace__handoff_to_teammate",
      "mcp__outpost_workspace__list_canvases",
      "mcp__outpost_workspace__list_routines",
      "mcp__outpost_workspace__list_teammates",
      "mcp__outpost_workspace__present_canvas",
      "mcp__outpost_workspace__project_data",
      "mcp__outpost_workspace__request_mcp",
      "mcp__outpost_workspace__routine_checkpoint_save",
      "mcp__outpost_workspace__routine_data_read",
      "mcp__outpost_workspace__update_mcp",
      "mcp__outpost_workspace__update_routine",
      "mcp__outpost_workspace__update_teammate",
    ]);
    const created = await mcp.executeTool("mcp__outpost_workspace__create_teammate", {
      name: "Researcher",
      role: "Finds sources",
    });
    assert.match(created.text, /Researcher/);
    assert.equal(events[0].type, "workspace.teammate.created");
    assert.equal(events[0].teammate.name, "Researcher");
    const handoff = await mcp.executeTool("mcp__outpost_workspace__handoff_to_teammate", {
      teammate_name: "Researcher",
      brief: "Return a sourced summary for the final report.",
    });
    assert.match(handoff.text, /handoff_id/);
    assert.equal(events[1].type, "workspace.handoff.requested");
    assert.equal(events[1].sourceBotId, "maven");
    assert.equal(events[1].targetBotId, JSON.parse(created.text).created.id);
    const requested = await mcp.executeTool("mcp__outpost_workspace__delete_teammate", {
      teammate_name: "Researcher",
    });
    assert.match(requested.text, /pending_confirmation/);
    assert.equal(events[2].type, "workspace.teammate.delete_requested");
    assert.equal(events[2].name, "Researcher");
    assert.ok(!events.some((event) => event.type === "workspace.teammate.deleted"));
    const scheduled = JSON.parse((await mcp.executeTool("mcp__outpost_workspace__create_routine", {
      name: "Monday report", instruction: "Original report", when: "weekly", weekday: "Monday", time: "08:30",
    })).text).created;
    const revised = JSON.parse((await mcp.executeTool("mcp__outpost_workspace__update_routine", {
      routine_id: scheduled.id, instruction: "Last 30 days, last 7 days, comparison, negative keyword suggestions.",
    })).text).updated;
    assert.equal(revised.id, scheduled.id);
    assert.equal(revised.cron, "30 8 * * 1");
    assert.match(revised.instruction, /negative keyword/);
    assert.equal(events.at(-1).type, "workspace.routine.updated");
    const routines = JSON.parse((await mcp.executeTool("mcp__outpost_workspace__list_routines", {})).text).routines;
    assert.equal(routines.length, 1);
    assert.deepEqual(routines[0], revised);
    const runAt = new Date(Date.now() + 86400000).toISOString();
    const oneTime = JSON.parse((await mcp.executeTool("mcp__outpost_workspace__create_routine", {
      name: "Check once", instruction: "Check the report once.", when: "once", run_at: runAt,
    })).text).created;
    assert.equal(oneTime.schedule, "once");
    assert.equal(oneTime.run_at, runAt);
    const later = new Date(Date.now() + 172800000).toISOString();
    const moved = JSON.parse((await mcp.executeTool("mcp__outpost_workspace__update_routine", { routine_id: oneTime.id, run_at: later })).text).updated;
    assert.equal(moved.run_at, later);
    assert.equal(moved.cron, "");
    const removed = JSON.parse((await mcp.executeTool("mcp__outpost_workspace__delete_routine", { routine_id: oneTime.id })).text).deleted;
    assert.equal(removed.id, oneTime.id);
    assert.equal(events.at(-1).type, "workspace.routine.deleted");
    assert.equal(workspaceCodexMcpOptions(bridge).config.mcp_servers.outpost_workspace.default_tools_approval_mode, "approve");
    assert.equal(workspaceCodexMcpOptions(bridge).config.mcp_servers.outpost_workspace.tool_timeout_sec, 180);
  } finally {
    await mcp.close();
    await bridge.close();
  }
});

test("workspace tools request delete without removing the teammate", async () => {
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [maven, { id: "researcher", name: "Researcher", role: "Finds sources", color: "#55c7b7", shape: "drop" }],
    requestedByBotId: "maven",
    onMutation: (mutation) => mutations.push(mutation),
  });

  const requested = await runtime.executeTool("delete_teammate", { teammate_name: "Researcher" });
  const payload = JSON.parse(requested.text);
  assert.equal(payload.pending_confirmation, true);
  assert.equal(payload.delete_requested.teammate_id, "researcher");
  assert.equal(payload.delete_requested.name, "Researcher");
  assert.equal(payload.delete_requested.requested_by_bot_id, "maven");
  assert.equal(payload.delete_requested.self_delete, false);
  assert.equal(requested.activity.label, "Requested delete");
  assert.deepEqual(mutations, [{
    type: "delete_requested",
    teammateId: "researcher",
    name: "Researcher",
    requestedByBotId: "maven",
  }]);

  const listed = JSON.parse((await runtime.executeTool("list_teammates")).text);
  assert.deepEqual(listed.teammates.map((bot) => bot.id), ["maven", "researcher"]);

  const selfRequest = await runtime.executeTool("delete_teammate", { teammate_id: "maven" });
  assert.equal(JSON.parse(selfRequest.text).delete_requested.self_delete, true);
  assert.equal(JSON.parse((await runtime.executeTool("list_teammates")).text).teammates.length, 2);
  await assert.rejects(() => runtime.executeTool("delete_teammate", { teammate_name: "Missing" }), /No teammate named/);
});

test("workspace tools can rename but cannot delete the built-in primary agent", async () => {
  const mutations = [];
  const primary = {
    ...maven,
    id: "orbit-orchestrator",
    name: "Coordinator",
    workspaceRole: PRIMARY_AGENT_ROLE,
  };
  const runtime = createTeammateToolRuntime({
    teammates: [primary],
    requestedByBotId: primary.id,
    onMutation: (mutation) => mutations.push(mutation),
  });

  const listed = JSON.parse((await runtime.executeTool("list_teammates")).text);
  assert.equal(listed.teammates[0].canDelete, false);

  const updated = JSON.parse((await runtime.executeTool("update_teammate", {
    teammate_id: primary.id,
    name: "Chief of Staff",
  })).text);
  assert.equal(updated.updated.name, "Chief of Staff");
  assert.equal(updated.updated.canDelete, false);

  await assert.rejects(
    () => runtime.executeTool("delete_teammate", { teammate_id: primary.id }),
    /cannot be deleted/,
  );
  assert.deepEqual(mutations, [{
    type: "updated",
    teammateId: primary.id,
    changes: { name: "Chief of Staff" },
  }]);
});

test("workspace tool sessions emit delete requests without a deleted event", async () => {
  const events = [];
  const runtime = createWorkspaceToolSession({
    teammates: [maven],
    requestedByBotId: "maven",
    onEvent: (event) => events.push(event),
  });
  const requested = await runtime.executeTool("delete_teammate", { teammate_id: "maven" });
  assert.equal(JSON.parse(requested.text).pending_confirmation, true);
  assert.deepEqual(events, [{
    type: "workspace.teammate.delete_requested",
    teammateId: "maven",
    name: "Maven",
    requestedByBotId: "maven",
  }]);
  assert.ok(!events.some((event) => event.type === "workspace.teammate.deleted"));
});

test("workspace tools can move teammates into sidebar sections", async () => {
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [{ ...maven, sectionId: "" }],
    sections: [{ id: "ops", name: "Ops" }],
    onMutation: (mutation) => mutations.push(mutation),
  });

  const listed = JSON.parse((await runtime.executeTool("list_teammates")).text);
  assert.deepEqual(listed.sections, [{ id: "ops", name: "Ops" }]);
  assert.equal(listed.teammates[0].section, null);

  const moved = await runtime.executeTool("update_teammate", { teammate_id: "maven", section: "Ops" });
  assert.equal(JSON.parse(moved.text).updated.sectionId, "ops");
  assert.equal(JSON.parse(moved.text).updated.section, "Ops");
  assert.deepEqual(mutations.at(-1), { type: "updated", teammateId: "maven", changes: { sectionId: "ops" } });

  const created = await runtime.executeTool("update_teammate", { teammate_name: "Maven", section: "Delivery" });
  const createdSection = mutations.find((mutation) => mutation.type === "section_created")?.section;
  assert.equal(createdSection.name, "Delivery");
  assert.equal(JSON.parse(created.text).updated.section, "Delivery");
  assert.equal(JSON.parse(created.text).updated.sectionId, createdSection.id);

  const cleared = await runtime.executeTool("update_teammate", { teammate_id: "maven", section: "Unassigned" });
  assert.equal(JSON.parse(cleared.text).updated.sectionId, "");
  assert.equal(JSON.parse(cleared.text).updated.section, null);
});

test("workspace tool definitions stay first-party", () => {
  assert.deepEqual(OUTPOST_TEAMMATE_TOOLS.map((tool) => tool.name), [
    "list_teammates",
    "handoff_to_teammate",
    "create_teammate",
    "update_teammate",
    "delete_teammate",
    "project_data",
    "routine_data_read",
    "routine_checkpoint_save",
    "list_routines",
    "create_routine",
    "update_routine",
    "delete_routine",
    "review_skill_feedback",
    "edit_skill",
    "create_skill",
    "delete_skill",
    "create_plugin",
    "request_mcp",
    "update_mcp",
    "list_canvases",
    "get_canvas",
    "present_canvas",
    "add_canvas_to_project",
    "delete_canvas",
    "start_thread",
    "update_codebase",
    "organize_folders",
    "load_skill",
    "ask_user",
  ]);
});

test("workspace tools request an MCP connector without adding it", async () => {
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [maven],
    mcpCatalog: [{ id: "cursor:mcp:docs", name: "docs", sourceLabel: "Cursor", keys: ["cursor:mcp:docs", "docs"] }],
    onMutation: (mutation) => mutations.push(mutation),
  });
  const listed = JSON.parse((await runtime.executeTool("list_teammates")).text);
  assert.deepEqual(listed.mcp_servers, [{ id: "cursor:mcp:docs", name: "docs", source: "Cursor" }]);

  const requested = await runtime.executeTool("request_mcp", {
    name: "docs",
    reason: "Add Docs so I can search the handbook",
  });
  const payload = JSON.parse(requested.text);
  assert.equal(payload.pending_confirmation, true);
  assert.equal(payload.mcp_requested.found, true);
  assert.equal(payload.mcp_requested.mcp_id, "cursor:mcp:docs");
  assert.equal(requested.activity.label, "Requested connector");
  assert.equal(mutations[0].type, "mcp_requested");
  assert.equal(mutations[0].displayName, "docs");
  assert.equal(mutations[0].found, true);

  const missing = JSON.parse((await runtime.executeTool("request_mcp", {
    name: "Transistor",
    needs_api_key: true,
    api_key_hint: "transistor.fm → Account",
  })).text);
  assert.equal(missing.mcp_requested.found, false);
  assert.equal(missing.mcp_requested.needs_url, true);
  assert.equal(missing.mcp_requested.needs_api_key, true);
  await assert.rejects(() => runtime.executeTool("request_mcp", { name: "" }), /connector name/);

  const local = JSON.parse((await runtime.executeTool("request_mcp", {
    name: "marketing-operations",
    type: "stdio",
    command: "/Users/dev/tools/analytics/.venv/bin/python",
    args: ["-m", "marketing_tool.mcp_operations_server"],
    reason: "Add the local marketing operations MCP",
  })).text);
  assert.equal(local.mcp_requested.found, false);
  assert.equal(local.mcp_requested.needs_url, false);
  assert.equal(local.mcp_requested.needs_command, false);
  assert.equal(local.mcp_requested.command, "/Users/dev/tools/analytics/.venv/bin/python");
  assert.equal(mutations.at(-1).transport, "stdio");
});

test("workspace tools can request an MCP URL update", async () => {
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [maven],
    mcpCatalog: [{
      id: "orbit:connector:orbitos",
      name: "outpostOS",
      url: "https://mcp.example.com/mcp/",
      editable: true,
      sourceLabel: "Outpost",
      keys: ["outpostOS", "orbit:connector:orbitos"],
    }],
    onMutation: (mutation) => mutations.push(mutation),
  });
  const listed = JSON.parse((await runtime.executeTool("list_teammates")).text);
  assert.equal(listed.mcp_servers[0].url, "https://mcp.example.com/mcp/");
  assert.equal(listed.mcp_servers[0].editable, true);

  const updated = JSON.parse((await runtime.executeTool("update_mcp", {
    name: "outpostOS",
    url: "https://mcp.example.com/mcp/orbitos",
  })).text);
  assert.equal(updated.mcp_requested.mode, "update");
  assert.equal(updated.mcp_requested.url, "https://mcp.example.com/mcp/orbitos");
  assert.equal(mutations[0].mode, "update");

  const signedIn = JSON.parse((await runtime.executeTool("request_mcp", {
    name: "outpostOS",
    needs_oauth: true,
    reason: "Sign in to outpostOS",
  })).text);
  assert.equal(signedIn.mcp_requested.needs_oauth, true);
  assert.equal(mutations.at(-1).needsOauth, true);
  await assert.rejects(() => runtime.executeTool("update_mcp", {
    name: "docs",
    url: "https://example.com/mcp",
  }), /not installed/);
});

test("workspace tool sessions emit connector install requests", async () => {
  const events = [];
  const runtime = createWorkspaceToolSession({
    teammates: [maven],
    mcpCatalog: [{ id: "orbit:connector:descript", name: "Descript", keys: ["Descript"] }],
    onEvent: (event) => events.push(event),
  });
  await runtime.executeTool("request_mcp", { name: "Descript", reason: "Add Descript so I can find the raw two-parter" });
  assert.equal(events[0].type, "connector.install_requested");
  assert.equal(events[0].mcpId, "orbit:connector:descript");
  assert.equal(events[0].found, true);
});

const codebases = [
  { id: "codebase-orbit", name: "Outpost", workspace: "/Users/me/Herd/Orbit" },
  { id: "codebase-site", name: "site", workspace: "/Users/me/Sites/site" },
];

test("a folder run gets every workspace tool an Agent run gets", async () => {
  const agent = workspaceSessionFromRequest({ botId: maven.id, teammates: [maven], codebases, teamworkEnabled: false }, () => {});
  const folder = workspaceSessionFromRequest({ botId: "codebase-site", codebase: { id: "codebase-site", name: "site" }, teammates: [maven], codebases, teamworkEnabled: false }, () => {});
  const names = (session) => session.tools.map((tool) => tool.name).sort();
  assert.deepEqual(names(folder), names(agent));
  for (const name of ["list_routines", "create_routine", "create_skill", "add_canvas_to_project", "start_thread", "list_teammates"]) {
    assert.ok(names(folder).includes(name), `${name} is available in a folder thread`);
  }
  const listed = JSON.parse((await folder.executeTool("list_teammates", {})).text);
  assert.deepEqual(listed.codebases.map((codebase) => codebase.name), ["Outpost", "site"]);
});

test("a folder run presents a canvas card and loads a skill", async () => {
  const events = [];
  const runtime = workspaceSessionFromRequest({
    codebase: { id: "codebase-marketing", name: "marketing" },
    botId: "codebase-marketing",
    conversationId: "code-chat",
    teamworkEnabled: false,
    skillLibrary: [{ id: "canvas", name: "canvas", description: "Build canvases.", instructions: "Use H1 once." }],
  }, (event) => events.push(event), undefined, createCanvasManagerMock());
  const presented = JSON.parse((await runtime.executeTool("present_canvas", { question: "What changed this month?", shape: "report",
    title: "Google Ads, last 30 days",
    id: "google-ads-30d",
    canvas_source: SAMPLE_CANVAS_SOURCE,
  })).text);
  assert.equal(presented.presented, true);
  assert.equal(presented.id, "google-ads-30d");
  assert.equal(events[0].type, "canvas.presented");
  assert.equal(events[0].canvas.file.fileName, "google-ads-30d.canvas.tsx");
  const reread = JSON.parse((await runtime.executeTool("get_canvas", { id: "google-ads-30d" })).text);
  assert.equal(reread.canvas.canvas_source, SAMPLE_CANVAS_SOURCE.trim());
  const skill = JSON.parse((await runtime.executeTool("load_skill", { name: "canvas" })).text);
  assert.equal(skill.instructions, "Use H1 once.");
});

test("start_thread starts an Agent thread when no folder is named", async () => {
  const events = [];
  const runtime = workspaceSessionFromRequest({ botId: "codebase-orbit", codebase: { id: "codebase-orbit", name: "Outpost" }, teamworkEnabled: false, codebases }, (event) => events.push(event));
  const result = await runtime.executeTool("start_thread", {
    instruction: "Plan next week's content calendar.",
    title: "Content calendar",
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "workspace.thread.requested");
  assert.match(events[0].requestId, /^thread-start-/);
  assert.equal(events[0].mode, undefined, "threads are named by folder, not mode");
  assert.equal(events[0].targetId, "");
  assert.equal(events[0].instruction, "Plan next week's content calendar.");
  assert.equal(events[0].title, "Content calendar");
  assert.deepEqual(events[0].source, { id: "codebase-orbit", codebase: "Outpost" });
  assert.match(JSON.parse(result.text).message, /new Agent thread/);
  assert.deepEqual(result.activity, { kind: "tool", label: "Started thread", detail: "Agent" });
});

test("start_thread starts a folder thread by name or path", async () => {
  const events = [];
  const runtime = createWorkspaceToolSession({ teammates: [maven], codebases, requestedByBotId: maven.id, teamworkEnabled: false, onEvent: (event) => events.push(event) });
  assert.ok(runtime.tools.some((tool) => tool.name === "start_thread"));
  const schema = runtime.tools.find((tool) => tool.name === "start_thread").inputSchema || runtime.tools.find((tool) => tool.name === "start_thread").parameters;
  assert.deepEqual(schema.required, ["instruction"], "only the instruction is required");
  assert.equal(schema.properties.mode, undefined, "there is no mode to choose");
  await runtime.executeTool("start_thread", { codebase: "SITE", instruction: "Fix the footer link." });
  await runtime.executeTool("start_thread", { codebase: "/Users/me/Herd/Orbit/", instruction: "Run the test suite." });
  assert.deepEqual(events.map((event) => [event.targetId, event.targetName]), [
    ["codebase-site", "site"],
    ["codebase-orbit", "Outpost"],
  ]);
  assert.deepEqual(events[0].source, { id: maven.id, codebase: "" });
});

test("start_thread resolves connected models and sends the selected effort to the renderer", async () => {
  const events = [];
  const catalog = [...modelCatalog, { id: "google-antigravity", models: [{ value: "gemini-4-neon" }] }];
  const runtime = workspaceSessionFromRequest({ teamworkEnabled: false, codebases }, (event) => events.push(event), catalog);
  const tool = runtime.tools.find(({ name }) => name === "start_thread");
  const { properties } = tool.inputSchema || tool.parameters;
  assert.equal(properties.model.type, "string");
  assert.equal(properties.provider.type, "string");
  assert.deepEqual(properties.reasoning_effort.enum, ["minimal", "low", "medium", "high", "xhigh"]);

  const selection = { provider: "google-antigravity", model: "gemini-4-neon", reasoning_effort: "high" };
  const result = await runtime.executeTool("start_thread", { instruction: "Review the plan.", codebase: "site", ...selection });
  assert.deepEqual(events[0].modelSettings, { providerId: selection.provider, model: selection.model, reasoningEffort: "high" });
  const { model, provider, reasoning_effort } = JSON.parse(result.text).started;
  assert.deepEqual({ model, provider, reasoning_effort }, selection);

  await runtime.executeTool("start_thread", { instruction: "Review.", model: "gpt-5.6-sol" });
  assert.deepEqual(events[1].modelSettings, { providerId: "openai-codex", model: "gpt-5.6-sol" });
  await runtime.executeTool("start_thread", { instruction: "Review.", reasoning_effort: "low" });
  assert.deepEqual(events[2].modelSettings, { reasoningEffort: "low" });
});

test("start_thread rejects invalid or ambiguous selections before starting any work", async () => {
  const events = [];
  const models = [{ value: "shared" }];
  const catalog = [...modelCatalog, { id: "orbit", models }, { id: "openrouter", models }];
  const runtime = workspaceSessionFromRequest({ teamworkEnabled: false }, (event) => events.push(event), catalog);
  const start = (args) => runtime.executeTool("start_thread", { instruction: "Review.", ...args });
  await assert.rejects(start({ model: "shared" }), /multiple providers/);
  await assert.rejects(start({ model: "missing" }), /connected model/);
  await assert.rejects(start({ provider: "orbit" }), /Choose a model/);
  await assert.rejects(start({ model: "gpt-5.6-sol", provider: "missing" }), /not available/);
  await assert.rejects(start({ model: "shared", provider: "google-antigravity" }), /not available/);
  await assert.rejects(start({ model: " " }), /Choose a model/);
  await assert.rejects(start({ reasoning_effort: "turbo" }), /reasoning_effort/);
  assert.deepEqual(events, []);
  await start({ model: "shared", provider: "orbit" });
  assert.deepEqual(events[0].modelSettings, { providerId: "orbit", model: "shared" });
});

test("start_thread still reads older mode=work and mode=code calls", async () => {
  const events = [];
  const runtime = createWorkspaceToolSession({ teammates: [maven], codebases, requestedByBotId: maven.id, onEvent: (event) => events.push(event) });
  await runtime.executeTool("start_thread", { mode: "work", codebase: "site", instruction: "Plan the week." });
  await runtime.executeTool("start_thread", { mode: "code", codebase: "site", instruction: "Build the next feature." });
  assert.deepEqual(events.map((event) => event.targetId), ["", "codebase-site"]);
  await assert.rejects(() => runtime.executeTool("start_thread", { mode: "code", instruction: "Do it." }), /Choose a codebase\. Available codebases: Outpost, site/);
});

test("start_thread refuses unknown folders and empty instructions", async () => {
  const events = [];
  const work = createWorkspaceToolSession({ teammates: [maven], codebases, requestedByBotId: maven.id, onEvent: (event) => events.push(event) });
  await assert.rejects(() => work.executeTool("start_thread", { codebase: "api", instruction: "Do it." }), /No codebase named “api”.*Available codebases: Outpost, site/);
  await assert.rejects(() => work.executeTool("start_thread", { codebase: "site", instruction: "  " }), /Include the instruction/);
  const none = createWorkspaceToolSession({ teammates: [maven], requestedByBotId: maven.id, onEvent: (event) => events.push(event) });
  await assert.rejects(() => none.executeTool("start_thread", { codebase: "site", instruction: "Do it." }), /No folders are open/);
  assert.equal(events.length, 0);
});

test("create_routine in a folder thread runs in that folder unless told otherwise", async () => {
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [maven],
    codebases: [...codebases.map((codebase) => ({ ...codebase, routines: [] }))],
    currentCodebaseId: "codebase-site",
    requestedByBotId: "codebase-site",
    onMutation: (mutation) => mutations.push(mutation),
  });
  const here = JSON.parse((await runtime.executeTool("create_routine", { name: "Nightly tests", instruction: "Run the tests and report failures." })).text).created;
  assert.equal(here.runs_in, "folder");
  assert.equal(here.codebase, "site");
  assert.equal(mutations[0].teammateId, "codebase-site");
  const elsewhere = JSON.parse((await runtime.executeTool("create_routine", { name: "Outpost tests", instruction: "Run the tests.", codebase: "Outpost" })).text).created;
  assert.equal(elsewhere.codebase, "Outpost");
  const onAgent = JSON.parse((await runtime.executeTool("create_routine", { name: "Inbox sweep", instruction: "Triage mail.", teammate_id: "maven" })).text).created;
  assert.equal(onAgent.runs_in, "agent");
  assert.equal(onAgent.teammate_id, "maven");
});

test("workspace tools present a canvas without waiting", async () => {
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [maven],
    canvasManager: createCanvasManagerMock(),
    onMutation: (mutation) => mutations.push(mutation),
  });
  const presented = await runtime.executeTool("present_canvas", { question: "What changed this month?", shape: "report",
    title: "Past-due invoices",
    id: "past-due-invoices",
    canvas_source: SAMPLE_CANVAS_SOURCE,
  });
  const payload = JSON.parse(presented.text);
  assert.equal(payload.presented, true);
  assert.equal(payload.title, "Past-due invoices");
  assert.equal(presented.activity.label, "Presented canvas");
  assert.equal(mutations[0].type, "canvas_presented");
  assert.equal(mutations[0].canvas.kind, "canvas");
  assert.equal(mutations[0].canvas.file.fileName, "past-due-invoices.canvas.tsx");
  await assert.rejects(() => runtime.executeTool("present_canvas", { title: "Empty" }), /canvas_source/);
});

test("workspace tool sessions emit presented canvases", async () => {
  const events = [];
  const runtime = createWorkspaceToolSession({
    teammates: [maven],
    canvasManager: createCanvasManagerMock(),
    onEvent: (event) => events.push(event),
  });
  await runtime.executeTool("present_canvas", { question: "What changed this month?", shape: "report",
    title: "Weekly usage",
    id: "weekly-usage",
    canvas_source: SAMPLE_CANVAS_SOURCE,
  });
  assert.equal(events[0].type, "canvas.presented");
  assert.equal(events[0].canvas.title, "Weekly usage");
  assert.equal(events[0].canvas.file.revision, 1);
});

function createCanvasPublisherMock() {
  const records = {};
  const calls = [];
  return {
    calls,
    async list() { return records; },
    async publish({ id, title }) {
      calls.push(["publish", id, title]);
      records[id] = { canvasId: id, live: true, slug: "slug-1", url: "https://example.com/a/slug-1", revision: 1, publishedAt: "2026-10-08T00:00:00.000Z" };
      return records[id];
    },
    async unpublish({ id }) {
      calls.push(["unpublish", id]);
      records[id] = { ...records[id], live: false };
      return records[id];
    },
    async placeInProject(projectId, canvasId) {
      calls.push(["place", projectId, canvasId]);
      return { placement: { project: { providerId: "orbitos", id: projectId, name: "Acme" } } };
    },
  };
}

test("agents publish, unpublish, and file canvases under a Project", async () => {
  const events = [];
  const publisher = createCanvasPublisherMock();
  const runtime = createWorkspaceToolSession({
    teammates: [maven],
    requestedByBotId: maven.id,
    conversationId: maven.id,
    projects: [{ providerId: "orbitos", id: "project-1", name: "Acme" }],
    canvasManager: createCanvasManagerMock(),
    canvasPublisher: publisher,
    onEvent: (event) => events.push(event),
  });
  await runtime.executeTool("present_canvas", { question: "What changed this month?", shape: "report", title: "Ads report", id: "ads-report", canvas_source: SAMPLE_CANVAS_SOURCE });

  const unpublishedList = JSON.parse((await runtime.executeTool("list_canvases", {})).text);
  assert.equal(unpublishedList.canvases[0].published, false);

  const filed = JSON.parse((await runtime.executeTool("add_canvas_to_project", { id: "ads-report", project: "acme" })).text);
  assert.equal(filed.project.id, "project-1");
  assert.deepEqual(publisher.calls[0], ["place", "project-1", "ads-report"]);
  assert.equal(events.at(-1).type, "canvas.placement.changed");
});

test("delete_canvas removes a canvas, its public link, and its Project Documents in one call", async () => {
  const events = [];
  const removals = [];
  const runtime = createWorkspaceToolSession({
    teammates: [maven],
    requestedByBotId: maven.id,
    conversationId: maven.id,
    canvases: [{
      id: "message-7",
      canvas_id: "fieldwork-ads",
      conversation_id: "agent-thread",
      conversation_name: "Agent",
      canvas: { id: "fieldwork-ads", title: "Fieldwork Google Ads 90-day profitability", kind: "canvas", file: { id: "fieldwork-ads-canvas" } },
    }],
    canvasManager: createCanvasManagerMock(),
    canvasPublisher: {
      ...createCanvasPublisherMock(),
      async remove(request) {
        removals.push(request);
        return { removed: true, unpublished: true, archived: [{ id: "doc-1", title: "Fieldwork Google Ads report", database: "Documents" }], warnings: [] };
      },
    },
    onEvent: (event) => events.push(event),
  });

  const deleted = JSON.parse((await runtime.executeTool("delete_canvas", { id: "fieldwork-ads" })).text);
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.unpublished, true);
  assert.deepEqual(deleted.archived_documents.map((document) => document.id), ["doc-1"]);
  assert.match(deleted.message, /Fieldwork Google Ads report/);
  assert.deepEqual(removals, [{ fileId: "fieldwork-ads-canvas", canvasId: "fieldwork-ads" }]);
  assert.deepEqual(events.at(-1), {
    type: "canvas.deleted",
    conversationId: "agent-thread",
    messageId: "message-7",
    canvasId: "fieldwork-ads",
    fileId: "fieldwork-ads-canvas",
    archived: deleted.archived_documents,
  });

  const listed = JSON.parse((await runtime.executeTool("list_canvases", { scope: "all" })).text);
  assert.equal(listed.canvases.length, 0);
  await assert.rejects(() => runtime.executeTool("delete_canvas", { id: "fieldwork-ads" }), /list_canvases/);
});

test("folder runs can find, delete, and publish canvases without handing off", async () => {
  const events = [];
  const session = workspaceSessionFromRequest({
    codebase: { id: "codebase-1", name: "site" },
    botId: "codebase-1",
    canvases: [{ id: "message-1", canvas_id: "report", conversation_id: "agent-thread", canvas: { id: "report", title: "Report", kind: "canvas", file: { id: "report" } } }],
  }, (event) => events.push(event), undefined, createCanvasManagerMock(), undefined, { async remove() { return { removed: true, unpublished: false, archived: [], warnings: [] }; } });
  const names = session.tools.map((tool) => tool.name);
  for (const name of ["list_canvases", "delete_canvas", "present_canvas", "add_canvas_to_project"]) assert.ok(names.includes(name), name);
  const listed = JSON.parse((await session.executeTool("list_canvases", { scope: "all" })).text);
  assert.equal(listed.canvases[0].title, "Report");
  const deleted = JSON.parse((await session.executeTool("delete_canvas", { id: "report" })).text);
  assert.equal(deleted.deleted, true);
  assert.equal(events.at(-1).type, "canvas.deleted");
});

test("local-only mode omits hosted publish_canvas and unpublish_canvas tools", async () => {
  const policies = Object.fromEntries(OUTPOST_TEAMMATE_TOOLS.map((tool) => [tool.name, tool.policy?.effect || ""]));
  assert.equal(policies.publish_canvas, undefined);
  assert.equal(policies.unpublish_canvas, undefined);
  assert.equal(policies.add_canvas_to_project, "");
});

test("workspace tools accept a replaceable managed canvas id", async () => {
  const mutations = [];
  const canvasManager = createCanvasManagerMock();
  const runtime = createTeammateToolRuntime({
    teammates: [maven],
    canvasManager,
    onMutation: (mutation) => mutations.push(mutation),
  });
  await runtime.executeTool("present_canvas", { question: "What changed this month?", shape: "report",
    title: "Latency review",
    id: "latency",
    canvas_source: SAMPLE_CANVAS_SOURCE,
  });
  const presented = await runtime.executeTool("present_canvas", { question: "What changed this month?", shape: "report",
    title: "Latency review",
    id: "latency",
    canvas_source: SAMPLE_CANVAS_SOURCE.replace("42", "180"),
  });
  assert.equal(JSON.parse(presented.text).id, "latency");
  assert.equal(mutations[1].canvas.file.revision, 2);
});

test("workspace tools list and reread presented canvases", async () => {
  const canvasManager = createCanvasManagerMock();
  const runtime = createTeammateToolRuntime({
    teammates: [maven],
    canvasManager,
    requestedByBotId: "maven",
    conversationId: "maven",
    canvases: [{
      id: "canvas-1",
      conversationId: "maven",
      conversationName: "Maven",
      canvas: {
        id: "invoice-aging",
        title: "Invoice aging",
        kind: "markdown",
        markdown: "Acme is the outlier.",
        summary: "Collections should start with Acme.",
        stats: [{ label: "Past due", value: "$12,400" }],
      },
    }],
  });
  const listed = JSON.parse((await runtime.executeTool("list_canvases")).text);
  assert.equal(listed.canvases.length, 1);
  assert.equal(listed.canvases[0].canvas_id, "invoice-aging");
  assert.equal(listed.canvases[0].title, "Invoice aging");
  assert.ok(!listed.canvases[0].canvas);

  const read = JSON.parse((await runtime.executeTool("get_canvas", { id: "invoice-aging" })).text);
  assert.equal(read.canvas.markdown, "Acme is the outlier.");
  assert.match(read.message, /invoice-aging/);

  const presented = JSON.parse((await runtime.executeTool("present_canvas", { question: "What changed this month?", shape: "report",
    title: "Invoice aging",
    id: "invoice-aging",
    canvas_source: SAMPLE_CANVAS_SOURCE,
  })).text);
  assert.equal(presented.kind, "canvas");
  const refreshed = JSON.parse((await runtime.executeTool("get_canvas", { id: "invoice-aging" })).text);
  assert.match(refreshed.canvas.canvas_source, /export default/);
  await assert.rejects(() => runtime.executeTool("get_canvas", { id: "missing" }), /No canvas matches/);
});

test("workspace tools emit a choice prompt and wait for the user", async () => {
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [maven],
    onMutation: (mutation) => mutations.push(mutation),
  });
  const asked = await runtime.executeTool("ask_user", {
    question: "Is JCJ an SEO book now?",
    choices: ["Yes, JCJ is in SEO scope", "One-off test only", "Ask PM to add it in Relay"],
  });
  const payload = JSON.parse(asked.text);
  assert.equal(payload.pending_answer, true);
  assert.equal(payload.allow_custom, true);
  assert.equal(asked.activity.label, "Asked the user");
  assert.deepEqual(mutations, [{
    type: "choice_requested",
    question: "Is JCJ an SEO book now?",
    choices: ["Yes, JCJ is in SEO scope", "One-off test only", "Ask PM to add it in Relay"],
    allowCustom: true,
  }]);

  const second = JSON.parse((await runtime.executeTool("ask_user", {
    question: "Another question?",
    choices: ["Yes", "No"],
  })).text);
  assert.match(second.message, /already waiting/);
  assert.equal(mutations.length, 1);
  await assert.rejects(() => runtime.executeTool("ask_user", { question: "Only one?", choices: ["Yes"] }), /at least two choices/);
});

test("workspace tool sessions emit choice prompts", async () => {
  const events = [];
  const runtime = createWorkspaceToolSession({
    teammates: [maven],
    onEvent: (event) => events.push(event),
  });
  await runtime.executeTool("ask_user", {
    question: "Ship this as a one-off?",
    choices: ["Yes", "No"],
    allow_custom: false,
  });
  assert.deepEqual(events, [{
    type: "prompt.choice",
    question: "Ship this as a one-off?",
    choices: ["Yes", "No"],
    allowCustom: false,
  }]);
});

test("workspace tools can create and list teammate routines", async () => {
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [{
      ...maven,
      routines: [{
        id: "existing",
        name: "Morning briefing",
        prompt: "Summarize overnight changes.",
        enabled: true,
        schedule: { kind: "daily", time: "09:00" },
        cron: "0 9 * * *",
      }],
    }, {
      id: "researcher",
      name: "Researcher",
      role: "Finds sources",
    }],
    requestedByBotId: "maven",
    onMutation: (mutation) => mutations.push(mutation),
  });

  const listed = JSON.parse((await runtime.executeTool("list_routines")).text);
  assert.equal(listed.routines.length, 1);
  assert.equal(listed.routines[0].name, "Morning briefing");
  assert.equal(listed.routines[0].teammate_id, "maven");

  const created = await runtime.executeTool("create_routine", {
    name: "Inbox sweep",
    instruction: "Triage new mail and leave a short report.",
    when: "weekdays",
    time: "08:30",
  });
  const createdRoutine = JSON.parse(created.text).created;
  assert.equal(createdRoutine.name, "Inbox sweep");
  assert.equal(createdRoutine.instruction, "Triage new mail and leave a short report.");
  assert.equal(createdRoutine.teammate_id, "maven");
  assert.equal(createdRoutine.schedule, "weekdays");
  assert.equal(createdRoutine.cron, "30 8 * * 1-5");
  assert.equal(created.activity.label, "Created routine");
  assert.equal(mutations[0].type, "routine_created");
  assert.equal(mutations[0].teammateId, "maven");
  assert.equal(mutations[0].routine.prompt, "Triage new mail and leave a short report.");

  const assigned = JSON.parse((await runtime.executeTool("create_routine", {
    name: "Source check",
    instruction: "Look for new sources.",
    when: "every day",
    time: "10:00",
    teammate_name: "Researcher",
  })).text).created;
  assert.equal(assigned.teammate_id, "researcher");
  assert.equal(assigned.teammate_name, "Researcher");
  assert.equal(mutations[1].teammateId, "researcher");

  const filtered = JSON.parse((await runtime.executeTool("list_routines", { teammate_name: "Researcher" })).text);
  assert.deepEqual(filtered.routines.map((routine) => routine.name), ["Source check"]);

  await assert.rejects(
    () => runtime.executeTool("create_routine", { name: "No work", instruction: "" }),
    /instruction/,
  );
  await assert.rejects(
    () => runtime.executeTool("create_routine", {
      name: "Inbox sweep",
      instruction: "Do it again.",
    }),
    /already exists/,
  );
});

test("workspace session emits routine created events", async () => {
  const events = [];
  const runtime = createWorkspaceToolSession({
    teammates: [maven],
    requestedByBotId: "maven",
    onEvent: (event) => events.push(event),
  });
  const created = JSON.parse((await runtime.executeTool("create_routine", {
    name: "Hourly pulse",
    instruction: "Check the shared desktop and report.",
    when: "hourly",
    minute: 15,
  })).text).created;
  assert.equal(events[0].type, "workspace.routine.created");
  assert.equal(events[0].teammateId, "maven");
  assert.equal(events[0].routine.id, created.id);
  assert.equal(events[0].routine.cron, "15 * * * *");
});

test("routine edits reach the live workspace without duplicating or rescheduling the Monday report", async () => {
  const now = new Date("2026-09-07T14:00:00Z");
  const routine = createRoutineFromToolArgs({
    name: "Monday report", instruction: "Original report", when: "weekly", weekday: "Monday", time: "08:30",
  }, { id: "monday-report", now });
  let bot = { ...maven, routines: [routine] };
  const events = [];
  const runtime = createWorkspaceToolSession({
    teammates: [bot], requestedByBotId: "maven",
    onEvent: (event) => { events.push(event); bot = applyRoutineUpdate(bot, event, now); },
  });
  const newerRun = "2026-09-14T12:30:00Z";
  bot = { ...bot, routines: [{ ...routine, lastRunAt: newerRun }] };
  const instruction = "1. Last 30 days\n2. Last 7 days\n3. Last 30 days/Comparison\n4. Negative Keyword Suggestions";
  const result = await runtime.executeTool("update_routine", { routine_id: routine.id, instruction });
  assert.equal(result.activity.label, "Updated routine");
  assert.equal(bot.routines.length, 1);
  assert.deepEqual(bot.routines[0], { ...routine, prompt: instruction, lastRunAt: newerRun });
  assert.deepEqual(nextOccurrence(bot.routines[0].cron, now), nextOccurrence(routine.cron, now));
  assert.deepEqual(events, [{ type: "workspace.routine.updated", teammateId: "maven", routineId: routine.id, changes: { prompt: instruction } }]);
  const listed = JSON.parse((await runtime.executeTool("list_routines")).text).routines;
  assert.equal(listed.length, 1);
  assert.equal(listed[0].instruction, instruction);
  await runtime.executeTool("update_routine", { routine_id: routine.id, time: "10:15" });
  assert.equal(bot.routines[0].cron, "15 10 * * 1");
  assert.equal(bot.routines[0].prompt, instruction);
  assert.equal(bot.routines[0].lastRunAt, newerRun);
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /updateBot\(event\.teammateId, \(bot\) => applyRoutineUpdate\(bot, event\)\)/);
});

test("routine updates identify the owner and reject missing, ambiguous, duplicate, and invalid edits", async () => {
  const mutations = [];
  const routine = createRoutineFromToolArgs({ name: "Report", instruction: "Original", when: "weekly", time: "08:30" }, { id: "report" });
  const runtime = createTeammateToolRuntime({
    teammates: [{ ...maven, routines: [routine, { ...routine, id: "other", name: "Other" }] },
      { id: "researcher", name: "Researcher", routines: [{ ...routine, id: "research" }] }],
    requestedByBotId: "maven", onMutation: (event) => mutations.push(event),
  });
  const original = JSON.parse((await runtime.executeTool("list_routines")).text).routines;
  for (const args of [
    { instruction: "Changed" }, { routine_id: "missing", instruction: "Changed" },
    { routine_id: "research", teammate_id: "maven", instruction: "Changed" },
    { routine_id: "report" }, { routine_id: "report", instruction: "  " },
    { routine_id: "report", name: "Other" }, { routine_id: "report", cron: "bad" },
    { routine_id: "report", when: "whenever" }, { routine_id: "report", time: "25:00" },
  ]) await assert.rejects(() => runtime.executeTool("update_routine", args));
  assert.deepEqual(JSON.parse((await runtime.executeTool("list_routines")).text).routines, original);
  assert.equal(mutations.length, 0);
  const edited = JSON.parse((await runtime.executeTool("update_routine", { routine_id: "research", instruction: "New research", enabled: false })).text).updated;
  assert.equal(edited.teammate_id, "researcher");
  assert.equal(edited.enabled, false);
  assert.equal(mutations[0].teammateId, "researcher");
  const ambiguous = createTeammateToolRuntime({ teammates: [
    { ...maven, routines: [routine] }, { id: "researcher", name: "Researcher", routines: [routine] },
  ] });
  await assert.rejects(() => ambiguous.executeTool("update_routine", { routine_id: "report", name: "Renamed" }), /multiple teammates/);
  const scoped = JSON.parse((await ambiguous.executeTool("update_routine", { routine_id: "report", teammate_id: "researcher", name: "Renamed" })).text).updated;
  assert.equal(scoped.teammate_id, "researcher");
});

test("workspace tools create server-backed skills and local plugin packages", async () => {
  const home = await mkdtemp(join(tmpdir(), "orbit-skill-tools-"));
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [maven],
    skillCatalog: [{ id: "orbit:skill:/workspace/.outpost/skills/unslop:unslop", name: "unslop", skillId: "unslop", keys: ["unslop"] }],
    pluginAuthor: createWorkspaceSkillAuthorMock({ home }),
    onMutation: (mutation) => mutations.push(mutation),
  });

  await assert.rejects(
    () => runtime.executeTool("create_skill", { name: "unslop", description: "Nope", instructions: "Do not." }),
    /cannot be replaced/,
  );

  const created = JSON.parse((await runtime.executeTool("create_skill", {
    name: "Invoice Followup",
    description: "Draft invoice follow-ups. Use when a customer invoice is overdue.",
    instructions: "Check aging, then write a short reminder.",
  })).text).created;
  assert.equal(created.name, "invoice-followup");
  assert.equal(created.kind, "skill");
  assert.equal(mutations[0].type, "skill_created");
  assert.equal(mutations[0].name, "invoice-followup");

  const listed = JSON.parse((await runtime.executeTool("list_teammates")).text);
  assert.ok(listed.skills.some((skill) => skill.name === "invoice-followup"));

  const deleteRequested = JSON.parse((await runtime.executeTool("delete_skill", {
    name: "invoice-followup",
  })).text);
  assert.equal(deleteRequested.pending_confirmation, true);
  assert.equal(deleteRequested.skill_delete_requested.name, "invoice-followup");
  assert.equal(deleteRequested.skill_delete_requested.provider_id, "orbitos");
  assert.equal(deleteRequested.skill_delete_requested.revision, 1);
  assert.equal(mutations.at(-1).type, "skill_delete_requested");
  assert.equal(mutations.at(-1).name, "invoice-followup");
  assert.equal(mutations.at(-1).providerId, "orbitos");

  await assert.rejects(
    () => runtime.executeTool("delete_skill", { name: "unslop" }),
    /not a user-authored Outpost skill/,
  );

  await assert.rejects(
    () => runtime.executeTool("create_skill", {
      name: "invoice-followup",
      description: "Draft invoice follow-ups. Use when a customer invoice is overdue.",
      instructions: "Rewrite.",
    }),
    /already exists/,
  );

  const replaced = JSON.parse((await runtime.executeTool("create_skill", {
    name: "invoice-followup",
    description: "Draft invoice follow-ups. Use when a customer invoice is overdue.",
    instructions: "Rewrite with the latest tone.",
    replace: true,
  })).text).updated;
  assert.equal(replaced.replaced, true);

  const plugin = JSON.parse((await runtime.executeTool("create_plugin", {
    name: "billing.ops",
    description: "Billing follow-up skills for this workspace.",
    skills: [{
      name: "aging-report",
      description: "Build an invoice aging report. Use when reviewing outstanding invoices.",
      instructions: "Group invoices by 30/60/90 and summarize.",
    }],
  })).text).created;
  assert.equal(plugin.name, "billing.ops");
  assert.equal(plugin.kind, "plugin");
  assert.equal(mutations.at(-1).type, "plugin_created");
});

test("shared procedure requests cannot bypass review by writing a direct skill", async () => {
  const home = await mkdtemp(join(tmpdir(), "orbit-shared-procedure-"));
  const pluginAuthor = createWorkspaceSkillAuthorMock({ home });
  const blocked = workspaceSessionFromRequest({
    teammates: [maven],
    botId: "maven",
    prompt: "Correction: from now on, include an owner for every action. Update our shared procedure.",
  }, () => {}, undefined, null, pluginAuthor);

  await assert.rejects(() => blocked.executeTool("create_skill", {
    name: "agency-client-delivery",
    description: "Runs client delivery. Use for weekly updates.",
    instructions: "Every action needs an owner.",
    replace: true,
  }), /evidence-backed proposal after this run/i);

  await assert.rejects(() => blocked.executeTool("create_plugin", {
    name: "agency-delivery",
    description: "Shared delivery procedures.",
    skills: [{
      name: "agency-client-delivery",
      description: "Runs client delivery. Use for weekly updates.",
      instructions: "Every action needs an owner.",
    }],
  }), /evidence-backed proposal after this run/i);

  const allowed = workspaceSessionFromRequest({
    teammates: [maven],
    botId: "maven",
    prompt: "Create an Outpost product/tool skill that teaches teammates how to operate the Acme desktop app.",
  }, () => {}, undefined, null, pluginAuthor);
  const created = JSON.parse((await allowed.executeTool("create_skill", {
    name: "acme-desktop",
    description: "Operates Acme Desktop. Use when working in the Acme app.",
    instructions: "Open the command palette and choose Sync.",
  })).text).created;

  assert.equal(created.name, "acme-desktop");
});

test("workspace session emits server-backed skill events", async () => {
  const home = await mkdtemp(join(tmpdir(), "orbit-skill-session-"));
  const events = [];
  const runtime = createWorkspaceToolSession({
    teammates: [maven],
    pluginAuthor: createWorkspaceSkillAuthorMock({ home }),
    onEvent: (event) => events.push(event),
  });
  await runtime.executeTool("create_skill", {
    name: "status-update",
    description: "Write a status update. Use when the user asks for a recap.",
    instructions: "Keep it to three bullets.",
  });
  assert.equal(events[0].type, "workspace.skill.created");
  assert.equal(events[0].name, "status-update");
  await runtime.executeTool("delete_skill", { name: "status-update" });
  assert.equal(events[1].type, "workspace.skill.delete_requested");
  assert.equal(events[1].name, "status-update");
  assert.equal(events[1].providerId, "orbitos");
  assert.equal(events[1].revision, 1);
});

test("requested shared skill corrections save immediately and emit confirmed update events", async () => {
  const home = await mkdtemp(join(tmpdir(), "orbit-skill-update-"));
  const author = createWorkspaceSkillAuthorMock({ home });
  const saved = await author.saveSkill({ name: "ads-reporting", description: "Builds ads reports.", instructions: "Keep data accurate." });
  const events = [];
  let written;
  const runtime = createWorkspaceToolSession({
    teammates: [maven],
    userPrompt: "From now on, update our shared skill with this correction. Show the dates once.",
    skillCatalog: saved.skills.map((skill) => ({ ...skill, alwaysApply: true })),
    pluginAuthor: {
      ...author,
      async saveSkill(args, options) {
        written = args;
        assert.equal(options.existingSkill.name, "ads-reporting");
        return { ...await author.saveSkill(args, options), changes: { original_content: "Keep data accurate.", proposed_content: args.instructions } };
      },
    },
    onEvent: (event) => events.push(event),
  });
  const result = await runtime.executeTool("create_skill", {
    name: "ads-reporting",
    description: "Builds ads reports.",
    instructions: "Keep data accurate. Show the dates once.",
    replace: true,
  });
  assert.equal(JSON.parse(result.text).updated.replaced, true);
  assert.equal(written.always_apply, true);
  assert.equal(result.activity.label, "Updated skill");
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "workspace.skill.updated");
  assert.equal(events[0].name, "ads-reporting");
  assert.equal(events[0].skills[0].file.revision, 2);
  assert.deepEqual(events[0].changes, { original_content: "Keep data accurate.", proposed_content: "Keep data accurate. Show the dates once." });
});

test("failed and protected skill updates never emit a saved event", async () => {
  const events = [];
  const runtime = createWorkspaceToolSession({
    skillCatalog: [
      { id: "owned", name: "ads-reporting", serverBacked: true },
      { id: "bundled", name: "unslop" },
    ],
    pluginAuthor: {
      ownsSkill: (skill) => skill.serverBacked === true,
      async saveSkill() { throw new Error("Workspace save failed"); },
    },
    onEvent: (event) => events.push(event),
  });
  const args = { description: "Builds reports.", instructions: "Keep dates once.", replace: true };
  await assert.rejects(() => runtime.executeTool("create_skill", { ...args, name: "ads-reporting" }), /Workspace save failed/);
  await assert.rejects(() => runtime.executeTool("create_skill", { ...args, name: "unslop" }), /cannot be replaced/);
  await assert.rejects(() => runtime.executeTool("create_skill", { ...args, name: "missing" }), /not found/);
  assert.deepEqual(events, []);
});

test("workspace tools require an authoring runtime to create skills", async () => {
  const runtime = createTeammateToolRuntime({ teammates: [maven] });
  await assert.rejects(
    () => runtime.executeTool("create_skill", {
      name: "missing-runtime",
      description: "Should fail. Use when testing.",
      instructions: "No.",
    }),
    /unavailable/,
  );
});

test("present_canvas returns canvas warnings without storing them on the card", async () => {
  const mutations = [];
  const canvasManager = createCanvasManagerMock();
  const save = canvasManager.save;
  canvasManager.save = async (request) => ({ ...(await save(request)), warnings: ["Lead with a Verdict that states the takeaway in one sentence."] });
  const runtime = createTeammateToolRuntime({ teammates: [maven], canvasManager, onMutation: (mutation) => mutations.push(mutation) });
  const payload = JSON.parse((await runtime.executeTool("present_canvas", { question: "What changed this month?", shape: "report",
    title: "Ads review",
    id: "ads-review",
    canvas_source: SAMPLE_CANVAS_SOURCE,
  })).text);
  assert.deepEqual(payload.warnings, ["Lead with a Verdict that states the takeaway in one sentence."]);
  assert.match(payload.message, /Fix the warnings and call present_canvas again with id “ads-review”/);
  assert.equal(mutations[0].canvas.file.warnings, undefined);
});

test("routines can run in a codebase or belong to a Project", async () => {
  const events = [];
  const project = { providerId: "orbitos", id: "proj-gear", name: "FieldGuide", database: { id: "db-projects", slug: "projects" } };
  const runtime = createWorkspaceToolSession({
    teammates: [maven],
    codebases: [
      { ...codebases[0], projectLink: project, routines: [] },
      { ...codebases[1], routines: [{ id: "routine-site", name: "Nightly build", prompt: "Run the build.", enabled: true, allowGitWrites: true }] },
    ],
    projects: [project],
    requestedByBotId: maven.id,
    teamworkEnabled: false,
    onEvent: (event) => events.push(event),
  });

  const drafts = JSON.parse((await runtime.executeTool("create_routine", {
    name: "Daily drafts",
    instruction: "Follow docs/automation/daily-drafts.md.",
    when: "weekdays",
    time: "07:00",
    codebase: "Outpost",
    allow_git_writes: true,
  })).text).created;
  assert.equal(drafts.runs_in, "folder");
  assert.equal(drafts.codebase, "Outpost");
  assert.equal(drafts.project, "FieldGuide");
  assert.equal(drafts.allow_git_writes, true);
  assert.equal(events[0].type, "workspace.routine.created");
  assert.equal(events[0].teammateId, "codebase-orbit");
  assert.equal(events[0].routine.allowGitWrites, true);

  const report = JSON.parse((await runtime.executeTool("create_routine", {
    name: "Weekly report",
    instruction: "Summarize the week.",
    when: "weekly",
    project: "fieldguide",
  })).text).created;
  assert.equal(report.runs_in, "agent");
  assert.equal(report.project, "FieldGuide");
  assert.equal(report.allow_git_writes, false);
  assert.deepEqual(events[1].routine.project, { providerId: "orbitos", id: "proj-gear", name: "FieldGuide", databaseId: "db-projects", databaseSlug: "projects" });

  const listed = JSON.parse((await runtime.executeTool("list_routines")).text).routines;
  assert.deepEqual(listed.map((routine) => routine.name).sort(), ["Daily drafts", "Nightly build", "Weekly report"]);
  const site = JSON.parse((await runtime.executeTool("list_routines", { codebase: "site" })).text).routines;
  assert.deepEqual(site.map((routine) => [routine.name, routine.allow_git_writes]), [["Nightly build", true]]);

  await runtime.executeTool("update_routine", { routine_id: "routine-site", allow_git_writes: false });
  assert.deepEqual(events.at(-1).changes, { allowGitWrites: false });

  await assert.rejects(() => runtime.executeTool("create_routine", { name: "Push", instruction: "Push.", allow_git_writes: true }), /codebase routine/);
  await assert.rejects(() => runtime.executeTool("update_routine", { routine_id: report.id, allow_git_writes: true }), /runs in a codebase/);
  await assert.rejects(() => runtime.executeTool("create_routine", { name: "Other", instruction: "Do it.", project: "Nope" }), /Available Projects: FieldGuide/);
});

test("update_routine moves a routine between the agent, a Project and a folder without copying it", async () => {
  const gear = { providerId: "orbitos", id: "proj-gear", name: "FieldGuide", database: { id: "db-projects", slug: "projects" } };
  const lumen = { providerId: "orbitos", id: "proj-lumen", name: "Northwind", database: { id: "db-projects", slug: "projects" } };
  const now = new Date("2026-12-10T12:00:00Z");
  const report = { ...createRoutineFromToolArgs({ name: "Weekly report", instruction: "Summarize the week.", when: "weekly", category: "Reporting" }, { id: "report", now }), project: gear };
  const build = { id: "routine-site", name: "Nightly build", prompt: "Run the build.", enabled: true, allowGitWrites: true, category: "Builds", createdAt: "2026-11-01T00:00:00.000Z", lastRunAt: "2026-12-09T03:00:00.000Z" };
  const agent = { ...maven, workspaceRole: PRIMARY_AGENT_ROLE, routines: [report] };
  // The renderer's side: each event lands on this copy of the workspace the way App.jsx applies it.
  let bots = [agent, { ...codebases[0], kind: "codebase", projectLink: gear, routines: [] }, { ...codebases[1], kind: "codebase", routines: [build] }];
  const events = [];
  const runtime = createWorkspaceToolSession({
    teammates: [agent],
    codebases: [
      { ...codebases[0], projectLink: gear, routines: [] },
      { ...codebases[1], routines: [build] },
    ],
    projects: [gear, lumen],
    requestedByBotId: maven.id,
    teamworkEnabled: false,
    onEvent: (event) => {
      events.push(event);
      if (event.type === "workspace.routine.moved") bots = moveRoutineBetweenOwners(bots, { fromId: event.teammateId, toId: event.targetId, routineId: event.routineId, changes: event.changes });
      if (event.type === "workspace.routine.updated") bots = bots.map((bot) => applyRoutineUpdate(bot, event));
    },
  });
  const listed = async (id) => JSON.parse((await runtime.executeTool("list_routines")).text).routines.find((routine) => routine.id === id);
  const ownerOf = (id) => bots.find((bot) => (bot.routines || []).some((routine) => routine.id === id));
  const stored = (id) => ownerOf(id).routines.find((routine) => routine.id === id);

  // Clear, then set, an agent routine's Project in place.
  await runtime.executeTool("update_routine", { routine_id: "report", project: "" });
  assert.deepEqual(events.at(-1), { type: "workspace.routine.updated", teammateId: "maven", routineId: "report", changes: { project: null } });
  assert.equal((await listed("report")).project, null);
  await runtime.executeTool("update_routine", { routine_id: "report", project: "Northwind" });
  assert.equal((await listed("report")).project, "Northwind");
  assert.equal(stored("report").project.id, "proj-lumen");

  // Agent to a folder: same id, category and history; the folder's Project replaces the stored one.
  const intoFolder = JSON.parse((await runtime.executeTool("update_routine", { routine_id: "report", codebase: "Outpost" })).text);
  assert.equal(intoFolder.updated.id, "report");
  assert.equal(intoFolder.updated.runs_in, "folder");
  assert.equal(intoFolder.updated.codebase, "Outpost");
  assert.equal(intoFolder.updated.project, "FieldGuide");
  assert.equal(intoFolder.updated.category, "Reporting");
  assert.equal(events.at(-1).type, "workspace.routine.moved");
  assert.equal(events.at(-1).targetId, "codebase-orbit");
  assert.equal(ownerOf("report").id, "codebase-orbit");
  assert.equal(stored("report").project, null);
  assert.equal(stored("report").createdAt, report.createdAt);
  assert.equal(bots[0].routines.length, 0);

  // Editing a folder routine leaves its Project alone (the Dec 8 regression).
  await runtime.executeTool("update_routine", { routine_id: "report", name: "Weekly summary" });
  assert.deepEqual(events.at(-1).changes, { name: "Weekly summary" });
  assert.equal((await listed("report")).project, "FieldGuide");

  // A folder routine takes its folder's Project, so a different one needs codebase "" too.
  await assert.rejects(() => runtime.executeTool("update_routine", { routine_id: "report", project: "Northwind" }), /codebase as an empty string/);
  await assert.rejects(() => runtime.executeTool("update_routine", { routine_id: "report", codebase: "Outpost", project: "Northwind" }), /folder's Project \(FieldGuide\)/);
  await assert.rejects(() => runtime.executeTool("update_routine", { routine_id: "report", codebase: "nowhere" }));
  const eventCount = events.length;
  await runtime.executeTool("update_routine", { routine_id: "report", project: "FieldGuide", enabled: false });
  assert.equal(events.length, eventCount + 1);
  assert.deepEqual(events.at(-1).changes, { enabled: false });

  // Folder to agent keeps the folder's Project unless project says otherwise.
  const outOfFolder = JSON.parse((await runtime.executeTool("update_routine", { routine_id: "report", codebase: "" })).text);
  assert.equal(outOfFolder.updated.runs_in, "agent");
  assert.equal(outOfFolder.updated.project, "FieldGuide");
  assert.equal(ownerOf("report").id, "maven");
  assert.equal(stored("report").project.id, "proj-gear");

  // An unlinked folder's routine leaves for the agent under a named Project, and stops committing.
  const site = JSON.parse((await runtime.executeTool("update_routine", { routine_id: "routine-site", codebase: "", project: "Northwind" })).text).updated;
  assert.equal(site.runs_in, "agent");
  assert.equal(site.project, "Northwind");
  assert.equal(site.category, "Builds");
  assert.deepEqual(events.at(-1).changes, { project: events.at(-1).changes.project, allowGitWrites: false });
  assert.equal(stored("routine-site").allowGitWrites, false);
  assert.equal(stored("routine-site").lastRunAt, build.lastRunAt);
  assert.equal(ownerOf("routine-site").id, "maven");

  // Back into a folder by path, with a field change in the same call.
  const back = JSON.parse((await runtime.executeTool("update_routine", { routine_id: "routine-site", codebase: "/Users/me/Sites/site", time: "02:00", when: "every day" })).text).updated;
  assert.equal(back.codebase, "site");
  assert.equal(back.project, null);
  assert.equal(stored("routine-site").cron, "0 2 * * *");
  assert.equal(ownerOf("routine-site").id, "codebase-site");

  await assert.rejects(() => runtime.executeTool("update_routine", { routine_id: "routine-site", codebase: 3 }), /codebase must be text/);
  await assert.rejects(() => runtime.executeTool("update_routine", { routine_id: "routine-site", project: "Nope" }), /codebase as an empty string|No Project/);
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /event\.type === "workspace\.routine\.moved"[\s\S]*?moveRoutine\(event\.teammateId, event\.routineId, event\.targetId, event\.changes\)/);
  assert.match(app, /moveRoutine\(from\.id, routineId, target\.ownerId, \{ project: target\.project \}\)/);
});

test("delete_routine deletes one routine through the Schedules page delete path", async () => {
  const report = createRoutineFromToolArgs({ name: "Weekly report", instruction: "Summarize.", when: "weekly" }, { id: "report" });
  const hooked = { ...createRoutineFromToolArgs({ name: "On push", instruction: "Review the push." }, { id: "hooked" }), trigger: { id: "trigger-1", source: "webhook" } };
  const events = [];
  const runtime = createWorkspaceToolSession({
    teammates: [{ ...maven, routines: [report, hooked] }],
    codebases: [{ ...codebases[1], routines: [{ id: "routine-site", name: "Nightly build", prompt: "Run the build.", enabled: true }] }],
    requestedByBotId: maven.id,
    teamworkEnabled: false,
    onEvent: (event) => events.push(event),
  });
  const tool = OUTPOST_TEAMMATE_TOOLS.find((item) => item.name === "delete_routine");
  assert.equal(tool.policy.effect, "destructive");
  assert.deepEqual(tool.parameters.required, ["routine_id"]);
  assert.match(tool.description, /cannot be undone/);
  assert.ok(OUTPOST_TEAMMATE_TOOLS.every((item) => item.name.length <= 37));

  await assert.rejects(() => runtime.executeTool("delete_routine", { routine_id: "missing" }), /not found: no routine has the id “missing”/);
  await assert.rejects(() => runtime.executeTool("delete_routine", {}), /routine_id/);
  await assert.rejects(() => runtime.executeTool("delete_routine", { routine_id: "routine-site", teammate_id: "maven" }), /not found/);
  assert.equal(events.length, 0);

  const deleted = JSON.parse((await runtime.executeTool("delete_routine", { routine_id: "hooked" })).text);
  assert.deepEqual(deleted.deleted, { id: "hooked", name: "On push", teammate_id: "maven", teammate_name: "Maven", trigger_id: "trigger-1" });
  assert.match(deleted.message, /cannot be undone/);
  assert.deepEqual(events.at(-1), { type: "workspace.routine.deleted", teammateId: "maven", routineId: "hooked", name: "On push" });

  const folder = JSON.parse((await runtime.executeTool("delete_routine", { routine_id: "routine-site" })).text).deleted;
  assert.equal(folder.teammate_id, "codebase-site");
  const remaining = JSON.parse((await runtime.executeTool("list_routines")).text).routines;
  assert.deepEqual(remaining.map((routine) => routine.id), ["report"]);
  await assert.rejects(() => runtime.executeTool("delete_routine", { routine_id: "hooked" }), /not found/);

  // The renderer runs the Schedules page's own delete path.
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /event\.type === "workspace\.routine\.deleted"[\s\S]*?deleteRoutine\(event\.routineId, event\.teammateId\)/);
  assert.match(app, /function deleteRoutine\(routineId, botId = selected\?\.id\) \{/);
});

test("create_routine starts a routine from a webhook or form through the trigger service", async () => {
  const requests = [];
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [maven],
    requestedByBotId: "maven",
    onMutation: (mutation) => mutations.push(mutation),
    routineTriggers: async (request) => {
      requests.push(request);
      return request.attributes.source === "form"
        ? { trigger: { id: "trigger-form", source: "form", form: { id: "form-1", title: "Project Intake Form" } } }
        : { trigger: { id: "trigger-hook", source: "webhook", url: "https://example.com/api/orbit/hooks/abc", verification: "nightwatch", events: ["issue.opened"], needs_secret: true, secret: null } };
    },
  });

  const webhook = JSON.parse((await runtime.executeTool("create_routine", {
    name: "Fix Nightwatch bugs",
    instruction: "Investigate the issue and leave a fix for review.",
    when: "webhook",
    verification: "nightwatch",
    events: ["issue.opened"],
  })).text);
  assert.deepEqual(requests[0], {
    action: "create",
    attributes: { name: "Fix Nightwatch bugs", source: "webhook", verification: "nightwatch", events: ["issue.opened"] },
  });
  assert.equal(webhook.created.when, "When its webhook is called");
  assert.equal(webhook.trigger.url, "https://example.com/api/orbit/hooks/abc");
  assert.equal(webhook.trigger.needs_secret, true);
  assert.equal("secret" in webhook.trigger, false);
  assert.deepEqual(mutations[0].routine.trigger, { id: "trigger-hook", source: "webhook", formId: "", formTitle: "" });

  const form = JSON.parse((await runtime.executeTool("create_routine", {
    name: "Triage intake",
    instruction: "Summarize the request and create a Todo.",
    when: "form",
    form: "Project Intake Form",
  })).text);
  assert.deepEqual(requests[1].attributes, { name: "Triage intake", source: "form", form_id: "Project Intake Form" });
  assert.equal(form.created.when, "When Project Intake Form is submitted");

  await assert.rejects(
    () => runtime.executeTool("create_routine", { name: "No form", instruction: "Do it.", when: "form" }),
    /Name the form/,
  );
  await assert.rejects(
    () => runtime.executeTool("update_routine", { routine_id: mutations[0].routine.id, when: "every day" }),
    /Schedules page/,
  );
  await assert.rejects(
    () => createTeammateToolRuntime({ teammates: [maven], requestedByBotId: "maven" }).executeTool("create_routine", { name: "Hook", instruction: "Go.", when: "webhook" }),
    /connected Outpost account/,
  );
});

test("create_routine starts a routine from Slack messages in the only connected workspace", async () => {
  const requests = [];
  const mutations = [];
  let workspaces = [{ id: "slack-acme", workspace: "Acme", status: "connected" }];
  const runtime = createTeammateToolRuntime({
    teammates: [maven],
    requestedByBotId: "maven",
    onMutation: (mutation) => mutations.push(mutation),
    routineTriggers: async (request) => {
      requests.push(request);
      if (request.action === "list") return { triggers: [], forms: [], slack_workspaces: workspaces };
      const { attributes } = request;
      return { trigger: {
        id: "trigger-slack",
        source: "slack",
        url: null,
        slack: {
          connection_id: "slack-acme",
          workspace: "Acme",
          status: "connected",
          event: attributes.slack_event,
          channels: (attributes.slack_channels || []).map((name) => ({ id: "C0BILL", name: name.replace(/^#/, "") })),
          keywords: attributes.keywords || [],
        },
      } };
    },
  });

  const created = JSON.parse((await runtime.executeTool("create_routine", {
    name: "Billing questions",
    instruction: "Answer billing questions in the thread.",
    when: "slack",
    slack_event: "channel_message",
    slack_channels: ["#billing"],
    keywords: ["invoice"],
  })).text);

  assert.deepEqual(requests.map((request) => request.action), ["list", "create"]);
  assert.deepEqual(requests[1].attributes, {
    name: "Billing questions",
    source: "slack",
    slack_workspace: "slack-acme",
    slack_event: "channel_message",
    slack_channels: ["#billing"],
    keywords: ["invoice"],
  });
  assert.equal(created.created.when, "When someone posts in #billing in Acme");
  assert.deepEqual(created.trigger.slack, { workspace: "Acme", event: "channel_message", channels: ["#billing"], keywords: ["invoice"] });
  assert.match(created.trigger.next_step, /own messages never/);
  assert.deepEqual(mutations[0].routine.trigger, {
    id: "trigger-slack",
    source: "slack",
    formId: "",
    formTitle: "",
    slackWorkspace: "Acme",
    slackEvent: "channel_message",
    slackChannels: ["billing"],
  });

  const mention = JSON.parse((await runtime.executeTool("create_routine", { name: "Mentions", instruction: "Triage.", when: "slack", slack_workspace: "Acme" })).text);
  assert.equal(requests.at(-1).attributes.slack_event, "mention", "mentions are the default Slack event");
  assert.equal(requests.at(-1).attributes.slack_workspace, "Acme");
  assert.equal(mention.created.when, "When someone @mentions you in Acme");

  await assert.rejects(
    () => runtime.executeTool("create_routine", { name: "No channels", instruction: "Do it.", when: "slack", slack_event: "channel_message" }),
    /slack_channels/,
  );
  workspaces = [...workspaces, { id: "slack-globex", workspace: "Globex", status: "connected" }];
  await assert.rejects(
    () => runtime.executeTool("create_routine", { name: "Which one", instruction: "Do it.", when: "slack" }),
    /Several Slack workspaces are connected: Acme, Globex/,
  );
  workspaces = [];
  await assert.rejects(
    () => runtime.executeTool("create_routine", { name: "None", instruction: "Do it.", when: "slack" }),
    /Slack page in Plugins/,
  );
});

test("create_routine stops at the plan's routine limit, counting every routine in the workspace", async () => {
  const maven = { id: "maven", name: "Maven", role: PRIMARY_AGENT_ROLE, routines: [{ id: "r1", name: "Daily report", prompt: "Report.", schedule: { kind: "daily", time: "09:00" } }] };
  const counts = [];
  const runtime = createWorkspaceToolSession({
    teammates: [maven],
    requestedByBotId: "maven",
    routineLimit: async (count) => { counts.push(count); return count >= 2 ? "Free includes 2 scheduled routines." : ""; },
  });
  await runtime.executeTool("create_routine", { name: "Weekly check", instruction: "Check.", when: "weekly", weekday: "Monday", time: "08:00" });
  await assert.rejects(() => runtime.executeTool("create_routine", { name: "One more", instruction: "More.", when: "daily", time: "10:00" }), /Free includes 2 scheduled routines/);
  assert.deepEqual(counts, [1, 2]);
});

test("update_codebase points a folder entry at a renamed folder and keeps the entry", async () => {
  const { mkdtemp, mkdir } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = await mkdtemp(join(tmpdir(), "orbit-relink-"));
  const renamed = join(root, "Cedar");
  await mkdir(renamed);
  await mkdir(join(root, "Other"));
  const events = [];
  const entries = [
    { id: "codebase-hw", name: "HiddenWord", workspace: join(root, "HiddenWord") },
    { id: "codebase-other", name: "Other", workspace: join(root, "Other") },
  ];
  const runtime = workspaceSessionFromRequest({ botId: "codebase-hw", codebase: { id: "codebase-hw", name: "HiddenWord" }, teammates: [maven], codebases: entries, teamworkEnabled: false }, (event) => events.push(event));
  assert.ok(runtime.tools.some((tool) => tool.name === "update_codebase"));

  const changed = await runtime.executeTool("update_codebase", { codebase: "HiddenWord", folder: `${renamed}/` });
  const payload = JSON.parse(changed.text);
  assert.deepEqual(payload.codebase, { id: "codebase-hw", name: "Cedar", folder: renamed });
  assert.equal(payload.previous_folder, join(root, "HiddenWord"));
  assert.equal(changed.activity.label, "Changed folder");
  assert.deepEqual(events, [{ type: "workspace.codebase.folder.changed", codebaseId: "codebase-hw", folder: renamed }]);
  const listed = JSON.parse((await runtime.executeTool("list_teammates", {})).text);
  assert.deepEqual(listed.codebases.find((codebase) => codebase.id === "codebase-hw"), { id: "codebase-hw", name: "Cedar", folder: renamed });

  await assert.rejects(() => runtime.executeTool("update_codebase", { codebase: "codebase-hw", folder: join(root, "Other") }), /already open in Outpost as “Other”/);
  await assert.rejects(() => runtime.executeTool("update_codebase", { codebase: "codebase-hw", folder: join(root, "Missing") }), /does not exist/);
  await assert.rejects(() => runtime.executeTool("update_codebase", { codebase: "codebase-hw", folder: "relative/path" }), /absolute folder path/);
  assert.equal(events.length, 1);
});

test("workspace tool names fit Outpost's 37 character limit", () => {
  for (const tool of OUTPOST_TEAMMATE_TOOLS) assert.ok(tool.name.length <= 37, tool.name);
});
