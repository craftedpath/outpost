import { planFromAcp } from "./run-plan.mjs";
import { lstat, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";
import { STORE_NAME } from "../../src/appIdentity.js";
import { acpPromptContent } from "../../src/composerAttachments.js";
import { isFolderRun } from "../code/code-mode.mjs";
import { watchAntigravityOutcome } from "./antigravity-outcome.mjs";
import { withAntigravityAcp } from "./antigravity-acp.mjs";
import { ANTIGRAVITY_PROVIDER } from "./provider-registry.mjs";
import { antigravityHome, antigravityModelConfig, antigravityProcessOptions } from "./antigravity-provider.mjs";
import { claudeCodeSkillCatalog, createClaudeCodePermissionGate, repositoryInstructions, skillCatalogInstruction } from "./claude-code-session.mjs";
import { wrapMcpToolSearchRuntime } from "./mcp-tool-search.mjs";
import { buildRunInstructions } from "./outpost-harness.mjs";
import { promptWithHistory } from "./run-history.mjs";
import { extractSearchCitations, isSearchToolName, mergeSearchCitations, summarizeSearchActivity } from "./search-citations.mjs";
import { shellSandboxAvailable } from "./shell-sandbox.mjs";
import { buildToolCatalog, chatGrantStore, profileForRequest, scheduledRunPolicy, shellSandboxRequested, withStandingGrants } from "./tool-policy.mjs";

const THREAD_PREFIX = "agy:";
const OUTPUT_LIMIT = 20_000;
const SESSION_MISSING = /session (?:not found|does not exist)|unknown session|conversation not found/i;
const GENERIC_SEARCH_TITLE = /^(?:search(?:ing)?(?:\s+the\s+web)?|web\s*search|search_web)$/i;
const NATIVE_TOOLS = [
  "read_file", "write_file", "write_to_file", "edit_file", "replace_file_content",
  "multi_replace_file_content", "list_directory", "list_dir", "grep_search", "find_by_name", "codebase_search",
  "command", "run_command", "command_status", "send_command_input", "read_terminal",
  "read_url", "read_url_content", "execute_url", "generate_image", "invoke_subagent", "browser_subagent",
];
// AGY can still request a native tool after it is disabled. Outpost then continues the
// same turn with its own equivalent instead of failing the response. A replacement
// only applies when this run's Outpost tool host actually exposes that tool.
const OUTPOST_REPLACEMENTS = {
  read_file: { tool: "mcp_outpost_read", action: "file read" },
  view_file: { tool: "mcp_outpost_read", action: "file read" },
  command: { tool: "mcp_outpost_bash", action: "command" },
  run_command: { tool: "mcp_outpost_bash", action: "command" },
  write_file: { tool: "mcp_outpost_write", action: "file write" },
  write_to_file: { tool: "mcp_outpost_write", action: "file write" },
  edit_file: { tool: "mcp_outpost_edit", action: "file edit" },
  replace_file_content: { tool: "mcp_outpost_edit", action: "file edit" },
  multi_replace_file_content: { tool: "mcp_outpost_edit", action: "file edit" },
  list_directory: { tool: "mcp_outpost_ls", action: "directory listing" },
  list_dir: { tool: "mcp_outpost_ls", action: "directory listing" },
  grep_search: { tool: "mcp_outpost_grep", action: "search" },
  codebase_search: { tool: "mcp_outpost_grep", action: "search" },
  find_by_name: { tool: "mcp_outpost_find", action: "file search" },
  generate_image: { tool: "mcp_outpost_generate_image", action: "image generation" },
  read_url: { tool: "mcp_outpost_browser_open", action: "page read" },
  read_url_content: { tool: "mcp_outpost_browser_open", action: "page read" },
  execute_url: { tool: "mcp_outpost_browser_open", action: "page visit" },
  browser_subagent: { tool: "mcp_outpost_browser_execute", action: "browser task" },
};

function truncate(value, max = 180) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

function acpContentText(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (typeof item === "string") return item;
      if (item?.type === "text" && typeof item.text === "string") return item.text;
      if (item?.type === "content" && item.content) return acpContentText(item.content);
      if (typeof item?.text === "string") return item.text;
      return "";
    }).filter(Boolean).join("\n");
  }
  if (typeof value === "object") {
    if (typeof value.text === "string") return value.text;
    if (typeof value.summary === "string") return value.summary;
    if (typeof value.output === "string") return value.output;
    if (typeof value.message === "string") return value.message;
    try {
      return JSON.stringify(value);
    } catch {
      return "";
    }
  }
  return "";
}

