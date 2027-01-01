import { browserUseStatusShape, requestsUserChrome } from "../electron/computers/browser-policy.mjs";
import { ensurePlaywrightChromium, resolvePlaywrightCli } from "../electron/computers/browser-setup.mjs";
import { createWebBrowser, createWebBrowserScriptRunner } from "../electron/computers/web-browser.mjs";
import { createBrowserToolRuntime } from "../electron/computers/browser-tools.mjs";
import { imageLibraryDirs } from "../electron/workspace/workspace-images.mjs";
import { loadFireworksUsage } from "../electron/ai/fireworks-usage.mjs";
import { consumeCodexResetCredit, loadCodexUsage } from "../electron/ai/codex-usage.mjs";
import { resolveCodexExecutable } from "../electron/ai/codex-executable.mjs";
import { loadOpenRouterUsage } from "../electron/ai/openrouter-usage.mjs";
import { loadAntigravityUsage } from "../electron/ai/antigravity-usage.mjs";
import { createGrokProvider } from "../electron/ai/grok-provider.mjs";
import { loadClaudeCodeUsage } from "../electron/ai/claude-code-usage.mjs";
import { FEATURED_PROVIDER_IDS, migrateProviderId, providerDefinition, providerReadyToRun } from "../electron/ai/provider-registry.mjs";
import { createPiHost, envApiKey, piProviderStatusShape, serializePiCredential } from "../electron/ai/pi-host.mjs";
import { imageOutputDir, runPiAgent } from "../electron/ai/pi-session.mjs";
import { createConnectedImageGenerationRuntime } from "../electron/ai/image-generation.mjs";
import { claudeCodeProviderGroups, claudeCodeSessionId, isClaudeCodeProvider, providerNotReadyMessage, refreshProviderStatus, sideJobProviderId, withClaudeCodeStatus } from "../electron/ai/claude-code-provider.mjs";
import { createClaudeCodeStatusCache, createClaudeCodeUpdater } from "../electron/ai/claude-code-executable.mjs";
import { claudeCodeSessionTitle, completeWithClaudeCode, runClaudeCodeAgent } from "../electron/ai/claude-code-session.mjs";
import { DEFAULT_SEARCH_PROVIDER, mergeSearchProviderDefinitions, omitSubstituteSearchDefinitions, searchProviderDefinitions } from "../electron/ai/search-provider.mjs";
import { connectedTitleProviderId, generateChatTitle } from "../electron/ai/chat-title.mjs";
import { createPermissionReviewer, permissionReviewRuntimes } from "../electron/ai/permission-review.mjs";
import { createMcpToolCatalogStore } from "../electron/plugins/mcp-tool-catalog.mjs";
import { generateCommitMessage } from "../electron/ai/commit-message.mjs";
import { agentPluginAdditionalDirectories, agentPluginSkillContext, verifyAgentPluginSkills, verifyResolvedAgentPluginSkills } from "../electron/plugins/agent-plugins.mjs";
import { bundledSkillsRoot, discoverFederatedPlugins, isInternalOutpostSkill } from "../electron/plugins/federated-sources.mjs";
import { createPluginAuthor } from "../electron/plugins/skill-authoring.mjs";
import { fetchProviderCatalog, maskedCatalogApiKey, normalizeCatalogProvider, verifyCatalogApiKey } from "../electron/plugins/catalog-providers.mjs";
import { composioAccountIds, composioConnectorPayload, composioMcpId, disabledComposioToolSlugs, finishComposioEnable, listComposioToolkitAccounts, listComposioToolkitTools, markCatalogItemsEnabled, startComposioEnable, updateComposioToolkitTools, withToolEnablement } from "../electron/plugins/composio-enable.mjs";
import { customMcpDefinition, publicCustomMcpPlugin, storedCustomMcp } from "../electron/plugins/custom-mcp.mjs";
import { authorizeMcpHttp, mcpAuthRequiredError, mcpAuthRequestFromDefinition, parseStoredOauthState } from "../electron/plugins/mcp-oauth.mjs";
import { catalogMcpEntries, filterMcpCatalogForAccess, resolveRunMcpCapabilities } from "../electron/plugins/mcp-access.mjs";
import { catalogSkillEntries, filterSkillCatalogForAccess } from "../electron/plugins/skill-access.mjs";
import { createMcpToolRuntime, mcpVerificationState, resolveSelectedMcpDefinitions, verifyMcpDefinitions } from "../electron/plugins/mcp-runtime.mjs";
import { combineToolRuntimes, workspaceSessionFromRequest } from "../electron/workspace/workspace-runtime.mjs";
import { createSecretVault } from "../electron/secrets/secret-vault.mjs";
import { prepareRunSecrets } from "../electron/secrets/secret-tools.mjs";
import { createToolPermissionGate } from "../src/toolMode.js";
import { migrateLocalUserSettings } from "../electron/settings-migrate.mjs";
import { canvasDeclarationsFor, createCanvasManager } from "../electron/canvases/canvas-manager.mjs";
import { repairInlineCanvases } from "../electron/canvases/inline-canvas-repair.mjs";
import { createLocalSqliteWorkspaceProvider } from "../electron/workspace-providers/local-sqlite.mjs";
import { createWorkspaceProviderRegistry } from "../electron/workspace-providers/registry.mjs";
import { createWorkspaceSkillAuthor, loadWorkspaceSkillPlugins } from "../electron/workspace-providers/workspace-skills.mjs";
import { threadTopic } from "../electron/learning/memory-passes.mjs";
import { reviewCompletedRun } from "../electron/learning/learning-reviewer.mjs";
import { createSkillEditor } from "../electron/learning/skill-edits.mjs";
import { createSkillUsageTracker } from "../electron/learning/skill-usage.mjs";
import { isFolderRun } from "../electron/code/code-mode.mjs";
import { createPreviewServers } from "../electron/code/preview-servers.mjs";
import { workspaceBindingInstruction } from "../electron/workspace-providers/contract.mjs";
import { resolveRuntimeWorkingDirectory } from "../electron/runtime-working-directory.mjs";
import { loadableSkillLibrary } from "../electron/workspace/skill-library.mjs";
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const MAX_BODY_BYTES = 1024 * 1024;
const KEYCHAIN_SERVICE = "com.orbit.orgo-api-key";
const COMPUTER_ID_KEYCHAIN_SERVICE = "com.orbit.orgo-computer-id";
const CONNECTION_ENABLED_KEYCHAIN_SERVICE = "com.orbit.orgo-connection-enabled";
const AI_CONFIG_KEYCHAIN_SERVICE = "com.orbit.ai-provider-config";
const APP_SUPPORT = join(homedir(), "Library", "Application Support");
const SUPPORT_DIR = process.env.ORBIT_SUPPORT_DIR ? resolve(process.env.ORBIT_SUPPORT_DIR) : join(APP_SUPPORT, "Orbit");
const DESKTOP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const canvasManager = createCanvasManager({ rootDir: join(SUPPORT_DIR, "canvases") });
// The same local SQLite workspace as Outpost Desktop; ORBIT_WORKSPACE_DB points dev runs at another file.
const workspaceProviderRegistry = createWorkspaceProviderRegistry({
  providers: [createLocalSqliteWorkspaceProvider({ dbPath: process.env.ORBIT_WORKSPACE_DB || join(SUPPORT_DIR, "workspace.sqlite") })],
});
const AI_CONFIG_PATH = join(SUPPORT_DIR, "ai-provider-config.json");
const CONNECTOR_CONFIG_PATH = join(SUPPORT_DIR, "connectors.json");
const CATALOG_CONFIG_PATH = join(SUPPORT_DIR, "catalog-provider.json");
const CATALOG_API_KEY_SERVICES = {
  composio: "com.orbit.composio-api-key",
};
const AI_API_KEY_KEYCHAIN_SERVICES = {
  fireworks: "com.orbit.fireworks-api-key",
  openrouter: "com.orbit.openrouter-api-key",
  anthropic: "com.orbit.anthropic-api-key",
  openai: "com.orbit.openai-api-key",
  google: "com.orbit.google-api-key",
  meta: "com.orbit.meta-ai-api-key",
};
const KEYCHAIN_ACCOUNT = process.env.USER || "local-user";
const execFileAsync = promisify(execFile);
const KEYCHAIN_EXPECT_SCRIPT = String.raw`
log_user 0
set timeout 15
spawn /usr/bin/security add-generic-password -a $env(ORBIT_KEYCHAIN_ACCOUNT) -s $env(ORBIT_KEYCHAIN_SERVICE) -U -w
expect {
  -re {(?i)password data for new item:} {
    send -- "$env(ORBIT_KEYCHAIN_SECRET)\r"
    exp_continue
  }
  -re {(?i)retype password for new item:} {
    send -- "$env(ORBIT_KEYCHAIN_SECRET)\r"
    exp_continue
  }
  eof {
    catch wait result
    exit [lindex $result 3]
  }
  timeout { exit 124 }
}
`;

async function readSavedValue(service, environmentValue = "") {
  if (process.platform !== "darwin") return environmentValue;
  try {
    const { stdout } = await execFileAsync("/usr/bin/security", ["find-generic-password", "-a", KEYCHAIN_ACCOUNT, "-s", service, "-w"]);
    return stdout.trim();
  } catch {
    return environmentValue;
  }
}

async function saveValue(service, value, label) {
  if (process.platform !== "darwin") return;
  try {
    await execFileAsync("/usr/bin/expect", ["-c", KEYCHAIN_EXPECT_SCRIPT], {
      env: {
        ...process.env,
        ORBIT_KEYCHAIN_ACCOUNT: KEYCHAIN_ACCOUNT,
        ORBIT_KEYCHAIN_SERVICE: service,
        ORBIT_KEYCHAIN_SECRET: value,
      },
      timeout: 20_000,
      maxBuffer: 64 * 1024,
    });
  } catch (error) {
    if (error.code === 124 || error.killed) throw new Error(`macOS Keychain is locked or did not allow Outpost to save the ${label}.`);
    throw new Error(`Outpost could not save the ${label} in macOS Keychain.`);
  }
}

async function readAiConfig() {
  try {
    return await readFile(AI_CONFIG_PATH, "utf8");
  } catch {
    return readSavedValue(AI_CONFIG_KEYCHAIN_SERVICE, "");
  }
}

async function saveAiConfig(value) {
  await mkdir(dirname(AI_CONFIG_PATH), { recursive: true });
  await writeFile(AI_CONFIG_PATH, value, { encoding: "utf8", mode: 0o600 });
}

