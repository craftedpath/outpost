import { COMPOSIO_USER_ID as APP_COMPOSIO_USER_ID } from "../../src/appIdentity.js";

const COMPOSIO_API = "https://backend.composio.dev/api/v3.1";
export const COMPOSIO_USER_ID = APP_COMPOSIO_USER_ID;
export const COMPOSIO_SOURCE = { id: "composio", label: "Composio", scope: "workspace" };
export const COMPOSIO_MAX_ACCOUNTS_PER_TOOLKIT = 5;

export function composioMcpId(slug) {
  const value = String(slug || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "toolkit";
  return `orbit:composio:${value}`;
}

async function composioJson(apiKey, path, { method = "GET", body, signal } = {}) {
  const key = String(apiKey || "").trim();
  if (!key) throw new Error("Connect Composio with an API key first.");
  const response = await fetch(`${COMPOSIO_API}${path}`, {
    method,
    headers: { "x-api-key": key, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error?.message || payload?.message || payload?.error || `Composio request failed (${response.status}).`;
    throw new Error(typeof message === "string" ? message : "Composio request failed.");
  }
  return payload;
}

function accountStatus(account = {}) {
  return String(account.status || account.connectionData?.val?.status || account.state?.val?.status || "").toUpperCase();
}

function firstText(...values) {
  for (const value of values) {
    const text = String(value || "").trim();
    if (text) return text;
  }
  return "";
}

export function composioAccountIds(...values) {
  const ids = [];
  const seen = new Set();
  function addId(value) {
    const id = String(value || "").trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  }
  function add(value) {
    if (value == null || value === "") return;
    if (Array.isArray(value)) {
      value.forEach(add);
      return;
    }
    if (typeof value === "object") {
      if (Array.isArray(value.connectedAccountIds)) value.connectedAccountIds.forEach(addId);
      addId(value.connectedAccountId);
      return;
    }
    addId(value);
  }
  values.forEach(add);
  return ids.slice(0, COMPOSIO_MAX_ACCOUNTS_PER_TOOLKIT);
}

export function toolkitAllowsMultipleAccounts(authMode = "") {
  return String(authMode || "").trim().toLowerCase() !== "no auth";
}

export function normalizeComposioAccount(raw = {}) {
  const id = String(raw.id || "").trim();
  const alias = String(raw.alias || "").trim();
  const wordId = String(raw.word_id || raw.wordId || "").trim();
  const data = raw.data && typeof raw.data === "object" ? raw.data : {};
  const val = (raw.state?.val && typeof raw.state.val === "object" ? raw.state.val : null)
    || (raw.connectionData?.val && typeof raw.connectionData.val === "object" ? raw.connectionData.val : {})
    || {};
  const email = firstText(
    data.email,
    data.emailAddress,
    data.user_email,
    data.username,
    val.email,
    val.emailAddress,
    val.user_email,
    val.username,
  );
  const prettyWord = wordId.replace(/^[a-z0-9]+_/i, "").replace(/[-_]+/g, " ").trim();
  return {
    id,
    alias,
    email,
    wordId,
    label: alias || email || prettyWord || "Account",
    status: accountStatus(raw),
  };
}

export async function resolveComposioAuthConfig(apiKey, slug, signal) {
  const toolkit = String(slug || "").trim();
  if (!toolkit) throw new Error("Choose a Composio toolkit first.");
  const listed = await composioJson(apiKey, `/auth_configs?toolkit_slug=${encodeURIComponent(toolkit)}&limit=50`, { signal });
  const match = (listed.items || []).find((item) => item.status !== "DISABLED" && item.toolkit?.slug === toolkit) || (listed.items || [])[0];
  if (match?.id) return match.id;
  const created = await composioJson(apiKey, "/auth_configs", {
    method: "POST",
    signal,
    body: { toolkit: { slug: toolkit }, auth_config: { type: "use_composio_managed_auth" } },
  });
  const id = created.auth_config?.id || created.id;
  if (!id) throw new Error("Composio did not create an auth config for that toolkit.");
  return id;
}

export async function listComposioConnections(apiKey, slug, signal) {
  const toolkit = String(slug || "").trim();
  const listed = await composioJson(apiKey, `/connected_accounts?user_ids=${encodeURIComponent(COMPOSIO_USER_ID)}&toolkit_slugs=${encodeURIComponent(toolkit)}&limit=50`, { signal });
  return Array.isArray(listed.items) ? listed.items : Array.isArray(listed.connected_accounts) ? listed.connected_accounts : [];
}

export async function listActiveComposioConnections(apiKey, slug, signal) {
  return (await listComposioConnections(apiKey, slug, signal)).filter((item) => accountStatus(item) === "ACTIVE");
}

export async function findActiveComposioConnection(apiKey, slug, signal) {
  return (await listActiveComposioConnections(apiKey, slug, signal))[0] || null;
}

export async function createComposioAuthLink(apiKey, authConfigId, signal, { allowMultiple = false, alias = "" } = {}) {
  const body = { auth_config_id: authConfigId, user_id: COMPOSIO_USER_ID };
  if (allowMultiple) body.allow_multiple = true;
  const label = String(alias || "").trim();
  if (label) body.alias = label;
  const link = await composioJson(apiKey, "/connected_accounts/link", {
    method: "POST",
    signal,
    body,
  });
  if (!link.redirect_url) throw new Error("Composio did not return a sign-in link.");
  return link;
}

export async function readComposioConnection(apiKey, connectedAccountId, signal) {
  return composioJson(apiKey, `/connected_accounts/${encodeURIComponent(connectedAccountId)}`, { signal });
}

export async function listComposioToolkitAccounts(apiKey, slug, attachedIds, signal) {
  const wanted = composioAccountIds(attachedIds);
  if (!wanted.length) return [];
  const found = new Map();
  for (const item of await listComposioConnections(apiKey, slug, signal)) {
    const account = normalizeComposioAccount(item);
    if (wanted.includes(account.id)) found.set(account.id, account);
  }
  for (const id of wanted) {
    if (found.has(id)) continue;
    try {
      found.set(id, normalizeComposioAccount(await readComposioConnection(apiKey, id, signal)));
    } catch {
      found.set(id, { id, alias: "", email: "", wordId: "", label: "Account", status: "" });
    }
  }
  return wanted.map((id) => found.get(id)).filter((item) => item && !["FAILED", "EXPIRED", "EXPIRED_LINK"].includes(item.status));
}

export function normalizeComposioTool(raw = {}) {
  const slug = String(raw.slug || "").trim();
  const name = String(raw.name || raw.displayName || "").trim();
  return {
    slug,
    name: name || slug.split(/[_-]/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()).join(" "),
  };
}

export function disabledComposioToolSlugs(value = []) {
  return [...new Set((Array.isArray(value) ? value : []).map((item) => String(item || "").trim()).filter(Boolean))];
}

export function withToolEnablement(tools = [], disabledSlugs = []) {
  const disabled = new Set(disabledComposioToolSlugs(disabledSlugs));
  return tools.map((tool) => ({ ...tool, enabled: !disabled.has(tool.slug) }));
}

export function composioSessionToolConfig(slug, disabledToolSlugs = []) {
  const disabled = disabledComposioToolSlugs(disabledToolSlugs);
  return disabled.length ? { tools: { [slug]: { disable: disabled } } } : {};
}

export function composioSessionAccountConfig(slug, connectedAccountIds = []) {
  const toolkit = String(slug || "").trim();
  const ids = composioAccountIds(connectedAccountIds);
  if (!toolkit || !ids.length) return {};
  return {
    connected_accounts: { [toolkit]: ids },
    ...(ids.length > 1 ? {
      multi_account: {
        enable: true,
        max_accounts_per_toolkit: COMPOSIO_MAX_ACCOUNTS_PER_TOOLKIT,
        require_explicit_selection: true,
      },
    } : {}),
  };
}

export function composioConnectorPayload(finished = {}, extra = {}, previous = null) {
  const slug = String(finished.slug || previous?.toolkit || "").trim();
  const connectedAccountIds = composioAccountIds(finished.connectedAccountIds, finished.connectedAccountId, extra.connectedAccountIds);
  const ids = connectedAccountIds.length ? connectedAccountIds : composioAccountIds(previous);
  return {
    id: composioMcpId(slug),
    name: slug,
    displayName: finished.name || previous?.displayName || slug,
    url: finished.url,
    source: COMPOSIO_SOURCE,
    toolkit: slug,
    sessionId: finished.sessionId || previous?.sessionId || "",
    connectedAccountId: ids[0] || "",
    ...(ids.length ? { connectedAccountIds: ids } : {}),
    disabledToolSlugs: extra.disabledToolSlugs || previous?.disabledToolSlugs || [],
  };
}

export async function listComposioToolkitTools(apiKey, slug, signal) {
  const toolkit = String(slug || "").trim();
  if (!toolkit) throw new Error("Choose a Composio toolkit first.");
  const items = [];
  let cursor = "";
  do {
    const params = new URLSearchParams({ toolkit_slug: toolkit, limit: "200" });
    if (cursor) params.set("cursor", cursor);
    const payload = await composioJson(apiKey, `/tools?${params}`, { signal });
    items.push(...(Array.isArray(payload.items) ? payload.items : []).map(normalizeComposioTool).filter((item) => item.slug));
    cursor = payload.next_cursor || "";
  } while (cursor && items.length < 1000);
  return items;
}

function toolkitSessionBody(toolkit, connectedAccountIds, disabledToolSlugs, { preload = true } = {}) {
  const accountConfig = composioSessionAccountConfig(toolkit, connectedAccountIds);
  return {
    user_id: COMPOSIO_USER_ID,
    toolkits: { enable: [toolkit] },
    manage_connections: { enable: false },
    workbench: { enable: false },
    ...(preload ? { search: { enable: false }, preload: { tools: "all" } } : {}),
    ...composioSessionToolConfig(toolkit, disabledToolSlugs),
    ...accountConfig,
  };
}

export async function createComposioToolkitSession(apiKey, slug, connectedAccountIds, signal, disabledToolSlugs = []) {
  const toolkit = String(slug || "").trim();
  const ids = composioAccountIds(connectedAccountIds);
  try {
    return await composioJson(apiKey, "/tool_router/session", {
      method: "POST",
      body: toolkitSessionBody(toolkit, ids, disabledToolSlugs),
      signal,
    });
  } catch {
    return composioJson(apiKey, "/tool_router/session", {
      method: "POST",
      signal,
      body: toolkitSessionBody(toolkit, ids, disabledToolSlugs, { preload: false }),
    });
  }
}

export async function updateComposioToolkitTools(apiKey, { slug, sessionId, connectedAccountId, connectedAccountIds, disabledToolSlugs = [] } = {}, signal) {
  const toolkit = String(slug || "").trim();
  if (!toolkit) throw new Error("Choose a Composio toolkit first.");
  const ids = composioAccountIds(connectedAccountIds, connectedAccountId);
  if (sessionId) {
    try {
      const patched = await composioJson(apiKey, `/tool_router/session/${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        signal,
        body: {
          toolkits: { enable: [toolkit] },
          ...composioSessionToolConfig(toolkit, disabledToolSlugs),
        },
      });
      return {
        sessionId: patched.session_id || sessionId,
        url: patched.mcp?.url || "",
      };
    } catch {
      // Recreate the scoped session if Composio rejects a live patch.
    }
  }
  const session = await createComposioToolkitSession(apiKey, toolkit, ids, signal, disabledToolSlugs);
  const url = session.mcp?.url;
  if (!url) throw new Error("Composio did not return an MCP URL for that toolkit.");
  return { sessionId: session.session_id || "", url };
}

export async function startComposioEnable(apiKey, { slug, name, authMode, addAccount = false, attachedCount = 0 } = {}, signal) {
  const toolkit = String(slug || "").trim();
  if (!toolkit) throw new Error("Choose a Composio toolkit first.");
  if (addAccount && Number(attachedCount || 0) >= COMPOSIO_MAX_ACCOUNTS_PER_TOOLKIT) {
    throw new Error("This toolkit already has the maximum number of accounts.");
  }
  const active = await listActiveComposioConnections(apiKey, toolkit, signal);
  if (!addAccount && (active.length || String(authMode || "").toLowerCase() === "no auth")) {
    const connectedAccountIds = composioAccountIds(active.map((item) => item.id));
    return {
      status: "ready",
      slug: toolkit,
      name: name || toolkit,
      connectedAccountId: connectedAccountIds[0] || null,
      connectedAccountIds,
    };
  }
  const authConfigId = await resolveComposioAuthConfig(apiKey, toolkit, signal);
  const link = await createComposioAuthLink(apiKey, authConfigId, signal, {
    allowMultiple: addAccount || active.length > 0,
  });
  return {
    status: "needs_auth",
    slug: toolkit,
    name: name || toolkit,
    redirectUrl: link.redirect_url,
    connectedAccountId: link.connected_account_id || "",
  };
}

export async function finishComposioEnable(apiKey, { slug, name, connectedAccountId, connectedAccountIds, disabledToolSlugs = [] } = {}, signal) {
  const toolkit = String(slug || "").trim();
  if (!toolkit) throw new Error("Choose a Composio toolkit first.");
  const ids = composioAccountIds(connectedAccountIds, connectedAccountId);
  if (connectedAccountId) {
    const account = await readComposioConnection(apiKey, connectedAccountId, signal);
    const status = accountStatus(account);
    if (status && status !== "ACTIVE") {
      if (["FAILED", "EXPIRED", "EXPIRED_LINK"].includes(status)) throw new Error("That Composio sign-in did not finish.");
      return { status: "pending", slug: toolkit, name: name || toolkit, connectedAccountId, connectedAccountIds: ids };
    }
  }
  const session = await createComposioToolkitSession(apiKey, toolkit, ids, signal, disabledToolSlugs);
  const url = session.mcp?.url;
  if (!url) throw new Error("Composio did not return an MCP URL for that toolkit.");
  return {
    status: "on",
    slug: toolkit,
    name: name || toolkit,
    url,
    sessionId: session.session_id || "",
    connectedAccountId: ids[0] || "",
    connectedAccountIds: ids,
    headers: session.mcp?.headers && typeof session.mcp.headers === "object" ? session.mcp.headers : {},
  };
}

export function enabledComposioSlugs(records = []) {
  return new Set(records.filter((record) => record.source?.id === "composio" && record.toolkit).map((record) => record.toolkit));
}

export function markCatalogItemsEnabled(items = [], records = []) {
  const enabled = enabledComposioSlugs(records);
  return items.map((item) => ({ ...item, enabled: enabled.has(item.slug) }));
}
