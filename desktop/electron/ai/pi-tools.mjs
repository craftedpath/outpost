import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { permissionPromptView } from "../../src/toolPermissionView.js";
import { blockedGitCommand } from "../code/git-policy.mjs";
import { createPermissionFlow, permissionRequestEvent } from "./permission-flow.mjs";
import { unwrapDeferredMcpCall } from "./mcp-tool-search.mjs";
import { coerceToolArguments, withoutOldToolImages } from "./pi-tool-values.mjs";
import { DECISION_DENY, decideToolCall, foregroundApproved, requestsForegroundControl } from "./tool-policy.mjs";

export { coerceToolArguments, withoutOldToolImages };

const WRITE_TOOLS = new Set(["edit", "write", "bash", "powershell"]);

export function jsonSchemaToTypebox(schema) {
  const value = schema && typeof schema === "object" ? schema : { type: "object", properties: {} };
  return Type.Unsafe(value);
}

export function outpostToolResultToPi(result) {
  if (result == null) return { content: [{ type: "text", text: "" }], details: {} };
  if (typeof result === "string") return { content: [{ type: "text", text: result }], details: {} };
  const content = [];
  if (result.text) content.push({ type: "text", text: String(result.text) });
  // A browser script can return several screenshots; older results carry one.
  for (const url of result.imageDataUrls?.length ? result.imageDataUrls : [result.imageDataUrl]) {
    const match = String(url || "").match(/^data:([^;]+);base64,(.+)$/i);
    if (match) content.push({ type: "image", mimeType: match[1], data: match[2] });
  }
  if (!content.length) content.push({ type: "text", text: JSON.stringify(result) });
  return { content, details: { activity: result.activity || null } };
}

/**
 * Approvals the user gave in the permission hook, keyed by Pi tool call id.
 * The tool adapter redeems them, so a runtime's private approval flags are only
 * ever set for a call the hook actually cleared.
 */
export function createToolApprovals() {
  const approved = new Map();
  return {
    approve(toolCallId, approval) {
      if (toolCallId) approved.set(toolCallId, approval);
    },
    redeem(toolCallId) {
      const approval = approved.get(toolCallId) || {};
      approved.delete(toolCallId);
      return approval;
    },
  };
}

/**
 * Pi runs sibling tool calls from one assistant message concurrently unless a
 * tool opts out. Runtimes that drive one shared surface, such as the browser,
 * pass `executionMode: "sequential"`.
 *
 * @param {{tools?: object[], executeTool?: Function}|null} runtime
 * @param {{approvals?: ReturnType<typeof createToolApprovals>|null, executionMode?: "sequential"|"parallel"}} options
 */
export function outpostToolsToPi(runtime, { approvals = null, executionMode } = {}) {
  const tools = Array.isArray(runtime?.tools) ? runtime.tools : [];
  return tools.map((tool) => defineTool({
    name: tool.name,
    label: tool.name,
    description: tool.description || tool.name,
    parameters: jsonSchemaToTypebox(tool.parameters || { type: "object", properties: {} }),
    prepareArguments: (args) => coerceToolArguments(tool.parameters, args),
    ...(executionMode ? { executionMode } : {}),
    async execute(toolCallId, params, signal) {
      const approval = approvals?.redeem(toolCallId) || {};
      const result = await runtime.executeTool(tool.name, params || {}, {
        signal,
        approvedForeground: Boolean(approval.foreground),
      });
      return outpostToolResultToPi(result);
    },
  }));
}

export function gitWriteBlockReason(event = {}) {
  if (event.toolName === "bash" || event.toolName === "powershell") {
    return blockedGitCommand(event.input?.command || "");
  }
  return "";
}

function truncateText(value, max = 140) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text || text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function summarizeInput(input = {}) {
  const entries = Object.entries(input || {}).filter(([, value]) => value !== undefined && value !== null && value !== "");
  return entries.slice(0, 6).map(([key, value]) => {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return `${key}: ${truncateText(text, 120)}`;
  }).join("\n");
}

export function describeToolCall(event = {}) {
  const toolName = String(event.toolName || "tool");
  const input = event.input || {};
  switch (toolName) {
    case "bash":
    case "powershell": {
      const command = String(input.command || "").trim();
      const short = truncateText(command, 140);
      if (!short) return { question: `Allow “${toolName}”?`, detail: summarizeInput(input) };
      return {
        question: `Allow “${toolName}” to run “${short}”?`,
        unsafeQuestion: `“${toolName}” wants to run “${short}” and looks unsafe. Allow it?`,
        detail: truncateText(command, 800),
      };
    }
    case "read": {
      const target = String(input.path || "").trim();
      if (!target) return { question: `Allow “${toolName}”?`, detail: summarizeInput(input) };
      return { question: `Allow “${toolName}” of ${truncateText(target, 140)}?`, detail: truncateText(target, 800) };
    }
    case "edit":
    case "write": {
      const target = String(input.path || "").trim();
      if (!target) return { question: `Allow “${toolName}”?`, detail: summarizeInput(input) };
      return { question: `Allow “${toolName}” of ${truncateText(target, 140)}?`, detail: truncateText(target, 800) };
    }
    case "grep": {
      const pattern = String(input.pattern || "").trim();
      const where = String(input.path || input.glob || "").trim();
      if (!pattern) return { question: `Allow “${toolName}”?`, detail: summarizeInput(input) };
      return {
        question: `Allow “${toolName}” for “${truncateText(pattern, 100)}”?`,
        detail: [pattern, where ? `in ${where}` : ""].filter(Boolean).join(" "),
      };
    }
    case "find":
    case "ls": {
      const target = String(input.path || input.pattern || "").trim() || "the working directory";
      return { question: `Allow “${toolName}” of ${truncateText(target, 140)}?`, detail: truncateText(target, 800) };
    }
    default:
      return { question: `Allow “${toolName}”?`, detail: summarizeInput(input) };
  }
}