function nativeSearchArgs(call = {}) {
  const input = call?.rawInput && typeof call.rawInput === "object" ? { ...call.rawInput } : {};
  const hasTarget = Boolean(input.objective || input.query || input.q || input.search_queries || input.url || input.uri || input.href);
  const title = String(call?.title || "").trim();
  if (!hasTarget && title && !GENERIC_SEARCH_TITLE.test(title)) {
    input.query = title;
  }
  return input;
}

/**
 * Turns Antigravity ACP updates and native tool events into Outpost run events,
 * matching Codex and Claude Code: chronological `run.item` utterances, one
 * `Thinking` phase per thinking stretch, public plan updates, and native
 * `search_web` activities with citations.
 */
export function createAntigravityEventAdapter({ onEvent = () => {}, isOutpostTool = () => false } = {}) {
  const utterances = new Map();
  const nativeTools = new Map();
  let utteranceSequence = 0;
  let nativeSequence = 0;
  let current = null;
  let lastMessageId = "";
  let startNewMessage = false;
  let lastItem = null;
  let lastItemWasTool = false;
  let inThought = false;
  let citations = [];

  const text = () => [...utterances.values()].map((entry) => entry.text).filter(Boolean).join("\n\n");

  function addCitations(...sources) {
    let next = citations;
    for (const source of sources) {
      const found = extractSearchCitations(source);
      if (found.length) next = mergeSearchCitations(next, found);
    }
    if (next !== citations) {
      citations = next;
      onEvent({ type: "citations", citations });
    }
  }

  function emitActivity(activity) {
    lastItemWasTool = true;
    inThought = false;
    onEvent({ type: "activity", activity });
  }

  function settleNativeTools() {
    for (const entry of nativeTools.values()) {
      if (!entry.emitted || entry.settled) continue;
      entry.settled = true;
      emitActivity({
        id: entry.id,
        ...summarizeSearchActivity(entry.name, entry.args),
        status: "completed",
        durationMs: Date.now() - entry.startedAt,
      });
    }
  }

  function startNativeSearch(call = {}) {
    const id = String(call.toolCallId || `search-web-${++nativeSequence}`);
    const existing = nativeTools.get(id);
    const args = { ...existing?.args, ...nativeSearchArgs(call) };
    const entry = { id, name: "search_web", args, startedAt: existing?.startedAt || Date.now(), emitted: true, settled: false };
    nativeTools.set(id, entry);
    emitActivity({ id, ...summarizeSearchActivity("search_web", args), status: "in_progress" });
  }

  function failNativeSearch(call = {}, error = "Web search was not allowed.") {
    const id = String(call.toolCallId || `search-web-${++nativeSequence}`);
    const existing = nativeTools.get(id);
    const args = { ...existing?.args, ...nativeSearchArgs(call) };
    nativeTools.set(id, { id, name: "search_web", args, startedAt: existing?.startedAt || Date.now(), emitted: true, settled: true });
    emitActivity({ id, ...summarizeSearchActivity("search_web", args), status: "failed", error });
  }

  function handleToolUpdate(update) {
    const server = update._meta?.mcpServerName;
    const rawName = String(update.name || update._meta?.toolName || "");
    if (server === "outpost" || (server == null && rawName && isOutpostTool(rawName))) return;
    const id = String(update.toolCallId || "");
    if (!id) return;
    const existing = nativeTools.get(id);
    if (existing?.settled) return;
    const isSearch = Boolean(existing) || rawName === "search_web" || update.kind === "search" || isSearchToolName(rawName);
    if (!isSearch) return;
    const name = existing?.name || rawName || "search_web";
    const args = { ...existing?.args, ...nativeSearchArgs(update) };
    const startedAt = existing?.startedAt || Date.now();
    const status = String(update.status || "").toLowerCase();
    if (status === "pending") {
      nativeTools.set(id, { id, name, args, startedAt, emitted: Boolean(existing?.emitted), settled: false });
      return;
    }
    if (["completed", "failed", "error", "cancelled", "canceled"].includes(status)) {
      const failed = status !== "completed";
      const output = acpContentText(update.content) || acpContentText(update.rawOutput);
      if (!failed) addCitations(update.rawOutput, output);
      nativeTools.set(id, { id, name, args, startedAt, emitted: true, settled: true });
      emitActivity({
        id,
        ...summarizeSearchActivity(name, args),
        status: failed ? "failed" : "completed",
        ...(output ? { output: output.slice(0, OUTPUT_LIMIT), outputTruncated: output.length > OUTPUT_LIMIT } : {}),
        durationMs: Date.now() - startedAt,
        ...(failed ? { error: truncate(update.error?.message || output || "Web search failed.", 180) } : {}),
      });
      return;
    }
    nativeTools.set(id, { id, name, args, startedAt, emitted: true, settled: false });
    emitActivity({ id, ...summarizeSearchActivity(name, args), status: "in_progress" });
  }

  function handleUpdate(update) {
    if (!update || typeof update !== "object") return { hasNonWhitespace: false };
    if (update.sessionUpdate === "agent_thought_chunk") {
      if (!inThought) {
        inThought = true;
        onEvent({ type: "run.phase", phase: "Thinking" });
      }
      if (typeof update.content?.text === "string" && update.content.text) {
        onEvent({ type: "thinking", text: update.content.text });
      }
      return { hasNonWhitespace: false };
    }
    if (update.sessionUpdate === "plan") {
      const plan = planFromAcp(update);
      if (plan) onEvent(plan);
      const active = Array.isArray(update.entries)
        ? update.entries.find((entry) => entry?.status === "in_progress" && String(entry.content || "").trim())
        : null;
      if (active) {
        inThought = false;
        onEvent({ type: "run.phase", phase: truncate(active.content, 120) });
      }
      return { hasNonWhitespace: false };
    }
    if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
      handleToolUpdate(update);
      return { hasNonWhitespace: false };
    }
    if (update.sessionUpdate !== "agent_message_chunk" || update.content?.type !== "text") {
      return { hasNonWhitespace: false };
    }
    const chunk = typeof update.content.text === "string" ? update.content.text : "";
    if (!chunk) return { hasNonWhitespace: false };
    settleNativeTools();
    const messageChanged = Boolean(lastMessageId && update.messageId && lastMessageId !== update.messageId);
    if (!current || startNewMessage || lastItemWasTool || messageChanged) {
      const id = `agy-${++utteranceSequence}`;
      current = { id, text: "", startedAt: Date.now() };
      utterances.set(id, current);
    }
    startNewMessage = false;
    lastMessageId = update.messageId || lastMessageId;
    current.text += chunk;
    const item = { id: current.id, type: "message", text: current.text, phase: "progress", startedAt: current.startedAt };
    lastItem = item;
    lastItemWasTool = false;
    inThought = false;
    onEvent({ type: "run.item", item });
    onEvent({ type: "agent.message", text: text(), status: "item.updated" });
    return { hasNonWhitespace: Boolean(chunk.trim()) };
  }

  return {
    handleUpdate,
    startNativeSearch,
    failNativeSearch,
    addCitations,
    noteToolActivity() {
      lastItemWasTool = true;
      inThought = false;
    },
    markNewMessage() {
      startNewMessage = true;
      inThought = false;
    },
    finishTurn() {
      settleNativeTools();
      if (lastItem && !lastItemWasTool) {
        onEvent({ type: "run.item", item: { ...lastItem, phase: "final" } });
      }
    },
    text,
  };
}

