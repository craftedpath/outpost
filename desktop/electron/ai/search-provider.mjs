import { PARALLEL_SEARCH_ID } from "../plugins/parallel-search.mjs";

/** The only search provider. Kept as a value so legacy preferences normalize cleanly. */
export const DEFAULT_SEARCH_PROVIDER = "parallel";

/**
 * Providers whose calls go through OpenRouter. Their runs search with OpenRouter's
 * `openrouter:web_search` server tool on Parallel, billed with the call: the Outpost
 * gateway adds it server-side, and a user's own OpenRouter key gets it on the payload.
 */
export const OPENROUTER_SEARCH_PROVIDERS = ["openrouter"];

/** Providers whose own native runtimes include built-in live web search. */
export const NATIVE_SEARCH_PROVIDERS = ["claude-code", "openai-codex", "google-antigravity"];

/** Parallel recommends `fast` for agents. */
export const OPENROUTER_WEB_SEARCH_TOOL = Object.freeze({
  type: "openrouter:web_search",
  parameters: Object.freeze({ engine: "parallel", mode: "fast", max_results: 5, max_uses: 3 }),
});

export function normalizeSearchProvider(_value) {
  return DEFAULT_SEARCH_PROVIDER;
}

export function usesOpenRouterSearch(providerId) {
  return OPENROUTER_SEARCH_PROVIDERS.includes(String(providerId || "").trim().toLowerCase());
}

export function usesNativeSearch(providerId) {
  return NATIVE_SEARCH_PROVIDERS.includes(String(providerId || "").trim().toLowerCase());
}

export function usesBuiltInSearch(providerId) {
  return usesOpenRouterSearch(providerId) || usesNativeSearch(providerId);
}

/**
 * Search MCP connectors a run needs automatically: none. OpenRouter runs search
 * server-side via `openrouter:web_search` (on Parallel), and Claude Code, Codex,
 * and Antigravity use their own native web search tools. Outpost no longer attaches
 * Parallel's free keyless MCP server because its IP rate limit fails runs.
 */
export function searchProviderDefinitions(_options = {}) {
  return [];
}

export function mergeSearchProviderDefinitions(definitions = [], extras = []) {
  const next = Array.isArray(definitions) ? [...definitions] : [];
  for (const extra of extras) {
    if (extra?.id && !next.some((item) => item.id === extra.id)) next.push(extra);
  }
  return next;
}

export function matchesGenericWebSearch(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return false;
  const compact = raw.replace(/[\s_.:/-]+/g, "");
  return ["websearch", "livewebsearch", "webresearch"].includes(compact);
}

export function attachedSearchProviderId(definitions = []) {
  for (const item of Array.isArray(definitions) ? definitions : []) {
    if (item?.id === PARALLEL_SEARCH_ID) return "parallel";
  }
  return "";
}

const SUBSTITUTE_SEARCH_RE = /dataforseo|serp[_-]?google|google[_-]?organic|serpapi|serp[_-]?api|bright[_-]?data/i;

function connectorKeys(value = {}) {
  return [value.id, value.name, value.displayName, value.toolkit, value.mcpId]
    .map((item) => String(item || "").trim().toLowerCase())
    .filter(Boolean);
}

export function isOfficialSearchConnector(definition = {}) {
  return definition?.id === PARALLEL_SEARCH_ID;
}

export function isSubstituteSearchConnector(definition = {}) {
  if (isOfficialSearchConnector(definition)) return false;
  return SUBSTITUTE_SEARCH_RE.test(connectorKeys(definition).join(" "));
}

export function omitSubstituteSearchDefinitions(definitions = [], { providerId, capabilities = [] } = {}) {
  const official = usesBuiltInSearch(providerId) || Boolean(attachedSearchProviderId(definitions));
  if (!official) return definitions;
  const selected = (Array.isArray(capabilities) ? capabilities : []).filter((item) => item?.type === "mcp");
  return definitions.filter((item) => {
    if (!isSubstituteSearchConnector(item)) return true;
    const keys = new Set(connectorKeys(item));
    return selected.some((capability) => connectorKeys(capability).some((key) => keys.has(key)));
  });
}

export function searchToolInstructions(searchProvider) {
  const provider = String(searchProvider || "").trim().toLowerCase();
  const shared = [
    "Skip search for greetings, opinions, workspace setup, agent or model questions, and anything already in this thread.",
    "Prefer one focused search over several vague ones. Cite used sources inline as [1], [2] right after the claim, matching search result order. Do not dump a bibliography. Do not request another search connector.",
    "Do not use Chrome or third-party SERP/SEO connectors such as DataForSEO to look up a public fact.",
    "For logged-in websites or clicking through a page, use Browser Use — not search.",
  ];
  if (provider === "openrouter" || provider === "openai-codex") return [
    "Live web search is built in (web_search). Use it when the answer needs current or source-backed facts you do not already have — news, prices, people, restaurants, docs, or anything that may have changed.",
    "If the page the user is on already answers the question, read that page instead of searching.",
    ...shared,
  ].join(" ");
  if (provider === "claude-code") return [
    "Live web search is built in (WebSearch, WebFetch). Use WebSearch when the answer needs current or source-backed facts you do not already have — news, prices, people, restaurants, docs, or anything that may have changed.",
    "After search, use WebFetch only for a specific URL you need to read.",
    "If the page the user is on already answers the question, read that page instead of searching.",
    ...shared,
  ].join(" ");
  if (provider === "google-antigravity") return [
    "Live web search is built in (search_web). Use search_web when the answer needs current or source-backed facts you do not already have — news, prices, people, restaurants, docs, or anything that may have changed.",
    "If the page the user is on already answers the question, read that page instead of searching.",
    ...shared,
  ].join(" ");
  if (provider !== "parallel") return "";
  return [
    "Live web search is already attached (Parallel).",
    "Use web_search when the answer needs current or source-backed facts you do not already have — news, prices, people, restaurants, docs, or anything that may have changed.",
    "After search, use web_fetch only for a specific URL you need to read.",
    ...shared,
  ].join(" ");
}

export function runSearchInstructions({ providerId, mcpDefinitions = [] } = {}) {
  if (usesOpenRouterSearch(providerId)) return searchToolInstructions("openrouter");
  if (usesNativeSearch(providerId)) return searchToolInstructions(providerId);
  const attached = attachedSearchProviderId(mcpDefinitions);
  return attached ? searchToolInstructions(attached) : "";
}
