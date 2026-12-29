import { createHash } from "node:crypto";
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";
import { FORMER_HOME, OUTPOST_HOME, outpostHomePath, savedIdPath } from "../outpost-home.mjs";
import { AGENT_PLUGIN_SCHEMA, loadStandaloneSkill, pluginMcpCatalog } from "./agent-plugins.mjs";

const SKIP_DIRECTORIES = new Set([".git", "node_modules", ".remote-plugin-install-staging"]);
const DISCOVERY_TTL_MS = 2_000;
let cached = null;
let cachedAt = 0;

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function bundledSkillsRoot(bundledRoot = "") {
  return bundledRoot ? join(bundledRoot, OUTPOST_HOME, "skills") : "";
}

/** Official plugins that ship inside the app bundle and update with Outpost releases. */
export function bundledPluginsRoot(bundledRoot = "") {
  return bundledRoot ? join(bundledRoot, OUTPOST_HOME, "plugins") : "";
}

function skillSourceDefinitions({ home = homedir(), workspace = process.cwd(), bundledRoot = "" } = {}) {
  const outpostPaths = [join(workspace, OUTPOST_HOME, "skills"), join(workspace, FORMER_HOME, "skills")];
  const bundled = bundledSkillsRoot(bundledRoot);
  if (bundled && !outpostPaths.includes(bundled)) outpostPaths.push(bundled);
  return [
    { id: "agents", label: ".agents", paths: [join(home, ".agents", "skills"), join(workspace, ".agents", "skills")] },
    { id: "orbit", label: "Outpost", paths: outpostPaths, bundledRoot: bundled },
  ];
}

function pluginSourceDefinitions({ home = homedir(), workspace = process.cwd(), bundledRoot = "" } = {}) {
  const outpostPaths = [outpostHomePath(home, "plugins"), join(workspace, OUTPOST_HOME, "plugins"), join(workspace, FORMER_HOME, "plugins")];
  const bundled = bundledPluginsRoot(bundledRoot);
  if (bundled && !outpostPaths.includes(bundled)) outpostPaths.push(bundled);
  return [
    { id: "orbit", label: "Outpost", paths: outpostPaths, bundledRoot: bundled },
    { id: "codex", label: "Codex", paths: [join(home, ".codex", "plugins", "cache"), join(workspace, ".codex", "plugins")] },
    { id: "claude", label: "Claude Code", paths: [join(home, ".claude", "plugins", "cache"), join(workspace, ".claude", "plugins")] },
    { id: "cursor", label: "Cursor", paths: [join(home, ".cursor", "plugins", "local"), join(home, ".cursor", "plugins", "cache"), join(workspace, ".cursor", "plugins")] },
  ];
}

async function isDirectory(path) {
  try { return (await lstat(path)).isDirectory(); } catch { return false; }
}

async function isFile(path) {
  try { return (await lstat(path)).isFile(); } catch { return false; }
}

function scopeFor(path, workspace) {
  const rel = relative(resolve(workspace), path);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== "..") ? "workspace" : "user";
}

function publicSkill(skill) {
  const { instructions: _instructions, ...rest } = skill;
  return rest;
}

function skillFingerprint(skill) {
  return createHash("sha256").update(`${skill.name}\0${skill.description}\0${skill.instructions}`).digest("hex");
}

function emptyMcp() {
  return { present: false, valid: false, supported: false, serverCount: 0, servers: [] };
}

export function isInternalOutpostSkill(plugin = {}) {
  return plugin.kind === "skill"
    && plugin.federated === true
    && plugin.source?.id === "orbit"
    && plugin.source?.scope === "workspace";
}

async function loadSkillDirectories(skillsRoot, source, workspace, issues) {
  if (!(await isDirectory(skillsRoot))) return [];
  const entries = await readdir(skillsRoot, { withFileTypes: true });
  const skills = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith(".") || (!entry.isDirectory() && !entry.isSymbolicLink())) continue;
    const candidate = join(skillsRoot, entry.name);
    try {
      const skill = await loadStandaloneSkill(candidate);
      const bundled = Boolean(source.bundledRoot) && scopeFor(skill.root, source.bundledRoot) === "workspace";
      skills.push({ skill, source: { id: source.id, label: source.label, scope: bundled ? "workspace" : scopeFor(skill.root, workspace) } });
    } catch (error) {
      if (error?.code !== "ENOENT") issues.push({ root: candidate, source: source.label, error: error.message });
    }
  }
  return skills;
}

