import { createPlanToolRuntime } from "./run-plan.mjs";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";
import {
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  createAgentSession,
  createBashToolDefinition,
  createSyntheticSourceInfo,
} from "@earendil-works/pi-coding-agent";
import { wrapMcpToolSearchRuntime } from "./mcp-tool-search.mjs";
import { buildRunInstructions } from "./outpost-harness.mjs";
import { createOutpostPiExtension, createToolApprovals, outpostToolsToPi, piBuiltinToolNames } from "./pi-tools.mjs";
import { buildToolCatalog, chatGrantStore, profileForRequest, scheduledRunPolicy, shellSandboxRequested, withStandingGrants } from "./tool-policy.mjs";
import { sandboxWritableRoots, sandboxedPiBashTool, seatbeltProfile, shellSandboxAvailable, writeSeatbeltProfile } from "./shell-sandbox.mjs";
import { createConnectedImageGenerationRuntime, createImageGenerationRuntime, modelCanDriveImageTool } from "./image-generation.mjs";
import { createPiEventAdapter, piImageParts, toolDisplayInfo, trackSteerDelivery } from "./pi-events.mjs";
import { RETIRED_SEEDED_PROVIDER_IDS, migrateProviderId, piModelOption, piThinkingLevel, providerLabel } from "./pi-providers.mjs";
import { rankModelsNewestFirst } from "./model-preferences.mjs";
import { piSpeedTier, withPiSpeedMode } from "./pi-speed.mjs";
import { withOpenRouterSearch } from "./openrouter-search.mjs";
import { APP_SLUG, STORE_NAME } from "../../src/appIdentity.js";
import { isFolderRun } from "../code/code-mode.mjs";
import { outpostAgentDir, outpostSessionDir, imageOutputDir } from "./pi-paths.mjs";
import { promptWithHistory } from "./run-history.mjs";

export { promptWithHistory, outpostAgentDir, outpostSessionDir, imageOutputDir, piThinkingLevel, trackSteerDelivery };

export function outpostSessionFile(userDataPath, conversationId) {
  const id = String(conversationId || "chat").trim().replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80) || "chat";
  return join(outpostSessionDir(userDataPath), id.endsWith(".jsonl") ? id : `${id}.jsonl`);
}

export function resolveOutpostSessionFile(userDataPath, threadId) {
  const value = String(threadId || "").trim();
  if (!value) return "";
  if (value.endsWith(".jsonl") && (value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value))) return value;
  return outpostSessionFile(userDataPath, value);
}

/**
 * Resume only the session this thread already owns. Conversation and bot ids
 * are shared across every parked chat on that teammate, so using them as a
 * fallback would replay one thread's history into another.
 */
export function persistableSessionFile(userDataPath, request = {}) {
  return resolveOutpostSessionFile(userDataPath, request.threadId || "");
}

/**
 * Drop providers Outpost used to seed into `models.json` now that Pi ships them,
 * so the built-in catalog is not shadowed by a stale hand-written copy.
 */
export async function retireSeededProviders(agentDir) {
  const root = String(agentDir || "").trim();
  if (!root) return "";
  await mkdir(root, { recursive: true });
  const modelsPath = join(root, "models.json");
  let current;
  try {
    current = JSON.parse(await readFile(modelsPath, "utf8"));
  } catch {
    return modelsPath;
  }
  const providers = current?.providers && typeof current.providers === "object" ? { ...current.providers } : {};
  const retired = RETIRED_SEEDED_PROVIDER_IDS.filter((id) => id in providers);
  if (!retired.length) return modelsPath;
  for (const id of retired) delete providers[id];
  await writeFile(modelsPath, `${JSON.stringify({ ...current, providers }, null, 2)}\n`);
  return modelsPath;
}

export async function createOutpostModelRuntime({
  credentials,
  agentDir,
  allowModelNetwork = false,
} = {}) {
  await retireSeededProviders(agentDir);
  return ModelRuntime.create({
    credentials,
    authPath: join(agentDir, "auth.json"),
    modelsPath: join(agentDir, "models.json"),
    modelsStorePath: join(agentDir, "models-store.json"),
    allowModelNetwork,
    refreshOnCreate: false,
  });
}

function skillToPi(skill, agentDir) {
  const name = String(skill.name || "").trim();
  const filePath = skill.file || join(agentDir, "workspace-skills", name, "SKILL.md");
  return {
    name,
    description: String(skill.description || "").trim() || name,
    filePath,
    baseDir: skill.root || join(agentDir, "workspace-skills", name),
    sourceInfo: createSyntheticSourceInfo(filePath, { source: APP_SLUG, scope: "user", origin: "top-level" }),
    disableModelInvocation: false,
  };
}

