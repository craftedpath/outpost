import { EFFECT } from "./toolPolicyTable.js";

/**
 * The header label on a tool permission prompt, from what the call does. The
 * main process sends it with `tool.permission` so every runtime's prompt reads
 * the same.
 */
const CATEGORY_BY_EFFECT = {
  [EFFECT.Read]: "Read files",
  [EFFECT.ReadOutside]: "Read files",
  [EFFECT.Write]: "Edit files",
  [EFFECT.WriteOutside]: "Edit files",
  [EFFECT.Execute]: "Shell command",
  [EFFECT.Network]: "Internet",
  [EFFECT.Workspace]: "Outpost workspace",
  [EFFECT.WorkspaceRead]: "Outpost workspace",
  [EFFECT.Browser]: "Browser use",
  [EFFECT.External]: "Connected tool",
  [EFFECT.Destructive]: "Destructive action",
  [EFFECT.Secrets]: "Credentials",
  [EFFECT.Control]: "Browser use",
};

/** Icon keys the renderer maps to Phosphor icons. */
const ICON_BY_EFFECT = {
  [EFFECT.Read]: "file",
  [EFFECT.ReadOutside]: "file",
  [EFFECT.Write]: "pencil",
  [EFFECT.WriteOutside]: "pencil",
  [EFFECT.Execute]: "terminal",
  [EFFECT.Network]: "globe",
  [EFFECT.Workspace]: "orbit",
  [EFFECT.WorkspaceRead]: "orbit",
  [EFFECT.Browser]: "browser",
  [EFFECT.External]: "plug",
  [EFFECT.Destructive]: "warning",
  [EFFECT.Secrets]: "key",
  [EFFECT.Control]: "browser",
};

const URL_PATTERN = /https?:\/\/[^\s"'<>)\]]+/i;

function clip(value, max) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** The first http(s) URL a call targets, looking at common argument names first. */
export function permissionTargetUrl(input = {}) {
  for (const key of ["url", "href", "uri", "link", "origin"]) {
    const value = input?.[key];
    if (typeof value === "string" && URL_PATTERN.test(value)) return value.match(URL_PATTERN)[0];
  }
  let serialized = "";
  try {
    serialized = JSON.stringify(input || {});
  } catch {
    return "";
  }
  return serialized.match(URL_PATTERN)?.[0] || "";
}

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

/**
 * Header, icon, and label/value rows for one permission prompt. Rows keep to
 * what the user needs to decide: the site, command, file, or connected tool.
 *
 * @param {{toolName?: string, input?: object, effect?: string, server?: string, foreground?: boolean}} call
 * @returns {{category: string, icon: string, rows: {label: string, value: string, kind: "url"|"code"|"text"}[]}}
 */
export function permissionPromptView({ toolName = "", input = {}, effect = "", server = "", foreground = false } = {}) {
  const category = foreground ? "Browser use" : CATEGORY_BY_EFFECT[effect] || "Tool";
  const icon = ICON_BY_EFFECT[effect] || "plug";
  const rows = [];
  const url = permissionTargetUrl(input);
  const origin = url ? originOf(url) : "";
  if (origin) rows.push({ label: "Origin", value: origin, kind: "url" });
  if (typeof input?.command === "string" && input.command.trim()) {
    rows.push({ label: "Command", value: clip(input.command, 400), kind: "code" });
  } else if (typeof input?.path === "string" && input.path.trim()) {
    rows.push({ label: "Path", value: clip(input.path, 400), kind: "code" });
  }
  if (server) rows.push({ label: "Server", value: clip(server, 80), kind: "text" });
  if (!rows.length || (server && rows.length === 1)) rows.push({ label: "Tool", value: clip(toolName, 80), kind: "code" });
  return { category, icon, rows };
}

/**
 * Choice labels for a live permission. A call with no grants is approved one
 * call at a time; a chat-only call (outside writes, secrets, commands outside
 * the sandbox) can be allowed for this chat but never saved for every chat.
 */
export function permissionChoices(decision = {}) {
  const grants = Array.isArray(decision.grants) ? decision.grants : [];
  if (!grants.length) return ["Allow", "Deny"];
  return decision.standing ? ["Allow", "Allow for this chat", "Always allow", "Deny"] : ["Allow", "Allow for this chat", "Deny"];
}

/**
 * The grants an approval covers, sent with the prompt so the renderer can save
 * "Always allow" answers. `risky` turns off the Enter shortcut.
 */
export function permissionGrant(decision = {}) {
  const grants = (Array.isArray(decision.grants) ? decision.grants : [])
    .map((grant) => ({ key: String(grant?.key || ""), label: String(grant?.label || grant?.key || "") }))
    .filter((grant) => grant.key);
  return { grants, standing: Boolean(decision.standing) && grants.length > 0, risky: Boolean(decision.risky) };
}

/**
 * Standing "Always allow" grants saved in preferences. Each covers one scoped
 * key, such as a command in one codebase or one connected tool's action.
 * Keys from before scoping have no "|" and are dropped, because they allowed
 * far more than their label said.
 *
 * @param {unknown} grants
 * @returns {{key: string, label: string}[]}
 */
export function normalizeToolGrants(grants) {
  const seen = new Set();
  return (Array.isArray(grants) ? grants : []).flatMap((grant) => {
    const key = String(grant?.key || "").trim();
    if (!key || !key.includes("|") || seen.has(key)) return [];
    seen.add(key);
    return [{ key, label: String(grant?.label || key).trim() || key }];
  });
}

export function addToolGrant(grants, grant) {
  return normalizeToolGrants([...normalizeToolGrants(grants).filter((item) => item.key !== grant?.key), grant]);
}

export function removeToolGrant(grants, key) {
  return normalizeToolGrants(grants).filter((item) => item.key !== key);
}

export function toolGrantKeys(grants) {
  return normalizeToolGrants(grants).map((grant) => grant.key);
}
