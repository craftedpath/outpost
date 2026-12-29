import assert from "node:assert/strict";
import test from "node:test";
import { openRouterCitations, withOpenRouterSearch, withOpenRouterSearchTool } from "../electron/ai/openrouter-search.mjs";
import { OPENROUTER_WEB_SEARCH_TOOL } from "../electron/ai/search-provider.mjs";

// Shaped like a real OpenRouter stream chunk after a Parallel search (Nov 25, 2026).
function annotationChunk(url, title) {
  return {
    id: "gen-1",
    object: "chat.completion.chunk",
    choices: [{ index: 0, delta: { role: "assistant", content: "", annotations: [{ type: "url_citation", url_citation: { url, title, start_index: 0, end_index: 0, content: "page text" } }] } }],
  };
}

const readFile = { type: "function", function: { name: "read_file", parameters: { type: "object", properties: {} } } };

function fakeRuntime(chunks = []) {
  const calls = [];
  return {
    calls,
    label: "runtime",
    streamSimple: async (model, context, options) => {
      // Pi keeps its own body when onPayload returns undefined.
      const params = { model: model.id, tools: [readFile] };
      calls.push((await options.onPayload?.(params, model)) ?? params);
      for (const chunk of chunks) await options.onProviderStreamEvent?.(chunk, model);
      return "stream";
    },
  };
}

test("streamed url_citation annotations become Outpost citations", () => {
  assert.deepEqual(openRouterCitations(annotationChunk("https://parallel.ai/pricing", "Parallel Pricing")), [{ url: "https://parallel.ai/pricing", title: "Parallel Pricing" }]);
  assert.deepEqual(openRouterCitations({ choices: [{ message: { annotations: [{ type: "url_citation", url_citation: { url: "https://a.test" } }] } }] }), [{ url: "https://a.test", title: "" }]);
  assert.deepEqual(openRouterCitations({ choices: [{ delta: { content: "Hi" } }] }), []);
  assert.deepEqual(openRouterCitations({ type: "response.completed" }), []);
});

test("the search tool joins a call that has tools, once", () => {
  const added = withOpenRouterSearchTool({ tools: [readFile] });
  assert.deepEqual(added.tools, [readFile, { type: "openrouter:web_search", parameters: { engine: "parallel", mode: "fast", max_results: 5, max_uses: 3 } }]);
  assert.equal(withOpenRouterSearchTool(added), added);
  const noTools = { messages: [] };
  assert.equal(withOpenRouterSearchTool(noTools), noTools);
  assert.equal(Object.isFrozen(OPENROUTER_WEB_SEARCH_TOOL.parameters), true);
});

test("a user's own OpenRouter key gets the search tool; other providers are left alone", async () => {
  const openrouter = fakeRuntime();
  await withOpenRouterSearch(openrouter, { providerId: "openrouter" }).streamSimple({ id: "m" }, {}, {});
  assert.equal(openrouter.calls[0].tools.at(-1).type, "openrouter:web_search");

  const anthropic = fakeRuntime();
  assert.equal(withOpenRouterSearch(anthropic, { providerId: "anthropic" }), anthropic);
});

test("sources stream as one growing citations list for the run", async () => {
  const events = [];
  const runtime = fakeRuntime([
    annotationChunk("https://parallel.ai/pricing", "Parallel Pricing"),
    annotationChunk("https://parallel.ai/pricing", "Parallel Pricing"),
    annotationChunk("https://docs.parallel.ai/search/modes", "Search Modes"),
    { choices: [{ delta: { content: "Done" } }] },
  ]);
  const wrapped = withOpenRouterSearch(runtime, { providerId: "openrouter", onEvent: (event) => events.push(event) });
  await wrapped.streamSimple({ id: "m" }, {}, {});
  await wrapped.streamSimple({ id: "m" }, {}, {});
  assert.deepEqual(events.map((event) => event.citations.map((item) => item.url)), [
    ["https://parallel.ai/pricing"],
    ["https://parallel.ai/pricing", "https://docs.parallel.ai/search/modes"],
  ]);
  assert.equal(wrapped.label, "runtime");
});

test("the caller's own payload and stream hooks still run", async () => {
  const seen = [];
  const runtime = fakeRuntime([annotationChunk("https://a.test", "A")]);
  await withOpenRouterSearch(runtime, { providerId: "openrouter" }).streamSimple({ id: "m" }, {}, {
    onPayload: (payload) => ({ ...payload, service_tier: "priority" }),
    onProviderStreamEvent: (chunk) => seen.push(chunk.id),
  });
  assert.equal(runtime.calls[0].service_tier, "priority");
  assert.equal(runtime.calls[0].tools.at(-1).type, "openrouter:web_search");
  assert.deepEqual(seen, ["gen-1"]);
});

test("other providers keep the untouched runtime", () => {
  const runtime = fakeRuntime();
  for (const providerId of ["anthropic", "openai-codex", "fireworks", "google"]) assert.equal(withOpenRouterSearch(runtime, { providerId }), runtime);
});