function permissionQuestion(event, decision, { foreground }) {
  if (foreground) return "Allow Outpost to briefly bring its browser forward for this action?";
  const { question } = describeToolCall(event);
  return decision.reason ? `${question} It ${decision.reason}.` : question;
}

/**
 * Outpost's one permission hook. Pi blocks the tool when a `tool_call` handler
 * throws, so every failure here denies. Pi only flags a result as an error when
 * `execute` throws, so `tool_result` flags the failures Outpost runtimes return
 * while keeping their content and activity details.
 *
 * @param {{profile?: string, permissionMode?: string, catalog?: Map<string, object>, cwd?: string, readRoots?: string[], protectedPaths?: string[], rules?: object[], grants?: Set<string>, scheduled?: {unattended?: boolean, allowGitWrites?: boolean}|null, sandboxed?: boolean, approvals?: ReturnType<typeof createToolApprovals>|null, review?: Function|null, onReview?: Function, onPermissionRequest?: Function, waitForPermission?: Function}} options
 */
export function createOutpostPiExtension({
  profile,
  permissionMode,
  catalog,
  cwd,
  readRoots,
  protectedPaths,
  rules,
  grants = new Set(),
  approvals = null,
  scheduled = null,
  sandboxed = false,
  review = null,
  onReview,
  onPermissionRequest,
  waitForPermission,
  redactor = null,
} = {}) {
  const resolveCall = createPermissionFlow({
    decide: (event) => decideToolCall(event, { profile, mode: permissionMode, catalog, cwd, readRoots, protectedPaths, rules, grants, scheduled, sandboxed }),
    grants,
    review,
    onReview,
    ask: async (event, decision, verdict) => {
      const foreground = requestsForegroundControl(event);
      const request = permissionRequestEvent({
        decision,
        review: verdict,
        toolName: event.toolName,
        question: permissionQuestion(event, decision, { foreground }),
        detail: describeToolCall(event).detail || "",
        view: permissionPromptView({ toolName: event.toolName, input: event.input, effect: decision.effect, server: decision.server, foreground }),
      });
      onPermissionRequest?.(request);
      return typeof waitForPermission === "function" ? waitForPermission({ permissionId: request.permissionId }) : false;
    },
  });
  return {
    name: "outpost-permissions",
    factory(pi) {
      pi.on("project_trust", () => ({ trusted: "no" }));
      pi.on("context", (event) => {
        const messages = withoutOldToolImages(event.messages);
        return messages ? { messages } : undefined;
      });
      pi.on("tool_result", (event) => {
        const failed = !event.isError && event.details?.activity?.status === "failed";
        const redacted = redactToolResult(event, redactor);
        if (!failed && !redacted) return undefined;
        return { ...redacted, ...(failed ? { isError: true } : {}) };
      });
      pi.on("tool_call", async (event) => {
        const unwrapped = unwrapDeferredMcpCall(event, catalog);
        if (unwrapped?.error) return { block: true, reason: unwrapped.error };
        const effective = unwrapped ? { ...event, toolName: unwrapped.toolName, input: unwrapped.input } : event;
        const { decision, allowed, answer } = await resolveCall(effective);
        if (decision.decision === DECISION_DENY) {
          return { block: true, reason: decision.reason || "Outpost's permission rules do not allow this tool call." };
        }
        if (!allowed) return { block: true, reason: "The user denied this tool call." };
        if (foregroundApproved(event, decision, answer)) approvals?.approve(event.toolCallId, { foreground: true });
        return {};
      });
    },
  };
}

/**
 * The tool result with saved secret values replaced, or null when nothing
 * matched. This is what the model reads, so a command that prints a key never
 * sends it to the model provider.
 */
export function redactToolResult(event = {}, redactor = null) {
  if (!redactor?.active) return null;
  const content = redactor.deep(event.content);
  const changed = content !== event.content;
  const structured = event.structuredContent === undefined ? undefined : redactor.deep(event.structuredContent);
  const details = event.details === undefined ? undefined : redactor.deep(event.details);
  if (!changed && structured === event.structuredContent && details === event.details) return null;
  return {
    content,
    ...(event.structuredContent !== undefined ? { structuredContent: structured } : {}),
    ...(event.details !== undefined ? { details } : {}),
  };
}

export function piBuiltinToolNames({ canEditFiles = true } = {}) {
  return canEditFiles
    ? ["read", "bash", "edit", "write", "grep", "find", "ls"]
    : ["read", "grep", "find", "ls"];
}

export { WRITE_TOOLS, blockedGitCommand, requestsForegroundControl };
