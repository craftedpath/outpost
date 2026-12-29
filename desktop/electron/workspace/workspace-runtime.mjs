import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { filterMcpDefinitionsForAccess } from "../plugins/mcp-access.mjs";
import { mcpAuthRequiredError, mcpAuthRequestFromDefinition, mcpDefinitionsNeedingOauth } from "../plugins/mcp-oauth.mjs";
import { assertMcpDefinitionsReady, codexMcpOptions, createMcpToolRuntime } from "../plugins/mcp-runtime.mjs";
import { createPluginAuthor } from "../plugins/skill-authoring.mjs";
import { resolveCodebaseFolder } from "../code/choose-folder.mjs";
import { createTeammateToolRuntime, WORKSPACE_TOOL_INSTRUCTIONS, workspaceToolInstructions } from "./teammate-tools.mjs";
import { createTeammateWorkspaceBridge } from "./teammate-bridge.mjs";

const currentDir = dirname(fileURLToPath(import.meta.url));

export { WORKSPACE_TOOL_INSTRUCTIONS, workspaceToolInstructions };

export function createWorkspaceToolSession({
  teammates = [],
  codebases = [],
  folderGroups = {},
  projects = [],
  currentCodebaseId = "",
  sections = [],
  defaultNotifications = true,
  modelCatalog,
  skillCatalog = [],
  skillLibrary = [],
  mcpCatalog = [],
  accountMcpServers = [],
  searchProvider = "parallel",
  requestedByBotId = "",
  userPrompt = "",
  conversationId = "",
  canvases = [],
  canvasManager = null,
  canvasPublisher = null,
  pluginAuthor = createPluginAuthor(),
  skillEditor = null,
  runId = "",
  conversationText = "",
  teamworkEnabled = true,
  routineTriggers = null,
  routineLimit = null,
  dataSession = null,
  resolveFolder = resolveCodebaseFolder,
  onEvent = () => {},
} = {}) {
  return createTeammateToolRuntime({
    teammates,
    codebases,
    folderGroups,
    projects,
    currentCodebaseId,
    sections,
    defaultNotifications,
    modelCatalog,
    skillCatalog,
    skillLibrary,
    mcpCatalog,
    accountMcpServers,
    searchProvider,
    requestedByBotId,
    userPrompt,
    conversationId,
    canvases,
    canvasManager,
    canvasPublisher,
    pluginAuthor,
    skillEditor,
    runId,
    conversationText,
    teamworkEnabled,
    routineTriggers,
    routineLimit,
    dataSession,
    resolveFolder,
    onMutation(mutation) {
      if (mutation.type === "section_created") onEvent({ type: "workspace.section.created", section: mutation.section });
      if (mutation.type === "created") onEvent({ type: "workspace.teammate.created", teammate: mutation.teammate });
      if (mutation.type === "updated") onEvent({ type: "workspace.teammate.updated", teammateId: mutation.teammateId, changes: mutation.changes });
      if (mutation.type === "handoff_requested") onEvent({
        type: "workspace.handoff.requested",
        handoffId: mutation.handoffId,
        sourceBotId: mutation.sourceBotId,
        sourceBotName: mutation.sourceBotName,
        targetBotId: mutation.targetBotId,
        targetBotName: mutation.targetBotName,
        brief: mutation.brief,
      });
      if (mutation.type === "delete_requested") onEvent({
        type: "workspace.teammate.delete_requested",
        teammateId: mutation.teammateId,
        name: mutation.name,
        requestedByBotId: mutation.requestedByBotId,
      });
      if (mutation.type === "routine_created") onEvent({
        type: "workspace.routine.created",
        teammateId: mutation.teammateId,
        routine: mutation.routine,
      });
      if (mutation.type === "routine_updated") onEvent({
        type: "workspace.routine.updated",
        teammateId: mutation.teammateId,
        routineId: mutation.routineId,
        changes: mutation.changes,
      });
      if (mutation.type === "routine_moved") onEvent({
        type: "workspace.routine.moved",
        teammateId: mutation.teammateId,
        targetId: mutation.targetId,
        routineId: mutation.routineId,
        changes: mutation.changes,
      });
      if (mutation.type === "routine_deleted") onEvent({
        type: "workspace.routine.deleted",
        teammateId: mutation.teammateId,
        routineId: mutation.routineId,
        name: mutation.name,
      });
      if (mutation.type === "skill_created" || mutation.type === "skill_updated") onEvent({
        type: mutation.type === "skill_updated" ? "workspace.skill.updated" : "workspace.skill.created",
        name: mutation.name,
        description: mutation.description,
        root: mutation.root,
        replaced: mutation.replaced,
        skills: mutation.skills,
        changes: mutation.changes || null,
      });
      if (mutation.type === "skill_feedback_reviewed") onEvent({
        type: "workspace.learning.feedback.reviewed",
        runId: mutation.runId,
        decision: mutation.decision,
      });
      if (mutation.type === "skill_proposal_created") onEvent({
        type: "workspace.learning.proposal.created",
        proposal: mutation.proposal,
      });
      if (mutation.type === "skill_delete_requested") onEvent({
        type: "workspace.skill.delete_requested",
        skillId: mutation.skillId,
        catalogId: mutation.catalogId,
        providerId: mutation.providerId,
        revision: mutation.revision,
        name: mutation.name,
        requestedByBotId: mutation.requestedByBotId,
      });
      if (mutation.type === "plugin_created") onEvent({
        type: "workspace.plugin.created",
        name: mutation.name,
        description: mutation.description,
        root: mutation.root,
        replaced: mutation.replaced,
        skills: mutation.skills,
      });
      if (mutation.type === "mcp_requested") onEvent({
        type: "connector.install_requested",
        mcpId: mutation.mcpId,
        name: mutation.name,
        displayName: mutation.displayName,
        reason: mutation.reason,
        url: mutation.url,
        transport: mutation.transport,
        command: mutation.command,
        args: mutation.args,
        cwd: mutation.cwd,
        needsApiKey: mutation.needsApiKey,
        apiKeyHint: mutation.apiKeyHint,
        needsOauth: mutation.needsOauth,
        found: mutation.found,
        needsUrl: mutation.needsUrl,
        needsCommand: mutation.needsCommand,
        mode: mutation.mode || "add",
      });
      if (mutation.type === "canvas_presented") onEvent({
        type: "canvas.presented",
        canvas: mutation.canvas,
        replace: mutation.replace !== false,
      });
      if (mutation.type === "canvas_publication_changed") onEvent({
        type: "canvas.publication.changed",
        fileId: mutation.fileId,
        publication: mutation.publication,
      });
      if (mutation.type === "canvas_placement_changed") onEvent({
        type: "canvas.placement.changed",
        fileId: mutation.fileId,
        placement: mutation.placement,
      });
      if (mutation.type === "canvas_deleted") onEvent({
        type: "canvas.deleted",
        conversationId: mutation.conversationId,
        messageId: mutation.messageId,
        canvasId: mutation.canvasId,
        fileId: mutation.fileId,
        archived: mutation.archived,
      });
      if (mutation.type === "thread_requested") onEvent({
        type: "workspace.thread.requested",
        requestId: mutation.requestId,
        targetId: mutation.targetId,
        targetName: mutation.targetName,
        modelSettings: mutation.modelSettings,
        instruction: mutation.instruction,
        title: mutation.title,
        source: mutation.source,
      });
      if (mutation.type === "codebase_folder_changed") onEvent({
        type: "workspace.codebase.folder.changed",
        codebaseId: mutation.codebaseId,
        folder: mutation.folder,
      });
      if (mutation.type === "folders_organized") onEvent({ type: "workspace.folders.organized", change: mutation.change });
      if (mutation.type === "choice_requested") onEvent({
        type: "prompt.choice",
        question: mutation.question,
        choices: mutation.choices,
        allowCustom: mutation.allowCustom,
      });
    },
  });
}