function continuationPrompt(name, toolHost) {
  const replacement = OUTPOST_REPLACEMENTS[name];
  if (replacement && toolHost.hasTool(replacement.tool.slice("mcp_outpost_".length))) {
    return `Continue the current request using ${replacement.tool} for the blocked ${replacement.action}. Native Antigravity tools are unavailable here, so use the mcp_outpost_ tools for all workspace actions. Resume from your current progress without repeating completed actions.`;
  }
  return `The native ${name} tool is unavailable here. Continue the current request with the mcp_outpost_ tools you have. If none of them can do this step, say plainly what you could not do and finish the rest. Resume from your current progress without repeating completed actions.`;
}

function supportsPromptSteering(version) {
  const release = /^(\d+)\.(\d+)\.\d+/.exec(version?.trim() || "");
  if (!release) return false;
  const [, major, minor] = release.map(Number);
  // AGY 1.4 queues overlapping prompts. Starting with 1.5 they steer the active turn.
  return major > 1 || (major === 1 && minor >= 5);
}

async function generatedOutputPath(call, brain, sessionId) {
  const nativePath = call.rawInput?.Path;
  const alternatePath = call.rawInput?.path;
  if (nativePath !== undefined && alternatePath !== undefined && nativePath !== alternatePath) return null;
  const path = nativePath ?? alternatePath;
  if (call.name !== "read_file" || call.kind !== "read" || call._meta?.mcpServerName != null
    || typeof path !== "string" || !/^[\w-]+$/.test(sessionId)) return null;
  const steps = join(brain, sessionId, ".system_generated", "steps");
  const file = relative(steps, path);
  if (!/^[0-9]+[\\/]output\.txt$/.test(file) || path !== join(steps, file)) return null;
  const info = await lstat(path).catch(() => null);
  if (!info?.isFile() || info.nlink !== 1 || await realpath(path).catch(() => null) !== path) return null;
  return path;
}

