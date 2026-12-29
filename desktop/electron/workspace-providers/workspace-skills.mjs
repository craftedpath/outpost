import { parseSkillDocument } from "../plugins/agent-plugins.mjs";
import { catalogSkillEntries } from "../plugins/skill-access.mjs";
import { normalizeAuthoredSkill } from "../plugins/skill-authoring.mjs";

function text(value) {
  return String(value || "").trim();
}

function normalizedSkill(skill = {}) {
  const id = text(skill.id);
  const providerId = text(skill.providerId || skill.provider_id);
  const name = text(skill.name);
  const fileId = text(skill.file?.id);
  if (!id || !providerId || !name || !fileId) return null;
  const content = typeof skill.file?.content === "string" ? skill.file.content : "";
  const parsed = content ? parseSkillDocument(content, name) : null;
  return {
    id,
    name,
    description: parsed?.description || text(skill.description),
    alwaysApply: Boolean(parsed?.alwaysApply),
    instructions: parsed?.instructions || "",
    content,
    archivable: skill.archivable === true,
    serverBacked: true,
    workspaceSkillId: id,
    providerId,
    file: {
      id: fileId,
      path: text(skill.file?.path) || "SKILL.md",
      revision: Math.max(1, Number(skill.file?.revision) || 1),
    },
  };
}

export function workspaceSkillPlugins(skills = [], { includeInstructions = false } = {}) {
  const grouped = new Map();
  for (const skill of Array.isArray(skills) ? skills : []) {
    const normalized = normalizedSkill(skill);
    if (!normalized) continue;
    if (!grouped.has(normalized.providerId)) grouped.set(normalized.providerId, []);
    grouped.get(normalized.providerId).push(normalized);
  }

  return [...grouped.entries()].map(([providerId, entries]) => ({
    id: `${providerId}:workspace-skills`,
    name: "outpost-workspace-skills",
    displayName: "Outpost",
    description: "Skills stored in your Outpost workspace.",
    enabled: true,
    managed: true,
    federated: false,
    kind: "workspace-skills",
    format: "skill",
    serverBacked: true,
    providerId,
    source: { id: providerId, label: "Outpost", scope: "workspace" },
    sources: [{ id: providerId, label: "Outpost", scope: "workspace" }],
    skills: entries.map(({ instructions: _instructions, content: _content, ...entry }) => entry),
    ...(includeInstructions ? { skillInstructions: entries } : {}),
    mcp: { present: false, valid: false, supported: false, serverCount: 0, servers: [] },
    issues: [],
  }));
}

export function workspaceSkillCatalogEntry(skill = {}) {
  return catalogSkillEntries(workspaceSkillPlugins([skill]))[0] || null;
}

/** The list already gives each skill's revision, so a body is only fetched when it changed. */
async function fullWorkspaceSkill(registry, summary, skillCache) {
  const key = `${summary.providerId}:${summary.id}`;
  const held = skillCache.get(key);
  if (held && summary.file?.revision != null && held.file?.revision === summary.file.revision) return { ...held, ...summary, file: held.file };
  const skill = { ...(await registry.getWorkspaceSkill({ providerId: summary.providerId, skillId: summary.id })).skill, providerId: summary.providerId };
  skillCache.set(key, skill);
  return skill;
}

export async function loadWorkspaceSkillPlugins(registry, { includeInstructions = false, skillCache = new Map() } = {}) {
  const listed = (await registry.listWorkspaceSkills()).skills || [];
  if (!includeInstructions) return workspaceSkillPlugins(listed);
  const skills = await Promise.all(listed.map((summary) => fullWorkspaceSkill(registry, summary, skillCache)));
  const live = new Set(listed.map((summary) => `${summary.providerId}:${summary.id}`));
  for (const key of skillCache.keys()) if (!live.has(key)) skillCache.delete(key);
  return workspaceSkillPlugins(skills, { includeInstructions });
}

/**
 * Loads workspace skills for runs and the catalog without letting the workspace server block them.
 * When the server cannot be reached (offline, just woke from sleep), the last good copy is used,
 * or no workspace skills when none has loaded yet.
 */
export function createWorkspaceSkillLoader(registry, { load = loadWorkspaceSkillPlugins, onError = () => {} } = {}) {
  const lastGood = new Map();
  const skillCache = new Map();
  return async ({ includeInstructions = false } = {}) => {
    try {
      const plugins = await load(registry, { includeInstructions, skillCache });
      lastGood.set(includeInstructions, plugins);
      return plugins;
    } catch (error) {
      onError(error);
      return lastGood.get(includeInstructions) || [];
    }
  };
}

export function createWorkspaceSkillAuthor({ registry, pluginAuthor } = {}) {
  if (!registry) throw new Error("A workspace provider registry is required.");
  return {
    ownsSkill(entry = {}) {
      return entry.serverBacked === true && entry.archivable === true && Boolean(entry.workspaceSkillId && entry.providerId);
    },
    ownsPlugin(entry = {}) {
      return pluginAuthor?.ownsPlugin?.(entry) === true;
    },
    async saveSkill(args = {}, { replace = false, existingSkill = null } = {}) {
      const skill = normalizeAuthoredSkill(args);
      const previous = replace && existingSkill
        ? (await registry.getWorkspaceSkill({ providerId: existingSkill.providerId, skillId: existingSkill.workspaceSkillId })).skill
        : null;
      const result = await registry.saveWorkspaceSkill({
        ...(existingSkill?.providerId ? { providerId: existingSkill.providerId } : {}),
        attributes: {
          name: skill.name,
          description: skill.description,
          instructions: skill.instructions,
          always_apply: skill.alwaysApply,
          replace,
        },
      });
      const saved = { ...result.skill, providerId: result.providerId || result.skill?.providerId || result.skill?.provider_id };
      const catalog = workspaceSkillCatalogEntry(saved);
      const hasExactBaseline = result.created === true || (
        previous?.id === saved.id
        && previous?.file?.id === saved.file?.id
        && Number(saved.file?.revision) === Number(previous?.file?.revision) + 1
        && typeof previous?.file?.content === "string"
      );
      return {
        kind: "skill",
        name: saved.name,
        description: saved.description,
        alwaysApply: skill.alwaysApply,
        replaced: result.created === false,
        catalog,
        skills: catalog ? [catalog] : [],
        changes: hasExactBaseline && typeof saved.file?.content === "string" ? {
          original_content: result.created === true ? "" : previous.file.content,
          proposed_content: saved.file.content,
        } : null,
      };
    },
    async deleteSkill(args = {}) {
      const result = await registry.deleteWorkspaceSkill({
        providerId: args.providerId,
        skillId: args.skillId,
        revision: args.revision,
      });
      const deleted = { ...result.skill, providerId: result.providerId || args.providerId };
      const catalog = workspaceSkillCatalogEntry(deleted);
      return {
        kind: "skill",
        name: deleted.name,
        catalog,
        skills: catalog ? [catalog] : [],
      };
    },
    async savePlugin(args = {}, options = {}) {
      if (!pluginAuthor?.savePlugin) throw new Error("Plugin authoring is unavailable in this runtime.");
      return pluginAuthor.savePlugin(args, options);
    },
  };
}