/** The run's conversation as plain text, so edit_skill evidence can be checked against what was said. */
export function requestConversationText(request = {}) {
  return (Array.isArray(request?.messages) ? request.messages : [])
    .filter((message) => ["user", "bot"].includes(message?.author))
    .map((message) => String(message.text || ""))
    .filter(Boolean)
    .join("\n");
}

export function workspaceSessionFromRequest(request, onEvent, modelCatalog, canvasManager = null, pluginAuthor, canvasPublisher = null, routineTriggers = null, skillEditor = null, routineLimit = null, dataSession = null) {
  return createWorkspaceToolSession({
    teammates: request?.teammates || [],
    codebases: request?.codebases || [],
    folderGroups: request?.folderGroups || {},
    projects: request?.projects || [],
    currentCodebaseId: String(request?.codebase?.id || ""),
    sections: request?.sections || request?.sidebarSections || [],
    defaultNotifications: request?.defaultNotifications !== false,
    modelCatalog: modelCatalog || request?.modelCatalog,
    skillCatalog: request?.skillCatalog || [],
    skillLibrary: request?.skillLibrary || [],
    mcpCatalog: request?.mcpCatalog || [],
    accountMcpServers: request?.accountMcpServers || [],
    searchProvider: request?.searchProvider,
    requestedByBotId: request?.botId || "",
    userPrompt: request?.prompt || "",
    conversationId: request?.conversationId || request?.groupChatId || request?.botId || "",
    canvases: request?.canvases || [],
    canvasManager,
    canvasPublisher,
    pluginAuthor,
    skillEditor,
    runId: request?.runId || "",
    conversationText: requestConversationText(request),
    teamworkEnabled: requestTeamworkEnabled(request),
    routineTriggers,
    routineLimit,
    dataSession,
    onEvent,
  });
}