async function deleteValue(service) {
  if (process.platform !== "darwin") return;
  try {
    await execFileAsync("/usr/bin/security", ["delete-generic-password", "-a", KEYCHAIN_ACCOUNT, "-s", service]);
  } catch {
    // Already missing.
  }
}

async function readConnectorConfig() {
  try {
    const parsed = JSON.parse(await readFile(CONNECTOR_CONFIG_PATH, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function saveConnectorConfig(records) {
  await mkdir(dirname(CONNECTOR_CONFIG_PATH), { recursive: true });
  await writeFile(CONNECTOR_CONFIG_PATH, JSON.stringify(records, null, 2), { encoding: "utf8", mode: 0o600 });
}

async function readCatalogConfig() {
  try {
    const parsed = JSON.parse(await readFile(CATALOG_CONFIG_PATH, "utf8"));
    return { provider: normalizeCatalogProvider(parsed.provider) };
  } catch {
    return { provider: "none" };
  }
}

async function saveCatalogConfig(config) {
  await mkdir(dirname(CATALOG_CONFIG_PATH), { recursive: true });
  await writeFile(CATALOG_CONFIG_PATH, JSON.stringify({ provider: normalizeCatalogProvider(config.provider) }, null, 2), { encoding: "utf8", mode: 0o600 });
}

function mcpKeychainService(id) {
  return `com.orbit.mcp.${String(id || "").replace(/[^a-zA-Z0-9._-]+/g, "-")}`;
}

function mcpOauthKeychainService(id) {
  return `com.orbit.mcp.oauth.${String(id || "").replace(/[^a-zA-Z0-9._-]+/g, "-")}`;
}

async function openAuthorizationUrl(authorizationUrl) {
  if (process.platform === "darwin") {
    await execFileAsync("open", [String(authorizationUrl)]);
    return;
  }
  throw new Error("Outpost could not open the sign-in page.");
}

function publicPlugins(result, customRecords = []) {
  const mcpPlugins = (result.mcps || []).map((mcp) => ({
    ...mcp,
    runtimeStatus: mcpVerificationState(mcp.id).status,
    verification: mcpVerificationState(mcp.id),
    displayName: mcp.name,
    description: `MCP server from ${mcp.source?.label || "an external client"}`,
    enabled: true,
    managed: false,
    federated: true,
    kind: "mcp",
    skills: [],
    mcp: { present: true, valid: true, supported: true, serverCount: 1 },
    issues: [],
  }));
  const customPlugins = customRecords.map((record) => ({
    ...publicCustomMcpPlugin(record),
    runtimeStatus: mcpVerificationState(record.id).status,
    verification: mcpVerificationState(record.id),
  }));
  return {
    plugins: [...result.plugins.filter((plugin) => !isInternalOutpostSkill(plugin)).map(({ skillInstructions: _instructions, ...plugin }) => ({ ...plugin, runtimeStatus: plugin.enabled ? "ready" : "disabled" })), ...mcpPlugins, ...customPlugins],
    mcps: [
      ...(result.mcps || []).map((mcp) => ({ ...mcp, supported: true, runtimeStatus: mcpVerificationState(mcp.id).status, verification: mcpVerificationState(mcp.id) })),
      ...customPlugins.map((plugin) => ({ id: plugin.id, name: plugin.name, source: plugin.source, supported: true, runtimeStatus: plugin.runtimeStatus, verification: plugin.verification })),
    ],
    errors: result.errors,
    sources: result.sources || [],
    standard: "Agent Plugins 1.0.0",
    supports: { skills: true, mcp: true },
  };
}

function environmentAiApiKey(providerId) {
  return envApiKey(migrateProviderId(providerId));
}

function savedAiConfig(value) {
  try {
    const parsed = JSON.parse(value || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function catalogNeedsRefresh(providerId, models, fetchedAt, { force = false } = {}) {
  return providerCatalogNeedsRefresh(providerId, models, defaultModels(providerId).map((model) => model.value), fetchedAt, Date.now(), { force });
}

/**
 * Browser Use stays on across dev server restarts. The agent drives a headless
 * Chromium that the Code pane shows as a live screencast.
 */
const BROWSER_USE_CONFIG_PATH = join(SUPPORT_DIR, "web-browser-use.json");
let browserEnabled = false;
const browserEnabledLoaded = readFile(BROWSER_USE_CONFIG_PATH, "utf8")
  .then((value) => { browserEnabled = JSON.parse(value).enabled === true; })
  .catch(() => {});
async function saveBrowserEnabled(enabled) {
  browserEnabled = enabled;
  await mkdir(SUPPORT_DIR, { recursive: true });
  await writeFile(BROWSER_USE_CONFIG_PATH, JSON.stringify({ enabled }, null, 2), { encoding: "utf8", mode: 0o600 });
}
const previewServers = createPreviewServers();
const webBrowser = createWebBrowser({ enabled: () => browserEnabled, profileDir: join(SUPPORT_DIR, "orbit-web-browser") });
const webBrowserScripts = createWebBrowserScriptRunner(webBrowser.service);

function browserStatus(activeComputerRun = null) {
  return browserUseStatusShape({
    enabled: browserEnabled,
    ready: Boolean(resolvePlaywrightCli()),
    busy: Boolean(activeComputerRun),
    activeBotName: activeComputerRun?.botName || null,
  });
}

function statusFor(_apiKey, _computerId, _enabled = true, _computerStatus = null, activeComputerRun = null) {
  return browserStatus(activeComputerRun);
}

async function readJson(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) throw new Error("Request is too large.");
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString("utf8");
  return body ? JSON.parse(body) : {};
}

function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(JSON.stringify(payload));
}

function errorMessage(error) {
  if (error?.name === "AbortError") return "Run stopped";
  return String(error?.message || error || "Something went wrong.");
}

export function developmentApiError(error, pathname = "") {
  if (String(pathname).startsWith("/api/computer/")) {
    return { status: 500, message: errorMessage(error) };
  }

  const errorStatus = Number(error?.statusCode || error?.response?.status || error?.status || 0);
  const status = errorStatus >= 400 && errorStatus <= 599 ? errorStatus : 500;
  const message = String(error?.message || error || "Request failed.");

  return { status, message };
}

function recentConversation(messages = []) {
  return messages
    .slice(-8)
    .map((message) => `${message.author === "user" ? "User" : "Teammate"}: ${message.text}`)
    .join("\n")
    .slice(-6000);
}

function emitSkillAudits(onEvent, skillAudits = []) {
  for (const audit of skillAudits) {
    const loaded = audit.status === "loaded";
    if (loaded && audit.selection === "always") continue;
    onEvent({
      type: "activity",
      activity: {
        id: `skill-audit-${audit.id}`,
        kind: "skill",
        label: `${loaded ? "Loaded" : "Couldn’t load"} ${audit.name}`,
        detail: [audit.source, audit.version ? `v${audit.version}` : ""].filter(Boolean).join(" · "),
        status: loaded ? "completed" : "failed",
        audit,
      },
    });
  }
  const failed = skillAudits.find((audit) => audit.required && audit.status !== "loaded");
  if (!failed) return;
  const error = new Error(`Required skill “${failed.name}” could not be loaded, so the run stopped before producing a response. ${failed.error || "Check its live SKILL.md source."}`);
  error.code = "SKILL_LOAD_FAILED";
  throw error;
}

function pluginRunRequest(body, pluginContext) {
  return {
    ...body,
    workspaceInstructions: pluginContext.workspaceInstructions,
    pluginInstructions: pluginContext.pluginInstructions,
    skillAudits: pluginContext.skillAudits,
  };
}

const toolPermissions = createToolPermissionGate();
const mcpToolCatalog = createMcpToolCatalogStore({ userDataPath: SUPPORT_DIR });

const SECRET_INDEX_PATH = join(SUPPORT_DIR, "secrets.json");

function secretKeychainService(name) {
  return `Orbit Secret: ${name}`;
}

/** Dev twin of the packaged vault: the index in a private file, each value in macOS Keychain. */
const secretVault = createSecretVault({
  async readIndex() {
    try {
      return JSON.parse(await readFile(SECRET_INDEX_PATH, "utf8"));
    } catch {
      return [];
    }
  },
  async writeIndex(entries) {
    await mkdir(SUPPORT_DIR, { recursive: true });
    await writeFile(SECRET_INDEX_PATH, JSON.stringify(entries, null, 2), { encoding: "utf8", mode: 0o600 });
  },
  readValue: (name) => readSavedValue(secretKeychainService(name), ""),
  writeValue: (name, value) => saveValue(secretKeychainService(name), value, `${name} secret`),
  async deleteValue(name) {
    if (process.platform !== "darwin") return;
    await execFileAsync("/usr/bin/security", ["delete-generic-password", "-a", KEYCHAIN_ACCOUNT, "-s", secretKeychainService(name)]).catch(() => {});
  },
});

/** Secret routes take JSON from this dev server's own pages only, so another site cannot save or delete keys. */
function sameOriginJsonRequest(request) {
  const origin = String(request.headers.origin || "");
  if (origin) {
    try {
      if (new URL(origin).host !== request.headers.host) return false;
    } catch {
      return false;
    }
  }
  if (request.method === "GET") return true;
  return /^application\/json\b/i.test(String(request.headers["content-type"] || ""));
}

async function runAgent({
  body,
  aiConfig,
  pluginContext,
  signal,
  onEvent,
  modelCatalog,
  piHost,
  aiStatus = {},
  grok,
  workspaceSkillAuthor,
  skillEditor,
  onSession = () => {},
}) {
  const request = pluginRunRequest(body, pluginContext);
  const skillUsage = createSkillUsageTracker({ skillLibrary: pluginContext.skillLibrary, skillAudits: pluginContext.skillAudits });
  const emitEvent = onEvent;
  const secrets = await prepareRunSecrets({ vault: secretVault, onEvent: (event) => onEvent(event), request: body });
  let waiting = false;
  let browserReply = "";
  onEvent = secrets.redactEvents((event) => {
    if (event.type === "prompt.choice" || event.type === "prompt.secret") waiting = true;
    skillUsage.observe(event);
    emitEvent(event);
  });
  const folder = String(body.workingDirectory || "").trim();
  const workingDirectory = isFolderRun(body) && folder
    ? folder
    : resolveRuntimeWorkingDirectory({
      userDataPath: SUPPORT_DIR,
      requestedPath: folder,
      ownerId: body.botId,
    });
  onEvent({ type: "run.started" });
  emitSkillAudits(onEvent, pluginContext.skillAudits);
  const workspace = workspaceSessionFromRequest({
    ...body,
    skillLibrary: pluginContext.skillLibrary || body.skillLibrary || [],
    skillCatalog: pluginContext.skillCatalog || body.skillCatalog || [],
    mcpCatalog: pluginContext.mcpCatalog || body.mcpCatalog || [],
  }, onEvent, modelCatalog, canvasManager, workspaceSkillAuthor || pluginContext.pluginAuthor, null, (triggerRequest) => workspaceProviderRegistry.routineTriggers(triggerRequest), skillEditor);
  let mcpRuntime = null;
  try {
    if (pluginContext.mcpDefinitions?.length) {
      mcpRuntime = await createMcpToolRuntime(pluginContext.mcpDefinitions, {
        onAuthRequired: (payload) => onEvent({ type: "connector.install_requested", ...payload }),
      });
      mcpToolCatalog.record(mcpRuntime.tools);
    }
    const claudeCode = isClaudeCodeProvider(aiConfig.providerId);
    const runRuntime = aiConfig.providerId === "grok-build" ? grok.run : claudeCode ? runClaudeCodeAgent : runPiAgent;
    if (claudeCode) claudeCodeRuns.add(body.runId);
    await browserEnabledLoaded;
    const browserRuntime = browserEnabled
      ? createBrowserToolRuntime(webBrowser.service, {
        scope: body.browserScope || body.botId,
        sandbox: body.browserSandbox || body.browserScope || body.botId,
        scriptRunner: webBrowserScripts,
        userChrome: requestsUserChrome(body.prompt),
        turn: body.runId,
        mediaDirectory: () => imageLibraryDirs(SUPPORT_DIR).media,
      })
      : null;
    const result = await runRuntime({
      request: {
        ...request,
        browserBackend: "outpost",
        providerId: migrateProviderId(aiConfig.providerId),
        model: aiConfig.model,
        modelCatalog,
        images: body.images || [],
        permissionMode: body.permissionMode,
        toolRules: body.toolRules,
        toolGrants: body.toolGrants,
        shellSandbox: body.shellSandbox === true,
        skillLibrary: pluginContext.skillLibrary,
        mcpDefinitions: pluginContext.mcpDefinitions,
        mcpCatalog: pluginContext.mcpCatalog || body.mcpCatalog || [],
        secretInstructions: secrets.instructions,
      },
      workingDirectory,
      userDataPath: SUPPORT_DIR,
      ...(claudeCode || aiConfig.providerId === "grok-build"
        ? {
          executablePath: claudeCodeStatus.current().executable,
          imageRuntime: createConnectedImageGenerationRuntime({
            modelRuntime: piHost.modelRuntime,
            outputDir: imageOutputDir({ userDataPath: SUPPORT_DIR }),
            projectDir: workingDirectory,
          }),
        }
        : { modelRuntime: piHost.modelRuntime, credentials: piHost.credentials }),
      workspaceRuntime: combineToolRuntimes(workspace, secrets.runtime, previewServers.runtime(body, workingDirectory, SUPPORT_DIR, secrets.redactor,
        url => webBrowser.service.verifyPreview(body.runId, body.browserSandbox, url))),
      secretEnv: secrets.env,
      secretRedactor: secrets.redactor,
      mcpRuntime,
      browserRuntime,
      bundledSkillsRoot: bundledSkillsRoot(DESKTOP_ROOT),
      permissionMode: body.permissionMode,
      onPermissionRequest: (payload) => onEvent(payload),
      waitForPermission: ({ permissionId } = {}, permissionSignal = signal) => toolPermissions.wait(body.runId, { signal: permissionSignal, id: permissionId }),
      reviewPermission: createPermissionReviewer({
        request,
        cwd: workingDirectory,
        signal,
        runtimes: permissionReviewRuntimes({ providerId: aiConfig.providerId, model: aiConfig.model, status: aiStatus }),
        complete: (options) => piHost.complete(options),
      }),
      onEvent,
      onSession,
      signal,
    });
    browserReply = secrets.redactor.text(result.finalResponse);
    return {
      threadId: result.threadId,
      finalResponse: browserReply,
      sessionCheckpoint: result.sessionCheckpoint,
      learning: { usedSkills: skillUsage.usedSkills(), handled: skillUsage.learningHandled() },
    };
  } finally {
    claudeCodeRuns.delete(body.runId);
    await mcpRuntime?.close();
    await webBrowser.service.endTurn(body.runId, { waiting, reply: browserReply });
  }
}

/** The user's own `claude`, checked through its own `claude auth status`. */
const claudeCodeStatus = createClaudeCodeStatusCache();
const claudeCodeRuns = new Set();
/** Keeps that `claude` current with its own `claude update`, never mid-run. */
const claudeCodeUpdater = createClaudeCodeUpdater({ status: claudeCodeStatus, isBusy: () => claudeCodeRuns.size > 0 });

export function orgoDevPlugin() {
  const pluginAuthor = createPluginAuthor();
  const workspaceSkillAuthor = createWorkspaceSkillAuthor({ registry: workspaceProviderRegistry, pluginAuthor });
  const skillEditor = createSkillEditor({ registry: workspaceProviderRegistry, skillAuthor: workspaceSkillAuthor });
  let apiKey;
  let computerId;
  let computerEnabled;
  const migrated = migrateLocalUserSettings({
    appSupport: APP_SUPPORT,
    destDir: SUPPORT_DIR,
    destStorePath: join(SUPPORT_DIR, "orbit-state.json"),
    readSecret: (service) => readSavedValue(service, ""),
    writeSecret: (service, value) => saveValue(service, value, "saved setting"),
  });
  const initialApiKey = migrated.then(() => readSavedValue(KEYCHAIN_SERVICE, process.env.ORGO_API_KEY || ""));
  const initialComputerId = migrated.then(() => readSavedValue(COMPUTER_ID_KEYCHAIN_SERVICE, process.env.ORGO_COMPUTER_ID || ""));
  const initialComputerEnabled = migrated.then(() => readSavedValue(CONNECTION_ENABLED_KEYCHAIN_SERVICE, ""));
  const initialAiConfig = migrated.then(() => readAiConfig());
  const initialConnectorConfig = migrated.then(() => readConnectorConfig());
  const initialCatalogConfig = migrated.then(() => readCatalogConfig());
  const initialCatalogApiKeys = Object.fromEntries(Object.entries(CATALOG_API_KEY_SERVICES).map(([providerId, service]) => [providerId, migrated.then(() => readSavedValue(service, ""))]));
  const initialAiApiKeys = Object.fromEntries(Object.entries(AI_API_KEY_KEYCHAIN_SERVICES).map(([providerId, service]) => [providerId, migrated.then(() => readSavedValue(service, environmentAiApiKey(providerId)))]));
  const activeRuns = new Map();
  let activeComputerRun = null;
  let aiConfig = { providerId: "openai-codex", model: null };
  let aiApiKeys;
  let piHostPromise = null;
  let piSnapshot = { connectedIds: [], groups: [], credentialById: {}, providerId: "openai-codex", model: null };
  let connectorConfig;
  let catalogConfig;
  let catalogApiKeys;

  async function currentApiKey() {
    if (apiKey === undefined) apiKey = await initialApiKey;
    return apiKey;
  }

  async function currentPlugins() {
    return discoverFederatedPlugins({ bundledRoot: DESKTOP_ROOT });
  }

  async function currentConnectorConfig() {
    if (!connectorConfig) connectorConfig = await initialConnectorConfig;
    return connectorConfig;
  }

  async function currentConnectorRecords() {
    const records = [];
    for (const record of await currentConnectorConfig()) {
      try {
        const stored = storedCustomMcp(record);
        const apiKey = await readSavedValue(mcpKeychainService(stored.id), "");
        const oauth = parseStoredOauthState(await readSavedValue(mcpOauthKeychainService(stored.id), ""));
        records.push({
          ...stored,
          hasApiKey: Boolean(apiKey),
          apiKey,
          oauth,
          authorized: Boolean(oauth?.tokens?.access_token),
          needsOauth: Boolean(stored.needsOauth || oauth?.tokens?.access_token),
        });
      } catch {
        // Skip a saved connector that is no longer valid.
      }
    }
    return records;
  }

  async function currentCatalogConfig() {
    if (!catalogConfig) catalogConfig = await initialCatalogConfig;
    return catalogConfig;
  }

  async function currentCatalogApiKeys() {
    if (!catalogApiKeys) {
      catalogApiKeys = Object.fromEntries(
        await Promise.all(Object.entries(initialCatalogApiKeys).map(async ([providerId, savedValue]) => [providerId, await savedValue])),
      );
    }
    return catalogApiKeys;
  }

  async function catalogProviderStatus() {
    const { provider } = await currentCatalogConfig();
    const keys = await currentCatalogApiKeys();
    const apiKey = keys[provider] || "";
    return {
      provider,
      connected: provider !== "none" && Boolean(apiKey),
      apiKeyMask: maskedCatalogApiKey(provider, apiKey),
    };
  }

  async function saveComposioConnector(finished, apiKey, extra = {}) {
    const previous = (await currentConnectorRecords()).find((item) => item.id === composioMcpId(finished.slug) || item.toolkit === finished.slug);
    const stored = storedCustomMcp(composioConnectorPayload(finished, extra, previous));
    const current = (await currentConnectorConfig()).filter((item) => item.id !== stored.id);
    connectorConfig = [...current, stored];
    await saveConnectorConfig(connectorConfig);
    if (apiKey) await saveValue(mcpKeychainService(stored.id), apiKey, "connector API key");
    return stored;
  }

  async function composioRecord(slug) {
    return (await currentConnectorRecords()).find((item) => item.id === composioMcpId(slug) || item.toolkit === slug) || null;
  }

  async function listedComposioAccounts(slug) {
    const keys = await currentCatalogApiKeys();
    return listComposioToolkitAccounts(keys.composio || "", slug, composioAccountIds(await composioRecord(slug)));
  }

  async function withRunSearchDefinitions(body, definitions = []) {
    const runtime = runtimeForBody(body);
    const next = omitSubstituteSearchDefinitions(mergeSearchProviderDefinitions(definitions, searchProviderDefinitions({
      providerId: runtime.providerId,
    })), {
      providerId: runtime.providerId,
      capabilities: body.capabilities,
    });
    return next;
  }

  async function listedPlugins() {
    const listed = publicPlugins(await currentPlugins(), await currentConnectorRecords());
    listed.plugins.unshift(...await loadWorkspaceSkillPlugins(workspaceProviderRegistry));
    return listed;
  }

  async function enabledPluginContext(query = "", capabilities = [], skillAccess, mcpAccess, { defaultMcp = false } = {}) {
    const current = await currentPlugins();
    const workspaceSkillPlugins = await loadWorkspaceSkillPlugins(workspaceProviderRegistry, { includeInstructions: true });
    const skillPlugins = [...workspaceSkillPlugins, ...current.plugins];
    const customRecords = await currentConnectorRecords();
    const listed = await listedPlugins();
    const runCapabilities = resolveRunMcpCapabilities(capabilities, listed.plugins, mcpAccess);
    const skillContext = agentPluginSkillContext(skillPlugins, query, capabilities, skillAccess);
    return {
      pluginAuthor: workspaceSkillAuthor,
      pluginInstructions: skillContext.instructions,
      skillLibrary: loadableSkillLibrary(skillPlugins, skillAccess),
      skillAudits: await verifyResolvedAgentPluginSkills(skillContext.skills),
      additionalDirectories: agentPluginAdditionalDirectories(skillPlugins, capabilities, skillAccess),
      capabilities: runCapabilities,
      mcpDefinitions: await resolveSelectedMcpDefinitions({
        plugins: current.plugins,
        records: current.mcps,
        inlineDefinitions: [
          ...customRecords.map((record) => ({
            ...customMcpDefinition(record, record.apiKey, record.oauth),
            persistOauth: async (state) => {
              const persisted = parseStoredOauthState(state);
              if (persisted) await saveValue(mcpOauthKeychainService(record.id), JSON.stringify(persisted), "connector OAuth tokens");
            },
          })),
        ],
        capabilities: runCapabilities,
        mcpAccess,
        defaultMcp,
      }),
      mcpCatalog: filterMcpCatalogForAccess(catalogMcpEntries(listed.plugins), mcpAccess),
      skillCatalog: filterSkillCatalogForAccess(catalogSkillEntries(listed.plugins), skillAccess),
    };
  }

  async function currentComputerId() {
    if (computerId === undefined) computerId = await initialComputerId;
    return computerId;
  }

  async function currentComputerEnabled(savedApiKey, savedComputerId) {
    if (computerEnabled === undefined) {
      const saved = await initialComputerEnabled;
      computerEnabled = saved ? saved === "true" : Boolean(savedApiKey && savedComputerId);
    }
    return computerEnabled;
  }

  async function persistAiConfig() {
    await saveAiConfig(JSON.stringify({
      providerId: migrateProviderId(aiConfig.providerId),
      model: aiConfig.model,
    }));
  }

  function piSecretService(providerId) {
    const id = migrateProviderId(providerId);
    return AI_API_KEY_KEYCHAIN_SERVICES[id] || `com.orbit.${id}-api-key`;
  }

  async function currentAiApiKeys() {
    if (!aiApiKeys) {
      aiApiKeys = Object.fromEntries(await Promise.all(Object.entries(initialAiApiKeys).map(async ([providerId, savedValue]) => [migrateProviderId(providerId), await savedValue])));
    }
    return aiApiKeys;
  }

  async function readPiSecret(providerId) {
    const id = migrateProviderId(providerId);
    return envApiKey(id) || (await currentAiApiKeys())[id] || "";
  }

  async function writePiSecret(providerId, credential) {
    const id = migrateProviderId(providerId);
    const key = typeof credential === "string"
      ? credential
      : (credential?.type === "api_key" ? credential.key : serializePiCredential(credential));
    if (!key) return;
    await saveValue(piSecretService(id), key, `${id} credential`);
    aiApiKeys = { ...(await currentAiApiKeys()), [id]: key };
  }

  async function deletePiSecret(providerId) {
    const id = migrateProviderId(providerId);
    await deleteValue(piSecretService(id));
    aiApiKeys = { ...(await currentAiApiKeys()), [id]: "" };
  }

  async function currentAiConfig() {
    if (aiConfig?.loaded) return aiConfig;
    const saved = savedAiConfig(await initialAiConfig);
    const keys = await currentAiApiKeys();
    const providerId = migrateProviderId(saved.providerId || "openai-codex");
    aiConfig = { providerId, model: saved.model || null, apiKey: keys[providerId] || "", loaded: true };
    return aiConfig;
  }

  async function ensurePiHost() {
    await currentAiConfig();
    if (!piHostPromise) {
      piHostPromise = createPiHost({
        userDataPath: SUPPORT_DIR,
        getProviderId: () => migrateProviderId(aiConfig.providerId),
        setProviderId: (id) => { aiConfig = { ...aiConfig, providerId: migrateProviderId(id), loaded: true }; },
        getModel: () => aiConfig.model,
        setModel: (model) => { aiConfig = { ...aiConfig, model, loaded: true }; },
        readSecret: readPiSecret,
        writeSecret: async (providerId, credential) => {
          await writePiSecret(providerId, credential);
          await persistAiConfig();
        },
        deleteSecret: async (providerId) => {
          await deletePiSecret(providerId);
          await persistAiConfig();
        },
        listSecretIds: () => FEATURED_PROVIDER_IDS.filter((id) => Boolean(aiApiKeys?.[id])),
        openExternal: openAuthorizationUrl,
      });
    }
    return piHostPromise;
  }

  const grok = createGrokProvider({
    readKey: () => readSavedValue("com.orbit.grok-build-api-key", ""),
    saveKey: key => saveValue("com.orbit.grok-build-api-key", key, "Grok Build credential"),
    clearKey: () => deleteValue("com.orbit.grok-build-api-key"),
    openExternal: openAuthorizationUrl,
  });

  async function refreshPiSnapshot({ force = false } = {}) {
    await grok.refresh({ force });
    piSnapshot = await refreshProviderStatus({
      force,
      claudeCodeStatus,
      readPiSnapshot: async () => {
        const host = await ensurePiHost();
        if (!force) host.revalidateCatalogs();
        return force ? host.refresh({ force: true }) : host.snapshot();
      },
    });
    return piSnapshot;
  }

  function runtimeForBody(body = {}) {
    const status = aiStatusSync();
    const requestedProviderId = migrateProviderId(body.providerId || status.providerId);
    const group = (status.providerGroups || []).find((item) => item.id === requestedProviderId);
    const models = group?.models?.length ? group.models : (status.models || []);
    const requestedModel = body.model || status.model;
    if (requestedProviderId === "grok-build" && body.model && !group?.models.some(option => option.value === body.model)) {
      throw new Error("Choose a connected Grok Build model in Settings.");
    }
    const model = models.some((option) => option.value === requestedModel) ? requestedModel : (models[0]?.value || status.model);
    return { providerId: requestedProviderId, model, models };
  }

  function aiStatusSync() {
    const selection = {
      providerId: migrateProviderId(aiConfig?.providerId || piSnapshot.providerId),
      model: aiConfig?.model || piSnapshot.model,
    };
    return grok.status(withClaudeCodeStatus(piProviderStatusShape({
      ...piSnapshot,
      ...selection,
    }), { ...claudeCodeStatus.current(), update: claudeCodeUpdater.state() }, selection), selection);
  }

  async function aiStatus() {
    await currentAiConfig();
    const selection = {
      providerId: migrateProviderId(aiConfig.providerId || piSnapshot.providerId),
      model: aiConfig.model || piSnapshot.model,
    };
    return grok.status(withClaudeCodeStatus(piProviderStatusShape({
      ...piSnapshot,
      ...selection,
    }), { ...claudeCodeStatus.current(), update: claudeCodeUpdater.state() }, selection), selection);
  }

  return {
    name: "outpost-orgo-dev-session",
    apply: "serve",
    configureServer(server) {
      claudeCodeUpdater.start();
      server.httpServer?.once("close", () => {
        void webBrowserScripts.dispose();
        previewServers.dispose();
        void webBrowser.dispose();
      });
      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url || "/", "http://localhost");
        if (!url.pathname.startsWith("/api/computer/") && !url.pathname.startsWith("/api/ai/") && !url.pathname.startsWith("/api/plugins/") && !url.pathname.startsWith("/api/canvases/") && !url.pathname.startsWith("/api/workspace-provider/") && url.pathname !== "/api/secrets" && !url.pathname.startsWith("/api/secrets/")) return next();

        try {
          if (url.pathname === "/api/secrets" || url.pathname.startsWith("/api/secrets/")) {
            if (!sameOriginJsonRequest(request)) return sendJson(response, 403, { error: "Secrets can only be changed from Outpost." });
            if (request.method === "GET" && url.pathname === "/api/secrets") return sendJson(response, 200, await secretVault.list());
            if (request.method === "POST" && url.pathname === "/api/secrets") {
              const body = await readJson(request);
              return sendJson(response, 200, await secretVault.save({ name: body.name, value: body.value, env: body.env, hosts: body.hosts, description: body.description }));
            }
            const secretMatch = url.pathname.match(/^\/api\/secrets\/([^/]+)$/);
            if (request.method === "DELETE" && secretMatch) return sendJson(response, 200, { removed: await secretVault.remove(decodeURIComponent(secretMatch[1])) });
            return sendJson(response, 404, { error: "Not found." });
          }
          if (request.method === "GET" && url.pathname === "/api/workspace-provider/status") return sendJson(response, 200, await workspaceProviderRegistry.status());
          if (request.method === "POST" && url.pathname === "/api/workspace-provider/routine-triggers") {
            return sendJson(response, 200, await workspaceProviderRegistry.routineTriggers(await readJson(request)));
          }
          if (request.method === "GET" && url.pathname === "/api/workspace-provider/catalog") return sendJson(response, 200, await workspaceProviderRegistry.workspaceCatalog());
          if (request.method === "GET" && url.pathname === "/api/workspace-provider/projects") return sendJson(response, 200, await workspaceProviderRegistry.listProjects());
          if (request.method === "GET" && url.pathname === "/api/workspace-provider/today") return sendJson(response, 200, await workspaceProviderRegistry.listToday());
          if (request.method === "GET" && url.pathname === "/api/workspace-provider/mits") return sendJson(response, 200, await workspaceProviderRegistry.listMits());
          if (request.method === "POST" && url.pathname === "/api/workspace-provider/mits") {
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.createMit(body));
          }
          const mitCompletionMatch = url.pathname.match(/^\/api\/workspace-provider\/mits\/([^/]+)\/completion$/);
          if (request.method === "PATCH" && mitCompletionMatch) {
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.completeMit({
              ...body,
              recordId: decodeURIComponent(mitCompletionMatch[1]),
            }));
          }
          const mitMatch = url.pathname.match(/^\/api\/workspace-provider\/mits\/([^/]+)$/);
          if (request.method === "PUT" && mitMatch) {
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.setMit({
              ...body,
              recordId: decodeURIComponent(mitMatch[1]),
            }));
          }
          if (request.method === "DELETE" && mitMatch) {
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.removeMit({
              ...body,
              recordId: decodeURIComponent(mitMatch[1]),
            }));
          }
          if (request.method === "GET" && url.pathname === "/api/workspace-provider/memory") {
            return sendJson(response, 200, await workspaceProviderRegistry.getWorkspaceMemory({
              providerId: url.searchParams.get("providerId") || "",
              recordIds: url.searchParams.getAll("records[]"),
              entryId: url.searchParams.get("entry") || "",
            }));
          }
          if (request.method === "PUT" && url.pathname === "/api/workspace-provider/memory") {
            return sendJson(response, 200, await workspaceProviderRegistry.saveWorkspaceMemory(await readJson(request)));
          }
          if (request.method === "GET" && url.pathname === "/api/workspace-provider/skills") {
            return sendJson(response, 200, await workspaceProviderRegistry.listWorkspaceSkills({
              providerId: url.searchParams.get("providerId") || "",
            }));
          }
          if (request.method === "POST" && url.pathname === "/api/workspace-provider/skills") {
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.saveWorkspaceSkill({
              providerId: body.providerId,
              attributes: body.attributes,
            }));
          }
          const workspaceSkillMatch = url.pathname.match(/^\/api\/workspace-provider\/skills\/([^/]+)\/([^/]+)$/);
          if (request.method === "GET" && workspaceSkillMatch) {
            return sendJson(response, 200, await workspaceProviderRegistry.getWorkspaceSkill({
              providerId: decodeURIComponent(workspaceSkillMatch[1]),
              skillId: decodeURIComponent(workspaceSkillMatch[2]),
            }));
          }
          if (request.method === "DELETE" && workspaceSkillMatch) {
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.deleteWorkspaceSkill({
              providerId: decodeURIComponent(workspaceSkillMatch[1]),
              skillId: decodeURIComponent(workspaceSkillMatch[2]),
              revision: body.revision,
            }));
          }
          if (request.method === "GET" && url.pathname === "/api/workspace-provider/learning-proposals") {
            return sendJson(response, 200, await workspaceProviderRegistry.listLearningProposals({
              providerId: url.searchParams.get("providerId") || "",
              status: url.searchParams.get("status") || "pending",
            }));
          }
          if (request.method === "POST" && url.pathname === "/api/workspace-provider/learning-proposals") {
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.createLearningProposal({
              providerId: body.providerId,
              attributes: body.attributes,
            }));
          }
          const learningReviewMatch = url.pathname.match(/^\/api\/workspace-provider\/learning-proposals\/([^/]+)\/([^/]+)\/review$/);
          if (request.method === "POST" && learningReviewMatch) {
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.reviewLearningProposal({
              providerId: decodeURIComponent(learningReviewMatch[1]),
              proposalId: decodeURIComponent(learningReviewMatch[2]),
              decision: body.decision,
            }));
          }
          const placeCanvasMatch = url.pathname.match(/^\/api\/workspace-provider\/projects\/([^/]+)\/canvases$/);
          if (request.method === "POST" && placeCanvasMatch) {
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.placeCanvasInProject(
              decodeURIComponent(placeCanvasMatch[1]),
              body.canvasId,
            ));
          }
          if (request.method === "GET" && url.pathname.startsWith("/api/workspace-provider/canvases/")) {
            const canvasId = decodeURIComponent(url.pathname.slice("/api/workspace-provider/canvases/".length));
            return sendJson(response, 200, await workspaceProviderRegistry.getCanvasPlacement(canvasId));
          }
          if (request.method === "GET" && url.pathname.startsWith("/api/workspace-provider/projects/")) {
            const [providerId, ...projectParts] = url.pathname.slice("/api/workspace-provider/projects/".length).split("/");
            return sendJson(response, 200, await workspaceProviderRegistry.getProject({
              providerId: decodeURIComponent(providerId || ""),
              projectId: decodeURIComponent(projectParts.join("/")),
            }));
          }
          const databaseRecordRelationMatch = url.pathname.match(/^\/api\/workspace-provider\/databases\/([^/]+)\/([^/]+)\/records\/([^/]+)\/relations\/([^/]+)$/);
          if (request.method === "DELETE" && databaseRecordRelationMatch) {
            const [, providerId, database, recordId, relationId] = databaseRecordRelationMatch;
            return sendJson(response, 200, await workspaceProviderRegistry.unrelateDatabaseRecord({
              providerId: decodeURIComponent(providerId),
              database: decodeURIComponent(database),
              recordId: decodeURIComponent(recordId),
              relationId: decodeURIComponent(relationId),
            }));
          }
          const databaseRecordRelationsMatch = url.pathname.match(/^\/api\/workspace-provider\/databases\/([^/]+)\/([^/]+)\/records\/([^/]+)\/relations$/);
          if (request.method === "POST" && databaseRecordRelationsMatch) {
            const [, providerId, database, recordId] = databaseRecordRelationsMatch;
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.relateDatabaseRecord({
              providerId: decodeURIComponent(providerId),
              database: decodeURIComponent(database),
              recordId: decodeURIComponent(recordId),
              relationTypeId: body.relationTypeId,
              targetRecordId: body.targetRecordId,
            }));
          }
          const databaseRelationTypesMatch = url.pathname.match(/^\/api\/workspace-provider\/databases\/([^/]+)\/([^/]+)\/relation-types$/);
          if (request.method === "POST" && databaseRelationTypesMatch) {
            const [, providerId, database] = databaseRelationTypesMatch;
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.createRelationType({
              providerId: decodeURIComponent(providerId),
              database: decodeURIComponent(database),
              attributes: body,
            }));
          }
          const databaseRecordFormPublicationMatch = url.pathname.match(/^\/api\/workspace-provider\/databases\/([^/]+)\/([^/]+)\/records\/([^/]+)\/form-publication$/);
          if (databaseRecordFormPublicationMatch && (request.method === "PUT" || request.method === "DELETE")) {
            const [, providerId, database, recordId] = databaseRecordFormPublicationMatch;
            const action = request.method === "PUT" ? "publishDatabaseRecordForm" : "unpublishDatabaseRecordForm";
            return sendJson(response, 200, await workspaceProviderRegistry[action]({
              providerId: decodeURIComponent(providerId),
              database: decodeURIComponent(database),
              recordId: decodeURIComponent(recordId),
            }));
          }
          const databaseRecordFormDestinationsMatch = url.pathname.match(/^\/api\/workspace-provider\/databases\/([^/]+)\/([^/]+)\/records\/([^/]+)\/form-destinations$/);
          if (request.method === "PUT" && databaseRecordFormDestinationsMatch) {
            const [, providerId, database, recordId] = databaseRecordFormDestinationsMatch;
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.updateDatabaseRecordFormDestinations({
              providerId: decodeURIComponent(providerId),
              database: decodeURIComponent(database),
              recordId: decodeURIComponent(recordId),
              destinations: body.destinations || [],
            }));
          }
          const databaseRecordMatch = url.pathname.match(/^\/api\/workspace-provider\/databases\/([^/]+)\/([^/]+)\/records\/([^/]+)$/);
          if (databaseRecordMatch) {
            const [, providerId, database, recordId] = databaseRecordMatch;
            if (request.method === "GET") {
              return sendJson(response, 200, await workspaceProviderRegistry.getDatabaseRecord({
                providerId: decodeURIComponent(providerId),
                database: decodeURIComponent(database),
                recordId: decodeURIComponent(recordId),
                options: Object.fromEntries(url.searchParams),
              }));
            }
            if (request.method === "PUT") {
              const body = await readJson(request);
              return sendJson(response, 200, await workspaceProviderRegistry.updateDatabaseRecord({
                providerId: decodeURIComponent(providerId),
                database: decodeURIComponent(database),
                recordId: decodeURIComponent(recordId),
                title: body.title,
                data: body.data,
                revision: body.revision,
              }));
            }
            if (request.method === "DELETE") {
              const body = await readJson(request);
              return sendJson(response, 200, await workspaceProviderRegistry.deleteDatabaseRecord({
                providerId: decodeURIComponent(providerId),
                database: decodeURIComponent(database),
                recordId: decodeURIComponent(recordId),
                revision: body.revision,
              }));
            }
          }
          const databaseRecordsMatch = url.pathname.match(/^\/api\/workspace-provider\/databases\/([^/]+)\/([^/]+)\/records$/);
          if (databaseRecordsMatch) {
            const [, providerId, database] = databaseRecordsMatch;
            if (request.method === "GET") {
              return sendJson(response, 200, await workspaceProviderRegistry.listDatabaseRecords({
                providerId: decodeURIComponent(providerId),
                database: decodeURIComponent(database),
                search: url.searchParams.get("search") || "",
              }));
            }
            if (request.method === "POST") {
              const body = await readJson(request);
              return sendJson(response, 200, await workspaceProviderRegistry.createDatabaseRecord({
                providerId: decodeURIComponent(providerId),
                database: decodeURIComponent(database),
                title: body.title,
                data: body.data,
              }));
            }
          }
          const databasePropertyMatch = url.pathname.match(/^\/api\/workspace-provider\/databases\/([^/]+)\/([^/]+)\/properties\/([^/]+)$/);
          if (request.method === "PATCH" && databasePropertyMatch) {
            const [, providerId, database, propertyId] = databasePropertyMatch;
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.updateDatabaseProperty({
              providerId: decodeURIComponent(providerId),
              database: decodeURIComponent(database),
              propertyId: decodeURIComponent(propertyId),
              attributes: body,
            }));
          }
          const databasePropertiesMatch = url.pathname.match(/^\/api\/workspace-provider\/databases\/([^/]+)\/([^/]+)\/properties$/);
          if (request.method === "POST" && databasePropertiesMatch) {
            const [, providerId, database] = databasePropertiesMatch;
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.addDatabaseProperty({
              providerId: decodeURIComponent(providerId),
              database: decodeURIComponent(database),
              attributes: body,
            }));
          }
          const databaseLayoutMatch = url.pathname.match(/^\/api\/workspace-provider\/databases\/([^/]+)\/([^/]+)\/layout$/);
          if (request.method === "PUT" && databaseLayoutMatch) {
            const [, providerId, database] = databaseLayoutMatch;
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.updateDatabaseLayout({
              providerId: decodeURIComponent(providerId),
              database: decodeURIComponent(database),
              sections: body.sections,
            }));
          }
          const databaseMatch = url.pathname.match(/^\/api\/workspace-provider\/databases\/([^/]+)\/([^/]+)$/);
          if (databaseMatch) {
            const [, providerId, database] = databaseMatch;
            if (request.method === "GET") {
              return sendJson(response, 200, await workspaceProviderRegistry.getDatabase({
                providerId: decodeURIComponent(providerId),
                database: decodeURIComponent(database),
              }));
            }
            if (request.method === "PATCH") {
              const body = await readJson(request);
              return sendJson(response, 200, await workspaceProviderRegistry.updateDatabase({
                providerId: decodeURIComponent(providerId),
                database: decodeURIComponent(database),
                attributes: body,
              }));
            }
          }
          if (request.method === "POST" && url.pathname === "/api/workspace-provider/databases") {
            const body = await readJson(request);
            return sendJson(response, 200, await workspaceProviderRegistry.createDatabase({
              providerId: decodeURIComponent(body.providerId || ""),
              attributes: body,
            }));
          }
          if (request.method === "POST" && url.pathname === "/api/canvases/inline/compile") {
            const body = await readJson(request);
            return sendJson(response, 200, await canvasManager.compileInline(body.source));
          }
          const canvasMatch = url.pathname.match(/^\/api\/canvases\/([^/]+)(?:\/(state|revision|markup))?$/);
          if (canvasMatch) {
            const canvasId = decodeURIComponent(canvasMatch[1]);
            if (request.method === "GET" && !canvasMatch[2]) return sendJson(response, 200, await canvasManager.load(canvasId, { version: url.searchParams.get("version") }));
            if (request.method === "GET" && canvasMatch[2] === "markup") return sendJson(response, 200, await canvasManager.markup(canvasId, { version: url.searchParams.get("version") }));
            if (request.method === "POST" && canvasMatch[2] === "markup") {
              const body = await readJson(request);
              return sendJson(response, 200, await canvasManager.saveMarkup(canvasId, { version: body.version, width: body.width, shapes: body.shapes }));
            }
            if (request.method === "GET" && canvasMatch[2] === "revision") return sendJson(response, 200, await canvasManager.revision(canvasId));
            if (request.method === "POST" && canvasMatch[2] === "state") {
              const body = await readJson(request);
              return sendJson(response, 200, await canvasManager.setState(canvasId, body.key, body.value));
            }
            if (request.method === "DELETE" && !canvasMatch[2]) return sendJson(response, 200, await canvasManager.remove(canvasId));
          }
          await currentAiConfig();
          if (request.method === "GET" && url.pathname === "/api/plugins/status") {
            return sendJson(response, 200, await listedPlugins());
          }
          if (request.method === "POST" && url.pathname === "/api/workspace-provider/skills/delete") {
            const body = await readJson(request);
            const deleted = await workspaceSkillAuthor.deleteSkill(body);
            return sendJson(response, 200, { deleted: deleted.catalog, ...await listedPlugins() });
          }

          if (request.method === "POST" && url.pathname === "/api/plugins/verify") {
            const body = await readJson(request);
            const current = await currentPlugins();
            const id = String(body.id || "");
            const definitions = await resolveSelectedMcpDefinitions({
              plugins: current.plugins,
              records: current.mcps,
              capabilities: [{ type: current.mcps.some((item) => item.id === id) ? "mcp" : "plugin", id }],
            });
            if (definitions.length) return sendJson(response, 200, await verifyMcpDefinitions(definitions));
            try {
              return sendJson(response, 200, await verifyAgentPluginSkills(current.plugins, id));
            } catch (error) {
              return sendJson(response, 404, { error: error.message });
            }
          }

          if (request.method === "POST" && url.pathname === "/api/plugins/connectors") {
            const body = await readJson(request);
            const existing = (await currentConnectorConfig()).find((item) => item.id === body.id);
            const stored = storedCustomMcp({
              ...existing,
              id: body.id || existing?.id,
              name: body.displayName || body.name || existing?.name,
              displayName: body.displayName || body.name || existing?.displayName,
              url: body.command ? "" : (body.url || existing?.url),
              command: body.command || (body.url ? "" : existing?.command),
              args: body.command || body.transport === "stdio" ? (body.args || existing?.args) : [],
              cwd: body.command || body.transport === "stdio" ? (body.cwd || existing?.cwd) : "",
              transport: body.command ? "stdio" : (body.transport || existing?.transport),
              createdAt: existing?.createdAt,
              needsOauth: body.needsOauth === true || existing?.needsOauth,
            });
            const apiKey = String(body.apiKey || "").trim();
            const current = (await currentConnectorConfig()).filter((item) => item.id !== stored.id);
            connectorConfig = [...current, stored];
            await saveConnectorConfig(connectorConfig);
            if (apiKey) await saveValue(mcpKeychainService(stored.id), apiKey, "connector API key");
            return sendJson(response, 200, await listedPlugins());
          }

          if (request.method === "POST" && url.pathname === "/api/plugins/connectors/oauth") {
            const body = await readJson(request);
            const existing = (await currentConnectorConfig()).find((item) => item.id === body.id);
            const stored = storedCustomMcp({
              ...existing,
              id: body.id || existing?.id,
              name: body.displayName || body.name || existing?.name,
              displayName: body.displayName || body.name || existing?.displayName,
              url: body.url || existing?.url,
              transport: body.transport || existing?.transport,
              createdAt: existing?.createdAt,
              needsOauth: true,
            });
            const current = (await currentConnectorConfig()).filter((item) => item.id !== stored.id);
            connectorConfig = [...current, stored];
            await saveConnectorConfig(connectorConfig);
            const oauth = parseStoredOauthState(await readSavedValue(mcpOauthKeychainService(stored.id), ""));
            try {
              await authorizeMcpHttp({
                url: stored.url,
                state: oauth || {},
                persist: async (state) => {
                  const persisted = parseStoredOauthState(state);
                  if (persisted) await saveValue(mcpOauthKeychainService(stored.id), JSON.stringify(persisted), "connector OAuth tokens");
                },
                openAuthorizationUrl,
              });
            } catch (error) {
              return sendJson(response, 400, { error: error.message || "Sign-in failed." });
            }
            return sendJson(response, 200, await listedPlugins());
          }

          if (request.method === "GET" && url.pathname === "/api/plugins/catalog-provider") {
            return sendJson(response, 200, await catalogProviderStatus());
          }

          if (request.method === "POST" && url.pathname === "/api/plugins/catalog-provider") {
            const body = await readJson(request);
            catalogConfig = { provider: normalizeCatalogProvider(body.provider) };
            await saveCatalogConfig(catalogConfig);
            return sendJson(response, 200, await catalogProviderStatus());
          }

          if (request.method === "POST" && url.pathname === "/api/plugins/catalog-provider/configure") {
            const body = await readJson(request);
            const provider = normalizeCatalogProvider(body.provider || (await currentCatalogConfig()).provider);
            if (provider === "none") {
              catalogConfig = { provider: "none" };
              await saveCatalogConfig(catalogConfig);
              return sendJson(response, 200, await catalogProviderStatus());
            }
            const keys = await currentCatalogApiKeys();
            const entered = String(body.apiKey || "").trim();
            const apiKey = entered || keys[provider] || "";
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 20_000);
            try {
              await verifyCatalogApiKey(provider, apiKey, controller.signal);
              catalogConfig = { provider };
              await saveCatalogConfig(catalogConfig);
              if (entered) {
                await saveValue(CATALOG_API_KEY_SERVICES[provider], entered, `${provider} catalog API key`);
                catalogApiKeys[provider] = entered;
              }
              return sendJson(response, 200, await catalogProviderStatus());
            } catch (error) {
              const status = Number(error.status) || 400;
              return sendJson(response, status, { error: error.message || "Could not connect that catalog." });
            } finally {
              clearTimeout(timeout);
            }
          }

          if (request.method === "GET" && url.pathname === "/api/plugins/catalog-provider/items") {
            const provider = normalizeCatalogProvider(url.searchParams.get("provider") || (await currentCatalogConfig()).provider);
            if (provider === "none") return sendJson(response, 200, { ...(await catalogProviderStatus()), provider, items: [] });
            const keys = await currentCatalogApiKeys();
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 20_000);
            try {
              const items = markCatalogItemsEnabled(await fetchProviderCatalog(provider, keys[provider] || "", {
                query: url.searchParams.get("q") || "",
                signal: controller.signal,
              }), await currentConnectorRecords());
              return sendJson(response, 200, { ...(await catalogProviderStatus()), provider, items });
            } catch (error) {
              const status = Number(error.status) || 400;
              return sendJson(response, status, { error: error.message || "Could not load that catalog." });
            } finally {
              clearTimeout(timeout);
            }
          }

          if (request.method === "POST" && url.pathname === "/api/plugins/catalog-provider/enable") {
            const body = await readJson(request);
            const keys = await currentCatalogApiKeys();
            try {
              const record = await composioRecord(body.slug);
              const started = await startComposioEnable(keys.composio || "", {
                ...body,
                attachedCount: composioAccountIds(record).length,
              });
              if (started.status === "ready") {
                const finished = await finishComposioEnable(keys.composio || "", {
                  ...started,
                  disabledToolSlugs: record?.disabledToolSlugs,
                });
                await saveComposioConnector(finished, keys.composio || "");
                return sendJson(response, 200, { ...(await catalogProviderStatus()), enable: { status: "on", slug: finished.slug, connectedAccountIds: finished.connectedAccountIds } });
              }
              return sendJson(response, 200, { ...(await catalogProviderStatus()), enable: started });
            } catch (error) {
              return sendJson(response, 400, { error: error.message || "Could not enable that toolkit." });
            }
          }

          if (request.method === "POST" && url.pathname === "/api/plugins/catalog-provider/verify") {
            const body = await readJson(request);
            const keys = await currentCatalogApiKeys();
            try {
              const previous = await composioRecord(body.slug);
              const finished = await finishComposioEnable(keys.composio || "", {
                ...body,
                connectedAccountIds: composioAccountIds(previous, body.connectedAccountIds, body.connectedAccountId),
                disabledToolSlugs: body.disabledToolSlugs || previous?.disabledToolSlugs,
              });
              if (finished.status === "pending") return sendJson(response, 200, { ...(await catalogProviderStatus()), enable: finished });
              await saveComposioConnector(finished, keys.composio || "");
              return sendJson(response, 200, { ...(await catalogProviderStatus()), enable: { status: "on", slug: finished.slug, connectedAccountIds: finished.connectedAccountIds } });
            } catch (error) {
              return sendJson(response, 400, { error: error.message || "Could not verify that toolkit." });
            }
          }

          if (request.method === "POST" && url.pathname === "/api/plugins/catalog-provider/disable") {
            const body = await readJson(request);
            const id = body.id || composioMcpId(body.slug);
            connectorConfig = (await currentConnectorConfig()).filter((item) => item.id !== id);
            await saveConnectorConfig(connectorConfig);
            return sendJson(response, 200, await catalogProviderStatus());
          }

          if (request.method === "GET" && url.pathname === "/api/plugins/catalog-provider/tools") {
            const slug = url.searchParams.get("slug") || "";
            const keys = await currentCatalogApiKeys();
            try {
              const tools = await listComposioToolkitTools(keys.composio || "", slug);
              const record = (await currentConnectorRecords()).find((item) => item.id === composioMcpId(slug) || item.toolkit === slug);
              return sendJson(response, 200, { tools: withToolEnablement(tools, record?.disabledToolSlugs) });
            } catch (error) {
              return sendJson(response, 400, { error: error.message || "Could not load those tools." });
            }
          }

          if (request.method === "POST" && url.pathname === "/api/plugins/catalog-provider/tools") {
            const body = await readJson(request);
            const slug = String(body.slug || "").trim();
            const keys = await currentCatalogApiKeys();
            const record = await composioRecord(slug);
            if (!record) return sendJson(response, 400, { error: "Add this toolkit first." });
            try {
              const disabledToolSlugs = disabledComposioToolSlugs(body.disabledToolSlugs);
              const connectedAccountIds = composioAccountIds(record);
              const updated = await updateComposioToolkitTools(keys.composio || "", {
                slug,
                sessionId: record.sessionId,
                connectedAccountId: record.connectedAccountId,
                connectedAccountIds,
                disabledToolSlugs,
              });
              await saveComposioConnector({
                slug,
                name: record.displayName || slug,
                url: updated.url || record.url,
                sessionId: updated.sessionId || record.sessionId,
                connectedAccountId: connectedAccountIds[0] || record.connectedAccountId,
                connectedAccountIds,
              }, keys.composio || "", { disabledToolSlugs });
              const tools = await listComposioToolkitTools(keys.composio || "", slug);
              return sendJson(response, 200, { tools: withToolEnablement(tools, disabledToolSlugs) });
            } catch (error) {
              return sendJson(response, 400, { error: error.message || "Could not update those tools." });
            }
          }

          if (request.method === "GET" && url.pathname === "/api/plugins/catalog-provider/accounts") {
            const slug = url.searchParams.get("slug") || "";
            try {
              return sendJson(response, 200, { accounts: await listedComposioAccounts(slug) });
            } catch (error) {
              return sendJson(response, 400, { error: error.message || "Could not load those accounts." });
            }
          }

          if (request.method === "POST" && url.pathname === "/api/plugins/catalog-provider/accounts/remove") {
            const body = await readJson(request);
            const slug = String(body.slug || "").trim();
            const keys = await currentCatalogApiKeys();
            const record = await composioRecord(slug);
            if (!record) return sendJson(response, 400, { error: "Add this toolkit first." });
            try {
              const remaining = composioAccountIds(record).filter((id) => id !== String(body.connectedAccountId || "").trim());
              if (!remaining.length) {
                connectorConfig = (await currentConnectorConfig()).filter((item) => item.id !== record.id);
                await saveConnectorConfig(connectorConfig);
                return sendJson(response, 200, { ...(await catalogProviderStatus()), accounts: [] });
              }
              const updated = await updateComposioToolkitTools(keys.composio || "", {
                slug,
                connectedAccountIds: remaining,
                disabledToolSlugs: record.disabledToolSlugs,
              });
              await saveComposioConnector({
                slug,
                name: record.displayName || slug,
                url: updated.url || record.url,
                sessionId: updated.sessionId || record.sessionId,
                connectedAccountId: remaining[0],
                connectedAccountIds: remaining,
              }, keys.composio || "", { disabledToolSlugs: record.disabledToolSlugs });
              return sendJson(response, 200, { ...(await catalogProviderStatus()), accounts: await listedComposioAccounts(slug) });
            } catch (error) {
              return sendJson(response, 400, { error: error.message || "Could not remove that account." });
            }
          }

          if (request.method === "GET" && url.pathname === "/api/ai/status") {
            await refreshPiSnapshot();
            return sendJson(response, 200, await aiStatus());
          }

          if (request.method === "POST" && url.pathname === "/api/ai/claude-code/update") {
            await claudeCodeUpdater.check({ manual: true });
            return sendJson(response, 200, await aiStatus());
          }

          if (request.method === "POST" && url.pathname === "/api/ai/refresh-catalogs") {
            await refreshPiSnapshot({ force: true });
            return sendJson(response, 200, await aiStatus());
          }

          if (request.method === "POST" && url.pathname === "/api/ai/configure") {
            const body = await readJson(request);
            const host = await ensurePiHost();
            try {
              if (body.providerId === "grok-build") {
                const model = await grok.configure({ apiKey: body.apiKey, action: body.action === "cancel" ? "cancel" : undefined });
                if (model && body.makeDefault !== false) {
                  aiConfig = { providerId: "grok-build", model, loaded: true };
                  await persistAiConfig();
                }
                return sendJson(response, 200, await aiStatus());
              }
              piSnapshot = await host.configure({
                providerId: body.providerId,
                apiKey: body.apiKey,
                makeDefault: body.makeDefault !== false,
                openExternal: openAuthorizationUrl,
              });
              await persistAiConfig();
              return sendJson(response, 200, await aiStatus());
            } catch (error) {
              return sendJson(response, 400, { error: error.message });
            }
          }

          if (request.method === "POST" && url.pathname === "/api/ai/grok-usage") {
            try {
              return sendJson(response, 200, await grok.usage());
            } catch (error) {
              return sendJson(response, 400, { error: error.message });
            }
          }

          if (request.method === "POST" && url.pathname === "/api/ai/fireworks-usage") {
            const body = await readJson(request);
            const apiKey = (await currentAiApiKeys()).fireworks || envApiKey("fireworks");
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 20_000);
            try {
              return sendJson(response, 200, await loadFireworksUsage({ apiKey, startTime: body.startTime, endTime: body.endTime, signal: controller.signal }));
            } catch (error) {
              return sendJson(response, error?.name === "AbortError" ? 504 : 400, { error: error?.name === "AbortError" ? "Fireworks usage did not respond in time." : error.message });
            } finally {
              clearTimeout(timeout);
            }
          }

          if (request.method === "POST" && url.pathname === "/api/ai/codex-usage") {
            try {
              return sendJson(response, 200, await loadCodexUsage({ command: resolveCodexExecutable() }));
            } catch (error) {
              return sendJson(response, 400, { error: error.message || "Could not load Codex usage." });
            }
          }

          if (request.method === "POST" && url.pathname === "/api/ai/codex-reset-credit") {
            try {
              const body = await readJson(request);
              return sendJson(response, 200, await consumeCodexResetCredit({ idempotencyKey: body.idempotencyKey, command: resolveCodexExecutable() }));
            } catch (error) {
              return sendJson(response, 400, { error: error.message || "Could not use a Codex reset." });
            }
          }

          if (request.method === "POST" && url.pathname === "/api/ai/openrouter-usage") {
            const apiKey = (await currentAiApiKeys()).openrouter || envApiKey("openrouter");
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 20_000);
            try {
              return sendJson(response, 200, await loadOpenRouterUsage({ apiKey, signal: controller.signal }));
            } catch (error) {
              return sendJson(response, error?.name === "AbortError" ? 504 : 400, { error: error?.name === "AbortError" ? "OpenRouter usage did not respond in time." : error.message });
            } finally {
              clearTimeout(timeout);
            }
          }

          if (request.method === "POST" && url.pathname === "/api/ai/antigravity-usage") {
            try {
              return sendJson(response, 200, await loadAntigravityUsage(SUPPORT_DIR));
            } catch (error) {
              return sendJson(response, 400, { error: error.message });
            }
          }

          if (request.method === "POST" && url.pathname === "/api/ai/claude-code-usage") {
            try {
              const status = await claudeCodeStatus.refresh();
              return sendJson(response, 200, await loadClaudeCodeUsage({ executablePath: status.executable }));
            } catch (error) {
              return sendJson(response, 400, { error: error.message || "Could not load Claude Code usage." });
            }
          }

          if (request.method === "POST" && url.pathname === "/api/ai/select-model") {
            const body = await readJson(request);
            const host = await ensurePiHost();
            try {
              piSnapshot = await host.selectModel({ providerId: body.providerId, model: body.model, extraGroups: [...claudeCodeProviderGroups(claudeCodeStatus.current()), ...grok.groups()] });
              await persistAiConfig();
              return sendJson(response, 200, await aiStatus());
            } catch (error) {
              return sendJson(response, 400, { error: error.message });
            }
          }

          if (request.method === "POST" && url.pathname === "/api/ai/select-openrouter-routing") {
            return sendJson(response, 200, await aiStatus());
          }

          if (request.method === "POST" && url.pathname === "/api/ai/set-model-enabled") {
            return sendJson(response, 200, await aiStatus());
          }

          if (request.method === "POST" && url.pathname === "/api/ai/select-handoff-model") {
            return sendJson(response, 200, await aiStatus());
          }

          if (request.method === "POST" && url.pathname === "/api/ai/disconnect") {
            aiConfig = { providerId: "openai-codex", model: null, loaded: true };
            await persistAiConfig();
            return sendJson(response, 200, await aiStatus());
          }

          if (request.method === "POST" && url.pathname === "/api/ai/sign-out") {
            const body = await readJson(request);
            const host = await ensurePiHost();
            if (body.providerId === "grok-build") {
              await grok.configure({ action: "logout" });
              if (aiConfig.providerId === "grok-build") {
                const next = aiStatusSync().providerGroups.find(group => group.models?.length);
                aiConfig = { providerId: next?.id || "openai-codex", model: next?.models[0].value || null, loaded: true };
              }
            } else piSnapshot = await host.signOut(body.providerId);
            await persistAiConfig();
            return sendJson(response, 200, await aiStatus());
          }

          if (request.method === "POST" && url.pathname === "/api/ai/stop") {
            const body = await readJson(request);
            const active = activeRuns.get(body.runId);
            if (active && body.keepTabId) webBrowser.service.keepTab(body.keepTabId, body.runId);
            if (active) (active.abort || (() => active.controller?.abort()))();
            toolPermissions.reject(body.runId);
            return sendJson(response, 200, { stopped: Boolean(active) });
          }

          if (request.method === "POST" && url.pathname === "/api/ai/steer") {
            const body = await readJson(request);
            const active = activeRuns.get(body.runId);
            if (!active?.steer) return sendJson(response, 200, { ok: false });
            if (await active.steer(body.prompt, body.images) === false) return sendJson(response, 200, { ok: false });
            return sendJson(response, 200, { ok: true, deferred: active.steerDelivery === "deferred" });
          }

          if (request.method === "POST" && url.pathname === "/api/ai/follow-up") {
            const body = await readJson(request);
            const active = activeRuns.get(body.runId);
            if (!active?.followUp) return sendJson(response, 200, { ok: false });
            await active.followUp(body.prompt, body.images);
            return sendJson(response, 200, { ok: true });
          }

          if (request.method === "GET" && url.pathname === "/api/mcp-tool-catalog") {
            return sendJson(response, 200, mcpToolCatalog.read());
          }

          if (request.method === "POST" && url.pathname === "/api/ai/answer-permission") {
            const body = await readJson(request);
            return sendJson(response, 200, { ok: toolPermissions.answer(body.runId, body.allowed, { remember: body.remember, id: body.permissionId }) });
          }

          if (request.method === "POST" && url.pathname === "/api/ai/name-chat") {
            const body = await readJson(request);
            const status = await aiStatus();
            const requestedProviderId = body.providerId || status.providerId;
            const providerId = connectedTitleProviderId(requestedProviderId, status.savedProviderIds);
            const requestedModel = body.model || (body.providerId ? "" : status.model || "");
            return sendJson(response, 200, await generateChatTitle({
              messages: body.messages,
              providerId,
              model: providerId === requestedProviderId ? requestedModel : "",
              sideJobProviderId: connectedTitleProviderId(sideJobProviderId(providerId, status), status.savedProviderIds),
              currentTitle: body.currentTitle || "",
              readClaudeCodeTitle: () => claudeCodeSessionTitle(claudeCodeSessionId(body.threadId), { dir: body.workingDirectory || "" }),
              complete: async (options) => (await ensurePiHost()).complete(options),
            }));
          }

          if (request.method === "POST" && url.pathname === "/api/ai/name-commit") {
            const body = await readJson(request);
            const status = await aiStatus();
            const host = await ensurePiHost();
            return sendJson(response, 200, await generateCommitMessage({
              files: body.files,
              patch: body.patch,
              providerId: status.providerId,
              model: status.model,
              complete: (options) => host.complete({
                providerId: options.providerId || status.providerId,
                model: options.model || status.model,
                ...options,
              }),
            }));
          }

          if (request.method === "POST" && url.pathname === "/api/ai/run") {
            const body = await readJson(request);
            const runId = body.runId;
            if (!runId) return sendJson(response, 400, { error: "Missing run ID." });
            await refreshPiSnapshot();
            const status = await aiStatus();
            const requestedRuntime = runtimeForBody(body);
            if (!providerReadyToRun(status, requestedRuntime.providerId)) {
              const providerLabel = providerDefinition(requestedRuntime.providerId).label;
              return sendJson(response, 401, { error: providerNotReadyMessage(requestedRuntime.providerId, providerLabel, status.claudeCode) });
            }

            const controller = new AbortController();
            const handle = { controller, abort: () => controller.abort() };
            activeRuns.set(runId, handle);
            response.statusCode = 200;
            response.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
            response.setHeader("Cache-Control", "no-store, no-transform");
            response.setHeader("X-Content-Type-Options", "nosniff");
            const write = (event) => {
              if (!response.writableEnded) response.write(`${JSON.stringify({ runId, botId: body.botId, ...event })}\n`);
            };
            const heartbeat = setInterval(() => write({ type: "run.heartbeat" }), 10_000);
            request.on("aborted", () => handle.abort());
            try {
              const pluginContext = await enabledPluginContext(body.prompt, body.capabilities || [], body.skillAccess, body.mcpAccess, { defaultMcp: true });
              const piHost = await ensurePiHost();
              let runBody = { ...body, searchProvider: DEFAULT_SEARCH_PROVIDER };
              let runPluginContext = pluginContext;
              // Every run gets the same workspace tools; a folder linked to a Project sends that Project as its binding.
              const workspaceContext = await workspaceProviderRegistry.agentContext(body.workspaceBinding, { topic: threadTopic(body) });
              runBody = { ...runBody, workspaceProviderId: workspaceContext.providerId };
              runPluginContext = {
                ...pluginContext,
                workspaceInstructions: [
                  workspaceContext.instructions,
                  workspaceContext.memoryInstructions,
                  isFolderRun(body) ? workspaceBindingInstruction(body.workspaceBinding) : "",
                ].filter(Boolean).join("\n\n"),
                mcpDefinitions: await withRunSearchDefinitions(body, [
                  ...pluginContext.mcpDefinitions,
                  ...(workspaceContext.mcpDefinition ? [workspaceContext.mcpDefinition] : []),
                ]),
              };
              const runRuntime = runtimeForBody(runBody);
              const result = await runAgent({
                body: runBody,
                aiConfig: runRuntime,
                grok,
                pluginContext: runPluginContext,
                signal: controller.signal,
                onEvent: write,
                modelCatalog: status.providerGroups,
                piHost,
                aiStatus: status,
                workspaceSkillAuthor,
                skillEditor,
                onSession: (sessionHandle) => {
                  handle.abort = () => {
                    sessionHandle.abort();
                    controller.abort();
                  };
                  handle.steer = sessionHandle.steer;
                  handle.steerDelivery = sessionHandle.steerDelivery || "immediate";
                  handle.followUp = sessionHandle.followUp;
                },
              });
              // Same inline canvas check and repair as the Electron run path, on the run's own model.
              const canvasRepair = await repairInlineCanvases({
                text: result.finalResponse,
                check: (source) => canvasManager.checkInline(source),
                complete: isClaudeCodeProvider(runRuntime.providerId)
                  ? (options) => completeWithClaudeCode({ ...options, model: runRuntime.model, executablePath: claudeCodeStatus.current().executable })
                  : (options) => piHost.complete({ ...options, providerId: runRuntime.providerId, model: runRuntime.model }),
                declarationsFor: canvasDeclarationsFor,
                signal: controller.signal,
                onPhase: (phase) => write({ type: "run.phase", phase }),
              }).catch(() => null);
              if (canvasRepair?.replacements.length) {
                write({ type: "run.reply.revised", replacements: canvasRepair.replacements });
                result.finalResponse = canvasRepair.text;
              }
              write({ type: "run.completed", ...result });
              const reviewProviderId = sideJobProviderId(runRuntime.providerId, aiStatusSync());
              if (reviewProviderId) {
                const reviewRuntime = reviewProviderId === runRuntime.providerId ? runRuntime : runtimeForBody({ providerId: reviewProviderId });
                await reviewCompletedRun({
                  request: { ...runBody, skillCatalog: runPluginContext.skillCatalog || runBody.skillCatalog || [] },
                  skillEditor,
                  usedSkills: result.learning?.usedSkills || [],
                  learningHandled: result.learning?.handled === true,
                  finalResponse: result.finalResponse || result.finalText || "",
                  aiRuntime: reviewRuntime,
                  registry: workspaceProviderRegistry,
                  workingDirectory: resolveRuntimeWorkingDirectory({
                    userDataPath: SUPPORT_DIR,
                    requestedPath: body.workingDirectory,
                    ownerId: body.botId,
                  }),
                  complete: (options) => piHost.complete({ ...options, providerId: reviewRuntime.providerId, model: reviewRuntime.model }),
                  runAgent: (options) => runPiAgent({
                    ...options,
                    userDataPath: SUPPORT_DIR,
                    modelRuntime: piHost.modelRuntime,
                    credentials: piHost.credentials,
                    persistSession: false,
                    includeBuiltins: false,
                  }),
                  onProposal: (proposal) => write({ type: "workspace.learning.proposal.created", proposal }),
                });
              }
            } catch (error) {
              const recoverable = error?.code === "RUN_LIMIT_REACHED";
              write({ type: "run.failed", error: error?.name === "AbortError" ? "Run stopped" : error.message, ...(error?.code === "MCP_AUTH_REQUIRED" ? { reason: "mcp-auth" } : {}), ...(recoverable ? { reason: "run-limit", recoverable: true } : {}) });
            } finally {
              clearInterval(heartbeat);
              toolPermissions.reject(runId);
              activeRuns.delete(runId);
              if (!response.writableEnded) response.end();
            }
            return;
          }

          if (request.method === "GET" && url.pathname === "/api/computer/browser-events") {
            await browserEnabledLoaded;
            response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
            response.write(": connected\n\n");
            const unsubscribe = webBrowser.subscribe((message) => response.write(`data: ${JSON.stringify(message)}\n\n`));
            const heartbeat = setInterval(() => response.write(": ping\n\n"), 15000);
            request.on("close", () => {
              clearInterval(heartbeat);
              unsubscribe();
            });
            return;
          }

          if (url.pathname === "/api/computer/setup") {
            await browserEnabledLoaded;
            return sendJson(response, 200, browserStatus(activeComputerRun));
          }

          const savedApiKey = await currentApiKey();
          const savedComputerId = await currentComputerId();
          const savedComputerEnabled = await currentComputerEnabled(savedApiKey, savedComputerId);
          if (request.method === "GET" && url.pathname === "/api/computer/status") {
            await browserEnabledLoaded;
            return sendJson(response, 200, browserStatus(activeComputerRun));
          }

          if (request.method === "POST" && url.pathname === "/api/computer/configure") {
            if (!resolvePlaywrightCli()) {
              return sendJson(response, 400, { error: "Browser Use is missing Playwright. Reinstall Outpost, then try again." });
            }
            try {
              await ensurePlaywrightChromium();
            } catch (error) {
              return sendJson(response, 400, { error: error.message || "Could not prepare Browser Use." });
            }
            await saveBrowserEnabled(true);
            return sendJson(response, 200, { ...browserStatus(activeComputerRun), computerStatus: "running" });
          }

          if (request.method === "POST" && url.pathname === "/api/computer/disconnect") {
            await saveBrowserEnabled(false);
            await webBrowserScripts.dispose();
            await webBrowser.closeAll();
            return sendJson(response, 200, browserStatus());
          }

          if (request.method === "POST" && url.pathname === "/api/computer/stop") {
            const body = await readJson(request);
            const active = activeRuns.get(body.runId);
            if (active && body.keepTabId) webBrowser.service.keepTab(body.keepTabId, body.runId);
            if (active) (active.abort || (() => active.controller?.abort()))();
            return sendJson(response, 200, { stopped: Boolean(active) });
          }

          return sendJson(response, 404, { error: "Unknown computer endpoint." });
        } catch (error) {
          const failure = developmentApiError(error, url.pathname);
          return sendJson(response, failure.status, { error: failure.message });
        }
      });
    },
  };
}
