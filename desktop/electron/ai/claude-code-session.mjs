import { planFromTodoWrite } from "./run-plan.mjs";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { copyFile, cp, mkdir, readdir, realpath, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createSdkMcpServer, getSessionInfo, query as claudeQuery, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { APP_SLUG, STORE_NAME } from "../../src/appIdentity.js";
import { goalCommandError, goalCommandText, parseGoalCommand } from "../../src/goalStatus.js";
import { permissionPromptView } from "../../src/toolPermissionView.js";
import { sanitizePromptSuggestion } from "../../src/promptSuggestion.js";
import { isFolderRun } from "../code/code-mode.mjs";
import { claudeCodeEffort, claudeCodeModel, claudeCodeSessionId, claudeCodeThreadId } from "./claude-code-provider.mjs";
import { USAGE_LIMIT_CODE, claudeCodeUsageLimit, usageLimitError } from "./model-fallback.mjs";
import { resolveClaudeCodeExecutable } from "./claude-code-executable.mjs";
import { buildRunInstructions } from "./outpost-harness.mjs";
import { promptWithHistory } from "./run-history.mjs";
import { extractSearchCitations, mergeSearchCitations, summarizeSearchActivity } from "./search-citations.mjs";
import { toolDisplayInfo, viewedImageDataUrl } from "./pi-events.mjs";
import { GENERATE_IMAGE_TOOL, imageToolActivity } from "./image-generation.mjs";
import { GENERATE_SOUND_TOOL, soundToolActivity } from "./sound-generation.mjs";
import { unwrapDeferredMcpCall } from "./mcp-tool-search.mjs";
import {
  DECISION_ASK,
  DECISION_DENY,
  buildToolCatalog,
  chatGrantStore,
  decideToolCall,
  foregroundApproved,
  profileForRequest,
  scheduledRunPolicy,
  shellSandboxRequested,
  requestsForegroundControl,
  withStandingGrants,
} from "./tool-policy.mjs";
import { createPermissionFlow, permissionRequestEvent } from "./permission-flow.mjs";
import { UNSANDBOXED_PARAMETER, claudeCodeSandboxSettings } from "./shell-sandbox.mjs";

export const OUTPOST_MCP_SERVER = "outpost";
const OUTPOST_TOOL_PREFIX = `mcp__${OUTPOST_MCP_SERVER}__`;
/** Every run gets the same built-ins; a run with no folder uses them in its own scratch folder. */
export const BUILTIN_TOOLS = ["Read", "Write", "Edit", "Bash", "Grep", "Glob", "TodoWrite", "Agent", "WebSearch", "WebFetch"];
/**
 * Tools with no effect outside the run, so Outpost's policy has nothing to decide.
 * Agent only starts a subagent; every tool call the subagent makes still goes
 * through the PreToolUse hook (tagged with its `agent_id`).
 */
const INERT_TOOLS = new Set(["TodoWrite", "Agent"]);
const OUTPUT_LIMIT = 20_000;
/** Steps kept per subagent row; a long subagent keeps its most recent ones. */
const AGENT_STEP_LIMIT = 200;
/**
 * Each Outpost turn is its own `claude` process, so a `run_in_background` shell
 * dies when the turn ends. Background tasks stay off and long jobs detach instead.
 */
const LONG_JOB_INSTRUCTION = "Background Bash tasks are off: each Outpost turn ends its Claude Code process, which stops them. Run commands that finish within a few minutes in the foreground. For longer jobs (benchmarks, builds, servers), start them detached so they outlive this turn, for example `nohup <command> > <log file> 2>&1 &`, tell the user the log path, and read the log or its output files on later turns to check progress.";

export function claudeCodeDir(userDataPath) {
  return join(String(userDataPath || "").trim(), "claude-code");
}

/**
 * Outpost's policy speaks Pi's builtin names. Claude Code's builtins map onto
 * them so one decision table covers both runtimes; Outpost tools arrive through
 * the in-process `outpost` MCP server under their own names.
 */
export function outpostToolCall(toolName, input = {}) {
  const name = String(toolName || "");
  const args = input && typeof input === "object" ? input : {};
  if (name.startsWith(OUTPOST_TOOL_PREFIX)) return { toolName: name.slice(OUTPOST_TOOL_PREFIX.length), input: args };
  switch (name) {
    case "Read": return { toolName: "read", input: { path: args.file_path } };
    case "Write": return { toolName: "write", input: { path: args.file_path } };
    case "Edit":
    case "MultiEdit": return { toolName: "edit", input: { path: args.file_path } };
    case "NotebookEdit": return { toolName: "edit", input: { path: args.notebook_path } };
    case "Bash": return { toolName: "bash", input: { command: args.command, ...(args[UNSANDBOXED_PARAMETER] === true ? { [UNSANDBOXED_PARAMETER]: true } : {}) } };
    case "Grep": return { toolName: "grep", input: { pattern: args.pattern, path: args.path, glob: args.glob } };
    case "Glob": return { toolName: "find", input: { path: args.path, pattern: args.pattern } };
    case "WebSearch": return { toolName: "web_search", input: { query: args.query } };
    case "WebFetch": return { toolName: "web_fetch", input: { url: args.url } };
    default: return { toolName: name, input: args };
  }
}

function truncate(value, max = 140) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

function permissionPrompt(call, decision, { foreground }) {
  if (foreground) return { question: "Allow Outpost to briefly bring its browser forward for this action?", detail: "" };
  const target = call.input.command || call.input.path || call.input.pattern || call.input.query || call.input.url || "";
  const question = target ? `Allow “${call.toolName}” on “${truncate(target)}”?` : `Allow “${call.toolName}”?`;
  const detail = target
    ? truncate(target, 800)
    : Object.entries(call.input).slice(0, 6).map(([key, value]) => `${key}: ${truncate(typeof value === "string" ? value : JSON.stringify(value), 120)}`).join("\n");
  return { question: decision.reason ? `${question} It ${decision.reason}.` : question, detail };
}

/**
 * The prompt for a call Claude Code itself asks about after Outpost's policy
 * allowed it, such as a write to `.git` or a new network host in the sandbox.
 * It uses Claude Code's own wording and reason. It may be allowed for this
 * chat, scoped to the path or the exact request, unless Claude Code says a
 * standing answer would grant more than the request.
 */
export function claudeCodeAskDecision(toolName, input = {}, options = {}) {
  const scope = options.blockedPath || createHash("sha256").update(JSON.stringify(input ?? {})).digest("hex").slice(0, 16);
  const name = options.displayName || toolName;
  return {
    decision: DECISION_ASK,
    effect: "",
    server: "",
    reason: "",
    grants: options.suppressAlwaysAllowRule ? [] : [{ key: `claude|${toolName}|${scope}`, label: [name, options.blockedPath].filter(Boolean).join(" · ") }],
    standing: false,
    reviewable: false,
    risky: options.defaultToNo === true,
  };
}

/**
 * Outpost's permission gate for Claude Code. It runs as a PreToolUse hook, which
 * fires for every tool call, so reads, shell, edits, and Outpost tools all pass
 * through the same table and approval flow Pi uses.
 */
export function createClaudeCodePermissionGate({
  profile,
  permissionMode,
  catalog,
  cwd,
  readRoots = [],
  protectedPaths = [],
  rules,
  grants = new Set(),
  scheduled = null,
  sandboxed = false,
  review = null,
  onReview,
  onPermissionRequest,
  waitForPermission,
} = {}) {
  const approvals = new Map();

  const resolveCall = createPermissionFlow({
    decide: (call) => decideToolCall(call, { profile, mode: permissionMode, catalog, cwd, readRoots, protectedPaths, rules, grants, scheduled, sandboxed }),
    grants,
    review,
    onReview,
    ask: async (call, decision, verdict) => {
      const foreground = requestsForegroundControl(call);
      const sdk = call.sdkOptions || {};
      const prompt = permissionPrompt(call, decision, { foreground });
      const view = permissionPromptView({ toolName: call.toolName, input: call.input, effect: decision.effect, server: decision.server, foreground });
      if (sdk.blockedPath && !view.rows.some((row) => row.value === sdk.blockedPath)) view.rows.push({ label: "Path", value: sdk.blockedPath, kind: "code" });
      if (sdk.decisionReason) view.rows.push({ label: "Why", value: String(sdk.decisionReason), kind: "text" });
      const request = permissionRequestEvent({
        decision,
        review: verdict,
        toolName: call.toolName,
        question: sdk.title || prompt.question,
        detail: sdk.description || prompt.detail,
        view: sdk.displayName && !decision.effect ? { ...view, category: sdk.displayName } : view,
      });
      onPermissionRequest?.(request);
      return typeof waitForPermission === "function" ? waitForPermission({ permissionId: request.permissionId }) : false;
    },
  });

  async function decide(toolName, input, toolUseId) {
    // A worktree is a git write and a remote agent leaves this Mac, so subagents stay in the run's folder.
    if (toolName === "Agent" && input?.isolation) return { allowed: false, reason: "Outpost runs subagents in this folder. Leave out isolation." };
    if (INERT_TOOLS.has(toolName)) return { allowed: true };
    const rawCall = outpostToolCall(toolName, input);
    const unwrapped = unwrapDeferredMcpCall(rawCall, catalog);
    if (unwrapped?.error) return { allowed: false, reason: unwrapped.error };
    const call = unwrapped ? { ...rawCall, toolName: unwrapped.toolName, input: unwrapped.input } : rawCall;
    const { decision, allowed, answer } = await resolveCall(call);
    if (decision.decision === DECISION_DENY) {
      return { allowed: false, reason: decision.reason || "Outpost's permission rules do not allow this tool call." };
    }
    if (!allowed) return { allowed: false, reason: "The user denied this tool call." };
    if (toolUseId && foregroundApproved(call, decision, answer)) approvals.set(toolUseId, { foreground: true });
    return { allowed: true };
  }

  return {
    decide,
    redeem(toolUseId) {
      const approval = approvals.get(toolUseId) || {};
      approvals.delete(toolUseId);
      return approval;
    },
    async preToolUse(input) {
      const result = await decide(input?.tool_name, input?.tool_input, input?.tool_use_id);
      return {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: result.allowed ? "allow" : "deny",
          ...(result.reason ? { permissionDecisionReason: result.reason } : {}),
        },
      };
    },
    /** Claude Code can still ask after the hook allowed a call; the user answers in Outpost. */
    async canUseTool(toolName, input, options = {}) {
      if (scheduled?.unattended) {
        const result = await decide(toolName, input, options.toolUseID);
        return result.allowed
          ? { behavior: "allow", updatedInput: input, toolUseID: options.toolUseID }
          : { behavior: "deny", message: result.reason || "This scheduled run cannot ask for approval.", toolUseID: options.toolUseID };
      }
      const call = { ...outpostToolCall(toolName, input), sdkOptions: options };
      const answer = await resolveCall.ask(call, claudeCodeAskDecision(toolName, input, options));
      return answer.allowed
        ? { behavior: "allow", updatedInput: input, toolUseID: options.toolUseID }
        : { behavior: "deny", message: "The user denied this tool call.", toolUseID: options.toolUseID };
    },
  };
}

