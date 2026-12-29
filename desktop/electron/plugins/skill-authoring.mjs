import { mkdir, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { FORMER_HOME, outpostHomePath, savedIdPath } from "../outpost-home.mjs";
import { AGENT_PLUGIN_SCHEMA, loadStandaloneSkill, parseSkillDocument, PLUGIN_NAME } from "./agent-plugins.mjs";
import { catalogSkillEntries } from "./skill-access.mjs";
import { clearFederatedPluginCache } from "./federated-sources.mjs";

export const SKILL_NAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const MAX_NAME = 64;
const MAX_DESCRIPTION = 1024;
const MAX_INSTRUCTIONS = 32_000;
const MAX_VERSION = 32;
const MAX_PLUGIN_DESCRIPTION = 400;

function yamlScalar(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return /[:#[\]{},&*!|>'"%@`]/.test(text) || text.includes("\\") ? JSON.stringify(text) : text;
}

function headingFromName(name) {
  return String(name || "")
    .split("-")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ") || "Skill";
}

export function serializeSkillDocument({ name, description, instructions, alwaysApply = false } = {}) {
  const lines = [
    "---",
    `name: ${yamlScalar(name)}`,
    `description: ${yamlScalar(description)}`,
  ];
  if (alwaysApply) lines.push("always-apply: true");
  lines.push("---", "", `# ${headingFromName(name)}`, "", String(instructions || "").trim(), "");
  return lines.join("\n");
}

function assertInside(root, candidate) {
  const path = relative(resolve(root), resolve(candidate));
  if (path.startsWith(`..${sep}`) || path === ".." || path.startsWith(sep)) {
    throw new Error("Skill path resolves outside the Outpost skills folder.");
  }
}

async function pathKind(path) {
  try {
    const info = await stat(path);
    return info.isDirectory() ? "directory" : "file";
  } catch (error) {
    if (error?.code === "ENOENT") return "";
    throw error;
  }
}

async function atomicWrite(path, value) {
  const temporary = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`;
  await writeFile(temporary, value, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, path);
}

export function normalizeSkillName(value) {
  const slug = String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!slug || slug.length > MAX_NAME || !SKILL_NAME.test(slug)) {
    throw new Error("Use a skill name with lowercase letters, numbers, and hyphens.");
  }
  return slug;
}

export function normalizePluginName(value) {
  const name = String(value || "").trim().toLowerCase().replace(/\s+/g, "-");
  if (!name || name.length > MAX_NAME || !PLUGIN_NAME.test(name)) {
    throw new Error("Use a plugin name with lowercase letters, numbers, dots, or hyphens.");
  }
  return name;
}

function normalizeDescription(value, { field = "description", max = MAX_DESCRIPTION } = {}) {
  const description = String(value || "").replace(/\s+/g, " ").trim();
  if (!description) throw new Error(`Enter a ${field}.`);
  if (description.length > max) throw new Error(`Keep the ${field} under ${max} characters.`);
  return description;
}

function normalizeInstructions(value) {
  const instructions = String(value || "").trim();
  if (!instructions) throw new Error("Enter skill instructions.");
  if (instructions.length > MAX_INSTRUCTIONS) throw new Error(`Keep skill instructions under ${MAX_INSTRUCTIONS} characters.`);
  return instructions;
}

export function normalizeAuthoredSkill(args = {}) {
  const name = normalizeSkillName(args.name);
  const description = normalizeDescription(args.description);
  const instructions = normalizeInstructions(args.instructions);
  const alwaysApply = args.always_apply === true || args.alwaysApply === true;
  return { name, description, instructions, alwaysApply };
}

export function normalizeAuthoredPlugin(args = {}) {
  const name = normalizePluginName(args.name);
  const description = normalizeDescription(args.description, { field: "plugin description", max: MAX_PLUGIN_DESCRIPTION });
  const version = String(args.version || "0.1.0").trim() || "0.1.0";
  if (version.length > MAX_VERSION) throw new Error("Keep the plugin version under 32 characters.");
  const skills = (Array.isArray(args.skills) ? args.skills : []).map(normalizeAuthoredSkill);
  if (!skills.length) throw new Error("Add at least one skill to the plugin.");
  const seen = new Set();
  for (const skill of skills) {
    if (seen.has(skill.name)) throw new Error(`The plugin already includes a skill named “${skill.name}”.`);
    seen.add(skill.name);
  }
  return { name, description, version, skills };
}

function catalogFromPlugin(root, name, skills) {
  const plugin = {
    id: `orbit:plugin:${savedIdPath(root)}`,
    name,
    displayName: name,
    source: { id: "orbit", label: "Outpost", scope: "user" },
    skills: skills.map((skill) => ({ id: skill.id, name: skill.name, description: skill.description })),
  };
  return catalogSkillEntries([plugin]);
}

async function writeSkillFolder(skillRoot, skill) {
  await mkdir(skillRoot, { recursive: true });
  const file = join(skillRoot, "SKILL.md");
  const source = serializeSkillDocument(skill);
  await atomicWrite(file, source);
  parseSkillDocument(source, skill.name);
  return loadStandaloneSkill(skillRoot);
}

function catalogPath(entry = {}) {
  return `${entry.id || ""} ${entry.pluginId || ""} ${entry.root || ""}`;
}

export function createPluginAuthor({ home = homedir() } = {}) {
  const pluginsRoot = outpostHomePath(home, "plugins");

  return {
    ownsPlugin(entry) {
      return [pluginsRoot, join(home, FORMER_HOME, "plugins")].some((root) => catalogPath(entry).includes(root));
    },
    async savePlugin(args = {}, { replace = false } = {}) {
      const plugin = normalizeAuthoredPlugin(args);
      const pluginRoot = join(pluginsRoot, plugin.name);
      assertInside(pluginsRoot, pluginRoot);
      const existing = await pathKind(pluginRoot);
      if (existing === "file") throw new Error(`“${plugin.name}” already exists as a file.`);
      if (existing === "directory" && !replace) {
        throw new Error(`A plugin named “${plugin.name}” already exists. Pass replace=true to rewrite it.`);
      }
      await mkdir(join(pluginRoot, "skills"), { recursive: true });
      await atomicWrite(join(pluginRoot, "plugin.json"), `${JSON.stringify({
        $schema: AGENT_PLUGIN_SCHEMA,
        name: plugin.name,
        version: plugin.version,
        description: plugin.description,
      }, null, 2)}\n`);
      const savedSkills = [];
      for (const skill of plugin.skills) {
        savedSkills.push(await writeSkillFolder(join(pluginRoot, "skills", skill.name), skill));
      }
      clearFederatedPluginCache();
      const catalog = catalogFromPlugin(pluginRoot, plugin.name, savedSkills);
      return {
        kind: "plugin",
        name: plugin.name,
        description: plugin.description,
        version: plugin.version,
        root: pluginRoot,
        replaced: existing === "directory",
        skills: catalog,
        catalog: catalog[0] || null,
      };
    },
  };
}