export async function runAntigravityAgent({
  request, workingDirectory, userDataPath, executablePath, workspaceRuntime, mcpRuntime, browserRuntime, imageRuntime,
  bundledSkillsRoot, permissionMode, onPermissionRequest, waitForPermission, reviewPermission, onEvent,
  onSession, signal, connect = withAntigravityAcp,
}) {
  const processOptions = await antigravityProcessOptions({ executable: executablePath, userDataPath });
  const cwd = await realpath(workingDirectory);
  const home = await realpath(antigravityHome(userDataPath));
  const managedGemini = join(home, ".gemini");
  const brain = join(managedGemini, "antigravity-cli", "brain");
  const skillDir = join(home, "orbit-skills");
  const skills = await claudeCodeSkillCatalog({ request, cwd, bundledSkillsRoot, skillDir });
  const protectedPaths = [
    join(userDataPath, `${STORE_NAME}.json`), join(userDataPath, "pi", "auth.json"),
    join(userDataPath, "codex", "auth.json"), join(homedir(), ".codex", "auth.json"),
    join(homedir(), ".claude", ".credentials.json"), join(homedir(), ".gemini"),
  ];
  const sandboxed = shellSandboxRequested(request) && shellSandboxAvailable();
  const policyPaths = await Promise.all(protectedPaths.map((path) => realpath(path).catch(() => path)));
  const grants = chatGrantStore(userDataPath);
  const grantKey = request.threadId || `run:${request.runId}`;
  const controller = new AbortController();
  const runSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const effectiveMcpRuntime = wrapMcpToolSearchRuntime(mcpRuntime);
  const permissionOptions = {
    profile: profileForRequest(request), permissionMode, cwd,
    catalog: buildToolCatalog({ workspace: workspaceRuntime, mcp: effectiveMcpRuntime, browser: browserRuntime, image: imageRuntime }),
    rules: request.toolRules,
    grants: withStandingGrants(grants.for(grantKey), request.toolGrants),
    scheduled: scheduledRunPolicy(request),
    sandboxed,
    review: reviewPermission,
    onPermissionRequest,
    waitForPermission: (prompt) => {
      runSignal.throwIfAborted();
      return waitForPermission(prompt, runSignal);
    },
    onReview: (phase) => onEvent({ type: "run.phase", phase: phase === "start" ? "Reviewing action" : "Thinking" }),
  };
  const managedPolicyPath = await realpath(managedGemini).catch(() => managedGemini);
  const filePolicyPaths = [...policyPaths, managedPolicyPath];
  const gate = createClaudeCodePermissionGate({
    ...permissionOptions, protectedPaths: filePolicyPaths,
    readRoots: [bundledSkillsRoot, ...skills.map(({ file }) => dirname(file))].filter(Boolean),
  });
  const generatedOutputGate = createClaudeCodePermissionGate({
    ...permissionOptions, protectedPaths: policyPaths, readRoots: [brain],
  });
  let unansweredDenial;
  let toolHost;
  const adapter = createAntigravityEventAdapter({
    onEvent,
    isOutpostTool: (name) => Boolean(name?.startsWith("mcp_outpost_") && toolHost?.hasTool(name.slice("mcp_outpost_".length))),
  });
  const emitFromTools = (event) => {
    if (event?.type === "activity") adapter.noteToolActivity();
    onEvent(event);
  };
  const { startAntigravityTools } = await import("./antigravity-tools.mjs");
  toolHost = await startAntigravityTools({
    cwd, runtimes: [workspaceRuntime, effectiveMcpRuntime, browserRuntime, imageRuntime], gate, sandboxed, protectedPaths: filePolicyPaths, signal: runSignal, onEvent: emitFromTools,
    onDenied(name, reason) { unansweredDenial = { message: name + ": " + reason }; },
    onToolResult(raw, text) { adapter.addCitations(raw || text); },
  });
  let sessionId;
  let acceptingUpdates = false;
  let threadId = "";
  try {
    return await connect(processOptions, async (client, initialized) => {
      if (!initialized.agentCapabilities?.mcpCapabilities?.http || !initialized.agentCapabilities?._meta?.antigravity?.systemPrompt?.append) throw new Error("Update the Antigravity CLI before starting a chat.");
      const context = [
        buildRunInstructions({
          providerId: ANTIGRAVITY_PROVIDER.value,
          request: { ...request, browserAvailable: Boolean(browserRuntime) },
          workingDirectory: cwd, modelCatalog: request.modelCatalog, canEditFiles: true,
          mcpRuntime: effectiveMcpRuntime, mcpDefinitions: request.mcpDefinitions,
        }),
        `Use the outpost MCP server for workspace actions. Use mcp_outpost_read to read files, mcp_outpost_ls to list directories, mcp_outpost_find and mcp_outpost_grep to search, mcp_outpost_edit and mcp_outpost_write for edits, and mcp_outpost_bash for commands. These tools work in ${cwd}. When Antigravity saves a large tool result to a generated output file, follow its instructions to read that file. Before starting a group of tool calls on a multi-step task, write a brief one-sentence progress update saying what you are checking or changing next, so the user can follow your work.`,
        isFolderRun(request) && repositoryInstructions(cwd),
        skillCatalogInstruction(skills),
      ].filter(Boolean).join("\n\n");
      // AGY 1.5.26+ hides client MCP tools behind its native call_mcp_tool unless the
      // server is eager. Outpost's prompt and permissions expect direct mcp_outpost_* tools.
      const params = {
        cwd: processOptions.cwd, mcpServers: [toolHost.definition],
        _meta: { antigravity: { systemPrompt: { append: context }, disabledTools: NATIVE_TOOLS, eagerMcpServers: [toolHost.definition.name] } },
      };
      const previous = !request.rewind && !request.branchOrigin && request.threadId?.startsWith(THREAD_PREFIX)
        ? request.threadId.slice(THREAD_PREFIX.length) : "";
      const resumed = previous && initialized.agentCapabilities?.sessionCapabilities?.resume
        ? await client.request("session/resume", { ...params, sessionId: previous }).catch((error) => {
          if (!SESSION_MISSING.test(error.message)) throw error;
          return null;
        }) : null;
      let session = resumed;
      if (!resumed) session = await client.request("session/new", params);
      sessionId = resumed ? previous : session?.sessionId;
      if (!sessionId) throw new Error("Antigravity did not start a session.");
      const model = antigravityModelConfig(session.configOptions);
      if (request.model && model?.currentValue !== request.model) {
        session = await client.request("session/set_config_option", { sessionId, configId: model?.id || "model", value: request.model });
      }
      const effort = session?.configOptions?.find(({ category, type }) => category === "thought_level" && type === "select");
      if (effort?.options?.some(({ value }) => value === request.reasoningEffort) && effort.currentValue !== request.reasoningEffort) {
        await client.request("session/set_config_option", { sessionId, configId: effort.id, value: request.reasoningEffort });
      }
      threadId = `${THREAD_PREFIX}${sessionId}`;
      onEvent({ type: "thread.started", threadId });
      client.onCancel(() => client.notify("session/cancel", { sessionId }));
      let completion;
      let activePrompt;
      function sendPrompt(text, images) {
        const pending = client.request("session/prompt", { sessionId, prompt: acpPromptContent(text, images) }, 0);
        activePrompt = pending;
        // A steer replaces the prompt that owns completion. Older responses
        // can arrive in any order while updates still stream on this session.
        function settle(result, error) {
          if (activePrompt !== pending) return;
          acceptingUpdates = false;
          if (error) completion.reject(error);
          else completion.resolve(result);
        }
        pending.then((result) => settle(result), (error) => settle(undefined, error));
      }
      onSession({
        abort: () => controller.abort(),
        ...(supportsPromptSteering(initialized.agentInfo?.version) && {
          steer(text, images) {
            if (!acceptingUpdates || runSignal.aborted) return false;
            adapter.markNewMessage();
            sendPrompt(text, images);
            return true;
          },
        }),
      });
      async function promptTurn(text, images) {
        const checkOutcome = await watchAntigravityOutcome(home, sessionId);
        runSignal.throwIfAborted();
        completion = Promise.withResolvers();
        acceptingUpdates = true;
        sendPrompt(text, images);
        const result = await completion.promise;
        runSignal.throwIfAborted();
        if (result?.stopReason === "cancelled") throw new Error("Antigravity stopped the turn.");
        const failure = await checkOutcome();
        if (failure) throw new Error(failure);
        return result;
      }

      let result = await promptTurn(promptWithHistory(request, Boolean(resumed)), request.images);
      if (result?.stopReason === "end_turn" && unansweredDenial?.continuation) {
        // Continue in the same session so completed actions and the original request stay in context.
        const originalDenial = unansweredDenial;
        const previousLength = adapter.text().length;
        unansweredDenial = undefined;
        adapter.markNewMessage();
        result = await promptTurn(originalDenial.continuation);
        if (result?.stopReason === "end_turn" && !adapter.text().slice(previousLength).trim()) {
          unansweredDenial ??= originalDenial;
        }
      }
      if (unansweredDenial) throw new Error(unansweredDenial.message);
      if (["refusal", "max_tokens", "max_turn_requests"].includes(result?.stopReason)) {
        throw new Error(`Antigravity ended the turn (${result.stopReason}).`);
      }
      const finalResponse = adapter.text();
      if (!finalResponse.trim()) throw new Error("Antigravity finished without a reply. Try the message again.");
      adapter.finishTurn();
      await client.request("session/close", { sessionId }, 2_000).catch(() => {});
      return { finalResponse, threadId, sessionCheckpoint: null };
    }, {
      signal: runSignal,
      onUpdate({ sessionId: updatedId, update } = {}) {
        if (!acceptingUpdates || updatedId !== sessionId) return;
        const { hasNonWhitespace } = adapter.handleUpdate(update);
        if (hasNonWhitespace) unansweredDenial = undefined;
      },
      async onPermission(params) {
        // The MCP host authorizes Outpost tools. ACP only authorizes that transport and generated output reads.
        const call = params?.toolCall;
        if (params?.sessionId !== sessionId || !acceptingUpdates) return null;
        const allow = params.options?.find(({ kind }) => kind === "allow_once")?.optionId;
        const reject = params.options?.find(({ kind }) => kind === "reject_once")?.optionId ?? null;
        const server = call?._meta?.mcpServerName;
        const registered = call?.name?.startsWith("mcp_outpost_") && toolHost.hasTool(call.name.slice("mcp_outpost_".length));
        if (allow && call?.kind === "other" && (server === "outpost" || (server == null && registered))) return allow;
        // If AGY still routes an Outpost tool through its call_mcp_tool bridge, the Outpost MCP host gates the real call.
        const bridged = server == null && call?.name === "call_mcp_tool" && call.rawInput?.ServerName === "outpost"
          && toolHost.hasTool(String(call.rawInput?.ToolName || ""));
        if (allow && bridged) return allow;
        if (allow && server == null && call?.name === "search_web") {
          const decision = await gate.decide("search_web", call.rawInput || {});
          if (!acceptingUpdates || runSignal.aborted) return null;
          if (decision.allowed) {
            adapter.startNativeSearch(call);
            return allow;
          }
          const message = decision.reason || "Web search was not allowed.";
          unansweredDenial = { message };
          adapter.failNativeSearch(call, message);
          return reject;
        }
        const outputPath = allow && call && await generatedOutputPath(call, brain, sessionId);
        if (!acceptingUpdates || runSignal.aborted) return null;
        if (outputPath) {
          const decision = await generatedOutputGate.decide("read", { path: outputPath });
          const stillAvailable = decision.allowed && await generatedOutputPath(call, brain, sessionId);
          if (!acceptingUpdates || runSignal.aborted) return null;
          if (stillAvailable) return allow;
          const message = decision.reason || "Antigravity's saved tool output is unavailable.";
          unansweredDenial = { message };
          adapter.noteToolActivity();
          onEvent({ type: "activity", activity: { id: call.toolCallId, kind: "tool", label: call.name, status: "failed", error: message } });
          return reject;
        }
        const name = call?.name || "native tool";
        const message = `Outpost declined the Antigravity tool request for ${name}.`;
        // Native AGY tools get one continuation. Unregistered Outpost or foreign MCP tools still fail.
        const native = server == null && Boolean(call?.name) && !name.startsWith("mcp_");
        unansweredDenial = { message, continuation: native ? continuationPrompt(name, toolHost) : undefined };
        adapter.noteToolActivity();
        onEvent({ type: "activity", activity: { id: call?.toolCallId, kind: "tool", label: name, status: "failed", error: message } });
        return reject;
      },
    });
  } finally {
    controller.abort();
    await toolHost.close();
    if (threadId) grants.adopt(grantKey, threadId);
  }
}