/**
 * Outpost tools describe their inputs in JSON Schema; the Agent SDK wants a Zod
 * shape. Each property converts on its own so one exotic property cannot drop
 * the arguments of the whole tool.
 */
export function jsonSchemaToZodShape(schema) {
  const properties = schema && typeof schema === "object" && schema.properties && typeof schema.properties === "object" ? schema.properties : {};
  const required = new Set(Array.isArray(schema?.required) ? schema.required : []);
  return Object.fromEntries(Object.entries(properties).map(([key, value]) => {
    let field;
    try {
      field = z.fromJSONSchema(value && typeof value === "object" ? value : {});
    } catch {
      field = z.any();
    }
    if (typeof value?.description === "string" && !field.description) field = field.describe(value.description);
    return [key, required.has(key) ? field : field.optional()];
  }));
}

export function outpostToolResultToClaude(result) {
  if (result == null) return { content: [{ type: "text", text: "" }] };
  if (typeof result === "string") return { content: [{ type: "text", text: result }] };
  const content = [];
  if (result.text) content.push({ type: "text", text: String(result.text) });
  // A browser script can return several screenshots; older results carry one.
  for (const url of result.imageDataUrls?.length ? result.imageDataUrls : [result.imageDataUrl]) {
    const image = String(url || "").match(/^data:([^;]+);base64,(.+)$/i);
    if (image) content.push({ type: "image", mimeType: image[1], data: image[2] });
  }
  if (!content.length) content.push({ type: "text", text: JSON.stringify(result) });
  return { content, ...(result.activity?.status === "failed" ? { isError: true } : {}) };
}

/**
 * Serves Outpost's workspace, MCP, browser, and image tools to Claude Code from this
 * process. Browser tools drive one shared surface, so they run one at a time.
 * The run's signal reaches every tool, so Stop also ends a running browser script.
 */
