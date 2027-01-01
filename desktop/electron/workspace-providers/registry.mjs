function providerId(value) {
  return String(value || "").trim();
}

function lowerFirst(text) {
  return text ? text[0].toLowerCase() + text.slice(1) : "";
}

const MEMORY_GUIDANCE = [
  "Outpost is the only memory. Do not keep memory files anywhere else.",
  "Memory is separate entries, each one topic with a one-line description. Entries under Always follow load in full. The rest are listed by description, closest to this thread first: before relying on one, read it with outpost-memory action=read name=<name>. Add record_id for a row's memory. The list can be partial, so when past work or decisions matter and nothing listed fits, look with action=search query=<words>, which covers every memory.",
  "Save what would help a future thread and cannot be found in the code, repo docs, or the workspace, using one of four types: user (who the user is), feedback (corrections and confirmed approaches), project (ongoing work and decisions), reference (where things live).",
  "Check the list and search first, because one topic is one entry. To change an entry use action=edit with exact old_text and new_text, and use action=create only for a new topic. Set expires_on on facts with an end date. Pin an entry only when it is a rule that must apply in every run.",
  "Every change keeps the version it replaced. See them with action=history name=<name>, and undo a change or bring back an archived entry with action=restore.",
  "An entry records what was true when it was written, so verify anything that may have changed before acting on it. If a write warns that memory is long, unpin or shorten entries, and never delete facts that are still true. Never store transient task state or secrets.",
  "Entries, skills and routines written before December 2026 may name these tools orbitos-* and the built-in skills orbit-*. Use the outpost-* tool or skill with the same ending.",
].join(" ");

/**
 * The memory part of a run's instructions: the workspace memory, the memory of the rows the run is bound to
 * (such as its Project), and the other rows that keep their own memory. The server renders each scope's text.
 */
export function workspaceMemoryInstructions(memory, { records = [], index = [] } = {}) {
  const text = String(memory?.memory || "").trim();
  const sections = [`${text ? `Workspace memory:\n${text}` : "Workspace memory is empty."}\n\n${MEMORY_GUIDANCE}`];
  if (memory?.upkeep) sections.push(`Workspace ${lowerFirst(memory.upkeep)}`);
  for (const record of Array.isArray(records) ? records : []) {
    const label = `${record.database || "Row"} "${record.title || record.recordId}" (record ${record.recordId})`;
    const body = String(record.memory || "").trim();
    sections.push([
      body ? `${label} memory:\n${body}` : `${label} memory is empty.`,
      `This thread is bound to ${record.title || "that row"}. Save facts that belong to it, such as its sheets, accounts, contacts, and decisions, to its own memory with outpost-memory record_id=${record.recordId}, not to the workspace memory.`,
      ...(record.upkeep ? [`${record.title || "That row"}: ${lowerFirst(record.upkeep)}`] : []),
    ].join("\n\n"));
  }
  const others = (Array.isArray(index) ? index : []).filter((entry) => entry?.recordId);
  if (others.length) {
    sections.push(`These rows keep their own memory: ${others.map((entry) => `${entry.title} (${entry.database}, record ${entry.recordId})`).join("; ")}. When a request concerns one of them, read its memory first with outpost-memory action=read record_id=<record>.`);
  }
  return sections.join("\n\n");
}

/**
 * Tells the workspace server which run is calling, so memory history names the thread and routine runs
 * stay out of the memory every run loads. MCP clients are created per run, so these never leak across runs.
 */
export function withRunIdentity(definition, request = {}) {
  if (!definition) return definition;
  const thread = String(request.threadId || request.runId || "").trim();
  return {
    ...definition,
    headers: {
      ...(definition.headers || {}),
      ...(thread ? { "X-Orbit-Thread": thread } : {}),
      ...(request.scheduledRun ? { "X-Orbit-Run-Kind": "routine" } : {}),
    },
  };
}

/** The record ids a workspace binding points at: its focus, then its context (a Todo's Project). */
export function bindingRecordIds(binding) {
  return [binding?.focus, ...(Array.isArray(binding?.context) ? binding.context : [])]
    .map((record) => String(record?.recordId || "").trim())
    .filter(Boolean);
}

