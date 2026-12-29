import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { savedIdPath } from "../outpost-home.mjs";
import { filterCapabilitiesForSkillAccess, filterSkillsForAccess, SKILLS_DENIED_INSTRUCTIONS, teammateSkillAccess } from "./skill-access.mjs";

export const AGENT_PLUGIN_SCHEMA = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
export const AGENT_PLUGIN_MCP_SCHEMA = "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json";

const MANIFEST_FIELDS = new Set(["$schema", "name", "version", "description", "author", "homepage", "repository", "license", "keywords", "extensions"]);
const AUTHOR_FIELDS = new Set(["name", "email", "url"]);
export const PLUGIN_NAME = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function inside(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || (!path.startsWith(`..${sep}`) && path !== ".." && !isAbsolute(path));
}

async function containedPath(root, candidate) {
  const resolved = await realpath(candidate);
  if (!inside(root, resolved)) throw new Error("Plugin file resolves outside the plugin root.");
  return resolved;
}

function assertStringField(manifest, field) {
  if (manifest[field] !== undefined && typeof manifest[field] !== "string") throw new Error(`plugin.json field “${field}” must be a string.`);
}

function validateManifest(raw) {
  if (!isObject(raw)) throw new Error("plugin.json must contain a JSON object.");
  if (raw.$schema !== AGENT_PLUGIN_SCHEMA) throw new Error("plugin.json targets an unsupported Agent Plugins schema.");
  if (typeof raw.name !== "string" || raw.name.length < 1 || raw.name.length > 64 || !PLUGIN_NAME.test(raw.name)) {
    throw new Error("plugin.json has an invalid Agent Plugins name.");
  }
  for (const field of ["version", "description", "homepage", "repository", "license"]) assertStringField(raw, field);
  if (raw.author !== undefined) {
    if (!isObject(raw.author) || Object.keys(raw.author).some((field) => !AUTHOR_FIELDS.has(field))) throw new Error("plugin.json has an invalid author object.");
    for (const value of Object.values(raw.author)) if (typeof value !== "string") throw new Error("plugin.json author values must be strings.");
  }
  if (raw.keywords !== undefined && (!Array.isArray(raw.keywords) || raw.keywords.some((value) => typeof value !== "string"))) {
    throw new Error("plugin.json keywords must be an array of strings.");
  }

  const warnings = Object.keys(raw)
    .filter((field) => !MANIFEST_FIELDS.has(field))
    .map((field) => `Ignored unknown plugin.json field “${field}”.`);
  let extensions = raw.extensions;
  if (extensions !== undefined && (!isObject(extensions) || Object.values(extensions).some((value) => !isObject(value)))) {
    warnings.push("Ignored invalid plugin.json extensions.");
    extensions = undefined;
  }
  return {
    manifest: Object.fromEntries(Object.entries(raw).filter(([field]) => MANIFEST_FIELDS.has(field) && field !== "extensions")),
    extensions: extensions || {},
    warnings,
  };
}

function truthyFrontmatter(value) {
  return /^(true|yes|1)$/i.test(String(value || "").trim());
}

export function skillAlwaysApplies(skill = {}) {
  if (skill.alwaysApply === true) return true;
  const flagged = skill.alwaysApply ?? skill["always-apply"] ?? skill.always_apply;
  if (truthyFrontmatter(flagged)) return true;
  return /\bmust always apply\b/i.test(String(skill.description || ""));
}

