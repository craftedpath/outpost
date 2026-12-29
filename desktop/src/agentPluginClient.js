async function jsonRequest(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Agent plugin request failed (${response.status}).`);
  return payload;
}

function desktop() {
  return globalThis.window?.outpost;
}

/**
 * Keeps the current catalog when a refresh returns the same plugins, so React
 * can skip re-rendering everything that reads it.
 */
export function keepUnchangedPluginCatalog(current, next) {
  const plugins = Array.isArray(next) ? next : [];
  if (current === plugins) return current;
  return Array.isArray(current) && JSON.stringify(current) === JSON.stringify(plugins) ? current : plugins;
}

export function listAgentPlugins() {
  return desktop()?.listAgentPlugins?.() || jsonRequest("/api/plugins/status");
}

export function deleteAgentSkill(request = {}) {
  return desktop()?.deleteAgentSkill?.(request) || jsonRequest("/api/workspace-provider/skills/delete", { method: "POST", body: JSON.stringify(request) });
}

export function configureConnector(request = {}) {
  return desktop()?.configureConnector?.(request) || jsonRequest("/api/plugins/connectors", { method: "POST", body: JSON.stringify(request) });
}

export function authorizeMcpConnector(request = {}, options = {}) {
  return desktop()?.authorizeMcpConnector?.(request) || jsonRequest("/api/plugins/connectors/oauth", { method: "POST", body: JSON.stringify(request), signal: options.signal });
}

export function catalogProviderStatus() {
  return desktop()?.catalogProviderStatus?.() || jsonRequest("/api/plugins/catalog-provider");
}

export function selectCatalogProvider(request = {}) {
  return desktop()?.selectCatalogProvider?.(request) || jsonRequest("/api/plugins/catalog-provider", { method: "POST", body: JSON.stringify(request) });
}

export function configureCatalogProvider(request = {}) {
  return desktop()?.configureCatalogProvider?.(request) || jsonRequest("/api/plugins/catalog-provider/configure", { method: "POST", body: JSON.stringify(request) });
}

export function listCatalogProvider(request = {}) {
  if (desktop()?.listCatalogProvider) return desktop().listCatalogProvider(request);
  const params = new URLSearchParams();
  if (request.provider) params.set("provider", request.provider);
  if (request.query) params.set("q", request.query);
  const query = params.toString();
  return jsonRequest(`/api/plugins/catalog-provider/items${query ? `?${query}` : ""}`);
}

export function enableCatalogItem(request = {}) {
  return desktop()?.enableCatalogItem?.(request) || jsonRequest("/api/plugins/catalog-provider/enable", { method: "POST", body: JSON.stringify(request) });
}

export function verifyCatalogItem(request = {}) {
  return desktop()?.verifyCatalogItem?.(request) || jsonRequest("/api/plugins/catalog-provider/verify", { method: "POST", body: JSON.stringify(request) });
}

export function disableCatalogItem(request = {}) {
  return desktop()?.disableCatalogItem?.(request) || jsonRequest("/api/plugins/catalog-provider/disable", { method: "POST", body: JSON.stringify(request) });
}

export function listCatalogItemTools(request = {}) {
  if (desktop()?.listCatalogItemTools) return desktop().listCatalogItemTools(request);
  const params = new URLSearchParams();
  if (request.slug) params.set("slug", request.slug);
  const query = params.toString();
  return jsonRequest(`/api/plugins/catalog-provider/tools${query ? `?${query}` : ""}`);
}

export function updateCatalogItemTools(request = {}) {
  return desktop()?.updateCatalogItemTools?.(request) || jsonRequest("/api/plugins/catalog-provider/tools", { method: "POST", body: JSON.stringify(request) });
}

export function listCatalogItemAccounts(request = {}) {
  if (desktop()?.listCatalogItemAccounts) return desktop().listCatalogItemAccounts(request);
  const params = new URLSearchParams();
  if (request.slug) params.set("slug", request.slug);
  const query = params.toString();
  return jsonRequest(`/api/plugins/catalog-provider/accounts${query ? `?${query}` : ""}`);
}

export function removeCatalogItemAccount(request = {}) {
  return desktop()?.removeCatalogItemAccount?.(request) || jsonRequest("/api/plugins/catalog-provider/accounts/remove", { method: "POST", body: JSON.stringify(request) });
}
