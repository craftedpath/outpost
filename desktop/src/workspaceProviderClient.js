async function jsonRequest(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { Accept: "application/json", ...(options.headers || {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || payload.message || `Workspace request failed (${response.status}).`);
  return payload;
}

function desktop() {
  return globalThis.window?.outpost;
}

function canUseLocalApi() {
  return /^https?:$/.test(globalThis.window?.location?.protocol || "");
}

function isMissingDesktopHandler(error) {
  return /No handler registered for ['"]outpost:(?:workspace-provider-status|workspace-provider-catalog|list-workspace-projects|list-workspace-today|get-workspace-project|get-canvas-placement|place-canvas-in-project|get-workspace-memory|save-workspace-memory|routine-triggers|google-connections|connect-google|disconnect-google|slack-connections|connect-slack|disconnect-slack|list-workspace-skills|get-workspace-skill|save-workspace-skill|delete-workspace-skill|list-learning-proposals|create-learning-proposal|review-learning-proposal|get-database|list-database-records|get-database-record|create-database-record|update-database-record|relate-database-record|unrelate-database-record|update-database|add-database-property|update-database-property|update-database-layout|create-database|create-relation-type|delete-database-record|publish-database-record-form|unpublish-database-record-form|update-database-record-form-destinations)['"]/i.test(String(error?.message || error || ""));
}

async function desktopOrLocal(method, args, path, options) {
  const invoke = desktop()?.[method];
  if (!invoke) return jsonRequest(path, options);
  try {
    return await invoke(...args);
  } catch (error) {
    if (isMissingDesktopHandler(error)) {
      if (canUseLocalApi()) return jsonRequest(path, options);
      throw new Error("Restart Outpost to finish loading workspace support.");
    }
    // Show the server's own words, such as a plan limit, without Electron's IPC prefix.
    throw new Error(String(error?.message || error || "").replace(/^Error invoking remote method '[^']+':\s*(?:\w*Error:\s*)?/, ""));
  }
}

export function getWorkspaceProviderStatus() {
  return desktopOrLocal("workspaceProviderStatus", [], "/api/workspace-provider/status");
}

export function getWorkspaceProviderCatalog() {
  return desktopOrLocal("workspaceProviderCatalog", [], "/api/workspace-provider/catalog");
}

export function listWorkspaceProjects() {
  return desktopOrLocal("listWorkspaceProjects", [], "/api/workspace-provider/projects");
}

export function listWorkspaceToday() {
  return desktopOrLocal("listWorkspaceToday", [], "/api/workspace-provider/today");
}

export function listMits() {
  return desktopOrLocal("listMits", [], "/api/workspace-provider/mits");
}

export function setMit(recordId, rank, providerId = "") {
  return desktopOrLocal("setMit", [{ recordId, rank, providerId }], `/api/workspace-provider/mits/${encodeURIComponent(recordId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rank, providerId }),
  });
}

export function removeMit(recordId, providerId = "") {
  return desktopOrLocal("removeMit", [{ recordId, providerId }], `/api/workspace-provider/mits/${encodeURIComponent(recordId)}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerId }),
  });
}

export function completeMit(recordId, completed, providerId = "") {
  return desktopOrLocal("completeMit", [{ recordId, completed, providerId }], `/api/workspace-provider/mits/${encodeURIComponent(recordId)}/completion`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ completed, providerId }),
  });
}

export function createMit(title, rank, providerId = "") {
  return desktopOrLocal("createMit", [{ title, rank, providerId }], "/api/workspace-provider/mits", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, rank, providerId }),
  });
}

export function getWorkspaceProject(providerId, projectId) {
  const path = `/api/workspace-provider/projects/${encodeURIComponent(providerId)}/${encodeURIComponent(projectId)}`;
  return desktopOrLocal("getWorkspaceProject", [{ providerId, projectId }], path);
}

export function getCanvasPlacement(canvasId) {
  const path = `/api/workspace-provider/canvases/${encodeURIComponent(canvasId)}`;
  return desktopOrLocal("getCanvasPlacement", [canvasId], path);
}