export function requestTeamworkEnabled(request) {
  return request?.teamworkEnabled !== false;
}

export function combineToolRuntimes(...runtimes) {
  const active = runtimes.filter((runtime) => runtime && (runtime.tools?.length || runtime.executeTool));
  return {
    tools: active.flatMap((runtime) => runtime.tools || []),
    async executeTool(name, args, meta) {
      const runtime = active.find((item) => (item.tools || []).some((tool) => tool.name === name));
      if (!runtime?.executeTool) throw new Error(`Connected tool “${name}” is unavailable.`);
      return runtime.executeTool(name, args, meta);
    },
  };
}

export async function bindSelectedMcpTools(workspace, mcpDefinitions = [], { native = true, mcpAccess, onAuthRequired } = {}) {
  const allowedDefinitions = filterMcpDefinitionsForAccess(mcpDefinitions, mcpAccess);
  const unsigned = mcpDefinitionsNeedingOauth(allowedDefinitions)[0];
  if (unsigned && typeof onAuthRequired === "function") {
    onAuthRequired(mcpAuthRequestFromDefinition(unsigned));
    throw mcpAuthRequiredError(unsigned);
  }
  let mcpRuntime = null;
  if (allowedDefinitions.length) {
    if (native) {
      mcpRuntime = await createMcpToolRuntime(allowedDefinitions, { onAuthRequired });
    } else {
      await assertMcpDefinitionsReady(allowedDefinitions, { onAuthRequired });
    }
  }
  return {
    mcpRuntime,
    workspaceTools: combineToolRuntimes(workspace, mcpRuntime),
    extraCodex: codexMcpOptions(allowedDefinitions),
  };
}

export function mergeCodexOptions(...optionSets) {
  const env = {};
  const config = {};
  const mcpServers = {};
  for (const options of optionSets.filter(Boolean)) {
    Object.assign(env, options.env);
    if (!options.config) continue;
    const { mcp_servers: servers, ...rest } = options.config;
    Object.assign(config, rest);
    Object.assign(mcpServers, servers);
  }
  return {
    env: { ...process.env, ...env },
    config: {
      model_verbosity: "medium",
      ...config,
      ...(Object.keys(mcpServers).length ? { mcp_servers: mcpServers } : {}),
    },
  };
}

export function workspaceCodexMcpOptions(bridge, { nodePath = process.execPath, mcpScriptPath } = {}) {
  if (!bridge?.url || !bridge?.token) throw new Error("A workspace tool bridge is required.");
  return {
    env: {
      ORBIT_WORKSPACE_BRIDGE_URL: bridge.url,
      ORBIT_WORKSPACE_BRIDGE_TOKEN: bridge.token,
    },
    config: {
      mcp_servers: {
        outpost_workspace: {
          command: nodePath,
          args: [mcpScriptPath || join(currentDir, "teammate-mcp.mjs")],
          env: { ELECTRON_RUN_AS_NODE: "1" },
          env_vars: ["ORBIT_WORKSPACE_BRIDGE_URL", "ORBIT_WORKSPACE_BRIDGE_TOKEN"],
          required: true,
          startup_timeout_sec: 15,
          tool_timeout_sec: 180,
          default_tools_approval_mode: "approve",
        },
      },
    },
  };
}

export async function withWorkspaceCodexBridge(runtime, fn) {
  const bridge = await createTeammateWorkspaceBridge({ runtime });
  try {
    return await fn(bridge);
  } finally {
    await bridge.close();
  }
}
