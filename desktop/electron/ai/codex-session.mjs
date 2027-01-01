import { planFromCodex } from "./run-plan.mjs";
import { copyFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, join } from "node:path";
import { APP_SLUG, STORE_NAME } from "../../src/appIdentity.js";
import { goalCommandError, goalCommandText, goalHeadline, parseGoalCommand, supportsPersistent } from "../../src/goalStatus.js";
import { createCodexGoals } from "../cloud/codex-goals.mjs";
import { isFolderRun } from "../code/code-mode.mjs";
import { claudeCodeSkillCatalog, createClaudeCodePermissionGate, skillCatalogInstruction } from "./claude-code-session.mjs";
import {
  CODEX_PROVIDER_ID,
  codexEffort,
  codexHomeDir,
  codexServiceTier,
  codexThreadId,
  codexToolSignature,
  parseCodexThreadId,
} from "./codex-provider.mjs";
import { GENERATE_IMAGE_TOOL, imageOutputPath, imageToolActivity } from "./image-generation.mjs";
import { resolveMcpBridgeActivity, wrapMcpToolSearchRuntime } from "./mcp-tool-search.mjs";
import { usageLimitError } from "./model-fallback.mjs";
import { buildRunInstructions } from "./outpost-harness.mjs";
import { GENERATE_SOUND_TOOL, soundToolActivity } from "./sound-generation.mjs";
import { toolDisplayInfo } from "./pi-events.mjs";
import { promptWithHistory } from "./run-history.mjs";
import { extractSearchCitations, mergeSearchCitations, summarizeSearchActivity } from "./search-citations.mjs";
import { buildToolCatalog, chatGrantStore, profileForRequest, scheduledRunPolicy, shellSandboxRequested, withStandingGrants } from "./tool-policy.mjs";

const OUTPUT_LIMIT = 20_000;

/**
 * Codex settings for every Outpost thread. Codex keeps its own live web search,
 * and memories stay off because Outpost keeps its own.
 */
export function codexThreadConfig({ sandboxed = false, builtins = true, nativeImages = builtins } = {}) {
  return {
    web_search: "live",
    "features.memories": false,
    "features.image_generation": nativeImages,
    // Without built-ins Codex has only the tools Outpost hands it: no shell, files, images, or subagents.
    ...(builtins ? {} : {
      "features.shell_tool": false,
      "features.unified_exec": false,
      "features.view_image": false,
      "features.multi_agent": false,
    }),
    ...(sandboxed ? { sandbox_workspace_write: { network_access: true } } : {}),
  };
}

function truncate(value, max = 180) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/**
 * The command Codex runs inside its login shell wrapper: `/bin/zsh -lc 'ls -la'`
 * is judged and shown as `ls -la`.
 */