export function placeCanvasInProject(projectId, canvasId, title = "") {
  const path = `/api/workspace-provider/projects/${encodeURIComponent(projectId)}/canvases`;
  return desktopOrLocal("placeCanvasInProject", [projectId, canvasId, title], path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ canvasId, title }),
  });
}

export function getWorkspaceMemory(providerId = "", { recordIds = [], entryId = "" } = {}) {
  const params = new URLSearchParams();
  if (providerId) params.set("providerId", providerId);
  if (entryId) params.set("entry", entryId);
  for (const id of recordIds) params.append("records[]", id);
  const query = params.size ? `?${params}` : "";
  return desktopOrLocal("getWorkspaceMemory", [{ providerId, ...(recordIds.length ? { recordIds } : {}), ...(entryId ? { entryId } : {}) }], `/api/workspace-provider/memory${query}`);
}

export function saveWorkspaceMemory(providerId, attributes) {
  return desktopOrLocal("saveWorkspaceMemory", [{ providerId, attributes }], "/api/workspace-provider/memory", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerId, attributes }),
  });
}

/**
 * One call for webhook and form triggers: `{ action, id, attributes, triggerIds, eventId, result }`
 * with action list, create, get, update, delete, claim, or complete.
 */
export function routineTriggers(request = {}) {
  return desktopOrLocal("routineTriggers", [request], "/api/workspace-provider/routine-triggers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function listWorkspaceSkills(providerId = "") {
  const query = providerId ? `?providerId=${encodeURIComponent(providerId)}` : "";
  return desktopOrLocal("listWorkspaceSkills", [{ providerId }], `/api/workspace-provider/skills${query}`);
}

export function getWorkspaceSkill(providerId, skillId) {
  const path = `/api/workspace-provider/skills/${encodeURIComponent(providerId)}/${encodeURIComponent(skillId)}`;
  return desktopOrLocal("getWorkspaceSkill", [{ providerId, skillId }], path);
}

export function saveWorkspaceSkill(providerId, attributes) {
  return desktopOrLocal("saveWorkspaceSkill", [{ providerId, attributes }], "/api/workspace-provider/skills", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerId, attributes }),
  });
}

export function deleteWorkspaceSkill(providerId, skillId, revision) {
  const path = `/api/workspace-provider/skills/${encodeURIComponent(providerId)}/${encodeURIComponent(skillId)}`;
  return desktopOrLocal("deleteWorkspaceSkill", [{ providerId, skillId, revision }], path, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision }),
  });
}

export function listLearningProposals(status = "pending", providerId = "") {
  const params = new URLSearchParams({ status });
  if (providerId) params.set("providerId", providerId);
  return desktopOrLocal("listLearningProposals", [{ providerId, status }], `/api/workspace-provider/learning-proposals?${params}`);
}

export function createLearningProposal(providerId, attributes) {
  return desktopOrLocal("createLearningProposal", [{ providerId, attributes }], "/api/workspace-provider/learning-proposals", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerId, attributes }),
  });
}

export function reviewLearningProposal(providerId, proposalId, decision) {
  const path = `/api/workspace-provider/learning-proposals/${encodeURIComponent(providerId)}/${encodeURIComponent(proposalId)}/review`;
  return desktopOrLocal("reviewLearningProposal", [{ providerId, proposalId, decision }], path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decision }),
  });
}

/** Approves or skips a proposed change to a skill in the user's own plugins. Only the desktop app can write those files. */
export async function reviewLocalSkillProposal(proposal, decision) {
  const invoke = desktop()?.reviewLocalSkillProposal;
  if (!invoke) throw new Error("Open Outpost on this Mac to review changes to local plugin skills.");
  return invoke({ proposal, decision });
}

export function getDatabase(providerId, database) {
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}`;
  return desktopOrLocal("getDatabase", [{ providerId, database }], path);
}

export function listDatabaseRecords(providerId, database, search = "") {
  const query = search ? `?search=${encodeURIComponent(search)}` : "";
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}/records${query}`;
  return desktopOrLocal("listDatabaseRecords", [{ providerId, database, search }], path);
}

