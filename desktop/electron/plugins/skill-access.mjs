import { currentToolName } from "../../src/appIdentity.js";

export const SKILLS_DENIED_INSTRUCTIONS = "This teammate does not have access to Outpost skills. Ignore skill catalogs, SKILL.md files, and /skill requests. Do not follow or invent skill instructions.";

export function normalizeAllowedSkillIds(value) {
  if (value == null) return null;
  if (!Array.isArray(value)) return null;
  return [...new Set(value.map((item) => currentToolName(String(item || "").trim())).filter(Boolean))];
}

export function teammateSkillAccess(teammate = {}) {
  return {
    skillsEnabled: teammate.skillsEnabled !== false,
    allowedSkillIds: normalizeAllowedSkillIds(teammate.allowedSkillIds ?? teammate.allowed_skills),
  };
}

export function conversationSkillAccess(conversation, teammates = []) {
  if (!conversation) return { skillsEnabled: true, allowedSkillIds: null };
  if (conversation.kind !== "group" && !Array.isArray(conversation.participantIds)) {
    return teammateSkillAccess(conversation);
  }
  const participants = (conversation.participantIds || [])
    .map((id) => teammates.find((bot) => bot.id === id))
    .filter(Boolean);
  const enabled = participants.filter((bot) => bot.skillsEnabled !== false);
  if (!enabled.length) return { skillsEnabled: false, allowedSkillIds: [] };
  if (enabled.some((bot) => normalizeAllowedSkillIds(bot.allowedSkillIds) == null)) {
    return { skillsEnabled: true, allowedSkillIds: null };
  }
  return {
    skillsEnabled: true,
    allowedSkillIds: [...new Set(enabled.flatMap((bot) => normalizeAllowedSkillIds(bot.allowedSkillIds) || []))],
  };
}

export function skillAccessId(plugin, skill) {
  return `${plugin?.id || "plugin"}:${skill?.id || skill?.name || "skill"}`;
}

export function skillAccessKeys(plugin, skill = {}) {
  return [...new Set([
    skillAccessId(plugin, skill),
    skill.id,
    skill.skillId,
    skill.name,
    plugin?.id,
    plugin?.name,
    `${plugin?.id}:${skill.id}`,
    `${plugin?.id}:${skill.name}`,
  ].map((item) => String(item || "").trim()).filter(Boolean))];
}

export function teammateAllowsSkill(access, keys = []) {
  const policy = teammateSkillAccess(access);
  if (!policy.skillsEnabled) return false;
  if (!policy.allowedSkillIds) return true;
  const allowed = new Set(policy.allowedSkillIds);
  return keys.some((key) => allowed.has(key));
}

export function catalogSkillEntries(plugins = []) {
  return plugins
    .filter((plugin) => plugin && plugin.enabled !== false)
    .flatMap((plugin) => (plugin.skills || plugin.skillInstructions || []).map((skill) => ({
      id: skillAccessId(plugin, skill),
      skillId: skill.id,
      name: skill.name,
      description: skill.description || "",
      pluginId: plugin.id,
      pluginName: plugin.displayName || plugin.name,
      sourceLabel: plugin.source?.label || plugin.sources?.[0]?.label || "Outpost",
      serverBacked: skill.serverBacked === true,
      archivable: skill.archivable === true,
      workspaceSkillId: skill.workspaceSkillId || "",
      providerId: skill.providerId || plugin.providerId || "",
      file: skill.file || null,
      keys: skillAccessKeys(plugin, skill),
    })));
}

export function setTeammateSkillAllowed(current, skillId, allowed, catalogIds = []) {
  const currentIds = teammateSkillAccess(current).allowedSkillIds == null ? catalogIds : teammateSkillAccess(current).allowedSkillIds;
  const next = new Set(currentIds);
  if (allowed) next.add(skillId);
  else next.delete(skillId);
  const allOn = catalogIds.length > 0 && catalogIds.every((id) => next.has(id));
  return {
    skillsEnabled: true,
    allowedSkillIds: allOn ? null : [...next],
  };
}

export function setAllTeammateSkillsAllowed(current, allowed, catalogIds = []) {
  return {
    skillsEnabled: true,
    allowedSkillIds: allowed ? null : [],
  };
}

export function filterSkillsForAccess(plugins = [], access) {
  const policy = teammateSkillAccess(access);
  if (!policy.skillsEnabled) return [];
  return plugins.filter((plugin) => plugin.enabled !== false).flatMap((plugin) => (plugin.skillInstructions || plugin.skills || [])
    .filter((skill) => teammateAllowsSkill(policy, skillAccessKeys(plugin, skill)))
    .map((skill) => ({
      pluginId: plugin.id,
      plugin: plugin.displayName || plugin.name,
      pluginVersion: plugin.version || "",
      pluginRoot: plugin.root,
      source: plugin.source,
      sources: plugin.sources || (plugin.source ? [plugin.source] : []),
      ...skill,
    })));
}

export function filterSkillCatalogForAccess(entries = [], access) {
  const policy = teammateSkillAccess(access);
  if (!policy.skillsEnabled) return [];
  if (!policy.allowedSkillIds) return Array.isArray(entries) ? entries : [];
  return (Array.isArray(entries) ? entries : []).filter((entry) => teammateAllowsSkill(policy, entry.keys || [entry.id, entry.skillId, entry.name]));
}

export function filterCapabilitiesForSkillAccess(capabilities = [], plugins = [], access) {
  const policy = teammateSkillAccess(access);
  return (Array.isArray(capabilities) ? capabilities : []).filter((item) => {
    if (!item || (item.type !== "skill" && item.type !== "plugin")) return true;
    if (!policy.skillsEnabled) return false;
    if (item.type === "skill") return teammateAllowsSkill(policy, [item.id, item.skillId, item.name]);
    const plugin = plugins.find((candidate) => candidate.id === item.id || candidate.name === item.name);
    if (!plugin) return teammateAllowsSkill(policy, [item.id, item.name]);
    return (plugin.skillInstructions || plugin.skills || []).some((skill) => teammateAllowsSkill(policy, skillAccessKeys(plugin, skill)));
  });
}