export function parseSkillDocument(source, folderName) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) throw new Error("SKILL.md is missing YAML frontmatter.");
  const frontmatter = Object.fromEntries(match[1].split(/\r?\n/).map((line) => {
    const index = line.indexOf(":");
    return index < 0 ? [line.trim(), ""] : [line.slice(0, index).trim(), line.slice(index + 1).trim().replace(/^['"]|['"]$/g, "")];
  }).filter(([key]) => key));
  const name = frontmatter.name || folderName;
  const description = frontmatter.description || "";
  if (!name || !description) throw new Error("SKILL.md frontmatter requires name and description.");
  return {
    name,
    description,
    alwaysApply: skillAlwaysApplies({ ...frontmatter, description }),
    instructions: match[2].trim(),
  };
}

export async function loadStandaloneSkill(skillRoot) {
  const root = await realpath(skillRoot);
  if (!(await lstat(root)).isDirectory()) throw new Error("Skill root must be a directory.");
  const file = await containedPath(root, join(root, "SKILL.md"));
  if (!(await lstat(file)).isFile()) throw new Error("Skill root must contain a regular SKILL.md file.");
  return { id: root.split(sep).at(-1), root, file, ...parseSkillDocument(await readFile(file, "utf8"), root.split(sep).at(-1)) };
}

async function discoverSkills(root, issues) {
  const skillsRootCandidate = join(root, "skills");
  let skillsRoot;
  try {
    skillsRoot = await containedPath(root, skillsRootCandidate);
    if (!(await lstat(skillsRoot)).isDirectory()) {
      issues.push({ level: "warning", component: "skills", message: "Ignored skills because skills/ is not a directory." });
      return [];
    }
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    issues.push({ level: "warning", component: "skills", message: error.message });
    return [];
  }

  const entries = await readdir(skillsRoot, { withFileTypes: true });
  const skills = [];
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    try {
      const skillRoot = await containedPath(root, join(skillsRoot, entry.name));
      const skillFile = await containedPath(root, join(skillRoot, "SKILL.md"));
      if (!(await lstat(skillFile)).isFile()) throw new Error("SKILL.md is not a regular file.");
      skills.push({ id: entry.name, root: skillRoot, file: skillFile, ...parseSkillDocument(await readFile(skillFile, "utf8"), entry.name) });
    } catch (error) {
      issues.push({ level: "warning", component: `skill:${entry.name}`, message: error?.code === "ENOENT" ? "Skipped skill without SKILL.md." : error.message });
    }
  }
  return skills;
}

async function discoverMcp(root, issues) {
  try {
    const file = await containedPath(root, join(root, "mcp.json"));
    if (!(await lstat(file)).isFile()) throw new Error("mcp.json is not a regular file.");
    const raw = JSON.parse(await readFile(file, "utf8"));
    const servers = isObject(raw?.mcpServers) ? Object.values(raw.mcpServers) : [];
    const executable = servers.every((server) => isObject(server) && (
      (typeof server.command === "string" && server.command.trim())
      || (typeof server.url === "string" && server.url.trim())
    ));
    const names = isObject(raw?.mcpServers) ? Object.keys(raw.mcpServers) : [];
    const valid = isObject(raw) && raw.$schema === AGENT_PLUGIN_MCP_SCHEMA && isObject(raw.mcpServers) && executable;
    if (!valid) issues.push({ level: "warning", component: "mcp", message: "Detected mcp.json, but it does not validate as Agent Plugins 1.0.0." });
    return { present: true, valid, supported: valid, serverCount: valid ? names.length : 0, servers: valid ? names : [] };
  } catch (error) {
    if (error?.code === "ENOENT") return { present: false, valid: false, supported: false, serverCount: 0, servers: [] };
    issues.push({ level: "warning", component: "mcp", message: error.message });
    return { present: true, valid: false, supported: false, serverCount: 0, servers: [] };
  }
}

export async function loadAgentPlugin(pluginRoot, { enabled = true } = {}) {
  const root = await realpath(pluginRoot);
  if (!(await lstat(root)).isDirectory()) throw new Error("Agent plugin root must be a directory.");
  const manifestFile = await containedPath(root, join(root, "plugin.json"));
  if (!(await lstat(manifestFile)).isFile()) throw new Error("Agent plugin root must contain a regular plugin.json file.");
  let raw;
  try {
    raw = JSON.parse(await readFile(manifestFile, "utf8"));
  } catch (error) {
    throw new Error(`Could not parse plugin.json: ${error.message}`);
  }
  const { manifest, extensions, warnings } = validateManifest(raw);
  const issues = warnings.map((message) => ({ level: "warning", component: "manifest", message }));
  const skills = await discoverSkills(root, issues);
  const mcp = await discoverMcp(root, issues);
  return {
    ...manifest,
    id: `orbit:plugin:${savedIdPath(root)}`,
    root,
    enabled,
    managed: true,
    federated: false,
    source: { id: "orbit", label: "Outpost", scope: "registered" },
    sources: [{ id: "orbit", label: "Outpost", scope: "registered" }],
    extensions,
    skills: skills.map(({ instructions: _instructions, ...skill }) => skill),
    skillInstructions: skills.map(({ id, root: skillRoot, file, name, description, alwaysApply, instructions }) => ({ id, root: skillRoot, file, name, description, alwaysApply, instructions })),
    mcp,
    issues,
  };
}

export async function loadAgentPlugins(roots = [], enabled = {}) {
  const plugins = [];
  const errors = [];
  for (const root of [...new Set(roots.map((value) => resolve(value)))]) {
    try {
      const plugin = await loadAgentPlugin(root, { enabled: enabled[root] !== false });
      plugins.push(plugin);
    } catch (error) {
      errors.push({ root, error: error.message });
    }
  }
  return { plugins, errors };
}

function searchTerms(value = "") {
  return [...new Set(String(value).toLowerCase().match(/[a-z0-9][a-z0-9+.-]{2,}/g) || [])];
}

function normalizedSkillPhrase(value = "") {
  return String(value).toLowerCase().replace(/[^a-z0-9+]+/g, " ").trim();
}

function queryClearlyNamesSkill(query = "", skillName = "") {
  const normalizedQuery = ` ${normalizedSkillPhrase(query)} `;
  const normalizedName = normalizedSkillPhrase(skillName);
  return Boolean(normalizedName) && normalizedQuery.includes(` ${normalizedName} `);
}

export function pluginMcpCatalog(plugins = []) {
  return plugins.flatMap((plugin) => (plugin.mcp?.servers || []).map((name) => ({
    id: `${plugin.id || plugin.root}:mcp:${name}`,
    name,
    source: plugin.source,
    sources: plugin.sources || (plugin.source ? [plugin.source] : []),
    scope: plugin.source?.scope || "registered",
    configured: true,
    supported: Boolean(plugin.mcp?.supported),
    pluginId: plugin.id,
  })));
}

export function mergePluginCatalogs(federated = {}, registered = {}) {
  const registeredRoots = new Set((registered.plugins || []).map((plugin) => plugin.root).filter(Boolean));
  const plugins = [
    ...(federated.plugins || []).filter((plugin) => !plugin.root || !registeredRoots.has(plugin.root)),
    ...(registered.plugins || []),
  ];
  return {
    plugins,
    mcps: pluginMcpCatalog(plugins),
    errors: [...(registered.errors || []), ...(federated.errors || [])],
    sources: federated.sources || [],
  };
}

function resolvedAgentPluginSkillContext(plugins = [], query = "", capabilities = [], access) {
  const policy = teammateSkillAccess(access);
  if (!policy.skillsEnabled) return { instructions: SKILLS_DENIED_INSTRUCTIONS, skills: [] };
  const enabledSkills = filterSkillsForAccess(plugins, policy);
  if (!enabledSkills.length) return { instructions: policy.allowedSkillIds ? SKILLS_DENIED_INSTRUCTIONS : "", skills: [] };
  const allowedCapabilities = filterCapabilitiesForSkillAccess(capabilities, plugins, policy);
  const selectedPluginIds = new Set(allowedCapabilities.filter((item) => item?.type === "plugin").map((item) => item.id));
  const selectedSkillIds = new Set(allowedCapabilities.filter((item) => item?.type === "skill").flatMap((item) => [item.id, item.skillId]));
  const terms = searchTerms(query);
  const ranked = enabledSkills.map((skill) => {
    const skillName = String(skill.name || "").toLowerCase();
    const description = skill.description.toLowerCase();
    const alwaysApply = skillAlwaysApplies(skill);
    const explicitlySelected = selectedPluginIds.has(skill.pluginId) || selectedSkillIds.has(skill.id) || selectedSkillIds.has(`${skill.pluginId}:${skill.id}`);
    const nameHit = queryClearlyNamesSkill(query, skillName);
    const score = (alwaysApply ? 20_000 : 0) + (explicitlySelected ? 10_000 : 0) + (nameHit ? 6 : 0) + terms.reduce((total, term) => total + (description.includes(term) ? 2 : 0), 0);
    return { ...skill, alwaysApply, explicitlySelected, nameHit, score };
  }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const always = ranked.filter((skill) => skill.alwaysApply);
  const selected = ranked.filter((skill) => !skill.alwaysApply && skill.explicitlySelected);
  const named = ranked.filter((skill) => !skill.alwaysApply && !skill.explicitlySelected && skill.nameHit).slice(0, 3);
  const relevant = [...always, ...selected, ...named];
  const catalog = enabledSkills
    .map((skill) => `- ${skill.name} (${skill.plugin}): ${skill.description}`)
    .join("\n")
    .slice(0, 18_000);
  const instructions = [
    "Available Agent Skills are listed below. Skills that must always apply are already included, and selected or clearly named skills are loaded in full. When another listed skill covers the task, call load_skill with its exact name before doing that work. Filesystem skills resolve relative references against their skill root. Outpost workspace skills are server-backed and their loaded revision is the source of truth.",
    `\n<available_skills>\n${catalog}\n</available_skills>`,
    ...relevant.map((skill) => skill.serverBacked
      ? `\n## Relevant skill: ${skill.name} (${skill.plugin})\nSource: Outpost workspace revision ${skill.file?.revision || 1}\nThe server-backed revision below is authoritative.\n\n${skill.description}\n\n${skill.instructions}`
      : `\n## Relevant skill: ${skill.name} (${skill.plugin})\nSource file: ${skill.file || "Unavailable"}\nSkill root: ${skill.root || "Unavailable"}\nResolve relative references, scripts, templates, and assets against this skill root. The live folder is the source of truth; read referenced files from there when needed.\n\n${skill.description}\n\n${skill.instructions}`),
  ].join("\n").slice(0, 40_000);
  return {
    instructions,
    skills: relevant.map((skill) => ({
      id: `${skill.pluginId}:${skill.id}`,
      skillId: skill.id,
      name: skill.name,
      pluginId: skill.pluginId,
      pluginName: skill.plugin,
      version: skill.pluginVersion || "",
      source: skill.source?.label || skill.sources?.[0]?.label || "Outpost",
      sourceId: skill.source?.id || skill.sources?.[0]?.id || "orbit",
      file: skill.file || "",
      content: skill.content || "",
      serverBacked: skill.serverBacked === true,
      revision: skill.file?.revision || null,
      expectedDescription: skill.description || "",
      expectedAlwaysApply: Boolean(skill.alwaysApply),
      expectedInstructions: skill.instructions || "",
      selection: skill.alwaysApply ? "always" : skill.explicitlySelected ? "selected" : "named",
      required: true,
    })),
  };
}

export function agentPluginSkillContext(plugins = [], query = "", capabilities = [], access) {
  return resolvedAgentPluginSkillContext(plugins, query, capabilities, access);
}

export function agentPluginSkillInstructions(plugins = [], query = "", capabilities = [], access) {
  return resolvedAgentPluginSkillContext(plugins, query, capabilities, access).instructions;
}

export async function verifyResolvedAgentPluginSkills(skills = []) {
  return Promise.all((Array.isArray(skills) ? skills : []).map(async (skill) => {
    const audit = {
      id: skill.id,
      skillId: skill.skillId,
      name: skill.name,
      pluginId: skill.pluginId,
      pluginName: skill.pluginName,
      version: skill.version || null,
      source: skill.source || "Outpost",
      sourceId: skill.sourceId || "orbit",
      selection: skill.selection,
      required: skill.required !== false,
    };
    try {
      const source = skill.serverBacked
        ? String(skill.content || "")
        : skill.file
          ? await readFile(skill.file, "utf8")
          : "";
      if (!source) throw new Error(skill.serverBacked ? "The live Outpost skill revision is unavailable." : "The live SKILL.md path is unavailable.");
      const live = parseSkillDocument(source, skill.skillId || skill.name);
      if (
        live.name !== skill.name
        || live.description !== skill.expectedDescription
        || live.alwaysApply !== skill.expectedAlwaysApply
        || live.instructions !== String(skill.expectedInstructions || "").trim()
      ) {
        throw new Error("The live SKILL.md changed while the run was starting.");
      }
      return { ...audit, status: "loaded" };
    } catch (error) {
      return { ...audit, status: "failed", error: error?.message || "The live SKILL.md could not be read." };
    }
  }));
}

export function agentPluginAdditionalDirectories(plugins = [], capabilities = [], access) {
  const policy = teammateSkillAccess(access);
  if (!policy.skillsEnabled) return [];
  const allowedCapabilities = filterCapabilitiesForSkillAccess(capabilities, plugins, policy);
  const selectedPluginIds = new Set(allowedCapabilities.filter((item) => item?.type === "plugin").map((item) => item.id));
  const selectedSkillIds = new Set(allowedCapabilities.filter((item) => item?.type === "skill").flatMap((item) => [item.id, item.skillId]));
  return [...new Set(filterSkillsForAccess(plugins, policy)
    .filter((skill) => selectedPluginIds.has(skill.pluginId) || selectedSkillIds.has(skill.id) || selectedSkillIds.has(`${skill.pluginId}:${skill.id}`))
    .map((skill) => skill.root || skill.pluginRoot)
    .filter(Boolean))];
}

export async function verifyAgentPluginSkills(plugins = [], capabilityId = "") {
  const selected = [];
  for (const plugin of plugins.filter((item) => item.enabled)) {
    for (const skill of plugin.skillInstructions || []) {
      if (![plugin.id, skill.id, `${plugin.id}:${skill.id}`].includes(capabilityId)) continue;
      const instructions = await readFile(skill.file, "utf8");
      if (!instructions.includes(skill.instructions.trim())) throw new Error(`Skill source for “${skill.name}” changed during verification.`);
      selected.push({ id: skill.id, name: skill.name, source: plugin.source, status: "ready" });
    }
  }
  if (!selected.length) throw new Error("No readable skill source was found for this capability.");
  return { ok: true, kind: "skill", status: "ready", skillCount: selected.length, skills: selected };
}

export function pluginDataDirectory(baseDirectory, pluginName) {
  return join(baseDirectory, "agent-plugins", pluginName);
}
