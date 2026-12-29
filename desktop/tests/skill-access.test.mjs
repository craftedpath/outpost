import assert from "node:assert/strict";
import test from "node:test";
import {
  catalogSkillEntries,
  conversationSkillAccess,
  filterCapabilitiesForSkillAccess,
  filterSkillCatalogForAccess,
  setAllTeammateSkillsAllowed,
  setTeammateSkillAllowed,
  teammateAllowsSkill,
  teammateSkillAccess,
} from "../electron/plugins/skill-access.mjs";

const summarize = {
  id: "plugin-a",
  name: "example.tools",
  enabled: true,
  source: { label: "Outpost" },
  skills: [{ id: "summarize", name: "summarize", description: "Summarize text." }],
};
const seo = {
  id: "plugin-b",
  name: "seo.tools",
  enabled: true,
  source: { label: "Codex" },
  skills: [{ id: "seo", name: "seo", description: "Optimize copy." }],
};

test("existing teammates keep access to every discovered skill", () => {
  assert.deepEqual(teammateSkillAccess({}), { skillsEnabled: true, allowedSkillIds: null });
  assert.equal(teammateAllowsSkill({}, ["plugin-a:summarize"]), true);
});

test("a disabled skills toggle blocks every skill and skill chip", () => {
  const access = { skillsEnabled: false, allowedSkillIds: ["plugin-a:summarize"] };
  assert.equal(teammateAllowsSkill(access, ["plugin-a:summarize"]), false);
  assert.deepEqual(filterCapabilitiesForSkillAccess([
    { type: "skill", id: "plugin-a:summarize", skillId: "summarize" },
    { type: "plugin", id: "plugin-a", name: "example.tools" },
    { type: "mcp", id: "docs" },
  ], [summarize], access), [{ type: "mcp", id: "docs" }]);
});

test("an explicit skill allowlist is the only catalog a teammate sees", () => {
  const catalog = catalogSkillEntries([summarize, seo]);
  assert.deepEqual(filterSkillCatalogForAccess(catalog, { skillsEnabled: true, allowedSkillIds: ["plugin-a:summarize"] }).map((item) => item.id), ["plugin-a:summarize"]);
  assert.deepEqual(filterSkillCatalogForAccess(catalog, { skillsEnabled: false, allowedSkillIds: ["plugin-a:summarize"] }), []);
  assert.deepEqual(filterSkillCatalogForAccess(catalog, {}).map((item) => item.id), ["plugin-a:summarize", "plugin-b:seo"]);
});

test("an allowlist cannot be bypassed by a selected skill chip", () => {
  const access = { skillsEnabled: true, allowedSkillIds: ["plugin-a:summarize"] };
  assert.deepEqual(filterCapabilitiesForSkillAccess([
    { type: "skill", id: "plugin-b:seo", skillId: "seo", name: "seo" },
    { type: "skill", id: "plugin-a:summarize", skillId: "summarize" },
  ], [summarize, seo], access), [{ type: "skill", id: "plugin-a:summarize", skillId: "summarize" }]);
});

test("group conversations expose the union of participant skill access", () => {
  const group = { kind: "group", participantIds: ["a", "b"] };
  const teammates = [
    { id: "a", skillsEnabled: true, allowedSkillIds: ["plugin-a:summarize"] },
    { id: "b", skillsEnabled: false, allowedSkillIds: ["plugin-b:seo"] },
  ];
  assert.deepEqual(conversationSkillAccess(group, teammates), {
    skillsEnabled: true,
    allowedSkillIds: ["plugin-a:summarize"],
  });
  assert.deepEqual(conversationSkillAccess({ kind: "group", participantIds: ["b"] }, teammates), {
    skillsEnabled: false,
    allowedSkillIds: [],
  });
});

test("toggling one skill materializes an allowlist and can return to all-access", () => {
  const catalogIds = catalogSkillEntries([summarize, seo]).map((skill) => skill.id);
  const afterDisable = setTeammateSkillAllowed({}, "plugin-b:seo", false, catalogIds);
  assert.deepEqual(afterDisable, { skillsEnabled: true, allowedSkillIds: ["plugin-a:summarize"] });
  assert.deepEqual(setTeammateSkillAllowed(afterDisable, "plugin-b:seo", true, catalogIds), {
    skillsEnabled: true,
    allowedSkillIds: null,
  });
});

test("toggle-all sets the full catalog on or off without disabling skills", () => {
  const catalogIds = catalogSkillEntries([summarize, seo]).map((skill) => skill.id);
  const partial = { skillsEnabled: true, allowedSkillIds: ["plugin-a:summarize"] };
  assert.deepEqual(setAllTeammateSkillsAllowed(partial, true, catalogIds), {
    skillsEnabled: true,
    allowedSkillIds: null,
  });
  assert.deepEqual(setAllTeammateSkillsAllowed(partial, false, catalogIds), {
    skillsEnabled: true,
    allowedSkillIds: [],
  });
  assert.deepEqual(setAllTeammateSkillsAllowed({ skillsEnabled: false, allowedSkillIds: [] }, true, catalogIds), {
    skillsEnabled: true,
    allowedSkillIds: null,
  });
});