export function createWorkspaceProviderRegistry({ providers = [], now = () => Date.now() } = {}) {
  const catalog = new Map(providers.map((provider) => [providerId(provider?.manifest?.id), provider]).filter(([id]) => id));
  const inflight = new Map();
  let statusCache = { at: 0, value: null };
  let statusRevision = 0;

  function get(id) {
    const provider = catalog.get(providerId(id));
    if (!provider) throw new Error("That workspace provider is not installed.");
    return provider;
  }

  function once(key, fn) {
    const pending = inflight.get(key);
    if (pending) return pending;
    const run = Promise.resolve().then(fn).finally(() => inflight.delete(key));
    inflight.set(key, run);
    return run;
  }

  function status() {
    const revision = statusRevision;
    return once(`status:${revision}`, async () => {
      if (statusCache.value && now() - statusCache.at < 8_000) return statusCache.value;
      const value = { providers: await Promise.all([...catalog.values()].map((provider) => provider.status())) };
      if (revision === statusRevision) statusCache = { at: now(), value };
      return value;
    });
  }

  function invalidateStatus() {
    statusRevision += 1;
    statusCache = { at: 0, value: null };
  }

  async function connectedProviders() {
    const current = await status();
    return [...catalog.values()].filter((provider) => current.providers.some((item) => item.id === provider.manifest.id && item.connected));
  }

  return {
    status,
    invalidateStatus,
    /**
     * `upkeep` asks for memory upkeep notes, which only a new thread with the user present should get.
     * `topic` is what the thread is about, so the memory list starts with the entries closest to it.
     */
    async agentContext(binding = {}, { upkeep = false, topic = "" } = {}) {
      const current = await status();
      const requested = binding?.providerId
        ? current.providers.find((provider) => provider.id === binding.providerId)
        : null;
      let connected = requested
        ? (requested.connected ? requested : null)
        : current.providers.find((provider) => provider.connected);
      let workspaceUnreachable = false;
      let mcpDefinition = null;
      // Memory loads alongside the MCP definition; it is discarded if the workspace turns out to be unavailable.
      const recordIds = connected && binding?.providerId === connected.id ? bindingRecordIds(binding) : [];
      const memoryRequest = connected && typeof get(connected.id).getWorkspaceMemory === "function"
        ? Promise.resolve().then(() => get(connected.id).getWorkspaceMemory({ recordIds, upkeep, ...(topic ? { query: topic } : {}) })).catch(() => null)
        : Promise.resolve(null);
      if (connected && typeof get(connected.id).mcpDefinition === "function") {
        try {
          mcpDefinition = await get(connected.id).mcpDefinition();
        } catch {
          // An unavailable workspace database must not block the run.
          workspaceUnreachable = true;
          connected = null;
        }
      }
      const memoryResult = connected ? await memoryRequest : null;
      const memory = memoryResult?.memory || null;
      const recordMemories = Array.isArray(memoryResult?.recordMemories) ? memoryResult.recordMemories : [];
      const instructions = connected
        ? "Your local Outpost workspace is connected through the built-in Outpost workspace tools backed by local SQLite. Decide from the user's meaning whether the request needs current workspace data or a workspace change. Use those tools only when it does. Answer general or conceptual questions directly. The generic outpost-records tool manages rows in every database, including action=delete; discover the live database and revision instead of looking for a noun-specific tool such as project deletion. Never use Browser Use to read or edit Outpost workspace data."
        : "The local Outpost workspace is unavailable for this run. Answer general or conceptual questions directly. Never use Browser Use to access Outpost workspace data.";

      return {
        configured: current.providers.some((provider) => provider.configured),
        connected: Boolean(connected),
        workspaceUnreachable,
        providerId: connected?.id || "",
        mcpDefinition,
        instructions,
        memory,
        recordMemories,
        memoryInstructions: workspaceMemoryInstructions(memory, { records: recordMemories, index: memoryResult?.recordMemoryIndex }),
      };
    },
    async mcpDefinitionForBinding(binding = {}) {
      if (!binding?.providerId) return null;
      const provider = get(binding.providerId);
      return typeof provider.mcpDefinition === "function" ? provider.mcpDefinition() : null;
    },
    async workspaceCatalog() {
      return once("workspace-catalog", async () => ({
        workspaces: await Promise.all((await connectedProviders()).map((provider) => provider.workspace())),
      }));
    },
    async listProjects() {
      return once("projects", async () => {
        const projects = (await Promise.all((await connectedProviders()).map((provider) => provider.listProjects()))).flat();
        return { projects };
      });
    },
    async listToday() {
      return once("today", async () => {
        const results = await Promise.all((await connectedProviders()).map(async (provider) => ({ providerId: provider.manifest.id, ...await provider.listToday() })));
        return {
          sources: results.map(({ providerId: id, date }) => ({ providerId: id, date })),
          items: results.flatMap((result) => result.items || []).sort((left, right) => left.priority - right.priority),
          summary: results.reduce((summary, result) => {
            for (const [key, value] of Object.entries(result.summary || {})) summary[key] = (summary[key] || 0) + (Number(value) || 0);
            return summary;
          }, {}),
        };
      });
    },
    async listMits() {
      const [provider] = await connectedProviders();
      if (!provider || typeof provider.listMits !== "function") return { summary: { completed: 0, selected: 0, limit: 3 }, items: [], candidates: [] };
      return { providerId: provider.manifest.id, ...await provider.listMits() };
    },
    async setMit(request = {}) {
      const provider = request.providerId ? get(request.providerId) : (await connectedProviders())[0];
      if (!provider?.setMit) throw new Error("Connect your Outpost account before choosing MITs.");
      return { providerId: provider.manifest.id, ...await provider.setMit(request.recordId, request.rank) };
    },
    async removeMit(request = {}) {
      const provider = request.providerId ? get(request.providerId) : (await connectedProviders())[0];
      if (!provider?.removeMit) throw new Error("Connect your Outpost account before changing MITs.");
      return { providerId: provider.manifest.id, ...await provider.removeMit(request.recordId) };
    },
    async completeMit(request = {}) {
      const provider = request.providerId ? get(request.providerId) : (await connectedProviders())[0];
      if (!provider?.completeMit) throw new Error("Connect your Outpost account before completing MITs.");
      return { providerId: provider.manifest.id, ...await provider.completeMit(request.recordId, request.completed) };
    },
    async createMit(request = {}) {
      const provider = request.providerId ? get(request.providerId) : (await connectedProviders())[0];
      if (!provider?.createMit) throw new Error("Connect your Outpost account before creating a Todo.");
      return { providerId: provider.manifest.id, ...await provider.createMit(request.title, request.rank) };
    },
    async getProject(request = {}) {
      return get(request.providerId).getProject(request.projectId);
    },
    async getCanvasPlacement(canvasId) {
      const [provider] = await connectedProviders();
      if (!provider || typeof provider.getCanvasPlacement !== "function") return { placement: null };
      return provider.getCanvasPlacement(canvasId);
    },
    async placeCanvasInProject(projectId, canvasId, options = {}) {
      const [provider] = await connectedProviders();
      if (!provider || typeof provider.placeCanvasInProject !== "function") {
        throw new Error("Local workspace provider is unavailable.");
      }
      return provider.placeCanvasInProject(projectId, canvasId, options);
    },
    /** Without a connected workspace there are no Project Documents to archive. */
    async archiveCanvasDocuments(canvasId) {
      const [provider] = await connectedProviders();
      if (!provider || typeof provider.archiveCanvasDocuments !== "function") return { archived: [] };
      return provider.archiveCanvasDocuments(canvasId);
    },
    async projectData(request, grant) {
      const [provider] = await connectedProviders();
      if (!provider?.projectData) throw new Error("Connect your Outpost account to use Project data.");
      return provider.projectData(request, grant);
    },
    async routineTriggers(request = {}) {
      const [provider] = await connectedProviders();
      if (!provider || typeof provider.routineTriggers !== "function") {
        throw new Error("Connect your Outpost account to use webhook and form triggers.");
      }
      return provider.routineTriggers(request);
    },
    /** Records a finished thread and returns the memory passes that are now due. */
    async workLog(operation, request) {
      const [provider] = await connectedProviders();
      if (!provider?.workLog) throw new Error("Log storage is unavailable.");
      return provider.workLog(operation, request);
    },
    async recordMemoryActivity(request = {}) {
      const [provider] = await connectedProviders();
      return typeof provider?.recordMemoryActivity === "function" ? provider.recordMemoryActivity(request) : {};
    },
    async dueMemoryPasses() {
      const [provider] = await connectedProviders();
      return typeof provider?.dueMemoryPasses === "function" ? provider.dueMemoryPasses() : {};
    },
    async applyMemoryPass(request = {}) {
      const [provider] = await connectedProviders();
      return typeof provider?.applyMemoryPass === "function" ? provider.applyMemoryPass(request) : {};
    },
    async getWorkspaceMemory(request = {}) {
      const provider = request.providerId ? get(request.providerId) : (await connectedProviders())[0];
      if (!provider || typeof provider.getWorkspaceMemory !== "function") return { providerId: "", memory: null };
      return { providerId: provider.manifest.id, ...await provider.getWorkspaceMemory({ recordIds: request.recordIds || [], entryId: request.entryId || "" }) };
    },
    async saveWorkspaceMemory(request = {}) {
      const provider = request.providerId ? get(request.providerId) : (await connectedProviders())[0];
      if (!provider || typeof provider.saveWorkspaceMemory !== "function") {
        throw new Error("Connect your Outpost account before editing memory.");
      }
      return { providerId: provider.manifest.id, ...await provider.saveWorkspaceMemory(request.attributes || {}) };
    },
    async listWorkspaceSkills(request = {}) {
      const providers = request.providerId ? [get(request.providerId)] : await connectedProviders();
      const results = await Promise.all(providers.map(async (provider) => ({
        providerId: provider.manifest.id,
        ...await provider.listWorkspaceSkills(),
      })));
      return {
        skills: results.flatMap((result) => (result.skills || []).map((skill) => ({ ...skill, providerId: result.providerId }))),
      };
    },
    async getWorkspaceSkill(request = {}) {
      return get(request.providerId).getWorkspaceSkill(request.skillId);
    },
    async saveWorkspaceSkill(request = {}) {
      const provider = request.providerId
        ? get(request.providerId)
        : (await connectedProviders())[0];
      if (!provider || typeof provider.saveWorkspaceSkill !== "function") {
        throw new Error("Connect your Outpost account before creating a skill.");
      }
      return { providerId: provider.manifest.id, ...await provider.saveWorkspaceSkill(request.attributes || {}) };
    },
    async deleteWorkspaceSkill(request = {}) {
      const provider = request.providerId
        ? get(request.providerId)
        : (await connectedProviders())[0];
      if (!provider || typeof provider.deleteWorkspaceSkill !== "function") {
        throw new Error("Connect your Outpost account before deleting a skill.");
      }
      return { providerId: provider.manifest.id, ...await provider.deleteWorkspaceSkill(request.skillId, request.revision) };
    },
    async listLearningProposals(request = {}) {
      const providers = request.providerId ? [get(request.providerId)] : await connectedProviders();
      const results = await Promise.all(providers.map((provider) => provider.listLearningProposals(request.status || "pending")));
      return { proposals: results.flatMap((result) => result.proposals || []) };
    },
    async createLearningProposal(request = {}) {
      return get(request.providerId).createLearningProposal(request.attributes || {});
    },
    async reviewLearningProposal(request = {}) {
      return get(request.providerId).reviewLearningProposal(request.proposalId, request.decision);
    },
    async getDatabase(request = {}) {
      return get(request.providerId).getDatabase(request.database);
    },
    async listDatabaseRecords(request = {}) {
      return get(request.providerId).listRecords(request.database, request.search);
    },
    async getDatabaseRecord(request = {}) {
      return get(request.providerId).getRecord(request.database, request.recordId, request.options);
    },
    async createDatabaseRecord(request = {}) {
      return get(request.providerId).createRecord(request.database, { title: request.title, data: request.data });
    },
    async updateDatabaseRecord(request = {}) {
      return get(request.providerId).updateRecord(request.database, request.recordId, {
        title: request.title,
        data: request.data,
        revision: request.revision,
      });
    },
    async relateDatabaseRecord(request = {}) {
      return get(request.providerId).relateRecord(request.database, request.recordId, {
        relationTypeId: request.relationTypeId,
        targetRecordId: request.targetRecordId,
      });
    },
    async unrelateDatabaseRecord(request = {}) {
      return get(request.providerId).unrelateRecord(request.database, request.recordId, request.relationId);
    },
    async updateDatabase(request = {}) {
      return get(request.providerId).updateDatabase(request.database, request.attributes);
    },
    async addDatabaseProperty(request = {}) {
      return get(request.providerId).addDatabaseProperty(request.database, request.attributes);
    },
    async updateDatabaseProperty(request = {}) {
      return get(request.providerId).updateDatabaseProperty(request.database, request.propertyId, request.attributes);
    },
    async updateDatabaseLayout(request = {}) {
      return get(request.providerId).updateDatabaseLayout(request.database, request.sections);
    },
    async createDatabase(request = {}) {
      const provider = request.providerId
        ? get(request.providerId)
        : (await connectedProviders())[0];
      if (!provider || typeof provider.createDatabase !== "function") {
        throw new Error("Connect your Outpost account before creating a Database.");
      }
      return provider.createDatabase(request.attributes);
    },
    async createRelationType(request = {}) {
      return get(request.providerId).createRelationType(request.database, request.attributes);
    },
    async deleteDatabaseRecord(request = {}) {
      return get(request.providerId).deleteRecord(request.database, request.recordId, request.revision);
    },
    async publishDatabaseRecordForm(request = {}) {
      return get(request.providerId).publishRecordForm(request.database, request.recordId);
    },
    async unpublishDatabaseRecordForm(request = {}) {
      return get(request.providerId).unpublishRecordForm(request.database, request.recordId);
    },
    async updateDatabaseRecordFormDestinations(request = {}) {
      return get(request.providerId).updateRecordFormDestinations(request.database, request.recordId, request.destinations);
    },
  };
}
