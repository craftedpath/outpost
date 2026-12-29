export const CATALOG_PROVIDERS = [
  { value: "none", label: "None" },
  { value: "composio", label: "Composio", apiKeyPlaceholder: "ak_…", apiKeyPrefix: "ak_" },
];

const COMPOSIO_TOOLKITS_URL = "https://backend.composio.dev/api/v3.1/toolkits";
const DEFAULT_LIMIT = 250;

export function catalogProviderDefinition(value) {
  const id = String(value || "none").trim().toLowerCase();
  return CATALOG_PROVIDERS.find((provider) => provider.value === id) || CATALOG_PROVIDERS[0];
}

export function normalizeCatalogProvider(value) {
  return catalogProviderDefinition(value).value;
}

export function maskedCatalogApiKey(providerId, apiKey) {
  const provider = catalogProviderDefinition(providerId);
  const value = String(apiKey || "").trim();
  if (!value || provider.value === "none") return null;
  return `${provider.apiKeyPrefix}••••••••${value.slice(-4)}`;
}

export function catalogAuthLabel(value) {
  const mode = String(value || "").trim().toUpperCase();
  if (!mode || mode === "NONE" || mode === "NO_AUTH") return "No auth";
  if (mode.includes("OAUTH")) return "OAuth";
  if (mode.includes("API")) return "API key";
  if (mode === "BASIC") return "Password";
  return mode.charAt(0) + mode.slice(1).toLowerCase().replace(/_/g, " ");
}

export function normalizeCatalogItem(providerId, raw = {}) {
  const source = normalizeCatalogProvider(providerId);
  if (source !== "composio") return null;
  const meta = raw.meta && typeof raw.meta === "object" ? raw.meta : {};
  const schemes = Array.isArray(raw.auth_schemes) ? raw.auth_schemes : [];
  const auth = raw.no_auth ? "NONE" : schemes[0] || "";
  return {
    id: `composio:${raw.slug || raw.name}`,
    slug: String(raw.slug || "").trim(),
    name: String(raw.name || raw.slug || "App").trim() || "App",
    description: String(meta.description || raw.description || "").trim(),
    logo: String(meta.logo || raw.logo || "").trim(),
    categories: Array.isArray(meta.categories) ? meta.categories.map((item) => item?.name || item).filter(Boolean) : [],
    authMode: catalogAuthLabel(auth),
    toolCount: Number(meta.tools_count || raw.tools_count || 0) || 0,
    source,
  };
}

export function filterCatalogItems(items = [], query = "") {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return items;
  return items.filter((item) => `${item.name} ${item.slug} ${item.description} ${item.categories?.join(" ")} ${item.authMode}`.toLowerCase().includes(needle));
}

async function readJson(response) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error?.message || payload?.message || payload?.error || `Catalog request failed (${response.status}).`;
    throw new Error(typeof message === "string" ? message : "Catalog request failed.");
  }
  return payload;
}

export async function fetchComposioCatalog(apiKey, { query = "", limit = DEFAULT_LIMIT, signal } = {}) {
  const key = String(apiKey || "").trim();
  if (!key) throw new Error("Connect Composio with an API key first.");
  const url = new URL(COMPOSIO_TOOLKITS_URL);
  url.searchParams.set("limit", String(Math.min(Number(limit) || DEFAULT_LIMIT, 1000)));
  url.searchParams.set("sort_by", "usage");
  const response = await fetch(url, {
    headers: { "x-api-key": key },
    signal,
  });
  const payload = await readJson(response);
  const items = (Array.isArray(payload.items) ? payload.items : []).map((item) => normalizeCatalogItem("composio", item)).filter(Boolean);
  return filterCatalogItems(items, query);
}

export async function fetchProviderCatalog(providerId, apiKey, options = {}) {
  const provider = normalizeCatalogProvider(providerId);
  if (provider !== "composio") return [];
  return fetchComposioCatalog(apiKey, options);
}

export async function verifyCatalogApiKey(providerId, apiKey, signal) {
  const items = await fetchProviderCatalog(providerId, apiKey, { query: "", limit: 1, signal });
  if (!Array.isArray(items)) throw new Error("That catalog did not return a usable list.");
  return true;
}