async function findAgentPluginPackages(root, depth = 0, found = []) {
  if (depth > 7 || !(await isDirectory(root))) return found;
  let entries;
  try { entries = await readdir(root, { withFileTypes: true }); } catch { return found; }
  for (const entry of entries) {
    if (!entry.isDirectory() || SKIP_DIRECTORIES.has(entry.name) || entry.name.startsWith("plugin-backup-") || entry.name.startsWith("plugin-install-")) continue;
    const candidate = join(root, entry.name);
    const manifest = join(candidate, "plugin.json");
    if (await isFile(manifest)) {
      try {
        const raw = JSON.parse(await readFile(manifest, "utf8"));
        if (raw?.$schema === AGENT_PLUGIN_SCHEMA) {
          found.push({ manifest, root: candidate });
          continue;
        }
      } catch { /* Ignore non-package JSON while walking a foreign cache. */ }
    }
    await findAgentPluginPackages(candidate, depth + 1, found);
  }
  return found;
}

async function mcpMetadata(root) {
  const candidate = join(root, "mcp.json");
  if (!(await isFile(candidate))) return emptyMcp();
  try {
    const raw = JSON.parse(await readFile(candidate, "utf8"));
    const names = isObject(raw?.mcpServers) ? Object.keys(raw.mcpServers) : [];
    const servers = names.map((name) => raw.mcpServers[name]);
    const executable = servers.length > 0 && servers.every((server) => isObject(server) && (
      (typeof server.command === "string" && server.command.trim())
      || (typeof server.url === "string" && server.url.trim())
    ));
    const valid = isObject(raw) && raw.$schema === "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json" && isObject(raw.mcpServers) && executable;
    return { present: true, valid, supported: valid, serverCount: valid ? names.length : 0, servers: valid ? names : [] };
  } catch {
    return { present: true, valid: false, supported: false, serverCount: 0, servers: [] };
  }
}

async function loadPackageSkills(root, source, workspace, issues) {
  return loadSkillDirectories(join(root, "skills"), source, workspace, issues);
}

function stringList(value, limit) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim()).slice(0, limit) : [];
}

/** Display-only plugin page metadata. Only bundled plugins can claim a connection. */
function pluginDetails(raw, metadata) {
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  const author = isObject(raw.author) ? text(raw.author.name) : text(raw.author);
  return {
    shortDescription: text(metadata.shortDescription),
    longDescription: text(metadata.longDescription),
    examplePrompts: stringList(metadata.examplePrompts, 3),
    category: text(metadata.category),
    developer: text(metadata.developer) || author,
    capabilities: stringList(metadata.capabilities, 6),
    website: /^https?:\/\//i.test(text(raw.homepage)) ? text(raw.homepage) : "",
  };
}

async function loadStandardPackage(candidate, source, workspace, issues) {
  const root = await realpath(candidate.root);
  const raw = JSON.parse(await readFile(candidate.manifest, "utf8"));
  const metadata = isObject(raw.outpost) ? raw.outpost : isObject(raw.orbit) ? raw.orbit : {};
  const packagedSkills = await loadPackageSkills(root, source, workspace, issues);
  const skills = packagedSkills.map(({ skill }) => skill);
  const bundledRoot = source.bundledRoot ? await realpath(source.bundledRoot).catch(() => source.bundledRoot) : "";
  const bundled = Boolean(bundledRoot) && scopeFor(root, bundledRoot) === "workspace";
  const sourceInfo = { id: source.id, label: source.label, scope: bundled ? "workspace" : scopeFor(root, workspace) };
  return {
    id: `${source.id}:plugin:${savedIdPath(root)}`,
    name: raw.name || basename(root),
    displayName: (bundled && typeof metadata.displayName === "string" && metadata.displayName) || raw.name || basename(root),
    version: typeof raw.version === "string" ? raw.version : "",
    description: typeof raw.description === "string" ? raw.description : "",
    homepage: raw.homepage || raw.repository || "",
    root,
    enabled: true,
    managed: false,
    bundled,
    /** Official bundled plugins may name the account connection their tools need, such as "google:drive". */
    connection: bundled && typeof metadata.connection === "string" ? metadata.connection : "",
    details: pluginDetails(raw, metadata),
    federated: true,
    format: "agent-plugins",
    source: sourceInfo,
    sources: [sourceInfo],
    skills: skills.map(publicSkill),
    skillInstructions: skills.map(({ id, root: skillRoot, file, name, description, alwaysApply, instructions }) => ({ id, root: skillRoot, file, name, description, alwaysApply, instructions })),
    mcp: await mcpMetadata(root),
    issues: [],
  };
}

