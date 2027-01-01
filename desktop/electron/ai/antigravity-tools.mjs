import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  createBashToolDefinition, createEditToolDefinition, createFindToolDefinition,
  createGrepToolDefinition, createLsToolDefinition, createReadToolDefinition, createWriteToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { DESKTOP_RULES } from "../computers/cua-service.mjs";
import { resolveMcpBridgeActivity } from "./mcp-tool-search.mjs";
import { activityForPiTool, toolDisplayInfo, viewedImageDataUrl } from "./pi-events.mjs";
import { outpostToolResultToPi } from "./pi-tools.mjs";
import { sandboxedPiBashTool, sandboxWritableRoots, seatbeltProfile, writeSeatbeltProfile } from "./shell-sandbox.mjs";

function outpostFileTools(cwd, { sandboxed, protectedPaths, secretEnv }) {
  const files = [
    createReadToolDefinition, createWriteToolDefinition, createEditToolDefinition,
    createGrepToolDefinition, createFindToolDefinition, createLsToolDefinition,
  ].map((create) => create(cwd));
  const bash = sandboxed ? sandboxedPiBashTool(cwd, {
    createBashToolDefinition, env: secretEnv,
    profilePath: writeSeatbeltProfile(seatbeltProfile({ writableRoots: sandboxWritableRoots({ cwd }), deniedReads: protectedPaths })),
  }) : createBashToolDefinition(cwd, { exposeSessionEnvironment: false, ...(secretEnv && { spawnHook: context => ({ ...context, env: { ...context.env, ...secretEnv } }) }) });
  return [bash, ...files];
}

async function resolvedToolPath(path, cwd) {
  const value = path.replace(/^@/, "").replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ");
  const target = value.startsWith("file://") ? fileURLToPath(value)
    : value === "~" || value.startsWith("~/") ? join(homedir(), value.slice(2)) : resolve(cwd, value);
  async function canonical(candidate) {
    try {
      return await realpath(candidate);
    } catch (error) {
      const parent = dirname(candidate);
      if (error.code !== "ENOENT" || parent === candidate) throw error;
      return join(await canonical(parent), basename(candidate));
    }
  }
  return canonical(target);
}

function allowedValuesNote(description, values) {
  const note = `One of ${values.map((value) => JSON.stringify(value)).join(", ")}.`;
  return description ? `${description} ${note}` : note;
}

/**
 * Gemini only accepts string enums and turns const or anyOf-of-const into enums,
 * so numeric choices such as days 7/30/90/365 arrive empty and fail the request.
 * Keep the type, drop non-string choices into the description, and let the tool
 * server keep validating the real values.
 */
export function geminiCompatibleSchema(schema) {
  if (Array.isArray(schema)) return schema.map(geminiCompatibleSchema);
  if (!schema || typeof schema !== "object") return schema;
  const next = {};
  for (const [key, value] of Object.entries(schema)) {
    next[key] = ["properties", "$defs", "definitions", "patternProperties"].includes(key) && value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).map(([name, child]) => [name, geminiCompatibleSchema(child)]))
      : geminiCompatibleSchema(value);
  }
  const choices = schema.anyOf || schema.oneOf;
  if (Array.isArray(choices) && choices.length && choices.every((choice) => choice && typeof choice === "object" && "const" in choice)) {
    const values = choices.map((choice) => choice.const);
    const types = [...new Set(values.map((value) => (Number.isInteger(value) ? "integer" : typeof value)))];
    const { anyOf, oneOf, ...rest } = next;
    if (types.length === 1 && types[0] === "string") return { ...rest, type: "string", enum: values };
    const type = types.every((type) => type === "integer") ? "integer" : types.every((type) => ["integer", "number"].includes(type)) ? "number" : types.length === 1 ? types[0] : undefined;
    return { ...rest, ...(type ? { type } : {}), description: allowedValuesNote(rest.description, values) };
  }
  if ("const" in next && typeof next.const !== "string") {
    const { const: value, ...rest } = next;
    return { ...rest, description: allowedValuesNote(rest.description, [value]) };
  }
  if (Array.isArray(next.enum) && next.enum.some((value) => typeof value !== "string")) {
    const { enum: values, ...rest } = next;
    return { ...rest, description: allowedValuesNote(rest.description, values) };
  }
  return next;
}

function toolFailure(text) {
  return { isError: true, content: [{ type: "text", text }] };
}

export function startAntigravityTools(options) {
  return startOutpostTools({ ...options, mapSchema: geminiCompatibleSchema });
}

