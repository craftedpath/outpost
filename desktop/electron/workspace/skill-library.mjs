import { currentToolName } from "../../src/appIdentity.js";
import { filterSkillsForAccess } from "../plugins/skill-access.mjs";

const LIBRARY_LIMIT = 400;
const INSTRUCTION_LIMIT = 40_000;

function normalizeName(value) {
  return String(value || "").trim().toLowerCase().replace(/[\s_]+/g, "-");
}

/**
 * Flatten the skills a run may load on demand through `load_skill`.
 * Access filtering mirrors the prompt catalog so the tool never reveals a denied skill.
 */
export function loadableSkillLibrary(plugins = [], access) {
  const seen = new Set();
  return filterSkillsForAccess(plugins, access)
    .map((skill) => ({
      name: String(skill.name || "").trim(),
      description: String(skill.description || "").trim(),
      instructions: String(skill.instructions || "").trim().slice(0, INSTRUCTION_LIMIT),
      plugin: String(skill.plugin || "").trim(),
      root: skill.serverBacked ? "" : String(skill.root || skill.pluginRoot || ""),
      file: skill.serverBacked ? "" : String(skill.file || ""),
      serverBacked: skill.serverBacked === true,
      alwaysApply: skill.alwaysApply === true,
      revision: skill.serverBacked ? Number(skill.file?.revision || skill.revision || 1) : null,
    }))
    .filter((skill) => {
      const key = normalizeName(skill.name);
      if (!key || !skill.instructions || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, LIBRARY_LIMIT);
}

export function loadSkillFromLibrary(library = [], requestedName = "") {
  const wanted = normalizeName(requestedName);
  if (!wanted) return null;
  const list = Array.isArray(library) ? library : [];
  const current = currentToolName(wanted);
  const skill = list.find((item) => normalizeName(item.name) === wanted)
    || list.find((item) => normalizeName(item.name) === current)
    || list.find((item) => normalizeName(item.name).endsWith(`-${wanted}`) || normalizeName(item.name).startsWith(`${wanted}-`));
  if (!skill) return null;
  return {
    name: skill.name,
    plugin: skill.plugin || null,
    description: skill.description,
    source: skill.serverBacked ? `Outpost workspace revision ${skill.revision || 1}` : (skill.file || null),
    root: skill.root || null,
    instructions: skill.instructions,
    note: skill.serverBacked
      ? "This server-backed revision is authoritative."
      : "Resolve relative references, scripts, templates, and assets against root.",
  };
}