export function createOutpostClaudeMcpServer(runtimes = [], { gate = null, onActivity = () => {}, pendingToolUses = new Map(), signal = null } = {}) {
  let browserQueue = Promise.resolve();
  const tools = [];
  for (const { runtime, sequential } of runtimes) {
    for (const outpostTool of Array.isArray(runtime?.tools) ? runtime.tools : []) {
      const name = outpostTool.name;
      tools.push(tool(name, outpostTool.description || name, jsonSchemaToZodShape(outpostTool.parameters), async (args, extra) => {
        const toolUseId = pendingToolUses.get(name)?.shift() || "";
        const approval = gate?.redeem(toolUseId) || {};
        const signals = [signal, extra?.signal].filter((value) => value instanceof AbortSignal);
        const execute = () => runtime.executeTool(name, args || {}, {
          ...(signals.length ? { signal: signals.length === 1 ? signals[0] : AbortSignal.any(signals) } : {}),
          approvedForeground: Boolean(approval.foreground),
        });
        const pending = sequential ? browserQueue.then(execute) : execute();
        if (sequential) browserQueue = pending.catch(() => {});
        const result = await pending;
        if (toolUseId && result?.activity) onActivity(toolUseId, result.activity);
        return outpostToolResultToClaude(result);
      }));
    }
  }
  return createSdkMcpServer({ name: OUTPOST_MCP_SERVER, version: "1.0.0", tools, alwaysLoad: true });
}

/** Activity rows for the transcript, in the same shape Pi runs produce. */
export function activityForClaudeTool(toolName, input = {}, activity = null, info = null) {
  const name = String(toolName || "");
  const args = input && typeof input === "object" ? input : {};
  if (name.startsWith(OUTPOST_TOOL_PREFIX)) {
    const outpostName = name.slice(OUTPOST_TOOL_PREFIX.length);
    const search = summarizeSearchActivity(outpostName, args);
    if (search) return search;
    if (outpostName === GENERATE_IMAGE_TOOL) return imageToolActivity(args, activity);
    if (outpostName === GENERATE_SOUND_TOOL) return soundToolActivity(args, activity);
    if (activity) return { ...activity, kind: activity.kind || "tool", label: activity.label || activity.title || outpostName };
    return { kind: "tool", label: outpostName, detail: "Using connected tool", ...(info?.server ? { server: info.server } : {}), ...(info?.title ? { title: info.title } : {}) };
  }
  switch (name) {
    case "Bash": return { kind: "command", label: "Ran command", detail: String(args.command || "Running locally").slice(0, 4_000) };
    case "Write": return { kind: "command", label: "Wrote file", detail: String(args.file_path || "").slice(0, 180) };
    case "Edit":
    case "MultiEdit": return { kind: "command", label: "Edited file", detail: String(args.file_path || "").slice(0, 180) };
    case "Read": return { kind: "tool", label: "Read file", detail: String(args.file_path || "") };
    case "Grep": return { kind: "tool", label: "Grep", detail: `${args.pattern || ""}${args.path ? ` in ${args.path}` : ""}` };
    case "Glob": return { kind: "tool", label: "Glob", detail: String(args.pattern || "") };
    case "TodoWrite": return { kind: "tool", label: "Updated plan", detail: "" };
    case "Agent": return { kind: "agent", label: "Agent", detail: String(args.description || "Subagent"), agentType: String(args.subagent_type || "general-purpose") };
    case "WebSearch":
    case "WebFetch": return summarizeSearchActivity(name, args) || { kind: "search", label: name, detail: "" };
    default: return { kind: "tool", label: name || "Tool", detail: "" };
  }
}

/** The Outpost tool name inside a Claude Code `mcp__outpost__` name, or "" for built-in tools. */
function outpostToolName(name) {
  const value = String(name || "");
  return value.startsWith(OUTPOST_TOOL_PREFIX) ? value.slice(OUTPOST_TOOL_PREFIX.length) : "";
}

function filePathFor(toolName, input = {}) {
  return ["Read", "Write", "Edit", "MultiEdit"].includes(toolName) ? input?.file_path : undefined;
}

function resultText(content) {
  if (typeof content === "string") return content;
  return (Array.isArray(content) ? content : []).filter((part) => part?.type === "text").map((part) => part.text || "").join("\n");
}

/**
 * Turns Agent SDK messages into Outpost run events. Text streams as token deltas
 * inside one utterance; each assistant message starts a new utterance, and the
 * visible reply accumulates across tool rounds instead of being replaced.
 */
/** Claude Code's internal end-of-turn diagnostic, which is never a reply. */
const CLAUDE_CODE_DIAGNOSTIC = /^\s*\[ede_diagnostic\]/m;

