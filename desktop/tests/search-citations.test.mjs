import assert from "node:assert/strict";
import test from "node:test";
import {
  citationDisplayName,
  citationMarkerRanges,
  extractSearchCitations,
  groupCitationMarkerRanges,
  isSearchToolName,
  mergeSearchCitations,
  summarizeSearchActivity,
  withTrailingCitationMarkers,
} from "../electron/ai/search-citations.mjs";

test("search tool names include Parallel MCP wrappers", () => {
  assert.equal(isSearchToolName("mcp__parallel-search__web_search"), true);
  assert.equal(isSearchToolName("mcp__parallel-search__web_fetch"), true);
  assert.equal(isSearchToolName("dataforseo_serp_google_organic"), true);
  assert.equal(isSearchToolName("list_teammates"), false);
});

test("search activity shows a web search call instead of the raw tool name", () => {
  assert.deepEqual(summarizeSearchActivity("mcp__parallel-search__web_search", { objective: "latest CPI print" }), {
    kind: "search",
    label: "Search the web",
    detail: "latest CPI print",
  });
  assert.deepEqual(summarizeSearchActivity("mcp__parallel-search__web_fetch", { url: "https://www.reuters.com/world/example" }), {
    kind: "search",
    label: "Read page",
    detail: "reuters.com",
  });
  assert.equal(summarizeSearchActivity("list_teammates", {}), null);
});

test("extracts citations from Parallel-style JSON results", () => {
  const citations = extractSearchCitations({
    results: [
      { title: "Reuters", url: "https://www.reuters.com/world/example" },
      { title: "AP", link: "https://apnews.com/article/1" },
    ],
  });
  assert.equal(citations.length, 2);
  assert.equal(citations[0].domain, "reuters.com");
  assert.equal(citations[1].url, "https://apnews.com/article/1");
});

test("extracts citations from markdown and bare URLs", () => {
  const citations = extractSearchCitations("See [BBC](https://www.bbc.com/news/1) and https://example.com/post.");
  assert.deepEqual(citations.map((item) => item.domain), ["bbc.com", "example.com"]);
  assert.equal(citations[0].title, "BBC");
});

test("merges citations without duplicates", () => {
  const merged = mergeSearchCitations(
    [{ url: "https://example.com/a", title: "A" }],
    [{ url: "https://example.com/a#frag", title: "A again" }, { url: "https://example.com/b", title: "B" }],
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[1].title, "B");
});

test("citation markers map [n] onto sources", () => {
  const citations = [{ url: "https://example.com/a", title: "A", domain: "example.com" }];
  const ranges = citationMarkerRanges("Inflation cooled [1] this month.", citations);
  assert.equal(ranges.length, 1);
  assert.equal(ranges[0].index, 1);
  assert.equal(withTrailingCitationMarkers("Inflation cooled.", citations), "Inflation cooled. [1]");
  assert.equal(withTrailingCitationMarkers("Inflation cooled [1].", citations), "Inflation cooled [1].");
});

test("citation pills use a short source name and collapse adjacent markers", () => {
  const reuters = { url: "https://www.reuters.com/world/1", title: "Reuters", domain: "reuters.com" };
  const ap = { url: "https://apnews.com/article/1", title: "AP", domain: "apnews.com" };
  assert.equal(citationDisplayName(reuters), "Reuters");
  assert.equal(citationDisplayName({ url: "https://www.ranchwork.com/jobs", title: "Horse jobs in Texas | RanchWork", domain: "ranchwork.com" }), "RanchWork");
  const groups = groupCitationMarkerRanges(citationMarkerRanges("See this [1][2] claim.", [reuters, ap]));
  assert.equal(groups.length, 1);
  assert.equal(groups[0].citations.length, 2);
});

test("native WebSearch, WebFetch, and search_web tools summarize as search activities", () => {
  assert.equal(isSearchToolName("WebSearch"), true);
  assert.equal(isSearchToolName("WebFetch"), true);
  assert.equal(isSearchToolName("search_web"), true);
  assert.deepEqual(summarizeSearchActivity("WebSearch", { query: "Outpost Mac app" }), {
    kind: "search",
    label: "Search the web",
    detail: "Outpost Mac app",
  });
  assert.deepEqual(summarizeSearchActivity("WebFetch", { url: "https://www.reuters.com/tech/example" }), {
    kind: "search",
    label: "Read page",
    detail: "reuters.com",
  });
});
