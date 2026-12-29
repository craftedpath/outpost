import { currentToolName } from "./appIdentity.js";
import { TOOL_MODE_FULL, TOOL_MODE_REQUEST, TOOL_MODE_REVIEW } from "./toolMode.js";

/** A thread started in a folder the user opened, and a thread with none. They differ only in what needs a repository. */
export const PROFILE_FOLDER = "folder";
export const PROFILE_AGENT = "agent";

export const DECISION_ALLOW = "allow";
export const DECISION_ASK = "ask";
export const DECISION_DENY = "deny";

/**
 * What a tool call does, independent of which tool does it. Every call is
 * classified into exactly one effect, and the table below is the only place
 * that maps an effect to allow, ask, or deny. Settings renders this same table.
 */
export const EFFECT = {
  Read: "read",
  ReadOutside: "read-outside",
  Write: "write",
  WriteOutside: "write-outside",
  Execute: "execute",
  Unsandboxed: "unsandboxed",
  Network: "network",
  WorkspaceRead: "workspace-read",
  Workspace: "workspace",
  Browser: "browser",
  Desktop: "desktop",
  External: "external",
  Destructive: "destructive",
  Secrets: "secrets",
  Control: "control",
  GitCommit: "git-commit",
  GitWrite: "git-write",
  Protected: "protected",
};

const A = DECISION_ALLOW;
const Q = DECISION_ASK;
const D = DECISION_DENY;

/** Columns are Ask for approval, Approve for me, Full access. */
export const POLICY_MODES = [TOOL_MODE_REQUEST, TOOL_MODE_REVIEW, TOOL_MODE_FULL];
export const BASE_TABLE = {
  [EFFECT.Read]: [A, A, A],
  [EFFECT.ReadOutside]: [Q, A, A],
  [EFFECT.Write]: [Q, A, A],
  [EFFECT.WriteOutside]: [Q, Q, A],
  [EFFECT.Execute]: [Q, A, A],
  [EFFECT.Unsandboxed]: [Q, Q, A],
  [EFFECT.Network]: [Q, A, A],
  [EFFECT.WorkspaceRead]: [A, A, A],
  [EFFECT.Workspace]: [Q, A, A],
  [EFFECT.Browser]: [Q, A, A],
  [EFFECT.Desktop]: [Q, Q, A],
  [EFFECT.External]: [Q, Q, A],
  [EFFECT.Destructive]: [Q, Q, A],
  [EFFECT.Secrets]: [Q, Q, A],
  [EFFECT.Control]: [Q, Q, Q],
  [EFFECT.GitCommit]: [Q, A, A],
  [EFFECT.GitWrite]: [D, D, D],
  [EFFECT.Protected]: [D, D, D],
};

/** Every thread follows the same table, except that a thread with no folder has no repository to commit from. */
export const PROFILE_TABLES = {
  [PROFILE_FOLDER]: BASE_TABLE,
  [PROFILE_AGENT]: { ...BASE_TABLE, [EFFECT.GitCommit]: [D, D, D] },
};

/** Effects no user rule or chat grant can loosen. */
export const FLOOR_EFFECTS = new Set([EFFECT.Control, EFFECT.GitWrite, EFFECT.Protected]);
/**
 * Effects that must be approved call by call, never "for this chat". Control
 * is the exception: tool-policy grants foreground control per chat or always.
 */
export const UNGRANTABLE_EFFECTS = new Set([EFFECT.Control, EFFECT.Destructive, EFFECT.GitWrite, EFFECT.Protected]);
/**
 * Effects that may be allowed for one chat, scoped to the exact folder, file,
 * or command, but never saved for every chat.
 */
export const CHAT_ONLY_EFFECTS = new Set([EFFECT.Secrets, EFFECT.WriteOutside, EFFECT.Unsandboxed]);
/** Effects whose prompt must not be approvable with a stray Enter. */
export const RISKY_EFFECTS = new Set([...UNGRANTABLE_EFFECTS, ...CHAT_ONLY_EFFECTS]);

