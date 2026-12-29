import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { loadableSkillLibrary, loadSkillFromLibrary } from "../electron/workspace/skill-library.mjs";
import { createTeammateToolRuntime, SHARED_PROCEDURE_TOOL_INSTRUCTIONS, workspaceToolInstructions } from "../electron/workspace/teammate-tools.mjs";
import { agentPluginSkillInstructions } from "../electron/plugins/agent-plugins.mjs";
import { workspaceMemoryInstructions } from "../electron/workspace-providers/registry.mjs";
import { normalizeWorkspaceMemory } from "../electron/workspace-providers/local-sqlite.mjs";

const plugins = [
  {
    id: "orbit:skill:/ws/.outpost/skills/outpost-routines",
    name: "outpost-routines",
    displayName: "outpost-routines",
    enabled: true,
    root: "/ws/.outpost/skills/outpost-routines",
    skillInstructions: [{ id: "outpost-routines", name: "outpost-routines", root: "/ws/.outpost/skills/outpost-routines", file: "/ws/.outpost/skills/outpost-routines/SKILL.md", description: "Create routines.", instructions: "# Outpost routines\nUse list_routines first." }],
  },
  {
    id: "orbit-workspace",
    name: "Outpost workspace",
    enabled: true,
    skillInstructions: [{ id: "client-reporting", name: "client-reporting", serverBacked: true, file: { revision: 3 }, description: "Weekly client report.", instructions: "Confirm the period first." }],
  },
  {
    id: "disabled",
    name: "Disabled",
    enabled: false,
    skillInstructions: [{ id: "hidden", name: "hidden", description: "Never listed.", instructions: "Hidden." }],
  },
];

test("the skill library flattens loadable skills and honors access", () => {
  const library = loadableSkillLibrary(plugins, { skillsEnabled: true, allowedSkillIds: null });
  assert.deepEqual(library.map((skill) => skill.name), ["outpost-routines", "client-reporting"]);
  assert.equal(library[0].root, "/ws/.outpost/skills/outpost-routines");
  assert.equal(library[1].serverBacked, true);
  assert.equal(library[1].revision, 3);
  assert.deepEqual(loadableSkillLibrary(plugins, { skillsEnabled: false }), []);
});

test("load_skill returns the full instructions for one named skill", async () => {
  const library = loadableSkillLibrary(plugins);
  const loaded = loadSkillFromLibrary(library, "Orbit Routines");
  assert.equal(loaded.name, "outpost-routines");
  assert.match(loaded.instructions, /list_routines first/);
  assert.equal(loadSkillFromLibrary(library, "routines").name, "outpost-routines");
  assert.equal(loadSkillFromLibrary(library, "nothing"), null);

  const runtime = createTeammateToolRuntime({ teammates: [], skillLibrary: library, teamworkEnabled: false });
  assert.ok(runtime.tools.some((tool) => tool.name === "load_skill"));
  const result = await runtime.executeTool("load_skill", { name: "client-reporting" });
  const payload = JSON.parse(result.text);
  assert.equal(payload.source, "Outpost workspace revision 3");
  assert.equal(payload.instructions, "Confirm the period first.");
  await assert.rejects(() => runtime.executeTool("load_skill", { name: "missing" }), /Available skills: outpost-routines, client-reporting/);
});

test("single-agent runs get a compact harness that points at skills", () => {
  const single = workspaceToolInstructions([], { teamworkEnabled: false });
  assert.match(single, /call load_skill with outpost-routines/);
  assert.match(single, /call load_skill with outpost-connectors/);
  assert.match(single, /Attached MCP servers are listed under MCP servers/, "the compact harness points at the per-run MCP state block");
  assert.match(single, /unavailable or not attached, call load_skill with outpost-connectors/, "and at the connectors skill for the cases it cannot handle");
  assert.match(single, /call load_skill with outpost-skill-authoring/);
  assert.ok(!single.includes(SHARED_PROCEDURE_TOOL_INSTRUCTIONS));
  assert.doesNotMatch(single, /Set when to every hour/);
  const team = workspaceToolInstructions([]);
  assert.ok(team.includes(SHARED_PROCEDURE_TOOL_INSTRUCTIONS));
  assert.match(team, /load_skill/);
  assert.ok(single.length < team.length / 2, `single-agent harness should be much shorter (${single.length} vs ${team.length})`);
  assert.match(agentPluginSkillInstructions(plugins, "", [], { skillsEnabled: true }), /call load_skill with its exact name/);
});

test("bundled operating skills exist with valid frontmatter", async () => {
  for (const name of ["outpost-routines", "outpost-connectors", "outpost-skill-authoring", "outpost-coding"]) {
    const source = await readFile(new URL(`../.outpost/skills/${name}/SKILL.md`, import.meta.url), "utf8");
    assert.match(source, new RegExp(`^---\\nname: ${name}\\n`));
    assert.doesNotMatch(source, /always apply/i);
  }
});

test("workspace memory is normalized and injected into run instructions", () => {
  const memory = normalizeWorkspaceMemory({ memory: "- Prefers short updates.", revision: 2, updated_at: "2026-09-14T14:00:00Z", max_length: 25000 });
  assert.deepEqual(memory, { memory: "- Prefers short updates.", revision: 2, updatedAt: "2026-09-14T14:00:00Z", maxLength: 25000, entries: [], upkeep: "" });
  assert.match(workspaceMemoryInstructions(memory), /Workspace memory:\n- Prefers short updates\./);
  assert.match(workspaceMemoryInstructions(memory), /outpost-memory/);
  assert.match(workspaceMemoryInstructions(null), /Workspace memory is empty/);
  assert.deepEqual(normalizeWorkspaceMemory(undefined), { memory: "", revision: 0, updatedAt: null, maxLength: 25000, entries: [], upkeep: "" });
});

test("the bundled connectors skill teaches installed MCP servers, not just adding new ones", async () => {
  const skill = await readFile(new URL("../.outpost/skills/outpost-connectors/SKILL.md", import.meta.url), "utf8");
  assert.match(skill, /^description:.*not attached/m, "the skill is discoverable for unavailable or unattached servers");
  assert.match(skill, /## Installed connectors/);
  assert.match(skill, /mcp__<server>__<tool>/, "the agent learns how attached tools are named");
  assert.match(skill, /list or context tools[^\n]*instead of asking the user for account IDs/, "it reads server data before asking the user");
  assert.match(skill, /Never say you lack access to a service before checking/);
  assert.match(skill, /Installed but not attached[^\n]*Do not add a duplicate with `request_mcp`/, "an installed server is selected, not re-added");
  assert.match(skill, /## request_mcp/, "adding new connectors keeps its guidance");
});