export function createClaudeCodeEventAdapter({ onEvent = () => {}, toolInfo = () => null } = {}) {
  const utterances = new Map();
  const toolCalls = new Map();
  const toolActivity = new Map();
  let messageId = "";
  let lastItem = null;
  let lastMessageUsedTools = false;
  let compacting = false;
  let citations = [];
  let sessionId = "";
  let finalResponse = "";
  let error = "";
  /** The text of Claude Code's last API error message, such as "API Error: Connection lost while your computer was asleep". */
  let apiError = "";
  /** Whether Claude Code ended a turn with its internal diagnostic instead of a reply. */
  let silentTurn = false;
  /** The plan limit Claude Code turned the run away on, from its `rate_limit_event`. */
  let usageLimit = null;
  /** Subagent rows by the Agent call that started them: steps, live status, and usage. */
  const agents = new Map();
  /** Agent calls made inside a subagent, mapped to the top-level row their steps join. */
  const agentRoots = new Map();

  const text = () => [...utterances.values()].map((entry) => entry.text).filter(Boolean).join("\n\n");

  function agentFields(id) {
    const agent = agents.get(id);
    if (!agent) return {};
    return {
      steps: agent.steps,
      ...(agent.progress ? { progress: agent.progress } : {}),
      ...(agent.summary ? { summary: agent.summary } : {}),
      ...(agent.usage ? { usage: agent.usage } : {}),
    };
  }

  function emitAgent(id) {
    const started = toolCalls.get(id);
    if (!started) return;
    onEvent({
      type: "activity",
      activity: { id, ...activityForClaudeTool(started.name, started.input), ...agentFields(id), status: "in_progress" },
    });
  }

  /** A subagent's own tool calls become compact steps on its row; its prose stays private to the parent. */
  function handleSubagent(message) {
    const parent = message.parent_tool_use_id;
    const rootId = agentRoots.get(parent) || parent;
    const agent = agents.get(rootId);
    if (!agent) return;
    let changed = false;
    if (message.type === "assistant") {
      for (const part of message.message?.content || []) {
        if (part?.type !== "tool_use") continue;
        if (part.name === "Agent") agentRoots.set(part.id, rootId);
        const activity = activityForClaudeTool(part.name, part.input, null, toolInfo(outpostToolName(part.name)));
        const step = { id: part.id, kind: activity.kind, label: activity.label, detail: truncate(activity.detail, 300), status: "in_progress" };
        const filePath = filePathFor(part.name, part.input);
        if (filePath) step.filePath = filePath;
        if (activity.server) step.server = activity.server;
        if (activity.title) step.title = activity.title;
        agent.steps = [...agent.steps, step].slice(-AGENT_STEP_LIMIT);
        changed = true;
      }
    }
    if (message.type === "user") {
      for (const part of Array.isArray(message.message?.content) ? message.message.content : []) {
        if (part?.type !== "tool_result") continue;
        const failed = Boolean(part.is_error);
        agent.steps = agent.steps.map((step) => step.id === part.tool_use_id
          ? { ...step, status: failed ? "failed" : "completed", ...(failed ? { error: truncate(resultText(part.content), 180) || "Tool failed" } : {}) }
          : step);
        changed = true;
      }
    }
    if (changed) emitAgent(rootId);
  }

  /** `task_*` messages carry a subagent's live status line, usage, and final summary. */
  function handleTask(message) {
    const agent = agents.get(message.tool_use_id);
    if (!agent || message.skip_transcript || message.ambient) return;
    if (message.subtype === "task_progress") {
      agent.progress = truncate(message.summary || message.description, 160);
    }
    if (message.subtype === "task_notification") {
      agent.summary = String(message.summary || "").slice(0, OUTPUT_LIMIT);
      agent.progress = "";
    }
    if (message.usage) {
      agent.usage = { toolUses: Number(message.usage.tool_uses) || 0, totalTokens: Number(message.usage.total_tokens) || 0, durationMs: Number(message.usage.duration_ms) || 0 };
    }
    emitAgent(message.tool_use_id);
  }

  function emitItem(key, value, phase = "progress") {
    if (!value) return;
    const previous = utterances.get(key);
    const item = { id: `claude-${key}`, type: "message", text: value, phase, startedAt: previous?.startedAt || Date.now() };
    utterances.set(key, { text: value, startedAt: item.startedAt });
    lastItem = item;
    onEvent({ type: "run.item", item });
    onEvent({ type: "agent.message", text: text(), status: "item.updated" });
  }

  function handleStream(event = {}) {
    if (event.type === "message_start") {
      messageId = event.message?.id || `message-${utterances.size + 1}`;
      lastMessageUsedTools = false;
      return;
    }
    if (event.type === "content_block_start" && event.content_block?.type === "thinking") {
      onEvent({ type: "run.phase", phase: "Thinking" });
      return;
    }
    if (event.type === "content_block_delta") {
      const key = `${messageId}-${event.index ?? 0}`;
      if (event.delta?.type === "text_delta" && event.delta.text) {
        emitItem(key, `${utterances.get(key)?.text || ""}${event.delta.text}`);
      }
      if (event.delta?.type === "thinking_delta" && event.delta.thinking) {
        onEvent({ type: "thinking", text: event.delta.thinking });
      }
    }
  }

  function handleAssistant(message = {}) {
    const id = message.id || messageId || `message-${utterances.size + 1}`;
    (message.content || []).forEach((part, index) => {
      if (part?.type === "text" && part.text) {
        const streamed = [...utterances.entries()].some(([key, entry]) => key.startsWith(`${id}-`) && entry.text === part.text);
        if (!streamed) emitItem(`${id}-text-${index}`, part.text);
      }
      if (part?.type === "tool_use") {
        lastMessageUsedTools = true;
        toolCalls.set(part.id, { name: part.name, input: part.input || {}, startedAt: Date.now() });
        if (part.name === "TodoWrite") {
          const plan = planFromTodoWrite(part.input);
          if (plan) onEvent(plan);
          return;
        }
        if (part.name === "Agent") agents.set(part.id, { steps: [] });
        onEvent({
          type: "activity",
          activity: { id: part.id, ...activityForClaudeTool(part.name, part.input, null, toolInfo(outpostToolName(part.name))), ...agentFields(part.id), filePath: filePathFor(part.name, part.input), status: "in_progress" },
        });
      }
    });
  }

  function handleToolResults(message = {}) {
    for (const part of Array.isArray(message.content) ? message.content : []) {
      if (part?.type !== "tool_result") continue;
      const started = toolCalls.get(part.tool_use_id);
      toolCalls.delete(part.tool_use_id);
      if (started?.name === "TodoWrite" && !part.is_error) continue;
      const output = resultText(part.content);
      const outpostName = String(started?.name || "").startsWith(OUTPOST_TOOL_PREFIX) ? started.name.slice(OUTPOST_TOOL_PREFIX.length) : "";
      const searchName = outpostName || String(started?.name || "");
      if (searchName && summarizeSearchActivity(searchName, started?.input || {})) {
        citations = mergeSearchCitations(citations, extractSearchCitations(output));
        if (citations.length) onEvent({ type: "citations", citations });
      }
      const failed = Boolean(part.is_error);
      const agent = agentFields(part.tool_use_id);
      agents.delete(part.tool_use_id);
      // A subagent's result opens with Claude Code's hand-back notice; its own summary is the report.
      const shown = agent.summary || output;
      const viewed = started?.name === "Read" && !failed ? viewedImageDataUrl(part.content) : "";
      onEvent({
        type: "activity",
        activity: {
          id: part.tool_use_id,
          ...activityForClaudeTool(started?.name, started?.input, toolActivity.get(part.tool_use_id), toolInfo(outpostToolName(started?.name))),
          ...agent,
          output: shown.slice(0, OUTPUT_LIMIT),
          outputTruncated: shown.length > OUTPUT_LIMIT,
          filePath: filePathFor(started?.name, started?.input),
          ...(viewed ? { dataUrl: viewed } : {}),
          durationMs: started?.startedAt ? Date.now() - started.startedAt : undefined,
          status: failed ? "failed" : "completed",
          ...(failed ? { error: output.slice(0, 180) || "Tool failed" } : {}),
        },
      });
      toolActivity.delete(part.tool_use_id);
    }
  }

  return {
    handle(message) {
      if (!message || typeof message !== "object") return;
      // Subagent output fills its Agent row. Its streamed text is never part of the reply.
      if (message.parent_tool_use_id) {
        if (message.type === "assistant" || message.type === "user") handleSubagent(message);
        return;
      }
      if (message.type === "system" && ["task_started", "task_progress", "task_notification"].includes(message.subtype)) {
        handleTask(message);
        return;
      }
      if (message.type === "system" && message.subtype === "init" && message.session_id) {
        sessionId = message.session_id;
        onEvent({ type: "thread.started", threadId: claudeCodeThreadId(sessionId) });
        return;
      }
      // `/goal` keeps the run going until its condition holds. Claude Code reports the goal on
      // every check and sends null once it is met or cleared; the composer's goal tab follows it.
      if (message.type === "active_goal") {
        onEvent({ type: "goal", value: message.value || null });
        return;
      }
      if (message.type === "rate_limit_event") {
        usageLimit = claudeCodeUsageLimit(message.rate_limit_info) || usageLimit;
        return;
      }
      if (message.type === "system" && message.subtype === "api_retry") onEvent({ type: "run.phase", phase: "Retrying connection" });
      // `compacting` covers the whole pass. `compact_boundary` only arrives once it has finished.
      if (message.type === "system" && message.subtype === "status") {
        if (message.status === "compacting") {
          compacting = true;
          onEvent({ type: "run.phase", phase: "Summarizing context" });
        } else if (compacting) {
          compacting = false;
          onEvent({ type: "run.phase", phase: "Thinking" });
        }
      }
      if (message.type === "stream_event") handleStream(message.event);
      // An assistant message with `error` set is Claude Code reporting a failed API call in
      // the reply's place. It is the run's failure, not part of the reply.
      if (message.type === "assistant" && message.error) {
        apiError = (message.message?.content || []).filter((part) => part?.type === "text").map((part) => part.text).join("\n").trim() || `API Error: ${message.error}`;
        return;
      }
      if (message.type === "assistant") handleAssistant(message.message);
      if (message.type === "user") handleToolResults(message.message);
      if (message.type === "result") {
        sessionId = message.session_id || sessionId;
        // A message sent while the agent works joins the running turn. Claude Code then
        // ends the turn it was on, before or after replying, with an internal
        // "[ede_diagnostic] result_type=user ..." line flagged as an error, and answers the
        // new message in a later turn of the same run. That empty turn only fails the run
        // if the run never writes a reply, so it is judged when the run ends, not here.
        const details = [String(message.result || ""), ...(Array.isArray(message.errors) ? message.errors : [])].join("\n");
        if (CLAUDE_CODE_DIAGNOSTIC.test(details)) {
          silentTurn = true;
          return;
        }
        if (message.subtype === "success" && !message.is_error) {
          finalResponse = String(message.result || "");
          if (lastItem && !lastMessageUsedTools) onEvent({ type: "run.item", item: { ...lastItem, phase: "final" } });
        } else {
          error = (Array.isArray(message.errors) && message.errors.filter(Boolean).join("\n")) || String(message.result || "") || apiError || "Claude Code could not finish the response.";
        }
      }
    },
    /** The oldest unfinished call to a tool that has no result recorded, for callers that only know the tool's name. */
    pendingToolUse(name) {
      return [...toolCalls].find(([id, call]) => call.name === name && !toolActivity.has(id))?.[0] || "";
    },
    recordActivity(toolUseId, activity) {
      if (toolUseId && activity) toolActivity.set(toolUseId, activity);
    },
    text() {
      return text() || finalResponse;
    },
    finalResponse() {
      return text() || finalResponse;
    },
    sessionId() {
      return sessionId;
    },
    error() {
      if (error) return error;
      return silentTurn && !text() && !finalResponse ? "Claude Code ended the turn without writing a reply. Send your message again to continue." : "";
    },
    apiError() {
      return apiError;
    },
    usageLimit() {
      return usageLimit;
    },
  };
}