export const EFFECT_LABELS = {
  [EFFECT.ReadOutside]: "reading files outside the working folder",
  [EFFECT.Write]: "editing files",
  [EFFECT.WriteOutside]: "editing files outside the working folder",
  [EFFECT.Execute]: "running shell commands",
  [EFFECT.Unsandboxed]: "running shell commands outside the sandbox",
  [EFFECT.Network]: "using the internet",
  [EFFECT.Workspace]: "changing the Outpost workspace",
  [EFFECT.Browser]: "controlling the browser",
  [EFFECT.Desktop]: "controlling other apps on this Mac",
  [EFFECT.External]: "connected tools and commands that send, publish, deploy, purchase, or change something outside Outpost",
  [EFFECT.Destructive]: "destructive actions",
  [EFFECT.Secrets]: "touching credentials or secret files",
  [EFFECT.Control]: "bringing the browser or an app forward, and downloads",
  [EFFECT.GitCommit]: "git commits, pushes, and other git changes",
};

/**
 * The actions a person can set a standing rule for, in the order Settings
 * lists them. Every action exists in every thread; commits need a folder.
 */
export const RULE_ACTIONS = [
  { effect: EFFECT.Write, title: "Edit files", detail: "Inside the working folder" },
  { effect: EFFECT.Execute, title: "Run shell commands", detail: "Tests, builds, and scripts in the working folder" },
  { effect: EFFECT.Unsandboxed, title: "Run commands outside the sandbox", detail: "Only when the shell sandbox is on" },
  { effect: EFFECT.GitCommit, title: "Commit and push", detail: "Commit, push, revert, rebase, and other git changes, in a folder thread" },
  { effect: EFFECT.Network, title: "Use the internet", detail: "Web search, page fetches, and read-only connected tools" },
  { effect: EFFECT.Browser, title: "Control the browser", detail: "Click, type, and navigate in Outpost's browser" },
  { effect: EFFECT.Desktop, title: "Control other apps", detail: "Click, type, and open apps on this Mac when Computer use is on" },
  { effect: EFFECT.Workspace, title: "Change the workspace", detail: "Create or update Todos, Projects, skills, and routines" },
  { effect: EFFECT.External, title: "Act outside Outpost", detail: "Connected tools that send, publish, purchase, or change something, and release or deploy commands" },
  { effect: EFFECT.ReadOutside, title: "Read outside the working folder", detail: "Files elsewhere on this computer" },
  { effect: EFFECT.WriteOutside, title: "Edit outside the working folder", detail: "Files elsewhere on this computer" },
  { effect: EFFECT.Secrets, title: "Touch credentials", detail: "SSH keys, cloud credentials, .env files, and certificates" },
  { effect: EFFECT.Destructive, title: "Destructive actions", detail: "Recursive deletes, sudo, piping downloads into a shell, delete tools, force pushes, hard resets, and discarded git changes" },
];

/** What Outpost enforces in every mode, whatever the rules say. */
export const POLICY_FLOORS = [
  { title: "Git in scheduled runs", detail: "Scheduled runs can only commit and push the current branch. Other git changes need a chat.", decision: DECISION_DENY },
  { title: "Outpost's own credentials", detail: "Tools can never read Outpost's saved provider keys.", decision: DECISION_DENY },
  { title: "Browser downloads", detail: "Outpost asks every time, with the exact destination.", decision: DECISION_ASK },
  { title: "Bringing the browser or an app forward", detail: "Outpost asks until you allow it for the chat or always. No mode or rule turns the question off.", decision: DECISION_ASK },
  { title: "Outpost's own windows", detail: "Computer use can never read or click Outpost itself, so it cannot approve its own requests.", decision: DECISION_DENY },
];

