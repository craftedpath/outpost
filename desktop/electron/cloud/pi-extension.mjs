/**
 * Loaded by Pi on a cloud machine. Gives it Outpost's tools and the request
 * changes a local Pi run gets. It runs beside `machine-runner.mjs`, which
 * passes tool calls to the Mac, so it imports only Node built-ins and
 * `pi-tool-values.mjs`.
 */
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { coerceToolArguments, withServerTool, withoutOldToolImages } from "./pi-tool-values.mjs";

/** Not `fetch`, which gives up after five minutes. A tool can wait much longer for the user. */
function post(path, body) {
  return new Promise((resolve, reject) => {
    const call = request(`${process.env.OUTPOST_PI_URL}${path}`, { method: "POST" }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => { try { resolve(JSON.parse(text)); } catch (error) { reject(error); } });
      response.on("error", reject);
    });
    call.on("error", reject);
    call.end(JSON.stringify(body));
  });
}

export default function outpost(pi) {
  const { tools = [], webSearch = null, serviceTier = "", watchTier = false } = JSON.parse(readFileSync(process.env.OUTPOST_PI_CONFIG, "utf8"));
  for (const tool of tools) {
    pi.registerTool({
      name: tool.name,
      label: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      prepareArguments: (args) => coerceToolArguments(tool.parameters, args),
      ...(tool.sequential ? { executionMode: "sequential" } : {}),
      async execute(callId, args) {
        const { content, isError = false } = await post("/tool", { name: tool.name, callId, args: args || {} });
        return { content, details: { failed: isError } };
      },
    });
  }
  const own = new Set(tools.map((tool) => tool.name));
  // Pi flags a result as failed only when a tool throws, which would drop its screenshots.
  pi.on("tool_result", (event) => (own.has(event.toolName) && event.details?.failed ? { isError: true } : undefined));
  pi.on("context", (event) => {
    const messages = withoutOldToolImages(event.messages);
    return messages ? { messages } : undefined;
  });
  if (webSearch || serviceTier) {
    pi.on("before_provider_request", ({ payload }) => {
      const next = webSearch ? withServerTool(payload, webSearch) : payload;
      return serviceTier ? { ...next, service_tier: serviceTier } : next;
    });
  }
  if (webSearch || watchTier) {
    pi.on("provider_stream_event", async ({ data }) => {
      const sources = webSearch && data?.choices?.some((choice) => choice?.delta?.annotations?.length || choice?.message?.annotations?.length);
      const slower = watchTier && data?.type === "response.completed" && data.response?.service_tier === "default";
      if (sources) await post("/note", { type: "pi.sources", choices: data.choices });
      if (slower) await post("/note", { type: "pi.standard_speed" });
    });
  }
}