export async function materializeServerSkills(skillLibrary = [], agentDir) {
  const { mkdir: makeDir, writeFile } = await import("node:fs/promises");
  const paths = [];
  for (const skill of Array.isArray(skillLibrary) ? skillLibrary : []) {
    if (!skill?.serverBacked || !skill.name || !skill.instructions) continue;
    const root = join(agentDir, "workspace-skills", skill.name);
    await makeDir(root, { recursive: true });
    const filePath = join(root, "SKILL.md");
    await writeFile(filePath, `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description || skill.name)}\n---\n\n${skill.instructions}\n`);
    paths.push(root);
  }
  return paths;
}

export function resolvePiModel(modelRuntime, providerId, modelId) {
  const id = migrateProviderId(providerId);
  const wanted = String(modelId || "").trim();
  if (id && wanted) {
    const match = modelRuntime.getModel(id, wanted);
    if (match) return match;
  }
  const snapshot = modelRuntime.getAvailableSnapshot?.() || modelRuntime.getModels() || [];
  return snapshot.find((model) => model.id === wanted && (!id || model.provider === id))
    || snapshot.find((model) => model.provider === id)
    || snapshot[0]
    || null;
}

/**
 * Outpost never grants Pi project trust: a trusted `.pi/settings.json` can set the
 * shell prefix, the npm command, and packages Pi installs on load, all before
 * any tool call reaches the permission hook. Project skills are plain
 * instructions, so Code still loads them, as explicit skill paths.
 */
export function projectSkillPaths(cwd) {
  return [join(cwd, ".pi", "skills"), join(cwd, ".agents", "skills")].filter((path) => existsSync(path));
}

export async function forkOutpostSession(userDataPath, checkpoint, cwd) {
  const root = await realpath(outpostSessionDir(userDataPath));
  const source = await realpath(checkpoint.threadId);
  const path = relative(root, source);
  if (!path || path.startsWith("..") || isAbsolute(path)) throw new Error("The source conversation is outside Outpost's session storage.");
  const manager = SessionManager.open(source, root, cwd);
  if (!checkpoint.entryId || !manager.getEntry(checkpoint.entryId)) throw new Error("The selected response is no longer available in the source session.");
  if (!manager.createBranchedSession(checkpoint.entryId)) throw new Error("Could not create the branched conversation.");
  return manager;
}

/**
 * Picks the session a run continues. A chat resumes its own thread. A new
 * branch, or an edited message, forks from its checkpoint; an edit rewinds to
 * its own checkpoint, never the chat's branch point. An edit whose checkpoint
 * is gone starts fresh, so the visible transcript seeds it instead.
 */
export async function openRunSession(userDataPath, request, cwd) {
  const sessionDir = outpostSessionDir(userDataPath);
  const existingFile = persistableSessionFile(userDataPath, request);
  const forkFrom = request.threadId ? null : request.rewind || request.branchOrigin;
  if (forkFrom?.checkpoint) {
    const forked = await forkOutpostSession(userDataPath, forkFrom.checkpoint, cwd).catch((error) => {
      if (forkFrom !== request.rewind) throw error;
      return null;
    });
    if (forked) return { sessionManager: forked, resuming: true };
  } else if (!forkFrom && existingFile && existsSync(existingFile)) {
    try {
      return { sessionManager: SessionManager.open(existingFile, sessionDir, cwd), resuming: true };
    } catch {
      return { sessionManager: SessionManager.create(cwd, sessionDir), resuming: true };
    }
  }
  return { sessionManager: SessionManager.create(cwd, sessionDir), resuming: false };
}

/** Pi's bash tool with saved secrets added to each command's environment. */
function secretEnvBashTool(cwd, env) {
  return createBashToolDefinition(cwd, { spawnHook: (context) => ({ ...context, env: { ...context.env, ...env } }) });
}