/** Only the current turn receives the bearer token for this loopback server. */
export async function startOutpostTools({
  mapSchema = schema => schema, secretRedactor, secretEnv,
  cwd, runtimes, gate, sandboxed, protectedPaths, signal, onEvent, onToolResult, onDenied,
}) {
  const entries = new Map(outpostFileTools(cwd, { sandboxed, protectedPaths, secretEnv }).map((tool) => [tool.name, { tool }]));
  for (const runtime of runtimes) {
    for (const tool of runtime?.tools || []) {
      if (!entries.has(tool.name)) entries.set(tool.name, { tool, runtime });
    }
  }
  const compactDescription = (tool) => {
    const text = String(tool.description || tool.name);
    return tool.name.startsWith("computer_") && text.startsWith(DESKTOP_RULES) ? text.slice(DESKTOP_RULES.length) || tool.name : text;
  };
  const tools = [...entries.values()].map(({ tool }) => ({
    name: tool.name, description: compactDescription(tool),
    inputSchema: mapSchema(tool.parameters || { type: "object" }),
  }));
  const displayInfo = toolDisplayInfo(runtimes);
  const describeActivity = (toolName, toolInput, toolResult = null) => {
    const bridge = resolveMcpBridgeActivity(toolName, toolInput, displayInfo);
    if (bridge?.activity) return bridge.activity;
    return activityForPiTool(bridge?.toolName || toolName, bridge?.args || toolInput, toolResult, bridge?.info || displayInfo(toolName));
  };
  const key = randomUUID();
  let queue = Promise.resolve();
  let closed = false;

  async function execute({ name, arguments: input = {} }, requestSignal) {
    if (closed || signal?.aborted || requestSignal.aborted) return toolFailure("The Outpost turn stopped.");
    const entry = entries.get(name);
    if (!entry) return toolFailure("Outpost did not expose this tool.");
    let args = input;
    if (!entry.runtime && name !== "bash" && typeof input.path === "string") {
      try {
        args = { ...input, path: await resolvedToolPath(input.path, cwd) };
      } catch {
        return toolFailure("Outpost could not resolve the requested path.");
      }
    }
    if (name === "bash" && typeof args.command !== "string") return toolFailure("Provide a shell command.");
    const id = randomUUID();
    const filePath = typeof args.path === "string" && ["read", "edit", "write"].includes(name) ? args.path : undefined;
    const decision = await gate.decide(name, args, id);
    if (!decision.allowed) {
      const reason = decision.reason || "Outpost denied this tool request.";
      onDenied?.(name, reason);
      onEvent({ type: "activity", activity: { ...describeActivity(name, input), id, ...(filePath ? { filePath } : {}), status: "failed", error: reason } });
      return toolFailure(reason);
    }
    const approval = gate.redeem(id);
    if (closed) return toolFailure("The Outpost turn stopped.");
    const toolSignal = signal ? AbortSignal.any([signal, requestSignal]) : requestSignal;
    const started = Date.now();
    const activity = describeActivity(name, input);
    onEvent({ type: "activity", activity: { ...activity, id, ...(filePath ? { filePath } : {}), status: "in_progress" } });
    try {
      toolSignal.throwIfAborted();
      const raw = entry.runtime
        ? await entry.runtime.executeTool(name, args, { signal: toolSignal, approvedForeground: Boolean(approval.foreground) })
        : await entry.tool.execute(id, entry.tool.prepareArguments?.(args) ?? args, toolSignal);
      const result = entry.runtime ? outpostToolResultToPi(raw) : raw;
      const detail = describeActivity(name, input, raw);
      const isError = Boolean(raw?.isError || detail.status === "failed");
      const content = result?.content || [];
      const output = content.filter(({ type }) => type === "text").map(({ text }) => text).join("\n");
      const viewed = name === "read" ? viewedImageDataUrl(content) : "";
      onToolResult?.(raw, output);
      onEvent({
        type: "activity",
        activity: {
          ...detail, id, status: isError ? "failed" : "completed",
          output: output.slice(0, 20_000), outputTruncated: output.length > 20_000,
          durationMs: Date.now() - started,
          ...(filePath ? { filePath } : {}),
          ...(raw?.details?.diff ? { diff: String(raw.details.diff).slice(0, 20_000) } : {}),
          ...(viewed ? { dataUrl: viewed } : {}),
        },
      });
      return { content: secretRedactor ? secretRedactor.deep(content) : content, isError };
    } catch (error) {
      const text = error.message || "Outpost tool failed.";
      onEvent({ type: "activity", activity: { ...activity, id, ...(filePath ? { filePath } : {}), status: "failed", error: text, durationMs: Date.now() - started } });
      return toolFailure(secretRedactor ? secretRedactor.text(text) : text);
    }
  }

  const server = createServer(async (request, response) => {
    if (closed || request.url !== "/mcp" || request.headers.authorization !== `Bearer ${key}`) {
      response.writeHead(404).end();
      return;
    }
    const mcp = new Server({ name: "outpost", version: "1" }, { capabilities: { tools: {} } });
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
    mcp.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
    mcp.setRequestHandler(CallToolRequestSchema, ({ params }, { signal: requestSignal }) => {
      const result = queue.then(() => execute(params, requestSignal));
      queue = result.catch(() => {});
      return result;
    });
    try {
      await mcp.connect(transport);
      await transport.handleRequest(request, response);
    } catch {
      if (!response.headersSent) response.writeHead(500).end();
      else response.end();
    } finally {
      await mcp.close();
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    hasTool: (name) => entries.has(name),
    definition: { type: "http", name: "outpost", url: `http://127.0.0.1:${server.address().port}/mcp`,
      headers: [{ name: "Authorization", value: `Bearer ${key}` }] },
    async close() {
      closed = true;
      const stopped = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await stopped;
      await queue;
    },
  };
}
