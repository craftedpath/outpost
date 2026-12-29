import { mergeSearchCitations } from "./search-citations.mjs";
import { withServerTool } from "./pi-tool-values.mjs";
import { OPENROUTER_WEB_SEARCH_TOOL, usesOpenRouterSearch } from "./search-provider.mjs";

/** The `url_citation` annotations OpenRouter streams after a web search, as Outpost citations. */
export function openRouterCitations(chunk) {
  const annotations = (Array.isArray(chunk?.choices) ? chunk.choices : [])
    .flatMap((choice) => [...(choice?.delta?.annotations || []), ...(choice?.message?.annotations || [])]);
  return annotations
    .filter((annotation) => annotation?.type === "url_citation" && annotation.url_citation?.url)
    .map((annotation) => ({ url: annotation.url_citation.url, title: annotation.url_citation.title || "" }));
}

/** Adds OpenRouter's web search to a request body once, leaving any the caller set alone. */
export function withOpenRouterSearchTool(payload) {
  return withServerTool(payload, OPENROUTER_WEB_SEARCH_TOOL);
}

/**
 * A run-local runtime wrapper for runs that search through OpenRouter. OpenRouter
 * runs the search inside the model call, so Pi never sees a tool call. This adds
 * the tool to each request on the user's own OpenRouter key and turns the streamed sources into `citations` events for the whole run.
 * Never mutate the shared runtime: concurrent threads use different providers.
 */
export function withOpenRouterSearch(runtime, { providerId, onEvent = () => {} } = {}) {
  if (!usesOpenRouterSearch(providerId)) return runtime;
  let citations = [];
  return new Proxy(runtime, {
    get(target, key) {
      if (key === "streamSimple") return (model, context, options = {}) => target.streamSimple(model, context, {
        ...options,
        async onPayload(payload, requestModel) {
          const transformed = await options.onPayload?.(payload, requestModel);
          return withOpenRouterSearchTool(transformed ?? payload);
        },
        async onProviderStreamEvent(data, requestModel) {
          await options.onProviderStreamEvent?.(data, requestModel);
          const found = openRouterCitations(data);
          if (!found.length) return;
          const next = mergeSearchCitations(citations, found);
          if (next.length === citations.length) return;
          citations = next;
          onEvent({ type: "citations", citations });
        },
      });
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
