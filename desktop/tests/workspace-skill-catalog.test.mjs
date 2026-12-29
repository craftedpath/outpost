import assert from "node:assert/strict";
import test from "node:test";
import {
  groupLocalSkillsBySource,
  localSkillDirectoryLabels,
  localSkillDuplicatesWorkspace,
  normalizeWorkspaceSkill,
  normalizeWorkspaceSkills,
  workspaceSkillEditableFields,
  workspaceSkillMatchesQuery,
} from "../src/workspaceSkillCatalog.js";

const workspaceSkill = {
  id: "sop-1",
  providerId: "orbitos",
  name: "agency-client-delivery",
  title: "Agency client delivery",
  description: "Runs the approved client delivery procedure.",
  archivable: true,
  file: { id: "file-1", path: "SKILL.md", revision: 4 },
};

test("workspace procedures normalize with provider identity and revision", () => {
  assert.deepEqual(normalizeWorkspaceSkill(workspaceSkill), workspaceSkill);
  assert.equal(normalizeWorkspaceSkill({ name: "missing-identities" }), null);
  assert.deepEqual(normalizeWorkspaceSkills([
    { ...workspaceSkill, id: "sop-2", name: "weekly-reporting", title: "Weekly reporting" },
    workspaceSkill,
  ]).map((skill) => skill.title), ["Agency client delivery", "Weekly reporting"]);
});

test("workspace procedures participate in Skills search", () => {
  const normalized = normalizeWorkspaceSkill(workspaceSkill);
  assert.equal(workspaceSkillMatchesQuery(normalized, "client delivery"), true);
  assert.equal(workspaceSkillMatchesQuery(normalized, "revision 4"), true);
  assert.equal(workspaceSkillMatchesQuery(normalized, "stripe"), false);
});

test("workspace skill editing preserves instructions without generated frontmatter or title", () => {
  assert.deepEqual(workspaceSkillEditableFields({
    ...workspaceSkill,
    file: {
      ...workspaceSkill.file,
      content: "---\nname: agency-client-delivery\ndescription: Shared delivery.\nalways-apply: true\n---\n\n# Agency Client Delivery\n\nCheck the brief.\n\n## Publish\n\nGet approval.\n",
    },
  }), {
    description: "Runs the approved client delivery procedure.",
    instructions: "Check the brief.\n\n## Publish\n\nGet approval.",
    alwaysApply: true,
  });
});

test("same-name filesystem skills are marked as workspace duplicates", () => {
  assert.equal(localSkillDuplicatesWorkspace({
    name: "agency-client-delivery",
    skills: [{ name: "agency-client-delivery" }],
  }, [workspaceSkill]), true);
  assert.equal(localSkillDuplicatesWorkspace({ name: "figma-operator" }, [workspaceSkill]), false);
});

test("local skills expose .agents while internal Outpost skills stay hidden", () => {
  const outpostSkill = { name: "orbit-owned", sources: [{ id: "orbit", label: "Outpost", scope: "user" }] };
  const agentsSkill = { name: "agents-owned", sources: [{ id: "agents", label: ".agents" }] };
  const sharedSkill = { name: "shared", sources: [{ id: "agents", label: ".agents" }, { id: "orbit", label: "Outpost", scope: "user" }] };
  const unknownSkill = { name: "unknown", sources: [{ id: "custom", label: "Custom" }] };

  assert.deepEqual(groupLocalSkillsBySource([agentsSkill, sharedSkill, unknownSkill, outpostSkill]), {
    agents: [agentsSkill, sharedSkill],
    other: [unknownSkill],
  });
});

test("local skill source headings show their user and workspace directories", () => {
  const plugins = [
    { sources: [{ id: "orbit", scope: "user" }, { id: "agents", scope: "workspace" }] },
    { sources: [{ id: "orbit", scope: "workspace" }, { id: "orbit", scope: "user" }] },
  ];

  assert.deepEqual(localSkillDirectoryLabels(plugins, "orbit"), []);
  assert.deepEqual(localSkillDirectoryLabels(plugins, "agents"), [".agents/skills"]);
  assert.deepEqual(localSkillDirectoryLabels(plugins, ""), []);
});
