export const PARALLEL_SEARCH_ID = "orbit:parallel:search";
export const PARALLEL_SEARCH_URL = "https://search.parallel.ai/mcp";
export const PARALLEL_SEARCH_SOURCE = { id: "parallel", label: "Parallel", scope: "workspace" };

export function parallelSearchRecord() {
  return {
    id: PARALLEL_SEARCH_ID,
    name: "parallel-search",
    displayName: "Parallel Search",
    description: "Live web search and fetch for runs that do not go through OpenRouter",
    url: PARALLEL_SEARCH_URL,
    transport: "http",
    source: PARALLEL_SEARCH_SOURCE,
  };
}

export function parallelSearchKeys() {
  return [
    PARALLEL_SEARCH_ID,
    "parallel",
    "parallel search",
    "parallel web search",
    "parallel-search",
    PARALLEL_SEARCH_URL,
  ];
}

export function matchesParallelSearch(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return false;
  if (raw === PARALLEL_SEARCH_ID) return true;
  const compact = raw.replace(/[\s_.:/-]+/g, "");
  if (["parallel", "parallelsearch", "parallelwebsearch"].includes(compact)) return true;
  return raw.includes("search.parallel.ai");
}

/** Parallel's free hosted search, for runs that do not go through OpenRouter. */
export function parallelSearchDefinition() {
  const record = parallelSearchRecord();
  return {
    id: record.id,
    name: record.name,
    displayName: record.displayName,
    source: record.source,
    pluginId: record.id,
    transport: record.transport,
    url: record.url,
    headers: {},
  };
}