export const RULE_DECISION_DEFAULT = "default";
export const RULE_DECISION_OPTIONS = [
  { value: RULE_DECISION_DEFAULT, label: "Follow mode", description: "Use the approval mode's default" },
  { value: DECISION_ALLOW, label: "Allow", description: "Never ask, in any mode" },
  { value: DECISION_ASK, label: "Ask", description: "Ask every time, even in Full access" },
  { value: DECISION_DENY, label: "Block", description: "Block it without asking" },
];

const DECISIONS = [DECISION_ALLOW, DECISION_ASK, DECISION_DENY];

/** The decision each composer mode gives an effect. Settings shows a folder thread's, the superset. */
export function modeDecisions(profile, effect) {
  const table = PROFILE_TABLES[profile === PROFILE_AGENT ? PROFILE_AGENT : PROFILE_FOLDER];
  const row = table[effect] || BASE_TABLE[EFFECT.External];
  return Object.fromEntries(POLICY_MODES.map((mode, index) => [mode, row[index]]));
}

function globMatches(pattern, value) {
  const expression = String(pattern || "").split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${expression}$`, "i").test(String(value || ""));
}

function serverMatches(rule, servers) {
  const wanted = String(rule.server || "").toLowerCase();
  return servers.some((server) => {
    const value = String(server || "").toLowerCase();
    return value === wanted || value.startsWith(`${wanted}:mcp:`);
  });
}

/**
 * Keep only well-formed rules: exactly one of `tool`, `server`, or `effect`,
 * and a known decision. Later duplicates of the same target are dropped.
 *
 * @param {unknown} rules
 * @returns {{tool?: string, server?: string, effect?: string, decision: string, label?: string}[]}
 */
export function normalizeToolRules(rules) {
  const seen = new Set();
  return (Array.isArray(rules) ? rules : []).flatMap((rule) => {
    if (!rule || typeof rule !== "object" || !DECISIONS.includes(rule.decision)) return [];
    const kind = ["tool", "server", "effect"].find((key) => typeof rule[key] === "string" && rule[key].trim());
    if (!kind) return [];
    // Rules saved before 0.17 name tools and servers the way they were then.
    const target = kind === "effect" ? rule[kind].trim() : currentToolName(rule[kind].trim());
    if (kind === "effect" && (FLOOR_EFFECTS.has(target) || !Object.values(EFFECT).includes(target))) return [];
    const key = `${kind}:${target.toLowerCase()}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ [kind]: target, decision: rule.decision, ...(rule.label ? { label: String(rule.label) } : {}) }];
  });
}

/**
 * User rules, most specific first: an exact tool, a tool glob, a server, then
 * an effect. `servers` holds every name the tool's server answers to.
 */
export function matchToolRule(rules = [], { toolName, servers = [], effect }) {
  const list = normalizeToolRules(rules);
  return list.find((rule) => rule.tool && !rule.tool.includes("*") && rule.tool.toLowerCase() === String(toolName).toLowerCase())
    || list.find((rule) => rule.tool?.includes("*") && globMatches(rule.tool, toolName))
    || list.find((rule) => rule.server && serverMatches(rule, servers))
    || list.find((rule) => rule.effect && rule.effect === effect)
    || null;
}

export function ruleDecision(rules, kind, target) {
  const wanted = String(target || "").toLowerCase();
  return normalizeToolRules(rules).find((rule) => String(rule[kind] || "").toLowerCase() === wanted)?.decision || RULE_DECISION_DEFAULT;
}

/** Set, replace, or (with the default decision) remove the rule for one target. */
export function setToolRule(rules, kind, target, decision, label = "") {
  const wanted = String(target || "").trim();
  const rest = normalizeToolRules(rules).filter((rule) => String(rule[kind] || "").toLowerCase() !== wanted.toLowerCase());
  if (!wanted || !DECISIONS.includes(decision)) return rest;
  return normalizeToolRules([...rest, { [kind]: wanted, decision, ...(label ? { label } : {}) }]);
}
