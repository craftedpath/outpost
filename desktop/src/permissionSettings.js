import { permissionReviewRuntimes } from "../electron/ai/permission-review.mjs";
import { DECISION_ALLOW, DECISION_ASK, DECISION_DENY, EFFECT, PROFILE_FOLDER, RULE_ACTIONS, modeDecisions } from "./toolPolicyTable.js";

/** The action rules Settings lists. The sandbox rule shows only while the sandbox is on. */
export function permissionActions({ sandbox = false } = {}) {
  return RULE_ACTIONS.filter((action) => action.effect !== EFFECT.Unsandboxed || sandbox);
}

const GRANT_GROUPS = [
  { id: "commands", title: "Commands", kinds: ["exec", "git-commit"] },
  { id: "files", title: "Files", kinds: ["write", "read-outside"] },
  { id: "tools", title: "Connected tools", kinds: ["tool"] },
];

/**
 * Saved approvals grouped for Settings: commands, files, then connected
 * tools. Each grant's kind is the first part of its scoped key.
 *
 * @param {{key: string, label: string}[]} grants
 * @returns {{id: string, title: string, grants: {key: string, label: string}[]}[]}
 */
export function groupGrants(grants = []) {
  const known = new Set(GRANT_GROUPS.flatMap((group) => group.kinds));
  const groups = GRANT_GROUPS.map((group) => ({ ...group, grants: grants.filter((grant) => group.kinds.includes(String(grant.key).split("|")[0])) }));
  const other = grants.filter((grant) => !known.has(String(grant.key).split("|")[0]));
  return [...groups, { id: "other", title: "Other", grants: other }].filter((group) => group.grants.length);
}

const READ_EFFECTS = new Set([EFFECT.Network, EFFECT.WorkspaceRead, EFFECT.Read]);

/** A server's tools, reads first, then tools that change something. */
export function groupServerTools(tools = []) {
  const reads = tools.filter((tool) => READ_EFFECTS.has(tool.effect));
  const changes = tools.filter((tool) => !READ_EFFECTS.has(tool.effect));
  return [
    { id: "reads", title: "Reads", tools: reads },
    { id: "changes", title: "Changes", tools: changes },
  ].filter((group) => group.tools.length);
}

const OUTCOMES = { [DECISION_ALLOW]: "run", [DECISION_ASK]: "ask", [DECISION_DENY]: "are blocked" };

/** What a server's tools do in this mode, in a few words: "5 tools · reads run, changes ask". */
export function serverToolSummary(tools = [], { mode, serverRule = "" } = {}) {
  const count = `${tools.length} ${tools.length === 1 ? "tool" : "tools"}`;
  if (OUTCOMES[serverRule]) return `${count} · all ${OUTCOMES[serverRule]}`;
  const parts = groupServerTools(tools).map((group) => {
    const decisions = new Set(group.tools.map((tool) => modeDecisions(PROFILE_FOLDER, tool.effect)[mode]));
    return `${group.title.toLowerCase()} ${decisions.size === 1 ? OUTCOMES[[...decisions][0]] : "mostly ask"}`;
  });
  return [count, parts.join(", ")].filter(Boolean).join(" · ");
}

/**
 * Settings' connected servers joined with the tools runs have listed. A
 * catalog server matches by its plugin id or server id. Servers only known
 * from runs, such as Outpost's own workspace server, are added after the rest.
 *
 * @param {{id: string, name: string, sourceLabel?: string}[]} servers
 * @param {Record<string, {id: string, pluginId?: string, name: string, tools: object[]}>} catalog
 */
export function serversWithTools(servers = [], catalog = {}) {
  const cached = Object.values(catalog && typeof catalog === "object" ? catalog : {});
  const used = new Set();
  const listed = servers.map((server) => {
    const match = cached.find((entry) => entry.pluginId === server.id || entry.id === server.id);
    if (match) used.add(match.id);
    return { ...server, tools: match?.tools || null };
  });
  const extra = cached
    .filter((entry) => !used.has(entry.id) && Array.isArray(entry.tools) && entry.tools.length)
    .map((entry) => ({ id: entry.id, name: entry.name, sourceLabel: "", tools: entry.tools }));
  return [...listed, ...extra];
}

/**
 * Who reviews in Approve for me, for the default provider: the side-job
 * provider's cheapest model with its catalog label, or null when only Claude
 * Code is connected.
 *
 * @param {{providerId?: string, savedProviderIds?: string[], providerGroups?: {id: string, label: string, models?: {value: string, label: string}[]}[]}} connection
 * @returns {{provider: string, model: string}|null}
 */
export function permissionReviewer(connection = {}) {
  const [runtime] = permissionReviewRuntimes({ providerId: connection.providerId, status: connection });
  if (!runtime) return null;
  const group = (connection.providerGroups || []).find((item) => item.id === runtime.providerId);
  const model = (group?.models || []).find((item) => item.value === runtime.model);
  return {
    provider: group?.label || runtime.providerId,
    model: model?.label || runtime.model || "the chat's own model",
  };
}