export function codexShellCommand(command) {
  const text = String(command || "").trim();
  const match = text.match(/^(?:\/\S+\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/);
  if (!match) return text;
  return match[1] === "'" ? match[2].replace(/'\\''/g, "'") : match[2].replace(/\\(["\\$`])/g, "$1");
}

/** The Outpost policy call for one file in a Codex patch. */
export function codexFileChangeCall(change = {}) {
  const kind = change?.kind?.type || "update";
  return { toolName: kind === "update" ? "edit" : "write", input: { path: String(change?.path || "") } };
}

const CODEX_TOOL_NAME_MAX = 128;
const CODEX_RESERVED_PREFIX = "outpost_";

/**
 * The name Codex sees for an Outpost tool. Codex's app server reserves `mcp`
 * and every `mcp__` name for its own MCP servers and rejects the whole thread
 * when a dynamic tool uses one, so Outpost's `mcp__server__tool` names get an
 * `outpost_` prefix. Names also must match `^[a-zA-Z0-9_-]+$` and fit in 128.
 */
export function codexToolName(name) {
  const safe = String(name || "").replace(/[^a-zA-Z0-9_-]/g, "_");
  const unreserved = safe === "mcp" || safe.startsWith("mcp__") ? `${CODEX_RESERVED_PREFIX}${safe}` : safe;
  return unreserved.slice(0, CODEX_TOOL_NAME_MAX);
}

/** Codex tool name to Outpost tool name, for every tool a run hands Codex. The first tool to claim a Codex name keeps it. */
export function codexToolNameMap(runtimes = []) {
  const names = new Map();
  for (const { runtime } of runtimes) {
    for (const tool of Array.isArray(runtime?.tools) ? runtime.tools : []) {
      const codexName = tool?.name ? codexToolName(tool.name) : "";
      if (codexName && !names.has(codexName)) names.set(codexName, tool.name);
    }
  }
  return names;
}

/** Outpost's workspace, MCP, browser, and image tools as Codex dynamic tools. */
export function codexDynamicTools(runtimes = []) {
  const tools = [];
  const seen = new Set();
  for (const { runtime } of runtimes) {
    for (const tool of Array.isArray(runtime?.tools) ? runtime.tools : []) {
      const codexName = tool?.name ? codexToolName(tool.name) : "";
      if (!codexName || seen.has(codexName)) continue;
      seen.add(codexName);
      tools.push({
        type: "function",
        name: codexName,
        description: String(tool.description || tool.name),
        inputSchema: tool.parameters && typeof tool.parameters === "object" ? tool.parameters : { type: "object", properties: {} },
      });
    }
  }
  return tools;
}

/** An Outpost tool result as Codex dynamic tool output. */
export function outpostToolResultToCodex(result) {
  if (result == null) return { success: true, contentItems: [{ type: "inputText", text: "" }] };
  if (typeof result === "string") return { success: true, contentItems: [{ type: "inputText", text: result }] };
  const contentItems = [];
  if (result.text) contentItems.push({ type: "inputText", text: String(result.text) });
  for (const url of result.imageDataUrls?.length ? result.imageDataUrls : [result.imageDataUrl]) {
    if (/^data:[^;]+;base64,/i.test(String(url || ""))) contentItems.push({ type: "inputImage", imageUrl: url });
  }
  if (!contentItems.length) contentItems.push({ type: "inputText", text: JSON.stringify(result) });
  return { success: result.activity?.status !== "failed", contentItems };
}

function codexImageInput(images = []) {
  return (Array.isArray(images) ? images : []).flatMap((image) => {
    const url = String(image?.dataUrl || image?.url || "");
    return /^data:[^;]+;base64,/i.test(url) ? [{ type: "image", url }] : [];
  });
}

/** One Codex user turn: the text, then any attached images. */
export function codexUserInput(text, images = []) {
  return [{ type: "text", text: String(text || ""), text_elements: [] }, ...codexImageInput(images)];
}

/** Parse before adding history. Only the user's words belong in a stored goal. */
export function codexMessage(request, modelOption, remote = (text) => text) {
  const prompt = String(request.prompt || "").trim();
  const typed = goalCommandText(prompt, request.commandText);
  const command = parseGoalCommand(typed, true);
  const problem = goalCommandError(command, CODEX_PROVIDER_ID, modelOption);
  if (problem) throw new Error(problem);
  const persistent = command?.kind === "persistent" || (command?.kind === "set" && supportsPersistent(modelOption));
  const goal = command && !persistent ? command : null;
  const text = persistent ? prompt.replace(/^\/\S+\s+/, "") : goal ? prompt.slice(typed.length).trim() : request.prompt;
  const input = (resuming) => codexUserInput(remote(promptWithHistory({ ...request, prompt: text }, resuming)), request.images)
    .filter((part) => !goal || part.type !== "text" || part.text);
  return {
    input: input(true),
    ...(request.messages?.length ? { freshInput: input(false) } : {}),
    ...(persistent ? { effort: "persistent" } : {}),
    ...(goal ? { goal: goal.condition ? { ...goal, condition: remote(goal.condition) } : goal } : {}),
  };
}

function contentText(items = []) {
  return (Array.isArray(items) ? items : []).filter((item) => item?.type === "inputText").map((item) => item.text || "").join("\n");
}

/**
 * The time a ChatGPT plan limit lifts, in milliseconds, from Codex's latest
 * rate-limit snapshot: the latest reset among the windows that are full.
 */
export function codexLimitResetsAt(snapshot = null) {
  const windows = [snapshot?.primary, snapshot?.secondary].filter((window) => window && Number.isFinite(Number(window.resetsAt)));
  const full = windows.filter((window) => Number(window.usedPercent) >= 100);
  const resets = (full.length ? full : windows).map((window) => Number(window.resetsAt) * 1000);
  return resets.length ? Math.max(...resets) : null;
}

/** Activity rows for one Codex item, in the shape Pi and Claude Code runs produce. */
export function activityForCodexItem(item = {}, { toolInfo = () => null, recorded = null, imagePath = "" } = {}) {
  switch (item.type) {
    case "commandExecution":
      return { kind: "command", label: "Ran command", detail: String(codexShellCommand(item.command) || "Running locally").slice(0, 4_000) };
    case "fileChange": {
      const changes = Array.isArray(item.changes) ? item.changes : [];
      const kind = changes[0]?.kind?.type;
      const label = changes.length > 1 ? "Edited files" : kind === "add" ? "Wrote file" : kind === "delete" ? "Deleted file" : "Edited file";
      return {
        kind: "command",
        label,
        detail: changes.length > 1 ? changes.map((change) => change.path).join(", ").slice(0, 180) : String(changes[0]?.path || "").slice(0, 180),
        ...(changes.length === 1 ? { filePath: changes[0].path } : {}),
      };
    }
    case "dynamicToolCall": {
      const rawName = String(item.tool || "");
      const rawArgs = item.arguments && typeof item.arguments === "object" ? item.arguments : {};
      const bridge = resolveMcpBridgeActivity(rawName, rawArgs, toolInfo);
      if (bridge?.activity) return bridge.activity;
      const name = bridge?.toolName || rawName;
      const args = bridge?.args || rawArgs;
      const search = summarizeSearchActivity(name, args);
      if (search) return search;
      if (name === GENERATE_IMAGE_TOOL) return imageToolActivity(args, recorded);
      if (name === GENERATE_SOUND_TOOL) return soundToolActivity(args, recorded);
      if (recorded) return { ...recorded, kind: recorded.kind || "tool", label: recorded.label || recorded.title || name };
      const info = bridge?.info || toolInfo(name);
      const summary = String(args.toolSummary || "").trim().slice(0, 180);
      return { kind: "tool", label: name, detail: summary || "Using connected tool", ...(info?.server ? { server: info.server } : {}), ...(info?.title ? { title: info.title } : {}) };
    }
    case "mcpToolCall":
      return { kind: "tool", label: String(item.tool || "Tool"), detail: "Using connected tool", ...(item.server ? { server: item.server } : {}) };
    case "webSearch":
      return { kind: "search", label: "Search the web", detail: truncate(item.query || item.action?.query || item.action?.url || "Looking up current sources") };
    case "imageGeneration":
      return imageToolActivity({ prompt: item.revisedPrompt || "" }, imagePath ? { path: imagePath } : null);
    case "imageView":
      return { kind: "tool", label: "Viewed image", detail: String(item.path || "") };
    case "collabAgentToolCall":
      return { kind: "agent", label: "Agent", detail: truncate(item.prompt || "Subagent"), agentType: "codex" };
    case "plan":
      return { kind: "tool", label: "Updated plan", detail: "" };
    default:
      return null;
  }
}

function itemFailed(item = {}) {
  if (["failed", "declined"].includes(item.status)) return true;
  if (item.type === "commandExecution") return Number.isFinite(item.exitCode) && item.exitCode !== 0;
  if (item.type === "dynamicToolCall") return item.success === false;
  if (item.type === "mcpToolCall") return Boolean(item.error);
  if (item.type === "imageGeneration") return Boolean(item.failure);
  return false;
}

function itemOutput(item = {}) {
  if (item.type === "commandExecution") return String(item.aggregatedOutput || "");
  if (item.type === "dynamicToolCall") return contentText(item.contentItems);
  if (item.type === "fileChange") return (item.changes || []).map((change) => change.diff || "").join("\n");
  if (item.type === "mcpToolCall") return JSON.stringify(item.result?.content ?? item.error ?? "");
  return "";
}

/**
 * Turns one Codex thread's notifications into Outpost run events. Text streams
 * as deltas inside one utterance per agent message, and the visible reply
 * accumulates across tool rounds.
 */
export function createCodexEventAdapter({ onEvent = () => {}, toolInfo = () => null, saveImage = async () => "", outpostToolName = (name) => name } = {}) {
  /** Codex reports dynamic tool calls under the Codex name; activity rows use the Outpost name. */
  const withOutpostName = (item = {}) => (item.type === "dynamicToolCall" && item.tool ? { ...item, tool: outpostToolName(String(item.tool)) } : item);
  const utterances = new Map();
  const started = new Map();
  const recorded = new Map();
  const fileChanges = new Map();
  let lastItem = null;
  let lastItemWasTool = false;
  let citations = [];
  let error = "";
  let usageLimit = null;
  let rateLimits = null;
  let finalText = "";
  let lastGoal;
  let goalReplies = 0;

  function reportGoal(goal) {
    const status = goal?.status === "complete" ? "met" : goal?.status || "cleared";
    if (lastGoal?.status === status && (!goal || (lastGoal.condition === goal.objective && lastGoal.set_at === goal.createdAt * 1000))) return;
    lastGoal = goal ? {
      status, condition: goal.objective, set_at: goal.createdAt * 1000,
      ended_at: status === "active" ? 0 : goal.updatedAt * 1000 || Date.now(),
    } : { status };
    onEvent({ type: "goal", value: lastGoal });
  }

  const text = () => [...utterances.values()].map((entry) => entry.text).filter(Boolean).join("\n\n");

  function emitText(itemId, value, phase = "progress") {
    if (!value) return;
    const previous = utterances.get(itemId);
    const item = { id: `codex-${itemId}`, type: "message", text: value, phase, startedAt: previous?.startedAt || Date.now() };
    utterances.set(itemId, { text: value, startedAt: item.startedAt });
    lastItem = item;
    lastItemWasTool = false;
    onEvent({ type: "run.item", item });
    onEvent({ type: "agent.message", text: text(), status: "item.updated" });
  }

  function emitActivity(item, status, extra = {}) {
    const activity = activityForCodexItem(item, { toolInfo, recorded: recorded.get(item.id), imagePath: extra.imagePath });
    if (!activity) return;
    const { imagePath, ...rest } = extra;
    onEvent({ type: "activity", activity: { id: item.id, ...activity, ...rest, status } });
  }

  async function completeItem(item) {
    if (item.type === "agentMessage") {
      if (item.text) emitText(item.id, item.text, item.phase === "final_answer" ? "final" : "progress");
      if (item.phase === "final_answer") finalText = item.text || finalText;
      return;
    }
    if (item.type === "reasoning" || item.type === "userMessage" || item.type === "hookPrompt") return;
    if (item.type === "contextCompaction") {
      onEvent({ type: "run.phase", phase: "Thinking" });
      return;
    }
    const begun = started.get(item.id);
    started.delete(item.id);
    const failed = itemFailed(item);
    const output = itemOutput(item);
    if (item.type === "dynamicToolCall" && summarizeSearchActivity(item.tool, item.arguments || {})) {
      citations = mergeSearchCitations(citations, extractSearchCitations(output));
      if (citations.length) onEvent({ type: "citations", citations });
    } else if (item.type === "webSearch") {
      citations = mergeSearchCitations(citations, extractSearchCitations(item.results || item.action));
      if (citations.length) onEvent({ type: "citations", citations });
    }
    let imagePath = "";
    if (item.type === "imageGeneration" && item.savedPath && !failed) imagePath = await saveImage(item).catch(() => "");
    lastItemWasTool = true;
    emitActivity(item, failed ? "failed" : "completed", {
      ...(output ? { output: output.slice(0, OUTPUT_LIMIT), outputTruncated: output.length > OUTPUT_LIMIT } : {}),
      durationMs: Number.isFinite(item.durationMs) ? item.durationMs : (begun ? Date.now() - begun : undefined),
      ...(imagePath ? { imagePath } : {}),
      ...(failed ? { error: truncate(item.status === "declined" ? "Not allowed" : item.failure?.message || item.error?.message || output || "Tool failed") } : {}),
    });
    recorded.delete(item.id);
  }

  return {
    async handle(method, params = {}) {
      switch (method) {
        case "outpost/turn/mode":
          onEvent({ type: "run.persistent", since: params.persistent ? params.startedAt : null });
          return;
        case "thread/goal/updated":
          if (params.goal) reportGoal(params.goal);
          return;
        case "thread/goal/cleared":
          reportGoal(null);
          return;
        case "outpost/goal/result": {
          const { kind, goal } = params;
          reportGoal(goal);
          if (kind === "show" || (!goal && !params.cleared)) {
            const summary = goal ? `${goalHeadline(lastGoal)}: ${goal.objective}` : "No goal is set for this Codex thread.";
            emitText(`goal-${++goalReplies}`, summary, "final");
          }
          return;
        }
        case "turn/plan/updated": {
          const plan = planFromCodex(params);
          if (plan) onEvent(plan);
          return;
        }
        case "item/agentMessage/delta": {
          const previous = utterances.get(params.itemId)?.text || "";
          emitText(params.itemId, `${previous}${params.delta || ""}`);
          return;
        }
        case "item/reasoning/summaryTextDelta":
        case "item/reasoning/textDelta":
          if (params.delta) onEvent({ type: "thinking", text: params.delta });
          return;
        case "item/started": {
          const item = withOutpostName(params.item || {});
          if (item.type === "reasoning") onEvent({ type: "run.phase", phase: "Thinking" });
          if (item.type === "contextCompaction") onEvent({ type: "run.phase", phase: "Summarizing context" });
          if (item.type === "fileChange") fileChanges.set(item.id, item.changes || []);
          if (item.type === "agentMessage" || item.type === "reasoning" || item.type === "userMessage") return;
          started.set(item.id, Date.now());
          lastItemWasTool = true;
          emitActivity(item, "in_progress");
          return;
        }
        case "item/completed":
          await completeItem(withOutpostName(params.item || {}));
          return;
        case "error":
          if (params.willRetry) onEvent({ type: "run.phase", phase: "Retrying connection" });
          else error = params.error?.message || error;
          return;
        case "account/rateLimits/updated":
          rateLimits = params.rateLimits || rateLimits;
          return;
        case "turn/completed": {
          const turn = params.turn || {};
          if (turn.status === "failed") {
            error = turn.error?.message || error || "Codex could not finish the response.";
            if (turn.error?.codexErrorInfo === "usageLimitExceeded") usageLimit = { scope: "provider", resetsAt: codexLimitResetsAt(rateLimits) };
          } else if (turn.status === "completed" && lastItem && !lastItemWasTool) {
            onEvent({ type: "run.item", item: { ...lastItem, phase: "final" } });
          }
          return;
        }
        default:
      }
    },
    /** The paths a pending patch writes, from its `item/started`. */
    fileChanges(itemId) {
      return fileChanges.get(itemId) || [];
    },
    recordActivity(itemId, activity) {
      if (itemId && activity) recorded.set(itemId, activity);
    },
    observeRateLimits(snapshot) {
      if (snapshot) rateLimits = snapshot;
    },
    text() {
      return text() || finalText;
    },
    error() {
      return error;
    },
    clearError() {
      error = "";
      usageLimit = null;
    },
    usageLimit() {
      return usageLimit;
    },
  };
}

/** The MCP runtime as the instructions describe it: server tool prefixes use the names Codex sees. */
export function codexMcpRuntimeForInstructions(mcpRuntime) {
  if (!Array.isArray(mcpRuntime?.servers)) return mcpRuntime;
  return {
    ...mcpRuntime,
    servers: mcpRuntime.servers.map((server) => (server?.toolPrefix ? { ...server, toolPrefix: codexToolName(server.toolPrefix) } : server)),
  };
}

function instructionsFor({ request, cwd, browserRuntime, mcpRuntime, skills, systemPrompt }) {
  if (systemPrompt) return systemPrompt;
  return [
    buildRunInstructions({
      providerId: CODEX_PROVIDER_ID,
      request: { ...request, browserAvailable: Boolean(browserRuntime) },
      workingDirectory: cwd,
      modelCatalog: request.modelCatalog,
      canEditFiles: true,
      mcpDefinitions: request.mcpDefinitions,
      mcpRuntime: codexMcpRuntimeForInstructions(mcpRuntime),
    }),
    "You are running inside Outpost on Codex. Outpost's workspace, browser, and connected MCP tools are available as functions beside your shell and patch tools. Outpost asks the user before any action its permission policy flags.",
    skillCatalogInstruction(skills),
  ].filter(Boolean).join("\n\n");
}

/** Waits for a promise or the run's stop, whichever comes first. */
function untilStopped(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const stop = () => reject(Object.assign(new Error("Run stopped"), { name: "AbortError" }));
    if (signal.aborted) {
      stop();
      return;
    }
    signal.addEventListener("abort", stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/**
 * Runs one Outpost turn on the user's installed Codex through its app server.
 * Separate from Pi: its own sessions, model list, and tool bridge. Every shell
 * command and file change comes to Outpost as an approval request, and Outpost
 * tools arrive as dynamic tool calls, so all of them pass through the same
 * permission table and approval flow as the other runtimes.
 */
export async function runCodexAgent({
  request = {},
  client,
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
  signal,
  systemPrompt = "",
  includeBuiltins = true,
  nativeImages = includeBuiltins && !imageRuntime,
  persistSession = true,
  modelOption = {},
  imageOutputDir = "",
} = {}) {
  if (!client) throw new Error("Codex is not available.");
  if (signal?.aborted) throw new Error("Run stopped");
  const firstMessage = codexMessage(request, modelOption);
  const cwd = String(workingDirectory || "").trim() || process.cwd();
  const skillDir = join(codexHomeDir(userDataPath), "orbit-skills");
  const skills = await claudeCodeSkillCatalog({ request, cwd, bundledSkillsRoot, skillDir });
  const readRoots = [skillDir, bundledSkillsRoot, ...skills.map((skill) => dirname(skill.file))].filter(Boolean);
  const protectedPaths = [
    join(String(userDataPath || ""), `${STORE_NAME}.json`),
    join(String(userDataPath || ""), "pi", "auth.json"),
    join(codexHomeDir(userDataPath), "auth.json"),
    join(homedir(), ".codex", "auth.json"),
    join(homedir(), ".claude", ".credentials.json"),
  ];
  const sandboxed = shellSandboxRequested(request);
  const chatGrants = chatGrantStore(userDataPath);
  const grantKey = request.threadId || `run:${request.runId || Date.now()}`;
  const effectiveMcpRuntime = wrapMcpToolSearchRuntime(mcpRuntime);
  const gate = createClaudeCodePermissionGate({
    profile: profileForRequest(request),
    permissionMode: permissionMode || request.permissionMode,
    catalog: buildToolCatalog({ workspace: workspaceRuntime, mcp: effectiveMcpRuntime, browser: browserRuntime, image: imageRuntime }),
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

  const runtimes = [
    { runtime: workspaceRuntime },
    { runtime: effectiveMcpRuntime },
    { runtime: browserRuntime, sequential: true },
    { runtime: imageRuntime },
  ].filter(({ runtime }) => runtime?.tools?.length);
  const toolsByName = new Map();
  for (const entry of runtimes) for (const tool of entry.runtime.tools) if (!toolsByName.has(tool.name)) toolsByName.set(tool.name, entry);
  const outpostToolNames = codexToolNameMap(runtimes);
  const outpostToolName = (name) => outpostToolNames.get(name) || name;
  const dynamicTools = codexDynamicTools(runtimes);
  const toolSignature = codexToolSignature([
    ...dynamicTools.map((tool) => tool.name),
    ...(includeBuiltins && !nativeImages ? ["native-images-disabled"] : []),
  ]);
  let browserQueue = Promise.resolve();

  const saveImage = async (item) => {
    if (!imageOutputDir) return item.savedPath;
    await mkdir(imageOutputDir, { recursive: true });
    const target = imageOutputPath(imageOutputDir, { prompt: item.revisedPrompt || "image", format: extname(item.savedPath).slice(1).toLowerCase() || "png" });
    await copyFile(item.savedPath, target);
    return target;
  };
  const adapter = createCodexEventAdapter({ onEvent, toolInfo: toolDisplayInfo(runtimes.map(({ runtime }) => runtime)), saveImage, outpostToolName });

  const effort = codexEffort(request.reasoningEffort, modelOption);
  const serviceTier = codexServiceTier(request.speedMode, modelOption);
  const threadSettings = {
    model: request.model || null,
    cwd,
    approvalPolicy: includeBuiltins ? "untrusted" : "never",
    sandbox: !includeBuiltins ? "read-only" : sandboxed ? "workspace-write" : "danger-full-access",
    config: {
      ...codexThreadConfig({ sandboxed, builtins: includeBuiltins, nativeImages }),
      ...(firstMessage.goal && effort ? { model_reasoning_effort: effort } : {}),
    },
    developerInstructions: instructionsFor({ request, cwd, browserRuntime, mcpRuntime: effectiveMcpRuntime, skills, systemPrompt }),
  };

  // A thread resumes only with the tools it started with; other tools start a fresh one with the chat history.
  const previous = parseCodexThreadId(request.threadId);
  let resuming = false;
  let thread = null;
  if (persistSession && previous.sessionId && previous.toolSignature === toolSignature) {
    thread = await client.request("thread/resume", { threadId: previous.sessionId, ...threadSettings }).then((result) => result?.thread || null).catch(() => null);
    resuming = Boolean(thread);
  }
  if (!thread) {
    const result = await client.request("thread/start", {
      ...threadSettings,
      ephemeral: !persistSession,
      dynamicTools,
      serviceName: APP_SLUG,
    });
    thread = result?.thread;
  }
  const sessionId = String(thread?.id || "");
  if (!sessionId) throw new Error("Codex did not start a thread.");
  const outpostThreadId = persistSession ? codexThreadId(sessionId, toolSignature) : "";
  if (outpostThreadId) onEvent({ type: "thread.started", threadId: outpostThreadId });

  let currentTurnId = "";
  let turnFinished = null;
  const followUps = [];
  let stopped = false;

  async function decide(toolName, input, callId) {
    return gate.decide(toolName, input, callId);
  }

  const unhandle = client.handleThread(sessionId, async (method, params) => {
    switch (method) {
      case "item/tool/call": {
        const name = outpostToolName(String(params.tool || ""));
        const entry = toolsByName.get(name);
        if (!entry) return { success: false, contentItems: [{ type: "inputText", text: `Outpost has no tool named ${name}.` }] };
        const args = params.arguments && typeof params.arguments === "object" ? params.arguments : {};
        const decision = await decide(name, args, params.callId);
        if (!decision.allowed) return { success: false, contentItems: [{ type: "inputText", text: decision.reason || "Outpost's permission rules do not allow this tool call." }] };
        const approval = gate.redeem(params.callId);
        const execute = () => entry.runtime.executeTool(name, args, {
          ...(signal ? { signal } : {}),
          approvedForeground: Boolean(approval.foreground),
        });
        const pending = entry.sequential ? browserQueue.then(execute) : execute();
        if (entry.sequential) browserQueue = pending.catch(() => {});
        try {
          const result = await pending;
          if (result?.activity) adapter.recordActivity(params.callId, result.activity);
          return outpostToolResultToCodex(result);
        } catch (error) {
          return { success: false, contentItems: [{ type: "inputText", text: error?.message || String(error) }] };
        }
      }
      case "item/commandExecution/requestApproval": {
        const decision = await decide("bash", { command: codexShellCommand(params.command) }, params.itemId);
        return { decision: decision.allowed ? "accept" : "decline" };
      }
      case "item/fileChange/requestApproval": {
        const changes = adapter.fileChanges(params.itemId);
        for (const change of changes.length ? changes : [{ path: params.grantRoot || cwd, kind: { type: "update" } }]) {
          const call = codexFileChangeCall(change);
          const decision = await decide(call.toolName, call.input, params.itemId);
          if (!decision.allowed) return { decision: "decline" };
        }
        return { decision: "accept" };
      }
      case "item/permissions/requestApproval":
        // Outpost's sandbox is set per run; a turn cannot widen it.
        return { permissions: {}, scope: "turn" };
      case "mcpServer/elicitation/request":
        return { action: "decline", _meta: null };
      default:
        throw Object.assign(new Error(`Outpost does not support ${method}.`), { code: -32601 });
    }
  });

  // One notification at a time, so a slow item (an image being copied) finishes before its turn does.
  // Follow-ups start only after the previous turn ends, so any completed turn here is the current one,
  // even when it finishes before `turn/start` has answered.
  let handling = Promise.resolve();
  const goals = createCodexGoals((method, params) => client.request(method, params), (method, params) => adapter.handle(method, params));
  const unsubscribe = client.onNotification((method, params) => {
    if (method === "account/rateLimits/updated") {
      adapter.observeRateLimits(params.rateLimits);
      return;
    }
    if (params?.threadId !== sessionId) return;
    if (method === "turn/started" && params.turn?.id) {
      currentTurnId = params.turn.id;
      if (stopped) interrupt();
    }
    goals.observe(method, params);
    const finished = method === "turn/completed" && !goals.continuing(params.turn);
    handling = handling.then(() => adapter.handle(method, params)).catch(() => {}).then(() => {
      if (finished) turnFinished?.resolve(params.turn);
    });
  });
  const unwatchExit = client.onExit((error) => turnFinished?.reject(error));

  async function startTurn(message, first = false) {
    const finished = new Promise((resolve, reject) => { turnFinished = { resolve, reject }; });
    const input = (first && !resuming && message.freshInput) || message.input;
    goals.beginTurn(sessionId, message.effort);
    if (message.goal) {
      const startsTurn = await goals.run(sessionId, message.goal, input);
      return startsTurn ? finished : { status: "completed" };
    }
    const result = await client.request("turn/start", {
      threadId: sessionId,
      input,
      ...(request.model ? { model: request.model } : {}),
      ...(message.effort || effort ? { effort: message.effort || effort } : {}),
      summary: "auto",
      ...(serviceTier ? { serviceTierForTurn: serviceTier } : {}),
      ...(first ? { cwd } : {}),
    });
    currentTurnId = String(result?.turn?.id || currentTurnId);
    return finished;
  }

  const interrupt = () => {
    stopped = true;
    followUps.length = 0;
    goals.stop(sessionId);
    if (currentTurnId) client.request("turn/interrupt", { threadId: sessionId, turnId: currentTurnId }).catch(() => {});
  };
  onSession({
    abort: interrupt,
    steer: async (text, images) => {
      if (stopped) return false;
      const message = codexMessage({ prompt: text, images }, modelOption);
      if (message.goal) {
        await goals.run(sessionId, message.goal, message.input);
        return true;
      }
      // Steering cannot change the effort of a turn already in flight.
      if (message.effort) return false;
      try {
        await client.request("turn/steer", { threadId: sessionId, expectedTurnId: currentTurnId, input: message.input });
      } catch {
        followUps.push(message);
      }
      return true;
    },
    steerDelivery: "immediate",
    followUp: async (text, images) => {
      if (stopped) return false;
      followUps.push(codexMessage({ prompt: text, images }, modelOption));
      return true;
    },
  });
  signal?.addEventListener("abort", interrupt, { once: true });

  /** A plan limit Codex reported becomes a usage limit error, so the run can move to a fallback model. */
  const runFailure = (message) => {
    const limit = adapter.usageLimit();
    return limit
      ? usageLimitError(message, { providerId: CODEX_PROVIDER_ID, model: request.model || "", scope: limit.scope, resetsAt: limit.resetsAt })
      : new Error(message);
  };

  try {
    if (signal?.aborted || stopped) throw new Error("Run stopped");
    let turn = await untilStopped(startTurn(firstMessage, true), signal);
    while (!stopped && turn?.status === "completed" && followUps.length) {
      const next = followUps.shift();
      turn = await untilStopped(startTurn(next), signal);
    }
    if (signal?.aborted || turn?.status === "interrupted") throw new Error("Run stopped");
    if (adapter.error()) throw runFailure(adapter.error());
    return { ok: true, threadId: outpostThreadId || request.threadId || "", sessionCheckpoint: null, finalResponse: adapter.text() };
  } catch (failure) {
    if (failure?.name === "AbortError" || signal?.aborted) throw new Error("Run stopped");
    throw failure;
  } finally {
    chatGrants.adopt(grantKey, outpostThreadId || request.threadId || "");
    signal?.removeEventListener("abort", interrupt);
    unsubscribe();
    unhandle();
    unwatchExit();
    client.request("thread/unsubscribe", { threadId: sessionId }, { timeoutMs: 5_000 }).catch(() => {});
  }
}

/**
 * One short answer from Codex with no tools and no saved session, for side
 * jobs on the ChatGPT plan: chat titles, commit messages, reviews, and memory.
 */
export async function completeWithCodex({
  client,
  instructions = "",
  prompt = "",
  model = "",
  reasoning = "",
  signal,
  timeoutMs = 120_000,
} = {}) {
  if (!client) throw new Error("Codex is not available.");
  if (signal?.aborted) throw new Error("Run stopped");
  const { thread } = await client.request("thread/start", {
    ...(model ? { model } : {}),
    cwd: homedir(),
    approvalPolicy: "never",
    sandbox: "read-only",
    ephemeral: true,
    baseInstructions: String(instructions || "You answer in plain text."),
    config: codexThreadConfig({ builtins: false }),
    serviceName: APP_SLUG,
  });
  const threadId = String(thread?.id || "");
  if (!threadId) throw new Error("Codex did not start a thread.");
  let text = "";
  let turnId = "";
  let settle;
  const finished = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  const unsubscribe = client.onNotification((method, params) => {
    if (params?.threadId !== threadId) return;
    if (method === "item/completed" && params.item?.type === "agentMessage") text = params.item.text || text;
    if (method === "turn/completed" && (!turnId || params.turn?.id === turnId)) {
      if (params.turn?.status === "completed") settle.resolve(text);
      else settle.reject(new Error(params.turn?.error?.message || "Codex could not answer."));
    }
  });
  const unwatchExit = client.onExit((error) => settle.reject(error));
  const timer = setTimeout(() => settle.reject(new Error("Codex did not answer in time.")), timeoutMs);
  timer.unref?.();
  const stop = () => {
    if (turnId) client.request("turn/interrupt", { threadId, turnId }).catch(() => {});
    settle.reject(Object.assign(new Error("Run stopped"), { name: "AbortError" }));
  };
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const effort = codexEffort(reasoning, {});
    const started = await client.request("turn/start", {
      threadId,
      input: codexUserInput(prompt),
      ...(effort ? { effort } : {}),
    });
    turnId = String(started?.turn?.id || "");
    return await finished;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
    unsubscribe();
    unwatchExit();
    client.request("thread/unsubscribe", { threadId }, { timeoutMs: 5_000 }).catch(() => {});
  }
}
