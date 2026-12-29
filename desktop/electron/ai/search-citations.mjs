const SEARCH_TOOL_RE = /web_search|web_fetch|websearch|webfetch|search_web|dataforseo|serp[_-]?google|google[_-]?organic|serpapi/i;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
const BARE_URL_RE = /https?:\/\/[^\s<>"'`)\]]+/g;
const MARKER_RE = /(?<![\w)])\[(\d+)\](?!\()/g;

export function isSearchToolName(name) {
  return SEARCH_TOOL_RE.test(String(name || ""));
}

export function summarizeSearchActivity(name, args = {}) {
  if (!isSearchToolName(name)) return null;
  const fetch = /web_fetch|webfetch|fetch_url|read_url/i.test(String(name || ""));
  const queries = [args.objective, args.query, args.q, args.search_queries]
    .flat()
    .map((item) => String(item || "").trim())
    .filter(Boolean);
  const url = String(args.url || args.uri || args.href || "").trim();
  if (fetch || (url && !queries.length)) {
    return {
      kind: "search",
      label: "Read page",
      detail: (citationDomain(url) || url || queries[0] || "Fetching a page").slice(0, 180),
    };
  }
  return {
    kind: "search",
    label: "Search the web",
    detail: (queries[0] || "Looking up current sources").slice(0, 180),
  };
}

export function normalizeCitationUrl(value) {
  const raw = String(value || "").trim().replace(/[.,;:]+$/, "");
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    url.hash = "";
    return url.toString();
  } catch {
    return "";
  }
}

export function citationDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function citationDisplayName(citation) {
  const title = String(citation?.title || "").trim();
  const domain = citation?.domain || citationDomain(citation?.url) || "";
  if (title && !/^https?:/i.test(title)) {
    const parts = title.split(/\s+[|—–•]\s+|\s+-\s+/).map((part) => part.trim()).filter(Boolean);
    const site = parts.length > 1 ? parts.at(-1) : title;
    if (site && site.length <= 28 && site.split(/\s+/).length <= 4) return site;
  }
  return domain || "Source";
}

export function citationFaviconUrl(citation) {
  const domain = citation?.domain || citationDomain(citation?.url);
  return domain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32` : "";
}

export function groupCitationMarkerRanges(ranges = []) {
  const groups = [];
  for (const range of [...ranges].sort((left, right) => left.start - right.start || left.end - right.end)) {
    const last = groups.at(-1);
    if (last && range.start <= last.end + 2) {
      last.end = range.end;
      if (!last.citations.some((item) => item.url === range.citation.url)) last.citations.push(range.citation);
    } else {
      groups.push({ start: range.start, end: range.end, citations: [range.citation] });
    }
  }
  return groups;
}

function addCitation(found, url, title = "") {
  const normalized = normalizeCitationUrl(url);
  if (!normalized || found.has(normalized)) return;
  found.set(normalized, {
    url: normalized,
    title: String(title || "").trim() || citationDomain(normalized),
    domain: citationDomain(normalized),
  });
}

function collectCitations(value, found) {
  if (value == null) return;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if ((trimmed.startsWith("{") || trimmed.startsWith("[")) && (trimmed.includes("http") || trimmed.includes("url"))) {
      try {
        collectCitations(JSON.parse(trimmed), found);
        return;
      } catch {
        /* parse as prose */
      }
    }
    for (const match of trimmed.matchAll(MARKDOWN_LINK_RE)) addCitation(found, match[2], match[1]);
    for (const match of trimmed.matchAll(BARE_URL_RE)) addCitation(found, match[0]);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectCitations(item, found));
    return;
  }
  if (typeof value !== "object") return;
  addCitation(found, value.url || value.link || value.href || value.uri || value.source_url, value.title || value.name || value.headline);
  Object.values(value).forEach((item) => {
    if (item && typeof item === "object") collectCitations(item, found);
  });
}

export function extractSearchCitations(output, { limit = 8 } = {}) {
  const found = new Map();
  collectCitations(output, found);
  return [...found.values()].slice(0, limit);
}

export function mergeSearchCitations(current = [], next = [], limit = 8) {
  const found = new Map();
  for (const item of [...current, ...next]) addCitation(found, item?.url, item?.title);
  return [...found.values()].slice(0, limit);
}

export function citationMarkerRanges(text, citations = []) {
  if (!citations.length) return [];
  const ranges = [];
  const value = String(text || "");
  MARKER_RE.lastIndex = 0;
  let match = MARKER_RE.exec(value);
  while (match) {
    const index = Number(match[1]);
    const citation = citations[index - 1];
    if (citation) {
      ranges.push({ start: match.index, end: match.index + match[0].length, index, citation });
    }
    match = MARKER_RE.exec(value);
  }
  return ranges;
}

export function withTrailingCitationMarkers(text, citations = []) {
  const value = String(text || "");
  if (!citations.length || !value.trim()) return value;
  if (citationMarkerRanges(value, citations).length) return value;
  if (citations.some((item) => value.includes(item.url))) return value;
  return `${value.trimEnd()} ${citations.map((_, index) => `[${index + 1}]`).join("")}`;
}