function frontmatter(source) {
  const block = String(source || "").match(/^---\n([\s\S]*?)\n---/);
  const read = (key) => block?.[1].match(new RegExp(`^${key}:\\s*(.+)$`, "m"))?.[1].trim().replace(/^["']|["']$/g, "") || "";
  return { name: read("name"), description: read("description") };
}

function skillsIn(root) {
  if (!root || !existsSync(root)) return [];
  const direct = join(root, "SKILL.md");
  const files = existsSync(direct)
    ? [direct]
    : readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => join(root, entry.name, "SKILL.md")).filter((file) => existsSync(file));
  return files.map((file) => {
    const meta = frontmatter(readFileSync(file, "utf8"));
    return { name: meta.name || dirname(file).split("/").pop(), description: meta.description, file };
  });
}

/**
 * Pi loads skills natively. Claude Code gets the same catalog as a list in its
 * instructions and reads a skill's SKILL.md when it applies. Workspace skills
 * that live only on the server are written under Outpost's own Claude Code folder.
 */
/**
 * The title Claude Code already generated for its own session, read from the
 * session file. Outpost starts no Claude usage for this. Returns "" until Claude
 * Code has written a title, while the summary is still just the first prompt.
 */
export async function claudeCodeSessionTitle(sessionId, { dir = "", readSessionInfo = getSessionInfo } = {}) {
  if (!sessionId) return "";
  try {
    const info = await readSessionInfo(sessionId, dir ? { dir } : undefined);
    const title = String(info?.summary || "").trim();
    const firstPrompt = String(info?.firstPrompt || "").trim();
    if (!title || (firstPrompt && (firstPrompt.startsWith(title) || title.startsWith(firstPrompt)))) return "";
    return title;
  } catch {
    return "";
  }
}

export async function claudeCodeSkillCatalog({ request = {}, cwd = "", bundledSkillsRoot = "", skillDir = "" } = {}) {
  const skills = [];
  for (const skill of Array.isArray(request.skillLibrary) ? request.skillLibrary : []) {
    if (skill?.serverBacked && skill.name && skill.instructions && skillDir) {
      const root = join(skillDir, skill.name);
      await mkdir(root, { recursive: true });
      const file = join(root, "SKILL.md");
      await writeFile(file, `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description || skill.name)}\n---\n\n${skill.instructions}\n`);
      skills.push({ name: skill.name, description: skill.description || "", file });
    } else if (skill?.root) {
      skills.push(...skillsIn(skill.root));
    }
  }
  const roots = [bundledSkillsRoot, ...(isFolderRun(request) ? [join(cwd, ".agents", "skills")] : [])];
  for (const root of roots) skills.push(...skillsIn(root));
  const seen = new Set();
  return skills.filter((skill) => skill.name && !seen.has(skill.name) && seen.add(skill.name));
}

export function skillCatalogInstruction(skills = []) {
  if (!skills.length) return "";
  return [
    "Available Outpost skills. When one matches the task, Read its SKILL.md before starting and follow it:",
    ...skills.map((skill) => `- ${skill.name}: ${skill.description || "No description"} (${skill.file})`),
  ].join("\n");
}

/** Folder runs read the repo's own instructions; project settings and hooks stay off. */
/** Claude Code's per-folder session directory name (`~/.claude/projects/<name>`). */
export function claudeCodeProjectDirName(cwd) {
  return String(cwd || "").replace(/[^a-zA-Z0-9]/g, "-");
}

/**
 * Claude Code stores a session under the folder it started in and resumes it
 * only from that folder. When the user points an Outpost folder entry at a
 * renamed or moved folder, copy the thread's session into the new folder's
 * session directory so its next run resumes instead of failing. The original
 * transcript stays where it is. Returns true when a session was copied.
 */
export async function adoptClaudeCodeSession(sessionId, cwd, { configDir = join(homedir(), ".claude") } = {}) {
  const id = String(sessionId || "").trim();
  if (!id || !/^[a-zA-Z0-9-]+$/.test(id) || !cwd) return false;
  const folder = await realpath(cwd).catch(() => cwd);
  const dirName = claudeCodeProjectDirName(folder);
  // Claude Code hashes very long folder names; leave those alone.
  if (!dirName || dirName.length > 200) return false;
  const projects = join(configDir, "projects");
  const target = join(projects, dirName, `${id}.jsonl`);
  if (existsSync(target)) return false;
  const entries = await readdir(projects, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === dirName) continue;
    const source = join(projects, entry.name, `${id}.jsonl`);
    if (!existsSync(source)) continue;
    await mkdir(join(projects, dirName), { recursive: true });
    await copyFile(source, target);
    const sidecar = join(projects, entry.name, id);
    if (existsSync(sidecar)) await cp(sidecar, join(projects, dirName, id), { recursive: true }).catch(() => {});
    return true;
  }
  return false;
}

