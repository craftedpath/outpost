function text(value) {
  return String(value || "").trim();
}

export function normalizeWorkspaceSkill(skill = {}) {
  const id = text(skill.id);
  const providerId = text(skill.providerId || skill.provider_id);
  const name = text(skill.name);
  const fileId = text(skill.file?.id);
  if (!id || !providerId || !name || !fileId) return null;

  return {
    id,
    providerId,
    name,
    title: text(skill.title) || name,
    description: text(skill.description),
    archivable: skill.archivable !== false,
    file: {
      id: fileId,
      path: text(skill.file?.path) || "SKILL.md",
      revision: Math.max(1, Number(skill.file?.revision) || 1),
      ...(typeof skill.file?.content === "string" ? { content: skill.file.content } : {}),
    },
  };
}

export function normalizeWorkspaceSkills(skills = []) {
  return (Array.isArray(skills) ? skills : [])
    .map(normalizeWorkspaceSkill)
    .filter(Boolean)
    .sort((left, right) => left.title.localeCompare(right.title));
}

export function workspaceSkillEditableFields(skill = {}) {
  const content = String(skill.file?.content || "");
  const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const metadata = frontmatter?.[1] || "";
  let instructions = frontmatter ? content.slice(frontmatter[0].length).trim() : content.trim();
  const lines = instructions.split(/\r?\n/);

  if (/^#\s+\S/.test(lines[0] || "")) {
    instructions = lines.slice(1).join("\n").trim();
  }

  return {
    description: text(skill.description),
    instructions,
    alwaysApply: /^always-apply:\s*true\s*$/im.test(metadata),
  };
}

export function workspaceSkillMatchesQuery(skill, query = "") {
  const needle = text(query).toLowerCase();
  if (!needle) return true;
  return `${skill.title} ${skill.name} ${skill.description} Outpost workspace revision ${skill.file.revision}`.toLowerCase().includes(needle);
}

export function localSkillDuplicatesWorkspace(plugin, workspaceSkills = []) {
  const names = new Set((Array.isArray(workspaceSkills) ? workspaceSkills : []).map((skill) => skill.name.toLowerCase()));
  const candidates = [plugin?.name, plugin?.displayName, ...(Array.isArray(plugin?.skills) ? plugin.skills.map((skill) => skill?.name) : [])]
    .map((value) => text(value).toLowerCase())
    .filter(Boolean);
  return candidates.some((name) => names.has(name));
}

function localSkillHasSource(plugin, sourceId, scope = "") {
  return (Array.isArray(plugin?.sources) ? plugin.sources : [])
    .some((source) => String(source?.id || "").toLowerCase() === sourceId && (!scope || source?.scope === scope));
}

export function groupLocalSkillsBySource(plugins = []) {
  const groups = { agents: [], other: [] };

  for (const plugin of Array.isArray(plugins) ? plugins : []) {
    if (localSkillHasSource(plugin, "agents")) {
      groups.agents.push(plugin);
    } else if (!localSkillHasSource(plugin, "orbit")) {
      groups.other.push(plugin);
    }
  }

  return groups;
}

export function localSkillDirectoryLabels(plugins = [], sourceId = "") {
  const normalizedSourceId = text(sourceId).toLowerCase();
  if (!normalizedSourceId || normalizedSourceId === "orbit") return [];

  const directories = new Set();
  for (const plugin of Array.isArray(plugins) ? plugins : []) {
    for (const source of Array.isArray(plugin?.sources) ? plugin.sources : []) {
      if (text(source?.id).toLowerCase() !== normalizedSourceId) continue;
      const directory = `.${normalizedSourceId}/skills`;
      directories.add(source?.scope === "workspace" ? directory : `~/${directory}`);
    }
  }

  return [...directories];
}