function mergeSources(target, incoming) {
  const seen = new Set(target.sources.map((item) => `${item.id}:${item.scope}`));
  for (const source of incoming.sources) if (!seen.has(`${source.id}:${source.scope}`)) target.sources.push(source);
  return target;
}

function deduplicate(plugins) {
  const result = [];
  const standaloneByFingerprint = new Map();
  const packagesByRoot = new Map();
  for (const plugin of plugins) {
    if (plugin.kind === "skill") {
      const existing = standaloneByFingerprint.get(plugin.fingerprint);
      if (existing) mergeSources(existing, plugin);
      else { standaloneByFingerprint.set(plugin.fingerprint, plugin); result.push(plugin); }
      continue;
    }
    const existing = packagesByRoot.get(plugin.root);
    if (!existing) { packagesByRoot.set(plugin.root, plugin); result.push(plugin); continue; }
    mergeSources(existing, plugin);
    if (String(plugin.version).localeCompare(String(existing.version), undefined, { numeric: true }) > 0) {
      const index = result.indexOf(existing);
      result[index] = mergeSources(plugin, existing);
      packagesByRoot.set(plugin.root, result[index]);
    }
  }
  return result.sort((a, b) => a.source.label.localeCompare(b.source.label) || (a.displayName || a.name).localeCompare(b.displayName || b.name));
}

let cachedBundledRoot = "";

export async function discoverFederatedPlugins({ home = homedir(), workspace = process.cwd(), bundledRoot = "", fresh = false } = {}) {
  if (!fresh && cached && Date.now() - cachedAt < DISCOVERY_TTL_MS && home === homedir() && workspace === process.cwd() && bundledRoot === cachedBundledRoot) return cached;
  cachedBundledRoot = bundledRoot;
  const issues = [];
  const plugins = [];
  const sourceCounts = new Map();

  function addSource(source, pluginCount = 0) {
    const current = sourceCounts.get(source.id) || { id: source.id, label: source.label, count: 0, mcpCount: 0 };
    current.count += pluginCount;
    sourceCounts.set(source.id, current);
  }

  for (const source of skillSourceDefinitions({ home, workspace, bundledRoot })) {
    const before = plugins.length;
    for (const skillsRoot of source.paths) {
      for (const { skill, source: sourceInfo } of await loadSkillDirectories(skillsRoot, source, workspace, issues)) {
        plugins.push({
          id: `${source.id}:skill:${savedIdPath(skill.root)}`,
          name: skill.name,
          displayName: skill.name,
          description: skill.description,
          root: skill.root,
          enabled: true,
          managed: false,
          federated: true,
          kind: "skill",
          format: "skill",
          source: sourceInfo,
          sources: [sourceInfo],
          skills: [publicSkill(skill)],
          skillInstructions: [{ id: skill.id, root: skill.root, file: skill.file, name: skill.name, description: skill.description, alwaysApply: skill.alwaysApply, instructions: skill.instructions }],
          fingerprint: skillFingerprint(skill),
          mcp: emptyMcp(),
          issues: [],
        });
      }
    }
    addSource(source, plugins.length - before);
  }

  for (const source of pluginSourceDefinitions({ home, workspace, bundledRoot })) {
    const before = plugins.length;
    for (const pluginsRoot of source.paths) {
      for (const candidate of await findAgentPluginPackages(pluginsRoot)) {
        try { plugins.push(await loadStandardPackage(candidate, source, workspace, issues)); }
        catch (error) { issues.push({ root: candidate.root, source: source.label, error: error.message }); }
      }
    }
    addSource(source, plugins.length - before);
  }

  const deduped = deduplicate(plugins).map(({ fingerprint: _fingerprint, ...plugin }) => plugin);
  const sources = [...sourceCounts.values()]
    .map((source) => ({
      ...source,
      count: deduped.filter((plugin) => plugin.sources.some((item) => item.id === source.id)).length,
      mcpCount: deduped.filter((plugin) => plugin.sources.some((item) => item.id === source.id) && plugin.mcp?.supported).reduce((total, plugin) => total + (plugin.mcp.serverCount || 0), 0),
    }))
    .filter((source) => source.count > 0 || source.mcpCount > 0);
  /** Supported mcp.json servers become MCP records so Plugins and the runtime can list them. */
  const mcps = pluginMcpCatalog(deduped.filter((plugin) => plugin.enabled !== false && plugin.mcp?.supported));
  const result = { plugins: deduped, mcps, errors: issues.slice(0, 30), sources };
  if (home === homedir() && workspace === process.cwd()) { cached = result; cachedAt = Date.now(); }
  return result;
}

export function clearFederatedPluginCache() {
  cached = null;
  cachedAt = 0;
}