export function repositoryInstructions(cwd) {
  const files = ["CLAUDE.md", join(".claude", "CLAUDE.md"), "AGENTS.md"].map((file) => join(cwd, file)).filter((file) => existsSync(file));
  return files.map((file) => `Repository instructions from ${file}:\n${readFileSync(file, "utf8").slice(0, 40_000)}`).join("\n\n");
}

/** Keep the slash command separate from any instructions appended by Outpost. */
export function claudeCodeGoalCommand(text, draft) {
  const typed = goalCommandText(text, draft);
  const command = parseGoalCommand(typed);
  const problem = goalCommandError(command, "claude-code");
  if (problem) throw new Error(problem);
  return command ? typed : "";
}

/**
 * A `/goal` command goes to Claude Code exactly as typed, even on a thread's
 * first run with earlier Outpost history: wrapped in that history it no longer
 * starts with `/`, and Claude Code would read it as plain text.
 */
export function claudeCodePromptText(request, resuming) {
  return claudeCodeGoalCommand(request?.prompt, request?.commandText) || promptWithHistory(request, resuming);
}

/**
 * Claude Code reports a goal on each check, so a newly set one is reported
 * here first, in the `active_goal` shape. A clear is reported here too: when
 * the `claude` process that held the goal is gone, Claude Code answers "No goal
 * set" and never sends its own null, which left Outpost's goal tab stuck open.
 */
export function claudeCodeGoalSetEvent(text, now = Date.now(), draft) {
  const command = parseGoalCommand(claudeCodeGoalCommand(text, draft));
  if (command?.kind === "clear") return { type: "goal", value: null };
  if (command?.kind !== "set") return null;
  return { type: "goal", value: { condition: command.condition, iterations: 0, set_at: now, tokens_at_start: 0 } };
}

function claudeImageParts(images = []) {
  return (Array.isArray(images) ? images : []).flatMap((image) => {
    const match = String(image?.dataUrl || image?.url || "").match(/^data:([^;]+);base64,(.+)$/i);
    return match ? [{ type: "image", source: { type: "base64", media_type: image?.mimeType || match[1], data: match[2] } }] : [];
  });
}

export function userMessage(text, images) {
  return {
    type: "user",
    parent_tool_use_id: null,
    message: { role: "user", content: [...claudeImageParts(images), { type: "text", text: String(text || "") }] },
  };
}

/**
 * Keeps the prompt stream open so the user can steer or queue a follow-up while
 * the run works. Claude Code may fold several queued prompts into one turn, so
 * prompts are tracked by uuid and the stream closes once every one has been
 * answered.
 */
export function createPromptStream(first, { makeId = randomUUID } = {}) {
  const queued = [];
  const unanswered = [];
  let waiting = null;
  let closed = false;

  function enqueue(message) {
    const uuid = message.uuid || makeId();
    unanswered.push(uuid);
    const next = { ...message, uuid };
    if (waiting) {
      waiting(next);
      waiting = null;
    } else {
      queued.push(next);
    }
  }

  function close() {
    closed = true;
    waiting?.(null);
    waiting = null;
  }

  enqueue(first);
  return {
    push(message) {
      if (closed) return false;
      enqueue(message);
      return true;
    },
    /** @param {{user_message_uuids?: string[], user_message_uuid?: string}} result */
    turnFinished(result = {}) {
      const answered = Array.isArray(result.user_message_uuids) ? result.user_message_uuids
        : result.user_message_uuid ? [result.user_message_uuid] : unanswered.slice(0, 1);
      for (const uuid of answered) {
        const index = unanswered.indexOf(uuid);
        if (index >= 0) unanswered.splice(index, 1);
      }
      if (!unanswered.length) close();
    },
    isClosed() {
      return closed;
    },
    close,
    async *[Symbol.asyncIterator]() {
      while (true) {
        if (queued.length) {
          yield queued.shift();
          continue;
        }
        if (closed) return;
        const next = await new Promise((resolve) => { waiting = resolve; });
        if (!next) return;
        yield next;
      }
    },
  };
}

const PROMPT_SUGGESTION_WAIT_MS = 20_000;
/** Background reads waiting for a session's `prompt_suggestion`, by Claude Code session id. */
const pendingPromptSuggestions = new Map();

/**
 * Claude Code sends its predicted next prompt after `result`, from a fork that
 * reuses the turn's prompt cache. The run has already finished by then, so the
 * rest of the stream is read in the background. A new run on the same session
 * stops the wait first, so two `claude` processes never share a session.
 */