export async function runPiAgent({
  request = {},
  workingDirectory,
  userDataPath,
  modelRuntime,
  credentials,
  workspaceRuntime = null,
  mcpRuntime = null,
  browserRuntime = null,
  imageRuntime: routedImageRuntime,
  bundledSkillsRoot = "",
  permissionMode,
  onPermissionRequest,
  waitForPermission,
  reviewPermission = null,
  onEvent = () => {},
  onSession = () => {},
  signal,
  systemPrompt,
  includeBuiltins,
  persistSession = true,
  createSession = createAgentSession,
  secretEnv = {},
  secretRedactor = null,
} = {}) {
  const cwd = String(workingDirectory || "").trim() || process.cwd();
  const agentDir = outpostAgentDir(userDataPath);
  const sessionDir = outpostSessionDir(userDataPath);
  await mkdir(sessionDir, { recursive: true });
  const runtime = modelRuntime || await createOutpostModelRuntime({ credentials, agentDir });
  const providerId = migrateProviderId(request.providerId);
  const model = resolvePiModel(runtime, providerId, request.model);
  if (!model) throw new Error("Connect a Pi provider in Settings first.");
  piSpeedTier(model, request.speedMode);

  // Every run has file and shell tools in its working folder; a folder run also loads that repo's skills.
  const folder = isFolderRun(request);
  const canEditFiles = Boolean(cwd);
  const useBuiltins = includeBuiltins ?? true;
  const approvals = createToolApprovals();
  const effectiveMcpRuntime = wrapMcpToolSearchRuntime(mcpRuntime);
  // OpenAI models generate with their own sign-in; every other provider, and text-only
  // OpenAI models, borrow the newest model of a connected one.
  const imageOutput = { outputDir: imageOutputDir({ userDataPath }), projectDir: String(workingDirectory || "").trim() };
  const imageRuntime = routedImageRuntime !== undefined ? routedImageRuntime : useBuiltins
    ? (modelCanDriveImageTool(model) && createImageGenerationRuntime({ providerId: model.provider, model, modelRuntime: runtime, ...imageOutput }))
      || createConnectedImageGenerationRuntime({ modelRuntime: runtime, ...imageOutput })
    : null;
  const protectedPaths = [join(agentDir, "auth.json"), join(String(userDataPath || agentDir), `${STORE_NAME}.json`)];
  const sandboxed = useBuiltins && canEditFiles && shellSandboxRequested(request) && shellSandboxAvailable();
  const planRuntime = useBuiltins ? createPlanToolRuntime(onEvent) : null;
  const customTools = [
    ...outpostToolsToPi(planRuntime, { approvals, executionMode: "sequential" }),
    ...(sandboxed ? [sandboxedPiBashTool(cwd, {
      createBashToolDefinition,
      profilePath: writeSeatbeltProfile(seatbeltProfile({ writableRoots: sandboxWritableRoots({ cwd }), deniedReads: protectedPaths })),
      env: secretEnv,
    })] : useBuiltins && canEditFiles && Object.keys(secretEnv).length ? [secretEnvBashTool(cwd, secretEnv)] : []),
    ...outpostToolsToPi(workspaceRuntime, { approvals }),
    ...outpostToolsToPi(effectiveMcpRuntime, { approvals }),
    ...outpostToolsToPi(browserRuntime, { approvals, executionMode: "sequential" }),
    ...outpostToolsToPi(imageRuntime, { approvals }),
  ];
  const tools = [...new Set([
    ...(useBuiltins ? piBuiltinToolNames({ canEditFiles }) : []),
    ...customTools.map((tool) => tool.name),
  ])];
  const extraSkillPaths = [
    bundledSkillsRoot,
    ...((request.skillLibrary || []).map((skill) => skill.root).filter(Boolean)),
    ...(folder ? projectSkillPaths(cwd) : []),
  ].filter(Boolean);
  await materializeServerSkills(request.skillLibrary, agentDir);

  const existingFile = persistSession
    ? persistableSessionFile(userDataPath, request)
    : "";
  const { sessionManager, resuming } = persistSession
    ? await openRunSession(userDataPath, request, cwd)
    : { sessionManager: SessionManager.inMemory(cwd), resuming: false };
  // A persisted session has its file from the start, so its grants never need adopting.
  const chatGrants = chatGrantStore(userDataPath);
  const grantKey = (persistSession && sessionManager.getSessionFile?.()) || request.threadId || `run:${request.runId || Date.now()}`;

  const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: false });
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    noExtensions: true,
    additionalSkillPaths: extraSkillPaths,
    extensionFactories: [
      createOutpostPiExtension({
        profile: profileForRequest(request),
        permissionMode: permissionMode || request.permissionMode,
        catalog: buildToolCatalog({ workspace: workspaceRuntime, mcp: effectiveMcpRuntime, browser: browserRuntime, image: imageRuntime, plan: planRuntime }),
        cwd,
        readRoots: [join(agentDir, "workspace-skills"), ...extraSkillPaths],
        protectedPaths,
        rules: request.toolRules,
        grants: withStandingGrants(chatGrants.for(grantKey), request.toolGrants),
        approvals,
        scheduled: scheduledRunPolicy(request),
        sandboxed,
        review: reviewPermission,
        onReview: (phase) => onEvent({ type: "run.phase", phase: phase === "start" ? "Reviewing action" : "Thinking" }),
        onPermissionRequest,
        waitForPermission,
        redactor: secretRedactor,
      }),
    ],
    systemPromptOverride: () => systemPrompt || buildRunInstructions({
      providerId,
      request: { ...request, browserAvailable: Boolean(browserRuntime) },
      workingDirectory: cwd,
      modelCatalog: request.modelCatalog,
      canEditFiles,
      mcpDefinitions: request.mcpDefinitions,
      mcpRuntime: effectiveMcpRuntime,
    }),
    skillsOverride: (current) => {
      const extras = (Array.isArray(request.skillLibrary) ? request.skillLibrary : [])
        .filter((skill) => skill?.serverBacked)
        .map((skill) => skillToPi(skill, agentDir))
        .filter((skill) => !current.skills.some((item) => item.name === skill.name));
      return {
        skills: [...current.skills, ...extras],
        diagnostics: current.diagnostics,
      };
    },
  });
  await loader.reload({ resolveProjectTrust: async () => false });

  const { session } = await createSession({
    cwd,
    agentDir,
    modelRuntime: withOpenRouterSearch(withPiSpeedMode(runtime, request.speedMode, { onEvent }), { providerId, onEvent }),
    model,
    thinkingLevel: piThinkingLevel(model, request.reasoningEffort),
    tools,
    noTools: tools.length ? undefined : "all",
    customTools,
    resourceLoader: loader,
    sessionManager,
    settingsManager,
  });

  if (persistSession && sessionManager.getSessionFile?.()) {
    onEvent({ type: "thread.started", threadId: sessionManager.getSessionFile() });
  }
  const adapter = createPiEventAdapter({ onEvent, toolInfo: toolDisplayInfo([workspaceRuntime, effectiveMcpRuntime, browserRuntime, imageRuntime]) });
  const steering = trackSteerDelivery({ onEvent });
  const unsubscribe = session.subscribe((event) => {
    steering.handle(event);
    adapter.handle(event);
  });
  const abort = () => {
    steering.stop();
    try {
      Promise.resolve(session.abort()).catch(() => { /* already idle */ });
    } catch { /* already idle */ }
  };
  onSession({
    session,
    abort,
    steer: (text, images) => session.steer(String(text || ""), piImageParts(images)),
    steerDelivery: "deferred",
    followUp: (text, images) => session.followUp(String(text || ""), piImageParts(images)),
  });
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });

  try {
    await session.prompt(promptWithHistory(request, resuming), {
      images: piImageParts(request.images),
    });
    if (signal?.aborted) throw new Error("Run stopped");
    if (adapter.error()) throw new Error(adapter.error());
    return {
      ok: true,
      threadId: session.sessionFile || sessionManager.getSessionFile?.() || existingFile,
      sessionCheckpoint: sessionManager.getLeafId?.() ? {
        threadId: session.sessionFile || sessionManager.getSessionFile?.(),
        entryId: sessionManager.getLeafId(),
      } : null,
      finalResponse: adapter.text(),
      session,
    };
  } finally {
    chatGrants.adopt(grantKey, session.sessionFile || sessionManager.getSessionFile?.());
    signal?.removeEventListener("abort", abort);
    unsubscribe?.();
    session.dispose?.();
  }
}

export async function listPiProviderGroups(modelRuntime, { connectedIds = [] } = {}) {
  const providers = modelRuntime.getProviders();
  const connected = new Set((connectedIds || []).map(migrateProviderId));
  const available = await modelRuntime.getAvailable().catch(() => modelRuntime.getAvailableSnapshot?.() || []);
  const byProvider = new Map();
  for (const model of available) {
    const list = byProvider.get(model.provider) || [];
    list.push(model);
    byProvider.set(model.provider, list);
  }
  return providers
    .filter((provider) => connected.has(provider.id) || byProvider.has(provider.id))
    .map((provider) => ({
      id: provider.id,
      label: providerLabel(provider.id, provider.name),
      models: rankModelsNewestFirst(byProvider.get(provider.id) || modelRuntime.getModels(provider.id) || []).map(piModelOption),
    }));
}