export function getDatabaseRecord(providerId, database, recordId, options = {}) {
  const query = new URLSearchParams(options).toString();
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}/records/${encodeURIComponent(recordId)}${query ? `?${query}` : ""}`;
  return desktopOrLocal("getDatabaseRecord", [{ providerId, database, recordId, options }], path);
}

export function createDatabaseRecord(providerId, database, { title, data } = {}) {
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}/records`;
  return desktopOrLocal("createDatabaseRecord", [{ providerId, database, title, data }], path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, data }),
  });
}

export function updateDatabaseRecord(providerId, database, recordId, { title, data, revision } = {}) {
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}/records/${encodeURIComponent(recordId)}`;
  return desktopOrLocal("updateDatabaseRecord", [{ providerId, database, recordId, title, data, revision }], path, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, data, revision }),
  });
}

export function relateDatabaseRecord(providerId, database, recordId, { relationTypeId, targetRecordId } = {}) {
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}/records/${encodeURIComponent(recordId)}/relations`;
  return desktopOrLocal("relateDatabaseRecord", [{ providerId, database, recordId, relationTypeId, targetRecordId }], path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ relationTypeId, targetRecordId }),
  });
}

export function unrelateDatabaseRecord(providerId, database, recordId, relationId) {
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}/records/${encodeURIComponent(recordId)}/relations/${encodeURIComponent(relationId)}`;
  return desktopOrLocal("unrelateDatabaseRecord", [{ providerId, database, recordId, relationId }], path, { method: "DELETE" });
}

export function updateDatabase(providerId, database, attributes = {}) {
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}`;
  return desktopOrLocal("updateDatabase", [{ providerId, database, attributes }], path, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(attributes),
  });
}

export function addDatabaseProperty(providerId, database, attributes = {}) {
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}/properties`;
  return desktopOrLocal("addDatabaseProperty", [{ providerId, database, attributes }], path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(attributes),
  });
}

export function updateDatabaseProperty(providerId, database, propertyId, attributes = {}) {
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}/properties/${encodeURIComponent(propertyId)}`;
  return desktopOrLocal("updateDatabaseProperty", [{ providerId, database, propertyId, attributes }], path, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(attributes),
  });
}

export function updateDatabaseLayout(providerId, database, sections = []) {
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}/layout`;
  return desktopOrLocal("updateDatabaseLayout", [{ providerId, database, sections }], path, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sections }),
  });
}

export function createDatabase(providerId, attributes = {}) {
  const path = "/api/workspace-provider/databases";
  return desktopOrLocal("createDatabase", [{ providerId, attributes }], path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerId, ...attributes }),
  });
}

export function createRelationType(providerId, database, attributes = {}) {
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}/relation-types`;
  return desktopOrLocal("createRelationType", [{ providerId, database, attributes }], path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(attributes),
  });
}

export function publishDatabaseRecordForm(providerId, database, recordId) {
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}/records/${encodeURIComponent(recordId)}/form-publication`;
  return desktopOrLocal("publishDatabaseRecordForm", [{ providerId, database, recordId }], path, { method: "PUT" });
}

export function unpublishDatabaseRecordForm(providerId, database, recordId) {
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}/records/${encodeURIComponent(recordId)}/form-publication`;
  return desktopOrLocal("unpublishDatabaseRecordForm", [{ providerId, database, recordId }], path, { method: "DELETE" });
}

export function updateDatabaseRecordFormDestinations(providerId, database, recordId, destinations = []) {
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}/records/${encodeURIComponent(recordId)}/form-destinations`;
  return desktopOrLocal("updateDatabaseRecordFormDestinations", [{ providerId, database, recordId, destinations }], path, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ destinations }),
  });
}

export function deleteDatabaseRecord(providerId, database, recordId, revision) {
  const path = `/api/workspace-provider/databases/${encodeURIComponent(providerId)}/${encodeURIComponent(database)}/records/${encodeURIComponent(recordId)}`;
  return desktopOrLocal("deleteDatabaseRecord", [{ providerId, database, recordId, revision }], path, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision }),
  });
}