export function awaitClaudeCodePromptSuggestion(iterator, { sessionId = "", onPromptSuggestion = () => {}, stop = () => {}, waitMs = PROMPT_SUGGESTION_WAIT_MS } = {}) {
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (sessionId && pendingPromptSuggestions.get(sessionId) === finish) pendingPromptSuggestions.delete(sessionId);
    stop();
  };
  const timer = setTimeout(finish, waitMs);
  timer.unref?.();
  if (sessionId) {
    pendingPromptSuggestions.get(sessionId)?.();
    pendingPromptSuggestions.set(sessionId, finish);
  }
  return (async () => {
    try {
      while (!finished) {
        const { value, done } = await iterator.next();
        if (done || finished) return;
        if (value?.type !== "prompt_suggestion") continue;
        const suggestion = sanitizePromptSuggestion(value.suggestion);
        if (suggestion) onPromptSuggestion(suggestion);
        return;
      }
    } catch {
      // The process exiting or being stopped just means no suggestion this turn.
    } finally {
      finish();
    }
  })();
}

export function stopClaudeCodePromptSuggestion(sessionId) {
  if (sessionId) pendingPromptSuggestions.get(sessionId)?.();
}

/**
 * Runs one Outpost turn on the user's own installed Claude Code through the
 * Agent SDK. Separate from Pi: its own sessions, its own tool bridge, and no Pi
 * model runtime. Claude Code signs in and bills through the user's own account;
 * Outpost passes no credentials and never reads Claude Code's.
 */
/**
 * One short answer from Claude Code with no tools and no saved session, for
 * side jobs that should stay on the user's Claude Code subscription, such as
 * fixing an inline canvas block a Claude Code run wrote.
 */
export async function completeWithClaudeCode({
  instructions = "",
  prompt = "",
  model = "",
  signal,
  executablePath = resolveClaudeCodeExecutable(),
  appVersion = "",
  query = claudeQuery,
  env = process.env,
} = {}) {
  if (!executablePath) throw new Error("Install Claude Code and run `claude auth login` in Terminal to use it in Outpost.");
  if (signal?.aborted) throw new Error("Run stopped");
  const abortController = new AbortController();
  const abort = () => abortController.abort();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const run = query({
      prompt: String(prompt || ""),
      options: {
        pathToClaudeCodeExecutable: executablePath,
        cwd: tmpdir(),
        model: claudeCodeModel(model),
        tools: [],
        mcpServers: {},
        strictMcpConfig: true,
        settingSources: [],
        skills: [],
        maxTurns: 1,
        persistSession: false,
        systemPrompt: String(instructions || ""),
        abortController,
        env: { ...env, CLAUDE_AGENT_SDK_CLIENT_APP: `${APP_SLUG}/${appVersion || "desktop"}`, CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
      },
    });
    let text = "";
    for await (const message of run) {
      if (message?.type === "assistant") {
        text += (message.message?.content || []).filter((part) => part?.type === "text").map((part) => part.text || "").join("");
      }
      if (message?.type === "result") {
        if (message.is_error || message.subtype !== "success") throw new Error(String(message.result || "Claude Code could not answer."));
        return String(message.result || text);
      }
    }
    return text;
  } finally {
    signal?.removeEventListener("abort", abort);
  }
}

/**
 * PostToolUse hook that replaces saved secret values in a tool's output before
 * Claude Code sends it to the model.
 */
export function redactClaudeCodeToolOutput(input = {}, redactor = null) {
  if (!redactor?.active || input?.tool_response === undefined) return { continue: true };
  const redacted = redactor.deep(input.tool_response);
  if (redacted === input.tool_response) return { continue: true };
  return { continue: true, hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: redacted } };
}

