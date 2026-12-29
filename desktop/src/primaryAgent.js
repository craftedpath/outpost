import { APP_NAME, FORMER_APP_NAME } from "./appIdentity.js";

export const PRIMARY_AGENT_ID = "orbit-primary";
export const PRIMARY_AGENT_ROLE = "primary";
export const PRIMARY_AGENT_VERSION = 1;

const LEGACY_PRIMARY_AGENT_IDS = new Set(["orbit-orchestrator"]);
const LEGACY_PRIMARY_AGENT_ROLES = new Set(["orchestrator"]);
const LEGACY_PRIMARY_AGENT_DEFAULTS = {
  name: "Orchestrator",
  title: "Workspace lead",
  role: "Help the user set up their Outpost workspace, create and configure the right teammates, assign work to the best teammate, coordinate shared work, and bring the results back into one clear answer. Use Outpost's workspace tools instead of sending the user to settings when you can make the change yourself.",
};

export const PRIMARY_AGENT_DEFAULTS = {
  id: PRIMARY_AGENT_ID,
  name: "Outpost",
  title: "Your agent",
  role: "Work the user's Todos and Projects directly: read the bound record, do the work, and write the result and status back. Ask only when a decision would change the outcome, and stop for approval before any external side effect. Use Outpost's workspace tools instead of sending the user to settings when you can make the change yourself.",
  color: "#f3eee6",
  shape: "cloud",
};

/**
 * The built-in agent carries the app's name. An agent saved under the former
 * name takes the new one, in its name and in an untouched default role.
 */
function withCurrentAppName(teammate) {
  const formerRole = PRIMARY_AGENT_DEFAULTS.role.replaceAll(APP_NAME, FORMER_APP_NAME);
  return {
    ...teammate,
    ...(String(teammate.name || "").trim() === FORMER_APP_NAME ? { name: PRIMARY_AGENT_DEFAULTS.name } : {}),
    ...(String(teammate.role || "").trim() === formerRole ? { role: PRIMARY_AGENT_DEFAULTS.role } : {}),
  };
}

export function isPrimaryAgent(teammate) {
  const role = teammate?.workspaceRole;
  return role === PRIMARY_AGENT_ROLE || LEGACY_PRIMARY_AGENT_ROLES.has(role);
}

export function isReservedPrimaryAgentId(id) {
  return id === PRIMARY_AGENT_ID || LEGACY_PRIMARY_AGENT_IDS.has(id);
}

export function withoutPrimaryAgentRole(teammate) {
  const {
    workspaceRole: _workspaceRole,
    primaryAgentVersion: _primaryAgentVersion,
    orchestratorVersion: _legacyVersion,
    ...rest
  } = teammate;
  return rest;
}

function storedVersion(teammate) {
  return teammate.primaryAgentVersion ?? teammate.orchestratorVersion;
}

/**
 * Legacy workspaces shipped with the "Orchestrator" defaults. Replace those exact
 * defaults with Outpost's, but keep anything the user customized.
 */
export function migrateLegacyPrimaryAgentDefaults(teammate) {
  if (!isLegacyPrimaryAgent(teammate)) return teammate;
  const next = { ...teammate };
  if (String(teammate.name || "").trim() === LEGACY_PRIMARY_AGENT_DEFAULTS.name) next.name = PRIMARY_AGENT_DEFAULTS.name;
  if (String(teammate.title || "").trim() === LEGACY_PRIMARY_AGENT_DEFAULTS.title) next.title = PRIMARY_AGENT_DEFAULTS.title;
  if (String(teammate.role || "").trim() === LEGACY_PRIMARY_AGENT_DEFAULTS.role) next.role = PRIMARY_AGENT_DEFAULTS.role;
  return next;
}

function isLegacyPrimaryAgent(teammate) {
  if (teammate?.primaryAgentVersion !== undefined) return false;
  return LEGACY_PRIMARY_AGENT_ROLES.has(teammate?.workspaceRole) || teammate?.orchestratorVersion !== undefined;
}

export function ensurePrimaryAgent(teammates = [], createPrimaryAgent) {
  const list = Array.isArray(teammates) ? teammates : [];
  let found = false;
  const normalized = list.map((teammate) => {
    const matchesRole = isPrimaryAgent(teammate);
    const matchesReservedId = isReservedPrimaryAgentId(teammate?.id);
    if (!matchesRole && !matchesReservedId) return teammate;
    if (found) return matchesRole ? withoutPrimaryAgentRole(teammate) : teammate;
    found = true;
    const needsDefaultAppearance = storedVersion(teammate) !== PRIMARY_AGENT_VERSION;
    const { orchestratorVersion: _legacyVersion, ...rest } = withCurrentAppName(migrateLegacyPrimaryAgentDefaults(teammate));
    return {
      ...rest,
      ...(needsDefaultAppearance ? {
        color: PRIMARY_AGENT_DEFAULTS.color,
        shape: PRIMARY_AGENT_DEFAULTS.shape,
      } : {}),
      workspaceRole: PRIMARY_AGENT_ROLE,
      primaryAgentVersion: PRIMARY_AGENT_VERSION,
    };
  });
  if (found) return normalized;
  if (typeof createPrimaryAgent !== "function") throw new Error("Create the Outpost primary agent before loading this workspace.");
  return [
    {
      ...createPrimaryAgent(),
      workspaceRole: PRIMARY_AGENT_ROLE,
      primaryAgentVersion: PRIMARY_AGENT_VERSION,
    },
    ...normalized,
  ];
}

export function dropExtraWorkTeammates(conversations = []) {
  const list = Array.isArray(conversations) ? conversations : [];
  const codebases = list.filter((item) => item?.kind === "codebase");
  const work = list.filter((item) => item?.kind !== "codebase" && item?.kind !== "group");
  const primary = work.find((item) => isPrimaryAgent(item) || isReservedPrimaryAgentId(item?.id)) || work[0] || null;
  return primary ? [primary, ...codebases] : codebases;
}