export async function runClaudeCodeAgent({
  request = {},
  workingDirectory,
  userDataPath,
  workspaceRuntime = null,
  mcpRuntime = null,
  browserRuntime = null,
  imageRuntime = null,
  bundledSkillsRoot = "",
  permissionMode,
  onPermissionRequest,
  waitForPermission,
  reviewPermission = null,
  onEvent = () => {},
  onSession = () => {},
  promptSuggestions = false,
  onPromptSuggestion = () => {},
  signal,
  executablePath = resolveClaudeCodeExecutable(),
  appVersion = "",
  query = claudeQuery,
  env = process.env,
  secretEnv = {},
  secretRedactor = null,
} = {}) {
  if (!executablePath) throw new Error("Install Claude Code and run `claude auth login` in Terminal to use it in Outpost.");
  const cwd = String(workingDirectory || "").trim() || process.cwd();
  const folder = isFolderRun(request);
  const skillDir = join(claudeCodeDir(userDataPath), "workspace-skills");
  const skills = await claudeCodeSkillCatalog({ request, cwd, bundledSkillsRoot, skillDir });
  const readRoots = [skillDir, bundledSkillsRoot, ...skills.map((skill) => dirname(skill.file))].filter(Boolean);
  const chatGrants = chatGrantStore(userDataPath);
  const grantKey = request.threadId || `run:${request.runId || Date.now()}`;
  const protectedPaths = [
    join(String(userDataPath || ""), `${STORE_NAME}.json`),
    join(String(userDataPath || ""), "pi", "auth.json"),
    join(homedir(), ".claude", ".credentials.json"),
  ];
  const sandboxed = shellSandboxRequested(request);
  const gate = createClaudeCodePermissionGate({
    profile: profileForRequest(request),
    permissionMode: permissionMode || request.permissionMode,
    catalog: buildToolCatalog({ workspace: workspaceRuntime, mcp: mcpRuntime, browser: browserRuntime, image: imageRuntime }),
    cwd,
    readRoots,
    protectedPaths,
    rules: request.toolRules,
    grants: withStandingGrants(chatGrants.for(grantKey), request.toolGrants),
    scheduled: scheduledRunPolicy(request),
    sandboxed,
    review: reviewPermission,
    onReview: (phase) => onEvent({ type: "run.phase", phase: phase === "start" ? "Reviewing action" : "Thinking" }),
    onPermissionRequest,
    waitForPermission,
  });

  const pendingToolUses = new Map();
  const runtimes = [
    { runtime: workspaceRuntime },
    { runtime: mcpRuntime },
    { runtime: browserRuntime, sequential: true },
    { runtime: imageRuntime },
  ].filter(({ runtime }) => runtime?.tools?.length);
  const adapter = createClaudeCodeEventAdapter({ onEvent, toolInfo: toolDisplayInfo(runtimes.map(({ runtime }) => runtime)) });
  const mcpServers = runtimes.length
    ? { [OUTPOST_MCP_SERVER]: createOutpostClaudeMcpServer(runtimes, { gate, pendingToolUses, signal, onActivity: (id, activity) => adapter.recordActivity(id, activity) }) }
    : {};

  const append = [
    buildRunInstructions({
      providerId: request.providerId,
      request: { ...request, browserAvailable: Boolean(browserRuntime) },
      workingDirectory: cwd,
      modelCatalog: request.modelCatalog,
      canEditFiles: true,
      mcpDefinitions: request.mcpDefinitions,
      mcpRuntime,
    }),
    `You are running inside Outpost on Claude Code. Your built-in tools are ${BUILTIN_TOOLS.join(", ")}. Outpost tools and connected MCP tools are named ${OUTPOST_TOOL_PREFIX}<tool>. Outpost asks the user before any action its permission policy flags.`,
    LONG_JOB_INSTRUCTION,
    folder ? repositoryInstructions(cwd) : "",
    skillCatalogInstruction(skills),
  ].filter(Boolean).join("\n\n");

  // A closed prompt stream still yields its first prompt, so a run stopped
  // during setup must not start a `claude` process at all.
  if (signal?.aborted) throw new Error("Run stopped");
  const resume = claudeCodeSessionId(request.threadId);
  if (resume) await adoptClaudeCodeSession(resume, cwd, { configDir: String(env?.CLAUDE_CONFIG_DIR || "").trim() || join(homedir(), ".claude") }).catch(() => false);
  stopClaudeCodePromptSuggestion(resume);
  const prompt = createPromptStream(userMessage(claudeCodePromptText(request, Boolean(resume)), request.images));
  const reportGoalSet = (text, draft) => {
    const event = claudeCodeGoalSetEvent(text, Date.now(), draft);
    if (event) onEvent(event);
  };
  reportGoalSet(request.prompt, request.commandText);
  const abortController = new AbortController();
  const abort = () => {
    prompt.close();
    abortController.abort();
  };
  signal?.addEventListener("abort", abort, { once: true });

  const run = query({
    prompt,
    options: {
      pathToClaudeCodeExecutable: executablePath,
      cwd,
      model: claudeCodeModel(request.model),
      effort: claudeCodeEffort(request.reasoningEffort),
      ...(resume ? { resume } : {}),
      tools: BUILTIN_TOOLS,
      mcpServers,
      strictMcpConfig: true,
      settingSources: [],
      skills: [],
      permissionMode: "default",
      ...(sandboxed ? { sandbox: claudeCodeSandboxSettings({ cwd, deniedReads: protectedPaths }) } : {}),
      hooks: { PreToolUse: [{ hooks: [(input) => gate.preToolUse(input).then((result) => {
        if (result.hookSpecificOutput.permissionDecision === "allow" && String(input?.tool_name || "").startsWith(OUTPOST_TOOL_PREFIX)) {
          const name = input.tool_name.slice(OUTPOST_TOOL_PREFIX.length);
          pendingToolUses.set(name, [...(pendingToolUses.get(name) || []), input.tool_use_id]);
        }
        return result;
      })] }], ...(secretRedactor?.active ? { PostToolUse: [{ hooks: [async (input) => redactClaudeCodeToolOutput(input, secretRedactor)] }] } : {}) },
      canUseTool: (toolName, input, options) => gate.canUseTool(toolName, input, options),
      systemPrompt: { type: "preset", preset: "claude_code", append },
      includePartialMessages: true,
      ...(promptSuggestions ? { promptSuggestions: true } : {}),
      abortController,
      env: { ...env, ...secretEnv, CLAUDE_AGENT_SDK_CLIENT_APP: `${APP_SLUG}/${appVersion || "desktop"}`, CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
    },
  });

  onSession({
    abort: () => {
      abort();
      Promise.resolve(run.interrupt?.()).catch(() => {});
    },
    steer: (text, images) => {
      reportGoalSet(text);
      prompt.push({ ...userMessage(claudeCodeGoalCommand(text) || text, images), priority: "now" });
    },
    followUp: (text, images) => {
      reportGoalSet(text);
      prompt.push({ ...userMessage(claudeCodeGoalCommand(text) || text, images), priority: "next" });
    },
  });

  /** A plan limit Claude Code reported becomes a usage limit error, so the run can move to a fallback model. */
  const runFailure = (message) => {
    const limit = adapter.usageLimit();
    return limit
      ? usageLimitError(message, { providerId: "claude-code", model: request.model || "", scope: limit.scope, resetsAt: limit.resetsAt })
      : new Error(message);
  };
  const messages = run[Symbol.asyncIterator]();
  let awaitingSuggestion = false;
  try {
    while (true) {
      const { value: message, done } = await messages.next();
      if (done) break;
      // The SDK only closes stdin on abort and kills `claude` seconds later.
      // Output from that grace period belongs to a stopped run, so drop it.
      if (signal?.aborted) break;
      adapter.handle(message);
      if (message?.type !== "result") continue;
      prompt.turnFinished(message);
      if (promptSuggestions && prompt.isClosed() && !adapter.error()) {
        awaitingSuggestion = true;
        break;
      }
    }
    if (signal?.aborted) throw new Error("Run stopped");
    if (adapter.error()) throw runFailure(adapter.error());
    const threadId = claudeCodeThreadId(adapter.sessionId()) || request.threadId || "";
    if (awaitingSuggestion) {
      awaitClaudeCodePromptSuggestion(messages, {
        sessionId: adapter.sessionId(),
        onPromptSuggestion,
        stop: () => abortController.abort(),
      });
    }
    return { ok: true, threadId, sessionCheckpoint: null, finalResponse: adapter.finalResponse() };
  } catch (failure) {
    // A failure on Outpost's side would otherwise leave `claude` finishing the turn unobserved.
    abortController.abort();
    // `claude` exits with code 1 after giving up on an API error. The error it reported
    // explains the failure; "process exited with code 1" does not.
    if (!signal?.aborted && adapter.apiError() && /process exited with code/i.test(String(failure?.message || ""))) throw runFailure(adapter.apiError());
    if (!signal?.aborted && adapter.usageLimit() && failure?.code !== USAGE_LIMIT_CODE) throw runFailure(failure?.message);
    throw failure;
  } finally {
    // Grants given in a stopped or failed first run still belong to the thread it started.
    chatGrants.adopt(grantKey, claudeCodeThreadId(adapter.sessionId()) || request.threadId || "");
    signal?.removeEventListener("abort", abort);
    prompt.close();
  }
}
