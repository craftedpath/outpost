import { createDataSession } from "./workspace-providers/project-data.mjs";
import { randomUUID } from "node:crypto";
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, Notification, powerMonitor, powerSaveBlocker, protocol, safeStorage, screen, session, shell, systemPreferences, webContents } from "electron";
import Store from "electron-store";
import { cacheStoreReads } from "./cached-store.mjs";
import { createLifecycleLog } from "./lifecycle-log.mjs";
import { recoverWindowRenderer } from "./window-recovery.mjs";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { browserUseStatusShape, requestsUserChrome } from "./computers/browser-policy.mjs";
import { createElectronBrowser } from "./computers/electron-browser.mjs";
import { BROWSER_PARTITION, createBrowserExtensions } from "./computers/browser-extensions.mjs";
import { createBrowserPane } from "./computers/browser-pane.mjs";
import { createBrowserSiteData } from "./computers/browser-site-data.mjs";
import { createBrowserHarnessRuntime } from "./computers/browser-harness-runtime.mjs";
import { createBrowserScriptRunner } from "./computers/browser-script.mjs";
import { createChromeBridge } from "./computers/chrome-bridge.mjs";
import { createBrowserToolRuntime } from "./computers/browser-tools.mjs";
import { createCuaService, combineBrowserRuntimes, combineComputerRuntime, compactCuaRuntime } from "./computers/cua-service.mjs";
import { createDictationMain } from "./dictation/dictation-main.mjs";
import { createEventCoalescer } from "./ai/event-coalescer.mjs";
import { createRunJournal } from "./ai/run-journal.mjs";
import { loadFireworksUsage } from "./ai/fireworks-usage.mjs";
import { consumeCodexResetCredit, loadCodexUsage } from "./ai/codex-usage.mjs";
import { loadOpenRouterUsage } from "./ai/openrouter-usage.mjs";
import { createGrokProvider } from "./ai/grok-provider.mjs";
import { loadAntigravityUsage } from "./ai/antigravity-usage.mjs";
import { loadClaudeCodeUsage } from "./ai/claude-code-usage.mjs";
import { createClaudeCodeModelNamesReader } from "./ai/claude-code-models.mjs";
import { codexDaemonRunning, createCodexUpdater, readCodexVersion, resolveCodexExecutable } from "./ai/codex-executable.mjs";
import { ANTIGRAVITY_PROVIDER, isAntigravityProvider, FEATURED_PROVIDER_IDS, RETIRED_SEEDED_PROVIDER_IDS, hasConnectedAiProvider, migrateProviderId, providerDefinition, providerReadyToRun, retiredOpenAiSignIn } from "./ai/provider-registry.mjs";
import { createPiHost, envApiKey, piProviderStatusShape, serializePiCredential } from "./ai/pi-host.mjs";
import { imageOutputDir, soundOutputDir } from "./ai/pi-paths.mjs";
import { generateAntigravityImage } from "./ai/antigravity-image.mjs";
import { normalizeOpenRouterImageModel } from "../src/imageProvider.js";
import { createOpenRouterImageCatalog, generateOpenRouterImage } from "./ai/openrouter-image.mjs";
import { createRoutedImageRuntime } from "./ai/routed-image-generation.mjs";
import { createConnectedImageGenerationRuntime } from "./ai/image-generation.mjs";
import { createSoundGenerationRuntime } from "./ai/sound-generation.mjs";
import { SWEEP_INTERVAL_MS, runChatStorageSweepWorker } from "./ai/chat-storage-sweep.mjs";
import { CLAUDE_CODE_DEFAULT_MODEL, claudeCodeProviderGroups, claudeCodeSessionId, isClaudeCodeProvider, providerNotReadyMessage, refreshProviderStatus, sideJobProviderId, withClaudeCodeStatus } from "./ai/claude-code-provider.mjs";
import { createClaudeCodeStatusCache, createClaudeCodeUpdater, readClaudeCodeStatus } from "./ai/claude-code-executable.mjs";
let piSessionModulePromise = null;
const loadPiSessionModule = () => (piSessionModulePromise ??= import("./ai/pi-session.mjs"));
let claudeCodeSessionModulePromise = null;
const loadClaudeCodeSessionModule = () => (claudeCodeSessionModulePromise ??= import("./ai/claude-code-session.mjs"));
import { createCodexAppServer } from "./ai/codex-app-server.mjs";
import { CODEX_PROVIDER_ID, codexHomeDir, codexNotReadyMessage, codexProviderGroups, createCodexStatusCache, isCodexProvider, readCodexStatus, withCodexStatus } from "./ai/codex-provider.mjs";
import { antigravityAccount, antigravityProviderGroups, resolveAntigravityExecutable, withAntigravityStatus } from "./ai/antigravity-provider.mjs";
import { installAntigravity, managedAntigravityRelease } from "./ai/antigravity-install.mjs";
let antigravitySessionModulePromise = null;
const loadAntigravitySessionModule = () => (antigravitySessionModulePromise ??= import("./ai/antigravity-session.mjs"));
let codexSessionModulePromise = null;
const loadCodexSessionModule = () => (codexSessionModulePromise ??= import("./ai/codex-session.mjs"));
import { predictNextPrompt, promptSuggestionRuntimes } from "./ai/prompt-suggestion.mjs";
import { promptSuggestionsEnabledFor } from "../src/promptSuggestion.js";
import { DEFAULT_SEARCH_PROVIDER, mergeSearchProviderDefinitions, omitSubstituteSearchDefinitions, searchProviderDefinitions } from "./ai/search-provider.mjs";
import { connectedTitleProviderId, generateChatTitle } from "./ai/chat-title.mjs";
import { createPermissionReviewer, permissionReviewRuntimes } from "./ai/permission-review.mjs";
import { createWorkLog } from "./work-log/work-log.mjs";
import { createFolderIcons } from "./work-log/folder-icon.mjs";
import { createMemoryPasses, memoryPassProviderId, routinesForScope, threadTopic } from "./learning/memory-passes.mjs";
import { createMcpToolCatalogStore } from "./plugins/mcp-tool-catalog.mjs";
import { generateCommitMessage } from "./ai/commit-message.mjs";
import { bundledSkillsRoot, discoverFederatedPlugins, isInternalOutpostSkill } from "./plugins/federated-sources.mjs";
import { agentPluginAdditionalDirectories, agentPluginSkillContext, verifyResolvedAgentPluginSkills } from "./plugins/agent-plugins.mjs";
import { fetchProviderCatalog, maskedCatalogApiKey, normalizeCatalogProvider, verifyCatalogApiKey } from "./plugins/catalog-providers.mjs";
import { composioAccountIds, composioConnectorPayload, composioMcpId, disabledComposioToolSlugs, finishComposioEnable, listComposioToolkitAccounts, listComposioToolkitTools, markCatalogItemsEnabled, startComposioEnable, updateComposioToolkitTools, withToolEnablement } from "./plugins/composio-enable.mjs";
import { customMcpDefinition, publicCustomMcpPlugin, storedCustomMcp } from "./plugins/custom-mcp.mjs";
import { authorizeMcpHttp, mcpAuthRequiredError, mcpAuthRequestFromDefinition, parseStoredOauthState } from "./plugins/mcp-oauth.mjs";
import { catalogMcpEntries, filterMcpCatalogForAccess, resolveRunMcpCapabilities } from "./plugins/mcp-access.mjs";
import { catalogSkillEntries, filterSkillCatalogForAccess } from "./plugins/skill-access.mjs";
import { createMcpToolRuntime, mcpVerificationState, resolveSelectedMcpDefinitions } from "./plugins/mcp-runtime.mjs";
import { createPluginAuthor } from "./plugins/skill-authoring.mjs";
import { combineToolRuntimes, workspaceSessionFromRequest } from "./workspace/workspace-runtime.mjs";
import { createSecretVault } from "./secrets/secret-vault.mjs";
import { prepareRunSecrets } from "./secrets/secret-tools.mjs";
import { createToolPermissionGate } from "../src/toolMode.js";
import { APP_NAME, APP_SLUG, FORMER_APP_NAME, STORE_NAME, keychainTargetsFromSettings } from "../src/appIdentity.js";
import { appProfileDirectory, seedDevelopmentProfile } from "./app-profile.mjs";
import { deleteDarwinKeychain, migrateElectronStore, migrateKeychainSecrets, migrateSupportFiles, readDarwinKeychain, writeDarwinKeychain } from "./settings-migrate.mjs";
import { IDLE_UPDATE_STATE, startAutoUpdates } from "./app-updater.mjs";
import { removeCanvasEverywhere } from "./canvases/canvas-removal.mjs";
import { migrateOutpostHome, outpostHomePath } from "./outpost-home.mjs";
import { migrateCanvasSupportFiles } from "./canvas-rename-migration.mjs";
import { canvasDeclarationsFor, createCanvasManager } from "./canvases/canvas-manager.mjs";
import { repairInlineCanvases } from "./canvases/inline-canvas-repair.mjs";
import { createCanvasRenderCheck } from "./canvases/canvas-render-check.mjs";
import { createRemoteMain } from "./remote/remote-main.mjs";
import { createLocalSqliteWorkspaceProvider } from "./workspace-providers/local-sqlite.mjs";
import { createWorkspaceProviderRegistry, withRunIdentity } from "./workspace-providers/registry.mjs";
import { createWorkspaceSkillAuthor, createWorkspaceSkillLoader } from "./workspace-providers/workspace-skills.mjs";
import { isNetworkError, isRunProgressEvent, runErrorMessage, SCHEDULED_RUN_ATTEMPTS, waitToRetryScheduledRun } from "./ai/run-error.mjs";
import { createModelLimitStore, modelFallbackEvent, pickFallbackModel, usageLimitFailureMessage, usageLimitFromError } from "./ai/model-fallback.mjs";
import { normalizeModelFallbacks } from "../src/modelFallback.js";
import { loadableSkillLibrary } from "./workspace/skill-library.mjs";
import { reviewCompletedRun } from "./learning/learning-reviewer.mjs";
import { createSkillEditor } from "./learning/skill-edits.mjs";
import { createSkillUsageTracker } from "./learning/skill-usage.mjs";
import { resolveRuntimeWorkingDirectory } from "./runtime-working-directory.mjs";
import { chooseFolderDialogOptions } from "./code/choose-folder.mjs";
import { checkpointChanges, treeDiff, restoreFileCheckpoint, beginFileCheckpoint } from "./code/file-checkpoints.mjs";
import { gitDiscardChanges, gitDiscardFile, gitCommit, gitCreateBranch, gitCreatePullRequest, gitDiff, gitListBranches, gitPush, gitStatus, gitSwitchBranch } from "./code/git.mjs";
import { CLOUD_PROVIDER_MESSAGE, cloudWorktree, createCloudMain } from "./cloud/cloud-main.mjs";
import { createThreadWorktree, mergeThreadWorktree, outpostWorktreesDir, removeThreadWorktree, sweepThreadWorktrees, threadWorktreeStatus } from "./code/worktrees.mjs";
import { clearSharedNodeProcesses, quitNodeProcess, sharedNodeProcesses } from "./code/node-processes.mjs";
import { BROWSER_HTTP_CACHE_BYTES, trimBrowserStorage } from "./computers/browser-storage.mjs";
import { isBinaryAsset, listCodeDirectory, readCodeFile, readCodeImage, writeCodeFile } from "./code/code-files.mjs";
import { copyImageToClipboard, resolveExportImage, saveImagesToFolder } from "./code/image-export.mjs";
import { createChatMedia } from "./code/chat-media.mjs";
import { inspectLocalPath, listInstalledEditors, openLocalPathWithEditor } from "./code/local-paths.mjs";
import { readAppIcon } from "./code/app-icons.mjs";
import { createGitWatcher } from "./code/git-watch.mjs";
import { isFolderRun } from "./code/code-mode.mjs";
import { createPreviewServers } from "./code/preview-servers.mjs";
import { workspaceBindingInstruction } from "./workspace-providers/contract.mjs";
import { openGhostty } from "./code/ghostty.mjs";
import { createTerminalSessions } from "./code/terminal-session.mjs";
import { createWorkspaceStateClient } from "./workspace/workspace-state-client.mjs";
import { createWorkspaceMediaStore } from "./workspace/workspace-media-store.mjs";
import { IMAGE_LIBRARY_SCHEME, createImageLibrary, imageLibraryDirs, imageLibraryResponse } from "./workspace/workspace-images.mjs";
import { MENU_ACTIONS, buildAppMenuTemplate, normalizeRecentFolders, pushRecentFolder } from "./app-menu.mjs";
import { playCompletionSound } from "./completion-sound.mjs";
import { createDesktopNotifier } from "./desktop-notification.mjs";

const currentDir = dirname(fileURLToPath(import.meta.url));
app.commandLine.appendSwitch("disk-cache-size", String(BROWSER_HTTP_CACHE_BYTES));
// Library images load through their own scheme, so dev (an http page) shows them too and canvases can read their pixels.
protocol.registerSchemesAsPrivileged([{ scheme: IMAGE_LIBRARY_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
const appIconDark = join(currentDir, "../build/icon.png");
const appIconLight = join(currentDir, "../build/icon-light.png");
let mainWindow = null;
const CHAT_STORAGE_SWEEP_DELAY_MS = 2 * 60_000;


function currentAppIcon() {
  return nativeTheme.shouldUseDarkColors ? appIconDark : appIconLight;
}

function applyDockIcon() {
  if (process.platform === "darwin" && app.dock) {
    app.dock.setIcon(currentAppIcon());
  }
}

// Not the visible name. macOS files the key that decrypts saved credentials and browser cookies
// under "<this name> Safe Storage" in Keychain, so changing it would sign the user out of everything.
app.setName(FORMER_APP_NAME);
app.setAboutPanelOptions({ applicationName: APP_NAME });
const profileDirectory = appProfileDirectory({ appData: app.getPath("appData"), packaged: app.isPackaged });
if (!app.isPackaged) seedDevelopmentProfile({ appData: app.getPath("appData"), destination: profileDirectory });
app.setPath("userData", profileDirectory);
// A second process on the same profile would corrupt its cookies and site storage.
// It hands focus to the running app instead, before any store or browser starts.
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
  process.exit(0);
}
const store = cacheStoreReads(new Store({ name: STORE_NAME }));
const savedProviderId = store.get("ai.provider", null);
// Every store write rewrites the settings file, so only persist a real migration.
if (migrateProviderId(savedProviderId || "openai-codex") !== savedProviderId) store.set("ai.provider", migrateProviderId(savedProviderId || "openai-codex"));
for (const retiredId of RETIRED_SEEDED_PROVIDER_IDS) {
  const id = migrateProviderId(retiredId);
  for (const suffix of ["ApiKey", ".credential"]) {
    const saved = store.get(`ai.${retiredId}${suffix}`, null);
    if (saved && !store.get(`ai.${id}${suffix}`, null)) store.set(`ai.${id}${suffix}`, saved);
    if (saved) store.delete(`ai.${retiredId}${suffix}`);
  }
}
let piHostPromise = null;
// Settles when the window asks for provider status, which it does once the saved chats are on screen.
let markWindowRestored = () => {};
const windowRestored = new Promise((resolve) => { markWindowRestored = resolve; });
const WINDOW_RESTORE_LIMIT_MS = 5000;
let piSnapshot = { connectedIds: [], groups: [], credentialById: {}, providerId: store.get("ai.provider", "openai-codex"), model: store.get("ai.model", null) };
// Only the packaged app moves the shared home folder, so a development build never moves it from under an older installed copy.
if (app.isPackaged) migrateOutpostHome({ home: app.getPath("home") });
migrateCanvasSupportFiles({ userData: app.getPath("userData"), pluginsDir: outpostHomePath(app.getPath("home"), "plugins") });
const canvasManager = createCanvasManager({
  rootDir: join(app.getPath("userData"), "canvases"),
  renderCheck: createCanvasRenderCheck({ BrowserWindow }),
});
const codeTerminalSenders = new Map();
function liveTerminalSender(id) {
  const sender = codeTerminalSenders.get(id);
  if (!sender || sender.isDestroyed()) {
    codeTerminalSenders.delete(id);
    return null;
  }
  return sender;
}
const terminalOwners = new WeakSet();
/** Closing a window does not quit on macOS, so its shells end with it instead of running until quit. */
function killTerminalsWithOwner(sender) {
  if (terminalOwners.has(sender)) return;
  terminalOwners.add(sender);
  sender.once("destroyed", () => {
    for (const [id, owner] of codeTerminalSenders) {
      if (owner !== sender) continue;
      codeTerminalSenders.delete(id);
      codeTerminals.kill(id);
    }
  });
}
const TERMINAL_OUTPUT_BATCH_MS = 8;
const terminalOutput = new Map();
function flushTerminalOutput(id) {
  const batch = terminalOutput.get(id);
  if (!batch) return;
  terminalOutput.delete(id);
  clearTimeout(batch.timer);
  liveTerminalSender(id)?.send("outpost:terminal-data", { id, data: batch.chunks.join("") });
}
const previewServers = createPreviewServers();
const codeTerminals = createTerminalSessions({
  onData: (id, data) => {
    if (!liveTerminalSender(id)) {
      terminalOutput.delete(id);
      codeTerminals.kill(id);
      return;
    }
    // A build can emit thousands of PTY chunks a second; send one message per batch.
    const batch = terminalOutput.get(id);
    if (batch) batch.chunks.push(data);
    else terminalOutput.set(id, { chunks: [data], timer: setTimeout(() => flushTerminalOutput(id), TERMINAL_OUTPUT_BATCH_MS) });
  },
  onExit: (id) => {
    flushTerminalOutput(id);
    liveTerminalSender(id)?.send("outpost:terminal-exit", { id });
    codeTerminalSenders.delete(id);
  },
});
// Traces window reloads, renderer crashes, run stops, and inline browser requests.
const lifecycleLog = createLifecycleLog(join(app.getPath("userData"), "logs"));
// Chrome extensions for Outpost's browser session. Created when the app is ready, before the first window.
let browserExtensions = null;
const outpostBrowser = createElectronBrowser({
  log: (event, details) => lifecycleLog.write(`browser.${event}`, details),
  enabled: browserUseEnabled,
  mainWindow: () => mainWindow,
  onChange: (state) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("outpost:browser-state", state); },
  onTab: (contents, window) => browserExtensions?.addTab(contents, window),
  guestBusy: (webContentsId) => Boolean(browserPane?.isBusy(webContentsId)),
});
// Permission prompts, downloads, sign-in and shortcuts for the inline browser pane. Created when the app is ready.
let browserPane = null;
const browserScriptRunner = createBrowserScriptRunner(outpostBrowser.service, {
  log: (event, details) => lifecycleLog.write(`browser-script.${event}`, details),
});
// Outpost's own browser service is the default: its tabs open inline in the chat's
// Code pane. Cua and Browser Harness stay opt-in. All other values select the built-in browser.
const browserBackend = ["cua", "harness"].includes(process.env.ORBIT_BROWSER_BACKEND)
  ? process.env.ORBIT_BROWSER_BACKEND
  : "outpost";
const useBrowserHarness = browserBackend === "harness";
const browserHarness = createBrowserHarnessRuntime({
  browser: outpostBrowser, userDataPath: app.getPath("userData"),
  bundleRoot: app.isPackaged ? join(process.resourcesPath,"browser-harness") : undefined,
});
const cuaBrowser = createCuaService({
  binaryPath: app.isPackaged
    ? join(process.resourcesPath, "cua", "cua-driver")
    : join(currentDir, "../build/cua", `darwin-${process.arch}`, "cua-driver"),
  enabled: browserUseEnabled,
  paused: () => outpostBrowser.service.list().paused,
  desktopEnabled: computerUseEnabled,
  // Every Outpost process, so computer use can never click Outpost's own approval cards.
  protectedPids: () => new Set([process.pid, ...app.getAppMetrics().map((metric) => metric.pid)]),
  onChange: () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("outpost:cua-state-changed");
  },
});
let chromeBridge = null;
// Chat counts for the Chrome extension's badge, tab group and page overlay, from the renderer.
let chromeChatStatus = { working: 0, waiting: 0, waitingRuns: [] };
let chromeBridgeStarting = null;
const chromeExtensionFolder = () => join(app.getPath("userData"), "chrome-extension");
/** Writes the bridge's address and token into the unpacked extension so it pairs itself. */
async function writeChromePairing() {
  if (!chromeBridge) return;
  const { access, writeFile } = await import("node:fs/promises");
  const folder = chromeExtensionFolder();
  try {
    await access(join(folder, "manifest.json"));
  } catch {
    return;
  }
  await writeFile(join(folder, "pairing.json"), JSON.stringify(chromeBridge.pairing()), { mode: 0o600 });
}
/** The Chrome extension's loopback bridge: tab sharing and the side panel's chat. One per launch, same token and port each time. */
async function ensureChromeBridge() {
  if (chromeBridge) return chromeBridge;
  chromeBridgeStarting ||= createChromeBridge({
    service: outpostBrowser.service,
    enabled: browserUseEnabled,
    token: decryptSecret(store.get("chromeBridge.token", null)) || "",
    port: store.get("chromeBridge.port", 0),
    chat: remoteMain.localChat,
  }).then(async (bridge) => {
    chromeBridge = bridge;
    bridge.setChatStatus(chromeChatStatus);
    store.set({ "chromeBridge.token": encryptSecret(bridge.token), "chromeBridge.port": bridge.port() });
    await writeChromePairing().catch((error) => lifecycleLog.write("chrome-bridge.pairing-write-failed", { error: error.message }));
    return bridge;
  }).finally(() => { chromeBridgeStarting = null; });
  return chromeBridgeStarting;
}
let browserCleanupComplete = false;
let browserCleanupStarted = false;
// Once quitting starts, no new window may open. Installing an update closes every window,
// then swaps app.asar while this process winds down; a window recreated then (dock click,
// activate) reads index.html at stale archive offsets and shows raw bundle text.
let appQuitting = false;
let quitCleanup = null;
const QUIT_RUN_STOP_MS = 3000;
/** Stops live runs so each one closes its MCP servers and child processes, and gives up after a short wait. */
async function stopActiveRuns() {
  for (const run of activeRuns.values()) {
    // A cloud turn keeps working on its machine; the next start picks it up.
    if (run.detach?.()) continue;
    (run.abort || (() => run.controller.abort()))();
  }
  const deadline = Date.now() + QUIT_RUN_STOP_MS;
  while (activeRuns.size && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
}
/** Stops runs, terminals and browsers and flushes workspace writes once, whether a quit or an update install starts it. */
function cleanUpBeforeQuit() {
  remoteMain.stop();
  quitCleanup ||= (async () => {
    grok.cancel();
    antigravitySetup?.abort();
    dictation.dispose();
    await stopActiveRuns();
    codeTerminals.killAll();
    previewServers.dispose();
    await cloud.service.dispose();
    browserScriptRunner.dispose();
    browserExtensions?.dispose();
    void browserPane?.dispose();
    try { await browserHarness.dispose(); }
    catch (error) { console.error("Unable to stop the browser harness before quitting.", error); }
    await Promise.allSettled([cuaBrowser.dispose(), outpostBrowser.dispose(), chromeBridge?.close()]);
    try { await workspaceState.flush(); }
    catch (error) { console.error("Unable to finish workspace writes before quitting.", error); }
    finally {
      try { localWorkspaceProvider.close(); } catch {}
      browserCleanupComplete = true;
    }
  })();
  return quitCleanup;
}
app.on("before-quit", (event) => {
  appQuitting = true;
  remoteMain.stop();
  codexClient.close();
  if (browserCleanupComplete) return;
  event.preventDefault();
  if (browserCleanupStarted) return;
  browserCleanupStarted = true;
  void cleanUpBeforeQuit().then(() => app.quit());
});
const localWorkspaceProvider = createLocalSqliteWorkspaceProvider({
  dbPath: join(app.getPath("userData"), "workspace.sqlite"),
});
const workspaceProviderRegistry = createWorkspaceProviderRegistry({
  providers: [localWorkspaceProvider],
});
const localPluginAuthor = createPluginAuthor();
const workspaceSkillAuthor = createWorkspaceSkillAuthor({ registry: workspaceProviderRegistry, pluginAuthor: localPluginAuthor });
const skillEditor = createSkillEditor({ registry: workspaceProviderRegistry, skillAuthor: workspaceSkillAuthor });
const loadWorkspaceSkills = createWorkspaceSkillLoader(workspaceProviderRegistry, {
  onError: (error) => lifecycleLog.write("workspace-skills.unavailable", { error: runErrorMessage(error) }),
});
// Outpost Remote: the iPhone app connects directly to this Mac over Wi-Fi, Tailscale, or a user-supplied relay, end-to-end encrypted.
const remoteMain = createRemoteMain({
  ipcMain,
  dialog,
  store,
  encryptSecret,
  decryptSecret,
  readKeychain: readDarwinKeychain,
  getMainWindow: () => mainWindow,
  createHiddenWindow: () => {
    if (!appQuitting && (!mainWindow || mainWindow.isDestroyed())) createWindow({ show: false });
  },
  power: { powerMonitor, powerSaveBlocker, markerPath: join(app.getPath("userData"), "remote-sleep-hold.pid") },
  log: (event, details) => lifecycleLog.write(event, details),
});
const dictation = createDictationMain({
  electron: { app, BrowserWindow, clipboard, ipcMain, screen, shell, systemPreferences, webContents },
  store,
  getMainWindow: () => mainWindow,
  log: (event, details) => lifecycleLog.write(event, details),
});
const agentCanvasPublisher = {
  list: async () => ({}),
  placeInProject: (projectId, canvasId, options) => workspaceProviderRegistry.placeCanvasInProject(projectId, canvasId, options),
  remove: (request) => removeCanvas(request),
};

function removeCanvas(request = {}) {
  return removeCanvasEverywhere(request, {
    canvasManager: canvasManager,
    workspace: workspaceProviderRegistry,
  });
}
migrateElectronStore({
  appSupport: app.getPath("appData"),
  userData: app.getPath("userData"),
  store,
});
const activeRuns = new Map();
/** Models out of plan usage or credits right now, so new runs start on a fallback model instead. */
const modelLimits = createModelLimitStore();
const runJournal = createRunJournal();
const toolPermissions = createToolPermissionGate();
let mcpToolCatalogStore = null;
/** Connected tools by server, saved from runs, for Settings > Permissions. */
function mcpToolCatalog() {
  mcpToolCatalogStore ||= createMcpToolCatalogStore({ userDataPath: app.getPath("userData") });
  return mcpToolCatalogStore;
}
let activeComputerRun = null;

async function currentAgentPlugins() {
  return discoverFederatedPlugins({ bundledRoot: app.getAppPath() });
}

function oauthStateFor(id) {
  return parseStoredOauthState(decryptSecret(store.get(`connectors.${id}.oauth`, null)));
}

function saveOauthState(id, state) {
  const persisted = parseStoredOauthState(state);
  if (!persisted) {
    store.delete(`connectors.${id}.oauth`);
    return;
  }
  store.set(`connectors.${id}.oauth`, encryptSecret(JSON.stringify(persisted)));
}

function customMcpRecords() {
  return (store.get("connectors.custom", []) || []).flatMap((record) => {
    try {
      const stored = storedCustomMcp(record);
      const oauth = oauthStateFor(stored.id);
      return [{
        ...stored,
        hasApiKey: Boolean(decryptSecret(store.get(`connectors.${stored.id}.apiKey`, null))),
        authorized: Boolean(oauth?.tokens?.access_token),
        needsOauth: Boolean(stored.needsOauth || oauth?.tokens?.access_token),
      }];
    } catch {
      return [];
    }
  });
}

function customMcpDefinitions() {
  return customMcpRecords().map((record) => {
    const oauth = oauthStateFor(record.id);
    return {
      ...customMcpDefinition(record, decryptSecret(store.get(`connectors.${record.id}.apiKey`, null)) || "", oauth),
      persistOauth: async (state) => saveOauthState(record.id, state),
    };
  });
}

async function publicAgentPlugins(result, workspaceSkillPlugins) {
  workspaceSkillPlugins ??= await loadWorkspaceSkills();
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
  const customPlugins = customMcpRecords().map((record) => ({
    ...publicCustomMcpPlugin(record),
    runtimeStatus: mcpVerificationState(record.id).status,
    verification: mcpVerificationState(record.id),
  }));
  return {
    plugins: [...workspaceSkillPlugins, ...result.plugins.filter((plugin) => !isInternalOutpostSkill(plugin)).map(({ skillInstructions: _instructions, ...plugin }) => ({ ...plugin, runtimeStatus: plugin.enabled ? "ready" : "disabled" })), ...mcpPlugins, ...customPlugins],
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

async function listAgentPlugins() {
  return publicAgentPlugins(await currentAgentPlugins());
}

async function deleteAgentSkill(_event, request = {}) {
  const deleted = await workspaceSkillAuthor.deleteSkill(request);
  return { deleted: deleted.catalog, ...await listAgentPlugins() };
}

// `defaultMcp` (Work and Code runs) also attaches the servers installed into Outpost, so the agent has them without a composer chip.
async function enabledAgentPluginContext(query = "", capabilities = [], skillAccess, mcpAccess, { defaultMcp = false } = {}) {
  // Discovery and the workspace skill fetches are independent; a run waits for the slowest, not the sum.
  const [current, workspaceSkillPlugins] = await Promise.all([
    currentAgentPlugins(),
    loadWorkspaceSkills({ includeInstructions: true }),
  ]);
  const listed = await publicAgentPlugins(current, workspaceSkillPlugins);
  const skillPlugins = [...workspaceSkillPlugins, ...current.plugins];
  const runCapabilities = resolveRunMcpCapabilities(capabilities, listed.plugins, mcpAccess);
  const skillContext = agentPluginSkillContext(skillPlugins, query, capabilities, skillAccess);
  const [skillAudits, mcpDefinitions] = await Promise.all([
    verifyResolvedAgentPluginSkills(skillContext.skills),
    resolveSelectedMcpDefinitions({
      plugins: current.plugins,
      records: current.mcps,
      inlineDefinitions: customMcpDefinitions(),
      capabilities: runCapabilities,
      mcpAccess,
      defaultMcp,
    }),
  ]);
  return {
    pluginInstructions: skillContext.instructions,
    skillLibrary: loadableSkillLibrary(skillPlugins, skillAccess),
    skillAudits,
    additionalDirectories: agentPluginAdditionalDirectories(skillPlugins, capabilities, skillAccess),
    capabilities: runCapabilities,
    mcpDefinitions,
    mcpCatalog: filterMcpCatalogForAccess(catalogMcpEntries(listed.plugins), mcpAccess),
    skillCatalog: filterSkillCatalogForAccess(catalogSkillEntries(listed.plugins), skillAccess),
  };
}

function catalogApiKey(providerId) {
  const provider = normalizeCatalogProvider(providerId);
  if (provider === "none") return "";
  return decryptSecret(store.get(`catalog.${provider}ApiKey`, null)) || "";
}

function catalogProviderStatus() {
  const provider = normalizeCatalogProvider(store.get("catalog.provider", "none"));
  const apiKey = catalogApiKey(provider);
  return {
    provider,
    connected: provider !== "none" && Boolean(apiKey),
    apiKeyMask: maskedCatalogApiKey(provider, apiKey),
  };
}

async function selectCatalogProvider(_event, request = {}) {
  const provider = normalizeCatalogProvider(request.provider);
  store.set("catalog.provider", provider);
  return catalogProviderStatus();
}

async function configureCatalogProvider(_event, request = {}) {
  const provider = normalizeCatalogProvider(request.provider || store.get("catalog.provider", "none"));
  if (provider === "none") {
    store.set("catalog.provider", "none");
    return catalogProviderStatus();
  }
  const entered = String(request.apiKey || "").trim();
  const apiKey = entered || catalogApiKey(provider);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    await verifyCatalogApiKey(provider, apiKey, controller.signal);
    if (entered) store.set(`catalog.${provider}ApiKey`, encryptSecret(apiKey));
    store.set("catalog.provider", provider);
    return catalogProviderStatus();
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Could not reach that catalog.");
    throw new Error(error.message || "Could not connect that catalog.");
  } finally {
    clearTimeout(timeout);
  }
}

async function listCatalogProvider(_event, request = {}) {
  const provider = normalizeCatalogProvider(request.provider || store.get("catalog.provider", "none"));
  if (provider === "none") return { ...catalogProviderStatus(), provider, items: [] };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const items = markCatalogItemsEnabled(await fetchProviderCatalog(provider, catalogApiKey(provider), {
      query: request.query,
      signal: controller.signal,
    }), customMcpRecords());
    return { ...catalogProviderStatus(), provider, items };
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Could not load that catalog.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function composioConnectorRecord(slug) {
  const id = composioMcpId(slug);
  return customMcpRecords().find((item) => item.id === id || item.toolkit === slug) || null;
}

function saveComposioConnector(finished, apiKey, extra = {}) {
  const previous = composioConnectorRecord(finished.slug);
  const stored = storedCustomMcp(composioConnectorPayload(finished, extra, previous));
  store.set("connectors.custom", [...customMcpRecords().filter((item) => item.id !== stored.id), stored]);
  if (apiKey) store.set(`connectors.${stored.id}.apiKey`, encryptSecret(apiKey));
  return stored;
}

async function listedComposioAccounts(slug, signal) {
  return listComposioToolkitAccounts(catalogApiKey("composio"), slug, composioAccountIds(composioConnectorRecord(slug)), signal);
}

async function withCatalogTimeout(work) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    return await work(controller.signal);
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Could not reach Composio.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function enableCatalogItem(_event, request = {}) {
  const apiKey = catalogApiKey("composio");
  const record = composioConnectorRecord(request.slug);
  const started = await withCatalogTimeout((signal) => startComposioEnable(apiKey, {
    ...request,
    attachedCount: composioAccountIds(record).length,
  }, signal));
  if (started.status === "ready") {
    const finished = await withCatalogTimeout((signal) => finishComposioEnable(apiKey, {
      ...started,
      disabledToolSlugs: record?.disabledToolSlugs,
    }, signal));
    saveComposioConnector(finished, apiKey);
    return { ...catalogProviderStatus(), enable: { status: "on", slug: finished.slug, connectedAccountIds: finished.connectedAccountIds } };
  }
  return { ...catalogProviderStatus(), enable: started };
}

async function verifyCatalogItem(_event, request = {}) {
  const apiKey = catalogApiKey("composio");
  const previous = composioConnectorRecord(request.slug);
  const finished = await withCatalogTimeout((signal) => finishComposioEnable(apiKey, {
    ...request,
    connectedAccountIds: composioAccountIds(previous, request.connectedAccountIds, request.connectedAccountId),
    disabledToolSlugs: request.disabledToolSlugs || previous?.disabledToolSlugs,
  }, signal));
  if (finished.status === "pending") return { ...catalogProviderStatus(), enable: finished };
  saveComposioConnector(finished, apiKey);
  return { ...catalogProviderStatus(), enable: { status: "on", slug: finished.slug, connectedAccountIds: finished.connectedAccountIds } };
}

async function disableCatalogItem(_event, request = {}) {
  const id = request.id || composioMcpId(request.slug);
  store.set("connectors.custom", customMcpRecords().filter((item) => item.id !== id));
  store.delete(`connectors.${id}.apiKey`);
  return catalogProviderStatus();
}

async function listCatalogItemTools(_event, request = {}) {
  const slug = String(request.slug || "").trim();
  const tools = await withCatalogTimeout((signal) => listComposioToolkitTools(catalogApiKey("composio"), slug, signal));
  return { tools: withToolEnablement(tools, composioConnectorRecord(slug)?.disabledToolSlugs) };
}

async function updateCatalogItemTools(_event, request = {}) {
  const slug = String(request.slug || "").trim();
  const record = composioConnectorRecord(slug);
  if (!record) throw new Error("Add this toolkit first.");
  const disabledToolSlugs = disabledComposioToolSlugs(request.disabledToolSlugs);
  const apiKey = catalogApiKey("composio");
  const connectedAccountIds = composioAccountIds(record);
  const updated = await withCatalogTimeout((signal) => updateComposioToolkitTools(apiKey, {
    slug,
    sessionId: record.sessionId,
    connectedAccountId: record.connectedAccountId,
    connectedAccountIds,
    disabledToolSlugs,
  }, signal));
  saveComposioConnector({
    slug,
    name: record.displayName || slug,
    url: updated.url || record.url,
    sessionId: updated.sessionId || record.sessionId,
    connectedAccountId: connectedAccountIds[0] || record.connectedAccountId,
    connectedAccountIds,
  }, apiKey, { disabledToolSlugs });
  const tools = await withCatalogTimeout((signal) => listComposioToolkitTools(apiKey, slug, signal));
  return { tools: withToolEnablement(tools, disabledToolSlugs) };
}

async function listCatalogItemAccounts(_event, request = {}) {
  const slug = String(request.slug || "").trim();
  if (!slug) throw new Error("Choose a Composio toolkit first.");
  const accounts = await withCatalogTimeout((signal) => listedComposioAccounts(slug, signal));
  return { accounts };
}

async function removeCatalogItemAccount(_event, request = {}) {
  const slug = String(request.slug || "").trim();
  const record = composioConnectorRecord(slug);
  if (!record) throw new Error("Add this toolkit first.");
  const remaining = composioAccountIds(record).filter((id) => id !== String(request.connectedAccountId || "").trim());
  if (!remaining.length) return { ...await disableCatalogItem(_event, { slug }), accounts: [] };
  const apiKey = catalogApiKey("composio");
  const updated = await withCatalogTimeout((signal) => updateComposioToolkitTools(apiKey, {
    slug,
    connectedAccountIds: remaining,
    disabledToolSlugs: record.disabledToolSlugs,
  }, signal));
  saveComposioConnector({
    slug,
    name: record.displayName || slug,
    url: updated.url || record.url,
    sessionId: updated.sessionId || record.sessionId,
    connectedAccountId: remaining[0],
    connectedAccountIds: remaining,
  }, apiKey, { disabledToolSlugs: record.disabledToolSlugs });
  const accounts = await withCatalogTimeout((signal) => listedComposioAccounts(slug, signal));
  return { ...catalogProviderStatus(), accounts };
}

async function configureConnector(_event, request = {}) {
  const previous = customMcpRecords().find((item) => item.id === request.id);
  const stored = storedCustomMcp({
    ...previous,
    id: request.id || previous?.id,
    name: request.displayName || request.name || previous?.name,
    displayName: request.displayName || request.name || previous?.displayName,
    url: request.command ? "" : (request.url || previous?.url),
    command: request.command || (request.url ? "" : previous?.command),
    args: request.command || request.transport === "stdio" ? (request.args || previous?.args) : [],
    cwd: request.command || request.transport === "stdio" ? (request.cwd || previous?.cwd) : "",
    transport: request.command ? "stdio" : (request.transport || previous?.transport),
    createdAt: previous?.createdAt,
    needsOauth: request.needsOauth === true || previous?.needsOauth,
  });
  const apiKey = String(request.apiKey || "").trim();
  const current = customMcpRecords().filter((item) => item.id !== stored.id);
  store.set("connectors.custom", [...current, stored]);
  if (apiKey) store.set(`connectors.${stored.id}.apiKey`, encryptSecret(apiKey));
  return listAgentPlugins();
}

async function authorizeMcpConnector(_event, request = {}) {
  const previous = customMcpRecords().find((item) => item.id === request.id);
  const stored = storedCustomMcp({
    ...previous,
    id: request.id || previous?.id,
    name: request.displayName || request.name || previous?.name,
    displayName: request.displayName || request.name || previous?.displayName,
    url: request.url || previous?.url,
    transport: request.transport || previous?.transport,
    createdAt: previous?.createdAt,
    needsOauth: true,
  });
  const current = customMcpRecords().filter((item) => item.id !== stored.id);
  store.set("connectors.custom", [...current, stored]);
  await authorizeMcpHttp({
    url: stored.url,
    state: oauthStateFor(stored.id) || {},
    persist: async (state) => saveOauthState(stored.id, state),
    openAuthorizationUrl: (authorizationUrl) => shell.openExternal(authorizationUrl),
  });
  return listAgentPlugins();
}

const STORE_SECRET_KEYCHAIN = [
  ["ai.fireworksApiKey", "com.orbit.fireworks-api-key"],
  ["ai.openrouterApiKey", "com.orbit.openrouter-api-key"],
  ["catalog.composioApiKey", "com.orbit.composio-api-key"],
  ["publish.apiToken", "com.orbit.canvas-publish-token"],
];

async function hydrateStoreSecretsFromKeychain(readSecret) {
  for (const [storeKey, service] of STORE_SECRET_KEYCHAIN) {
    if (decryptSecret(store.get(storeKey, null))) continue;
    const value = await readSecret(service);
    if (!value) continue;
    store.set(storeKey, encryptSecret(value));
  }
}

function encryptSecret(value) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Secure credential storage is unavailable on this Mac.");
  }
  return safeStorage.encryptString(value).toString("base64");
}

function decryptSecret(value) {
  if (!value) return null;
  try {
    return safeStorage.decryptString(Buffer.from(value, "base64"));
  } catch {
    return null;
  }
}

/**
 * Named API keys the user saved for agents. Values are encrypted with
 * safeStorage, apart from the index of names, env vars, and hosts.
 */
const secretVault = createSecretVault({
  readIndex: () => store.get("secrets.index", []),
  writeIndex: (entries) => store.set("secrets.index", entries),
  readValue: (name) => decryptSecret(store.get(`secrets.values.${name}`, null)),
  writeValue: (name, value) => store.set(`secrets.values.${name}`, encryptSecret(value)),
  deleteValue: (name) => store.delete(`secrets.values.${name}`),
});

/** Threads that run on the user's own E2B machines. */
const cloud = createCloudMain({
  ipcMain,
  dir: join(app.getPath("userData"), "cloud"),
  vault: secretVault,
  terminals: {
    startRemote({ id, sender, pty }) {
      codeTerminalSenders.set(id, sender);
      killTerminalsWithOwner(sender);
      codeTerminals.start({ id, pty });
    },
  },
  log: (event, details) => lifecycleLog.write(event, details),
  notify: (channel, payload = {}) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  },
});

function browserUseEnabled() {
  return store.get("browser.enabled", false) === true;
}

/** Computer use: agents may control other apps on this Mac through Cua Driver. Off unless the user turns it on. */
function computerUseEnabled() {
  return process.platform === "darwin" && store.get("computer.desktopEnabled", false) === true;
}

/** Settings' view of computer use: the saved switch plus what macOS has granted. */
async function computerUseState() {
  const cua = await cuaBrowser.status();
  return {
    enabled: computerUseEnabled(),
    available: Boolean(cua.available),
    ready: Boolean(cua.ready),
    permissions: cua.permissions || null,
    error: cua.error || "",
  };
}

async function setComputerUse(_event, request = {}) {
  if (request.enabled === true) store.set("computer.desktopEnabled", true);
  else {
    store.delete("computer.desktopEnabled");
    // Browser Use's Chrome fallback may still need the driver; stop it only when nothing else does.
    if (!browserUseEnabled()) await cuaBrowser.stop();
  }
  return computerUseState();
}

/** Browser tools plus computer use, whichever the user turned on. */
async function runToolRuntime(request, userChrome) {
  const browser = browserUseEnabled() ? (useBrowserHarness ? browserHarness : browserBackend === "outpost" ? await outpostBrowserRuntime(request, userChrome) : await cuaBrowser.runtime()) : null;
  const desktop = await cuaBrowser.desktopRuntime();
  const computerUse = desktop ? (desktop.ready ? "on" : desktop.reason) : "off";
  if (!desktop?.ready) return { runtime: browser, computerUse };
  return { runtime: browser ? combineComputerRuntime(browser, desktop) : desktop, computerUse };
}

async function prepareRunBrowserDefinitions(request, definitions = []) {
  return withRunSearchDefinitions(request, definitions);
}

function readPiSecret(providerId) {
  const id = migrateProviderId(providerId);
  const credential = decryptSecret(store.get(`ai.${id}.credential`, null));
  if (credential) {
    try {
      return credential.startsWith("{") ? JSON.parse(credential) : credential;
    } catch {
      return credential;
    }
  }
  return envApiKey(id) || decryptSecret(store.get(`ai.${id}ApiKey`, null));
}

function writePiSecret(providerId, credential) {
  const id = migrateProviderId(providerId);
  const serialized = typeof credential === "string" ? credential : serializePiCredential(credential);
  if (credential?.type === "api_key" && credential.key && !credential.env) {
    store.set(`ai.${id}ApiKey`, encryptSecret(credential.key));
    store.delete(`ai.${id}.credential`);
    return;
  }
  if (serialized) store.set(`ai.${id}.credential`, encryptSecret(serialized));
}

function deletePiSecret(providerId) {
  const id = migrateProviderId(providerId);
  store.delete(`ai.${id}ApiKey`);
  store.delete(`ai.${id}.credential`);
  void cloud.service.forgetPiKey(id);
}

function listPiSecretIds() {
  return FEATURED_PROVIDER_IDS.filter((id) => Boolean(readPiSecret(id)));
}

/** Drops a Sign in with ChatGPT token saved under `openai`, which now takes API keys only. */
function discardRetiredOpenAiSignIn() {
  const saved = decryptSecret(store.get("ai.openai.credential", null));
  let credential = null;
  try {
    credential = saved?.startsWith("{") ? JSON.parse(saved) : null;
  } catch {
    credential = null;
  }
  const retired = retiredOpenAiSignIn({
    credential,
    hasApiKey: Boolean(store.get("ai.openaiApiKey", null)),
    providerId: store.get("ai.provider", null),
  });
  if (!retired) return;
  store.delete("ai.openai.credential");
  if (retired.providerId !== store.get("ai.provider", null)) {
    store.set("ai.provider", retired.providerId);
    store.delete("ai.model");
  }
}

async function ensurePiHost() {
  if (!piHostPromise) {
    discardRetiredOpenAiSignIn();
    piHostPromise = Promise.resolve().then(() => createPiHost({
      userDataPath: app.getPath("userData"),
      getProviderId: () => migrateProviderId(store.get("ai.provider", "openai-codex")),
      setProviderId: (id) => store.set("ai.provider", migrateProviderId(id)),
      getModel: () => store.get("ai.model", null),
      setModel: (model) => store.set("ai.model", model),
      readSecret: readPiSecret,
      writeSecret: writePiSecret,
      deleteSecret: deletePiSecret,
      listSecretIds: listPiSecretIds,
      openExternal: (url) => shell.openExternal(url),
    }));
  }
  return piHostPromise;
}

/** Which version each Claude Code model choice resolves to, asked of the user's `claude`. */
const readClaudeCodeModelNames = createClaudeCodeModelNamesReader({ appVersion: app.getVersion() });
/** The user's own `claude`, checked through its own `claude auth status`. */
const claudeCodeStatus = createClaudeCodeStatusCache({
  read: () => readClaudeCodeStatus({ readModelNames: readClaudeCodeModelNames }),
});
/** Keeps that `claude` current with its own `claude update`, never mid-run. */
const claudeCodeUpdater = createClaudeCodeUpdater({
  status: claudeCodeStatus,
  isBusy: () => [...activeRuns.values()].some((run) => run.claudeCode),
});

/**
 * ChatGPT sign-in runs on the user's installed Codex through one shared app
 * server. Codex keeps its sign-in and sessions under Outpost's app data, apart
 * from the user's own `~/.codex`, and lists the account's models itself.
 */
const codexClient = createCodexAppServer({
  codexHome: codexHomeDir(app.getPath("userData")),
  clientInfo: { name: APP_SLUG, title: APP_NAME, version: app.getVersion() },
});
const codexStatus = createCodexStatusCache({
  read: () => readCodexStatus({ client: codexClient, executable: resolveCodexExecutable(), readVersion: readCodexVersion }),
  retained: {
    load: () => store.get("codex.models", []),
    save: (models) => store.set("codex.models", models),
  },
});
/** Keeps that Codex current with its own `codex update`, so models that need a newer Codex appear. */
const codexUpdater = createCodexUpdater({
  status: codexStatus,
  // Codex the user never signed in to from Outpost is theirs to update.
  isBusy: async ({ executable, signedIn }) => !signedIn || codexClient.isBusy() || await codexDaemonRunning({ executable }),
});

const grok = createGrokProvider({
  readKey: () => decryptSecret(store.get("grok.credential", null)),
  saveKey: key => store.set("grok.credential", encryptSecret(key)),
  clearKey: () => store.delete("grok.credential"),
  openExternal: url => shell.openExternal(url),
  cachedModels: store.get("grok.models", []),
  cache: models => store.set("grok.models", models),
});

const antigravityRelease = managedAntigravityRelease(app.getPath("userData"));
let antigravityStatus = { models: [], canInstall: Boolean(antigravityRelease) };
let antigravityTask = null;
let antigravitySetup = null;
let antigravityCheckedAt = 0;
/** While Google sign-in waits, sends the code the user pastes from Google's page. */
let submitAntigravityCode = null;

async function checkAntigravity({ force = false, action } = {}) {
  if (antigravityTask) {
    if (!action) return antigravitySetup ? undefined : antigravityTask.catch(() => {});
    await antigravityTask.catch(() => {});
    return checkAntigravity({ force, action });
  }
  if (!action && !force && Date.now() - antigravityCheckedAt < 60_000) return;
  antigravitySetup = action ? new AbortController() : null;
  const signal = antigravitySetup?.signal;
  antigravityTask = (async () => {
    let executable = await resolveAntigravityExecutable(process.env, antigravityRelease?.path);
    const userDataPath = app.getPath("userData");
    const canInstall = Boolean(antigravityRelease) && !process.env.ORBIT_AGY_PATH;
    try {
      if (!action && (!executable || !store.get("antigravity.connected", false))) {
        antigravityStatus = { installed: Boolean(executable), canInstall, models: [] };
        return;
      }
      if (!executable && action === "login" && canInstall) {
        executable = await installAntigravity(antigravityRelease, {
          signal,
          validate: (path) => antigravityAccount({ executable: path, userDataPath }, { signal }),
        });
      }
      const account = await antigravityAccount({ executable, userDataPath }, {
        action,
        signal,
        openExternal: action === "login" ? (url) => shell.openExternal(url) : undefined,
        onCodeRequest: (submit) => { submitAntigravityCode = submit; },
      });
      antigravityStatus = { ...account, executable, canInstall };
      if (action) store.set("antigravity.connected", account.models.length > 0);
    } catch (error) {
      if (!action || action === "login") antigravityStatus = { executable, installed: Boolean(executable), canInstall, models: [], error: error.message };
      if (action) throw error;
    } finally {
      submitAntigravityCode = null;
      antigravityCheckedAt = Date.now();
    }
  })();
  try {
    await antigravityTask;
  } finally {
    antigravityTask = null;
    antigravitySetup = null;
  }
}

async function refreshPiSnapshot({ force = false } = {}) {
  const [snapshot] = await Promise.all([
    refreshProviderStatus({
      force,
      claudeCodeStatus,
      readPiSnapshot: async () => {
        const host = await ensurePiHost();
        if (!force) host.revalidateCatalogs();
        return force ? host.refresh({ force: true }) : host.snapshot();
      },
    }),
    codexStatus.refresh({ force }),
    checkAntigravity({ force }),
    grok.refresh({ force }),
  ]);
  piSnapshot = snapshot;
  return piSnapshot;
}

/** Codex's model choices when it is signed in, for model selection beside Pi. */
function codexGroups() {
  return codexProviderGroups(codexStatus.current());
}

/** The composer option for one Codex model: its efforts and speed tiers. */
function codexModelOption(model) {
  return codexGroups()[0]?.models?.find((option) => option.value === model) || {};
}

/**
 * One short no-tools answer for side jobs (titles, commit messages, reviews,
 * memory). ChatGPT side jobs run on Codex; every other provider on Pi.
 */
async function completeText(options = {}) {
  if (options.providerId === "grok-build" || isAntigravityProvider(options.providerId)) throw new Error("Choose a model that supports background text generation.");
  if (isCodexProvider(options.providerId)) return (await loadCodexSessionModule()).completeWithCodex({ client: codexClient, ...options });
  return (await ensurePiHost()).complete(options);
}

function modelProviderApiKey(providerId) {
  const secret = readPiSecret(providerId);
  if (typeof secret === "string") return secret;
  return secret?.key || "";
}

function aiProviderStatus() {
  const selection = {
    providerId: migrateProviderId(store.get("ai.provider", piSnapshot.providerId || "openai-codex")),
    model: store.get("ai.model", piSnapshot.model),
  };
  const pi = piProviderStatusShape({
    ...piSnapshot,
    ...selection,
  });
  return grok.status(withAntigravityStatus(withClaudeCodeStatus(
    withCodexStatus(pi, { ...codexStatus.current(), update: codexUpdater.state() }, selection),
    { ...claudeCodeStatus.current(), update: claudeCodeUpdater.state() },
    selection,
  ), antigravityStatus, selection), selection);
}

function withRunSearchDefinitions(request, definitions = []) {
  const runtime = aiProviderRuntimeFor(request);
  return omitSubstituteSearchDefinitions(mergeSearchProviderDefinitions(definitions, searchProviderDefinitions({
    providerId: runtime.providerId,
  })), {
    providerId: runtime.providerId,
    capabilities: request.capabilities,
  });
}

function aiProviderRuntime() {
  return aiProviderRuntimeFor();
}

function aiProviderRuntimeFor(request = {}) {
  const status = aiProviderStatus();
  const requestedProviderId = String(request.providerId || "").trim();
  const providerId = requestedProviderId ? providerDefinition(requestedProviderId).value : status.providerId;
  const provider = providerDefinition(providerId);
  if (isAntigravityProvider(providerId) && antigravitySetup) throw new Error("Wait for Antigravity account setup to finish.");
  const group = (status.providerGroups || []).find((item) => item.id === providerId);
  const models = group?.models?.length ? group.models : (status.models || []);
  const requestedModel = request.model || status.model;
  const model = models.some((option) => option.value === requestedModel)
    ? requestedModel
    : (models[0]?.value || status.model || null);
  if (!providerReadyToRun(status, providerId)) {
    if (isAntigravityProvider(providerId)) throw new Error(status.antigravity.error || "Sign in to Google Antigravity in Settings, then try again.");
    throw new Error(isCodexProvider(providerId) ? codexNotReadyMessage(codexStatus.current()) : providerNotReadyMessage(providerId, provider.label, status.claudeCode));
  }
  return {
    providerId,
    model,
    models,
    catalog: models,
    apiKey: providerId === "grok-build" ? "" : modelProviderApiKey(providerId),
    baseUrl: provider.baseUrl,
    providerPreferences: null,
  };
}

function computerStatus() {
  return browserUseStatusShape({
    enabled: browserUseEnabled(),
    ready: true,
    busy: outpostBrowser.service.list().busy,
    activeBotName: activeComputerRun?.botName || null,
  });
}

async function liveComputerStatus() {
  const status = computerStatus();
  if (!status.configured) return status;
  return { ...status, computerStatus: "running" };
}

/**
 * Sandboxed preloads cannot require node:os or see app.isPackaged, so main hands
 * these over as process arguments the preload reads back out of process.argv.
 */
function preloadArguments() {
  return [`--outpost-home-directory=${app.getPath("home")}`, ...(app.isPackaged ? [] : ["--outpost-development-build"])];
}

/**
 * Logs how the main window's page changes, and keeps it on Outpost: a stray navigation
 * to another site would unload the app and interrupt every running agent.
 */
function watchMainWindowLifecycle(win, devUrl) {
  const contents = win.webContents;
  const appOrigin = devUrl ? new URL(devUrl).origin : "file://";
  const onApp = (url) => (devUrl ? String(url).startsWith(appOrigin) : String(url).startsWith("file:"));
  const log = (event, details = {}) => lifecycleLog.write(`window.${event}`, { windowId: win.id, ...details });
  log("created");
  contents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) log("navigating", { url: details.url, initiator: details.initiator?.url || "" });
  });
  contents.on("will-navigate", (event, legacyUrl) => {
    const url = event.url || legacyUrl || "";
    if (onApp(url)) return;
    event.preventDefault();
    log("navigation-blocked", { url });
  });
  contents.on("did-finish-load", () => log("loaded", { url: contents.getURL() }));
  contents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    if (isMainFrame) log("load-failed", { code, description, url });
  });
  contents.on("render-process-gone", (_event, details) => log("renderer-gone", { reason: details.reason, exitCode: details.exitCode }));
  recoverWindowRenderer(win, { log, isQuitting: () => appQuitting });
  contents.on("unresponsive", () => log("unresponsive"));
  contents.on("responsive", () => log("responsive"));
  win.on("close", () => log("closing"));
  win.on("closed", () => log("closed"));
}

const CODE_BROWSER_PARTITION = "persist:orbit-code-browser";

/** Which renderer <webview>s may attach: browser pane tabs on any web page. */
function allowedWebviewAttach(params = {}) {
  if (params.partition === CODE_BROWSER_PARTITION) return /^https?:\/\//i.test(params.src || "");
  return false;
}

/** `show: false` opens the window in the background, for a phone that connects while it is closed. */
function createWindow({ show = true } = {}) {
  const win = new BrowserWindow({
    show,
    width: 1460,
    height: 920,
    minWidth: 1040,
    minHeight: 680,
    backgroundColor: "#101010",
    title: APP_NAME,
    icon: currentAppIcon(),
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 20, y: 16 },
    webPreferences: {
      preload: join(currentDir, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
      additionalArguments: preloadArguments(),
    },
  });

  win.webContents.on("will-attach-webview", (event, preferences, params) => {
    if (!allowedWebviewAttach(params)) {
      event.preventDefault();
      return;
    }
    delete preferences.preload;
    preferences.nodeIntegration = false;
    preferences.contextIsolation = true;
    preferences.sandbox = true;
  });
  // Pane webviews allow popups so page-opened windows reach Outpost: sign-in popups open as real popup
  // windows and other new windows as pane tabs. Until the pane registers a guest, which installs the
  // handler that does that, its popups are refused rather than opened natively.
  win.webContents.on("did-attach-webview", (_event, guest) => {
    guest.setWindowOpenHandler(() => ({ action: "deny" }));
    browserPane?.attachGuest(guest);
  });

  const devUrl = process.env.ORBIT_DEV_URL;
  if (devUrl) {
    win.loadURL(devUrl);
  } else {
    win.loadFile(join(currentDir, "../dist/client/index.html"));
  }
  watchMainWindowLifecycle(win, devUrl);
  remoteMain.watchWindow(win);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow = win;
  win.webContents.on("did-navigate", () => chatMedia.clear());
  win.webContents.on("destroyed", () => chatMedia.clear());
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });
  return win;
}

async function mutateMits(operation) {
  const result = await operation();
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send("outpost:refresh-mits");
  return result;
}

function recentCodeFolders() {
  return normalizeRecentFolders(store.get("code.recentFolders", []));
}

function sendMenuAction(type, payload = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("outpost:menu-action", { type, ...payload });
}

const PANE_MENU_ACTIONS = new Set([MENU_ACTIONS.CLOSE, MENU_ACTIONS.ZOOM_IN, MENU_ACTIONS.ZOOM_OUT, MENU_ACTIONS.ZOOM_RESET]);

function refreshAppMenu() {
  const template = buildAppMenuTemplate({
    platform: process.platform,
    // Close and zoom act on a focused inline browser page; Close with focus in the pane's bar closes that tab in the renderer.
    onAction: (type, payload) => {
      if (type === MENU_ACTIONS.CHECK_FOR_UPDATES) {
        void checkForUpdatesFromMenu();
        return;
      }
      if (PANE_MENU_ACTIONS.has(type) && browserPane) {
        void browserPane.menuAction(type, () => sendMenuAction(type, payload));
        return;
      }
      sendMenuAction(type, payload);
    },
    recentFolders: recentCodeFolders(),
    dev: !app.isPackaged,
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function recordRecentCodeFolder(folder) {
  const path = String(folder || "").trim();
  if (!path) return;
  store.set("code.recentFolders", pushRecentFolder(recentCodeFolders(), path));
  refreshAppMenu();
}

async function loginStatus() {
  const computer = await liveComputerStatus();
  const status = aiProviderStatus();
  return {
    available: hasConnectedAiProvider(status) || computer.configured,
    signedIn: hasConnectedAiProvider(status),
    label: hasConnectedAiProvider(status) ? status.providerLabel : (computer.configured ? computer.label : "Connect a model provider in Settings"),
    computer,
  };
}

const botEventCoalescers = new WeakMap();

function emit(win, payload) {
  let coalescer = botEventCoalescers.get(win);
  if (!coalescer) {
    coalescer = createEventCoalescer({
      deliver: (event) => {
        const stamped = runJournal.record(event);
        if (!win.isDestroyed()) win.webContents.send("outpost:bot-event", stamped);
      },
    });
    botEventCoalescers.set(win, coalescer);
  }
  coalescer.emit(payload);
}

function emitSkillAudits(forward, skillAudits = []) {
  for (const audit of skillAudits) {
    const loaded = audit.status === "loaded";
    if (loaded && audit.selection === "always") continue;
    forward({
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

/**
 * The Approve for me reviewer for one run, on the side-job models. Null when
 * no provider other than Claude Code is connected; then the user is asked.
 */
function permissionReviewerFor(request, runtime, workingDirectory, signal) {
  return createPermissionReviewer({
    request,
    cwd: workingDirectory,
    signal,
    runtimes: isAntigravityProvider(runtime.providerId) ? [] : permissionReviewRuntimes({ providerId: runtime.providerId, model: request.model || runtime.model, status: aiProviderStatus() }),
    complete: completeText,
  });
}

const backgroundText = {
  getRegistry: () => workspaceProviderRegistry,
  complete: completeText,
  getProviderId: () => memoryPassProviderId(aiProviderStatus()),
  listModels: async (providerId) => (isCodexProvider(providerId)
    ? (codexStatus.current().models || []).map((model) => ({ id: model.id || model.model }))
    : (await ensurePiHost()).modelRuntime.getModels(providerId) || []),
  loadUsage: () => codexUsage(),
};
const workLog = createWorkLog({
  ...backgroundText,
  imageDirectory: join(profileDirectory, "work-log-images"),
  iconFor: createFolderIcons({ shrink(bytes) {
    const image = nativeImage.createFromBuffer(bytes);
    return image.isEmpty() ? null : image.resize({ width: 64 }).toPNG();
  } }),
  async changedFiles(checkpoint) {
    if (!checkpoint) return null;
    const files = await treeDiff(checkpoint.root, checkpoint.before, checkpoint.after);
    return { root: checkpoint.root, paths: files.map((file) => file.path) };
  },
  onChange() {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("outpost:log-changed");
  },
});
const memoryPasses = createMemoryPasses({
  ...backgroundText,
  routinesFor: async (scope) => routinesForScope(await workspaceState.loadRoutines(), scope),
});

/**
 * Checks the reply's inline canvas blocks before the run reports completion,
 * and has the run's own model fix a failing block once. A Claude Code run
 * repairs through Claude Code, so it never borrows another provider. Fixes
 * are sent to the chat as one revision, so the user never sees the broken
 * block.
 */
async function repairReplyCanvases({ finalResponse, runtime, request, signal, forward }) {
  if (!/(`{3,}|~{3,})[ \t]*canvas\b/i.test(String(finalResponse || ""))) return null;
  const model = request.model || runtime.model;
  const complete = isClaudeCodeProvider(runtime.providerId)
    ? async (options) => (await loadClaudeCodeSessionModule()).completeWithClaudeCode({ ...options, model, executablePath: claudeCodeStatus.current().executable, appVersion: app.getVersion() })
    : (options) => completeText({ providerId: runtime.providerId, model, ...options });
  const result = await repairInlineCanvases({
    text: finalResponse,
    check: (source) => canvasManager.checkInline(source),
    complete,
    declarationsFor: canvasDeclarationsFor,
    signal,
    onPhase: (phase) => forward({ type: "run.phase", phase }),
  });
  if (result.replacements.length) forward({ type: "run.reply.revised", replacements: result.replacements });
  if (result.failures.length) lifecycleLog.write("run.inline-canvas-failed", { runId: request.runId, blocks: result.failures.length });
  return result;
}

async function queueLearningReview(win, request, finalResponse, runtime, skillUsage) {
  if (skillUsage?.learningHandled()) return;
  const reviewProviderId = isAntigravityProvider(runtime.providerId) ? "" : sideJobProviderId(runtime.providerId, aiProviderStatus());
  if (!reviewProviderId) return;
  let reviewRuntime;
  try {
    reviewRuntime = reviewProviderId === runtime.providerId ? runtime : aiProviderRuntimeFor({ providerId: reviewProviderId });
  } catch {
    return;
  }
  void reviewCompletedRun({
    request,
    finalResponse,
    aiRuntime: reviewRuntime,
    registry: workspaceProviderRegistry,
    skillEditor,
    usedSkills: skillUsage?.usedSkills() || [],
    editedSkill: Boolean(skillUsage?.editedSkill()),
    learningHandled: Boolean(skillUsage?.learningHandled()),
    workingDirectory: resolveRuntimeWorkingDirectory({
      userDataPath: app.getPath("userData"),
      requestedPath: request.workingDirectory,
      ownerId: request.botId,
    }),
    complete: completeText,
    runAgent: async (options) => {
      if (isCodexProvider(options.request?.providerId)) {
        const { runCodexAgent } = await loadCodexSessionModule();
        return runCodexAgent({ ...options, client: codexClient, userDataPath: app.getPath("userData"), modelOption: codexModelOption(options.request?.model) });
      }
      const [host, { runPiAgent }] = await Promise.all([ensurePiHost(), loadPiSessionModule()]);
      return runPiAgent({
        ...options,
        userDataPath: app.getPath("userData"),
        modelRuntime: host.modelRuntime,
        credentials: host.credentials,
        persistSession: false,
        includeBuiltins: false,
      });
    },
    onProposal: (proposal) => emit(win, {
      type: "workspace.learning.proposal.created",
      runId: request.runId,
      botId: request.botId,
      proposal,
    }),
  }).catch((error) => {
    console.warn("Outpost learning review failed:", error.message);
  });
}

/** In-flight Pi suggestion requests, by conversation. A newer run on the conversation cancels its older one. */
const pendingPiPromptSuggestions = new Map();

function emitPromptSuggestion(win, request, runId, suggestion) {
  if (!suggestion || win.isDestroyed()) return;
  // No `runId` on purpose: the run has finished, so this stays out of its journal.
  emit(win, { type: "composer.suggestion", botId: request.botId, replyRunId: runId, suggestion });
}

function cancelPiPromptSuggestion(conversationId) {
  pendingPiPromptSuggestions.get(conversationId)?.abort();
  pendingPiPromptSuggestions.delete(conversationId);
}

/**
 * Asks a cheap model on the run's account for the user's likely next message, from
 * their last message and the end of the reply. Claude Code threads use Claude
 * Code's own suggestions instead. A newer run in the chat cancels it.
 */
function queuePromptSuggestion(win, request, runId, finalResponse, runtime) {
  const conversationId = request.botId || runId;
  cancelPiPromptSuggestion(conversationId);
  const runtimes = promptSuggestionRuntimes({ providerId: runtime.providerId });
  if (!runtimes.length) return;
  const controller = new AbortController();
  pendingPiPromptSuggestions.set(conversationId, controller);
  void predictNextPrompt({ prompt: request.prompt, reply: finalResponse, runtimes, complete: completeText, signal: controller.signal })
    .then((suggestion) => {
      if (!controller.signal.aborted) emitPromptSuggestion(win, request, runId, suggestion);
    })
    .catch((error) => {
      if (!controller.signal.aborted) console.warn("Outpost suggested reply failed:", error.message);
    })
    .finally(() => {
      if (pendingPiPromptSuggestions.get(conversationId) === controller) pendingPiPromptSuggestions.delete(conversationId);
    });
}

/**
 * Outpost's browser tools for one run. The Cua Chrome fallback and shared Chrome
 * tabs attach only when the user's message asks for Chrome.
 */
async function outpostBrowserRuntime(request, userChrome) {
  const runtime = createBrowserToolRuntime(outpostBrowser.service, {
    scope: request.browserScope || request.botId,
    // Chats in one folder share its pane but not script globals or the one-script lock.
    sandbox: request.browserSandbox || request.browserScope || request.botId,
    scriptRunner: browserScriptRunner,
    userChrome,
    turn: request.runId,
    mediaDirectory: () => imageLibraryDirs(app.getPath("userData")).media,
    encodeProofVideo,
  });
  // A side panel chat ("prefer") works in the user's own Chrome tabs, so the separate Cua browser stays off.
  return userChrome === true ? combineBrowserRuntimes(runtime, compactCuaRuntime(await cuaBrowser.runtime())) : runtime;
}

const pendingProofEncodes = new Map();
const PROOF_ENCODE_TIMEOUT_MS = 120000;
ipcMain.on("outpost:proof-encoded", (event, id, result) => {
  const pending = pendingProofEncodes.get(id);
  if (!pending || event.sender !== pending.sender) return;
  pendingProofEncodes.delete(id);
  clearTimeout(pending.timer);
  if (result?.ok) pending.resolve(result);
  else pending.reject(new Error(result?.error || "The clip could not be encoded."));
});

/**
 * Encodes a recorded proof clip in Outpost's window, which has the browser's video encoder.
 * See src/proofEncoder.js.
 */
function encodeProofVideo(job) {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return Promise.reject(new Error("Open Outpost's window to save a recorded clip."));
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingProofEncodes.delete(id);
      reject(new Error("Encoding the clip took too long."));
    }, PROOF_ENCODE_TIMEOUT_MS);
    pendingProofEncodes.set(id, { sender: win.webContents, resolve, reject, timer });
    win.webContents.send("outpost:proof-encode", { id, job });
  });
}

/** Registered before any setup so a stop pressed while the run prepares still reaches it. */
function registerRun(runId) {
  const controller = new AbortController();
  const handle = { controller, abort: () => controller.abort() };
  activeRuns.set(runId, handle);
  return handle;
}

/**
 * Deletes session files and generated images that no saved chat points at,
 * after startup settles and then once a day while Outpost stays open.
 */
function scheduleChatStorageSweep() {
  const sweep = () => runChatStorageSweepWorker({ userDataPath: app.getPath("userData") })
    .then((result) => {
      if (result.sessions.length || result.images.length || result.orphanChunks?.length) {
        lifecycleLog.write("storage.swept", {
          sessions: result.sessions.length,
          images: result.images.length,
          orphanChunks: result.orphanChunks?.length || 0,
          bytes: result.bytes,
        });
      }
    })
    .catch((error) => console.warn("Outpost chat storage cleanup failed:", error.message));
  const trimBrowser = () => trimBrowserStorage(session.fromPartition(BROWSER_PARTITION))
    .then((trimmed) => { if (trimmed.length) lifecycleLog.write("storage.browser-trimmed", { trimmed }); })
    .catch((error) => console.warn("Outpost browser storage cleanup failed:", error.message));
  const run = () => { sweep(); trimBrowser(); };
  setTimeout(() => {
    run();
    setInterval(run, SWEEP_INTERVAL_MS).unref();
  }, CHAT_STORAGE_SWEEP_DELAY_MS).unref();
}

const listOpenRouterImageModels = createOpenRouterImageCatalog();

/** Route image jobs independently of the model answering the chat. */
async function imageRuntimeFor({ request, chatProvider, handle, workingDirectory, images, host }) {
  const userDataPath = app.getPath("userData");
  const outputDir = imageOutputDir({ userDataPath });
  const status = aiProviderStatus();
  const backends = {};
  if (providerReadyToRun(status, CODEX_PROVIDER_ID)) {
    backends[CODEX_PROVIDER_ID] = async ({ prompt, images, signal }) => {
      let path = "";
      const models = codexGroups()[0]?.models.filter(({ supportsImageInput }) => supportsImageInput !== false) || [];
      const model = (models.find(({ isDefault }) => isDefault) || models[0])?.value;
      const { runCodexAgent } = await loadCodexSessionModule();
      await runCodexAgent({
        client: codexClient,
        userDataPath,
        workingDirectory: resolveRuntimeWorkingDirectory({ userDataPath, purpose: "system" }),
        request: { prompt, images, model },
        systemPrompt: "You generate images using the native image tool.",
        includeBuiltins: false,
        nativeImages: true,
        persistSession: false,
        imageOutputDir: outputDir,
        signal,
        onEvent: ({ type, activity }) => {
          if (type === "activity" && activity?.status === "completed" && activity.image?.path) path ||= activity.image.path;
        },
      });
      return path;
    };
  }
  if (providerReadyToRun(status, ANTIGRAVITY_PROVIDER.value) && !antigravitySetup) {
    // AGY gets the raw request and builds its own turn around its native tool's arguments.
    backends[ANTIGRAVITY_PROVIDER.value] = async ({ imagePrompt, size, background, filename, images, signal }) => {
      if (antigravitySetup || !antigravityStatus.models.length) throw new Error("Connect Google Antigravity before trying again.");
      handle.antigravityImage = true;
      try {
        return await generateAntigravityImage({
          userDataPath, executable: antigravityStatus.executable, outputDir, prompt: imagePrompt, size, background, filename, images, signal,
        });
      } finally {
        handle.antigravityImage = false;
      }
    };
  }
  if (providerReadyToRun(status, "openrouter")) {
    backends.openrouter = async (options) => {
      const selected = normalizeOpenRouterImageModel(request.openRouterImageModel);
      const { models } = await listOpenRouterImageModels();
      const model = models.find(({ value }) => value === selected);
      if (!model) throw new Error("The saved OpenRouter image model is unavailable. Choose another in Settings › Models.");
      return generateOpenRouterImage({ ...options, model, apiKey: modelProviderApiKey("openrouter"), outputDir });
    };
  }
  let fallback = null;
  if ((!request.imageProvider || request.imageProvider === "auto") && !backends[CODEX_PROVIDER_ID] && !backends[ANTIGRAVITY_PROVIDER.value]) {
    try {
      fallback = createConnectedImageGenerationRuntime({
        modelRuntime: (host || await ensurePiHost()).modelRuntime,
        outputDir,
        projectDir: workingDirectory,
      });
    } catch {
      // Chats still work without an image provider.
    }
  }
  return createRoutedImageRuntime({ preferred: request.imageProvider, chatProvider, backends, fallback, images });
}

/** ChatGPT makes sounds for chats on any model, so the tool only needs Codex signed in. */
function soundRuntime() {
  if (!providerReadyToRun(aiProviderStatus(), CODEX_PROVIDER_ID)) return null;
  const userDataPath = app.getPath("userData");
  return createSoundGenerationRuntime({
    client: codexClient,
    cwd: resolveRuntimeWorkingDirectory({ userDataPath, purpose: "system" }),
    outputDir: soundOutputDir({ userDataPath }),
  });
}

async function runPiBot(event, request, handle = registerRun(request.runId)) {
  const win = BrowserWindow.fromWebContents(event.sender);
  const runId = request.runId;
  const { controller } = handle;
  const runtime = aiProviderRuntimeFor(request);
  const skillUsage = createSkillUsageTracker({ skillLibrary: request.skillLibrary, skillAudits: request.skillAudits });
  // Saved secret values are replaced in every event before it reaches the transcript.
  const secrets = await prepareRunSecrets({ vault: secretVault, onEvent: (payload) => forward(payload), request, cloud: Boolean(cloudWorktree(request)) });
  let waiting = false;
  let browserReply = "";
  const forward = secrets.redactEvents((payload) => {
    if (payload.type === "prompt.choice" || payload.type === "prompt.secret") waiting = true;
    if (isRunProgressEvent(payload)) handle.progressed = true;
    skillUsage.observe(payload);
    // An image the agent viewed is saved to the media store now, so the renderer gets a small file URL, not the bytes.
    emit(win, { runId, ...(payload?.activity?.dataUrl ? workspaceMedia.compact(payload) : payload) });
  });
  const modelCatalog = aiProviderStatus().providerGroups;
  const dataSession = handle.dataSession ??= createDataSession(request, (args, token) => workspaceProviderRegistry.projectData(args, token));
  const workspace = workspaceSessionFromRequest(request, forward, modelCatalog, canvasManager, workspaceSkillAuthor, agentCanvasPublisher, null, skillEditor, null, dataSession);
  const workingDirectory = resolveRuntimeWorkingDirectory({
    userDataPath: app.getPath("userData"),
    requestedPath: request.workingDirectory,
    ownerId: request.botId,
  });
  let mcpRuntime = null;
  // Code runs snapshot the folder before and after so an edited reply can undo its file changes.
  const fileCheckpoint = isFolderRun(request) ? beginFileCheckpoint(workingDirectory, runId) : null;
  const finishFileCheckpoint = async () => (await (await fileCheckpoint)?.finish()) || null;

  try {
    controller.signal.throwIfAborted();
    emit(win, { runId, type: "run.started" });
    await dataSession.start();
    emitSkillAudits(forward, request.skillAudits);
    if (request.mcpDefinitions?.length) {
      mcpRuntime = await createMcpToolRuntime(request.mcpDefinitions, {
        onAuthRequired: (payload) => forward({ type: "connector.install_requested", ...payload }),
      });
      mcpToolCatalog().record(mcpRuntime.tools);
    }
    const claudeCode = isClaudeCodeProvider(runtime.providerId);
    const codex = isCodexProvider(runtime.providerId);
    const antigravity = isAntigravityProvider(runtime.providerId);
    handle.antigravity = antigravity;
    handle.claudeCode = claudeCode;
    if (request.botId) cancelPiPromptSuggestion(request.botId);
    const cloudTree = cloudWorktree(request);
    const grokBuild = runtime.providerId === "grok-build";
    if (cloudTree && (antigravity || grokBuild)) throw new Error(CLOUD_PROVIDER_MESSAGE);
    const verifyPreview = (url) => outpostBrowser.service.verifyPreview(runId, request.browserSandbox, url);
    const cloudRun = cloudTree ? await cloud.runOptions(cloudTree, { runId, request: { ...handle.request, providerId: runtime.providerId }, onPreview: verifyPreview }) : null;
    const suggestReply = !request.scheduledRun && promptSuggestionsEnabledFor(request.promptSuggestions);
    const host = claudeCode || codex || antigravity || grokBuild ? null : await ensurePiHost();
    const runAgent = antigravity
      ? (await loadAntigravitySessionModule()).runAntigravityAgent
      : grokBuild ? grok.run
      : cloudRun
        ? (await import("./cloud/cloud-agent.mjs")).runCloudAgent
      : claudeCode
        ? (await loadClaudeCodeSessionModule()).runClaudeCodeAgent
        : codex
          ? (await loadCodexSessionModule()).runCodexAgent
          : (await loadPiSessionModule()).runPiAgent;
    // "prefer": the message came from the Chrome side panel, so browser work happens in the user's Chrome.
    const userChrome = request.chromePanel ? "prefer" : requestsUserChrome(request.prompt);
    const runModel = antigravity ? runtime.model : request.model || runtime.model;
    controller.signal.throwIfAborted();
    await fileCheckpoint;
    const images = workspaceMedia.resolveImages(request.images);
    const imageRuntime = await imageRuntimeFor({ request, chatProvider: runtime.providerId, handle, workingDirectory, images, host });
    const tools = await runToolRuntime(request, userChrome);
    const result = await runAgent({
      request: { ...request, images, browserBackend, userChrome, browserUse: browserUseEnabled(), computerUse: tools.computerUse, providerId: runtime.providerId, model: runModel, modelCatalog, secretInstructions: secrets.instructions },
      workingDirectory,
      userDataPath: app.getPath("userData"),
      ...(grokBuild ? {} : antigravity ? { executablePath: antigravityStatus.executable } : claudeCode
        ? {
            executablePath: claudeCodeStatus.current().executable,
            appVersion: app.getVersion(),
            promptSuggestions: suggestReply,
            onPromptSuggestion: (suggestion) => emitPromptSuggestion(win, request, runId, suggestion),
          }
        : codex
          ? { client: codexClient, modelOption: codexModelOption(runModel), imageOutputDir: imageOutputDir({ userDataPath: app.getPath("userData") }) }
          : { modelRuntime: host.modelRuntime, credentials: host.credentials }),
      // A run takes one media runtime. Sound needs Codex, which also makes images, so it never arrives alone.
      imageRuntime: imageRuntime ? combineToolRuntimes(imageRuntime, soundRuntime()) : undefined,
      workspaceRuntime: combineToolRuntimes(workspace, secrets.runtime, cloudRun?.previewRuntime || previewServers.runtime(request, workingDirectory, app.getPath("userData"), secrets.redactor, verifyPreview)),
      secretEnv: secrets.env,
      ...(cloudRun ? { ...cloudRun, attach: handle.cloudTurn } : {}),
      secretRedactor: secrets.redactor,
      mcpRuntime,
      browserRuntime: tools.runtime,
      bundledSkillsRoot: bundledSkillsRoot(app.getAppPath()),
      permissionMode: request.permissionMode,
      onPermissionRequest: (payload) => forward(payload),
      waitForPermission: ({ permissionId } = {}, signal = controller.signal) => toolPermissions.wait(runId, { signal, id: permissionId }),
      reviewPermission: permissionReviewerFor(request, runtime, workingDirectory, controller.signal),
      onEvent: forward,
      onSession: (sessionHandle) => {
        handle.abort = () => {
          sessionHandle.abort();
          controller.abort();
        };
        handle.steer = sessionHandle.steer;
        handle.steerDelivery = sessionHandle.steerDelivery || "immediate";
        handle.followUp = sessionHandle.followUp;
        handle.detach = sessionHandle.detach;
      },
      signal: controller.signal,
    });
    const canvasRepair = await repairReplyCanvases({ finalResponse: result.finalResponse, runtime, request, signal: controller.signal, forward }).catch(() => null);
    if (canvasRepair?.replacements.length) result.finalResponse = canvasRepair.text;
    result.finalResponse = secrets.redactor.text(result.finalResponse);
    browserReply = result.finalResponse;
    const checkpoint = await finishFileCheckpoint();
    emit(win, { runId, type: "run.completed", threadId: result.threadId, finalResponse: result.finalResponse, sessionCheckpoint: result.sessionCheckpoint, fileCheckpoint: checkpoint });
    lifecycleLog.write("run.completed", { runId });
    modelLimits.clear(runtime.providerId, request.model || runtime.model || "");
    if (suggestReply && !claudeCode) queuePromptSuggestion(win, request, runId, result.finalResponse, runtime);
    queueLearningReview(win, request, result.finalResponse, runtime, skillUsage);
    void workLog.afterRun({ request, threadId: result.threadId, finalResponse: result.finalResponse, workingDirectory, fileCheckpoint: checkpoint });
    void memoryPasses.afterRun({ request, threadId: result.threadId, finalResponse: result.finalResponse });
    return { ok: true, threadId: result.threadId, finalResponse: result.finalResponse };
  } catch (error) {
    const message = runErrorMessage(error);
    if (error?.code === "CLOUD_DETACHED") {
      handle.detached = true;
      lifecycleLog.write("run.detached", { runId });
      return { ok: false, error: message };
    }
    const usageLimit = controller.signal.aborted ? null : usageLimitFromError(error, { providerId: runtime.providerId, model: request.model || runtime.model || "" });
    if (usageLimit) return failAtUsageLimit({ win, request, handle, usageLimit, message, finishFileCheckpoint });
    // runBot retries a scheduled run that lost the network before the agent did anything, so the failure is not shown yet.
    if (handle.retryNetworkFailure && !handle.progressed && !controller.signal.aborted && isNetworkError(error)) {
      await finishFileCheckpoint();
      lifecycleLog.write("run.network-failure", { runId, error: message });
      return { ok: false, error: message, networkRetry: true };
    }
    const recoverable = error?.code === "RUN_LIMIT_REACHED";
    const mcpAuth = error?.code === "MCP_AUTH_REQUIRED";
    emit(win, { runId, type: "run.failed", error: message, fileCheckpoint: await finishFileCheckpoint(), ...(mcpAuth ? { reason: "mcp-auth" } : {}), ...(recoverable ? { reason: "run-limit", recoverable: true } : {}) });
    lifecycleLog.write("run.failed", { runId, error: message, aborted: error.name === "AbortError" });
    return { ok: false, error: message, ...(recoverable ? { reason: "run-limit", recoverable: true } : {}) };
  } finally {
    await mcpRuntime?.close();
    await outpostBrowser.service.endTurn(runId, { waiting, takeover: handle.browserTakeover, reply: browserReply });
    toolPermissions.reject(runId);
    activeRuns.delete(runId);
  }
}

/** How fallback notices name a model: "Claude Code", "Claude Code Opus", "GPT-6.1 Sol". */
function runModelLabel({ providerId, model } = {}) {
  const group = (aiProviderStatus().providerGroups || []).find((item) => item.id === providerId);
  const option = group?.models?.find((item) => item.value === model);
  if (isClaudeCodeProvider(providerId)) return !model || model === CLAUDE_CODE_DEFAULT_MODEL ? "Claude Code" : `Claude Code ${option?.label || model}`;
  return option?.label || model || group?.label || "This model";
}

function labeledModel(entry) {
  return { providerId: entry.providerId, model: entry.model || "", label: runModelLabel(entry) };
}

/** The provider and model a request will run on, or null when its provider is not ready. */
function requestRunModel(request) {
  try {
    const runtime = aiProviderRuntimeFor(request);
    return { providerId: runtime.providerId, model: request.model || runtime.model || "" };
  } catch {
    return null;
  }
}

/** The next model from Settings > Models that is connected, has usage, and can read the run's images. */
function nextUsageFallback(request, current, tried = []) {
  const status = aiProviderStatus();
  const needsVision = Boolean(request.images?.length);
  return pickFallbackModel({
    chain: request.modelFallbacks,
    current,
    tried,
    isLimited: modelLimits.limited,
    isRunnable: ({ providerId, model }) => {
      if (!providerReadyToRun(status, providerId)) return false;
      const option = (status.providerGroups || []).find((group) => group.id === providerId)?.models?.find((item) => item.value === model);
      return Boolean(option) && (!needsVision || option.supportsImageInput !== false);
    },
  });
}

/**
 * A run that hit a usage limit before doing anything returns its fallback so runBot can run it
 * there unseen. One that already wrote or used tools stops, offering "Continue with <fallback>".
 */
async function failAtUsageLimit({ win, request, handle, usageLimit, message, finishFileCheckpoint }) {
  const runId = request.runId;
  modelLimits.record(usageLimit);
  const current = { providerId: usageLimit.providerId, model: usageLimit.model };
  const fallback = handle.usageFallback?.(current) || null;
  lifecycleLog.write("run.usage-limit", { runId, providerId: current.providerId, model: current.model, scope: usageLimit.scope, resetsAt: usageLimit.resetsAt, fallback, progressed: Boolean(handle.progressed) });
  if (fallback && !handle.progressed) {
    await finishFileCheckpoint();
    return { ok: false, error: message, usageFallback: fallback, usageLimit };
  }
  const error = usageLimitFailureMessage({
    fromLabel: runModelLabel(current),
    resetsAt: usageLimit.resetsAt,
    progressed: Boolean(handle.progressed),
    fallbackLabel: fallback ? runModelLabel(fallback) : "",
    hasFallbacks: normalizeModelFallbacks(request.modelFallbacks).length > 0,
  });
  const details = { reason: "usage-limit", recoverable: Boolean(fallback), resetsAt: usageLimit.resetsAt, ...(fallback ? { fallback: labeledModel(fallback) } : {}) };
  emit(win, { runId, type: "run.failed", error, fileCheckpoint: await finishFileCheckpoint(), ...details });
  lifecycleLog.write("run.failed", { runId, error, reason: "usage-limit" });
  return { ok: false, error, ...details };
}

/**
 * Scheduled runs often start as the Mac wakes, before the network is back. When one fails on a
 * connection error before the agent did anything, it waits for the network and tries again.
 */
async function runBot(event, request, { cloudTurn = null } = {}) {
  const handle = registerRun(request.runId);
  Object.assign(handle, { request, cloudTurn });
  const win = BrowserWindow.fromWebContents(event.sender);
  const fail = (message, details = {}) => {
    emit(win, { runId: request.runId, type: "run.failed", error: message });
    lifecycleLog.write("run.failed", { runId: request.runId, error: message, ...details });
    return { ok: false, error: message };
  };
  // A cloud turn picked up after a restart already has its journal, so the thread could reattach to it.
  if (!cloudTurn) runJournal.start(request.runId, { botId: request.botId });
  // The thread keeps its own model; only this run moves when that model is out of usage.
  let runRequest = request;
  const tried = [];
  const switchModel = (from, to, resetsAt, options = {}) => {
    emit(win, modelFallbackEvent({ runId: request.runId, from: labeledModel(from), to: labeledModel(to), resetsAt, ...options }));
    lifecycleLog.write("run.model-fallback", { runId: request.runId, from, to });
    tried.push(from);
    runRequest = { ...runRequest, providerId: to.providerId, model: to.model };
  };
  // A cloud thread stays on the model the user picked: the next one may not run in the cloud.
  handle.usageFallback = (current) => (cloudWorktree(request) ? null : nextUsageFallback(runRequest, current, tried));
  const requested = cloudWorktree(request) ? null : requestRunModel(request);
  const knownLimit = requested && modelLimits.limited(requested.providerId, requested.model);
  const startOn = knownLimit && nextUsageFallback(request, requested);
  if (startOn) switchModel(requested, startOn, knownLimit.reportedResetsAt, { knownLimit: true, retryAt: knownLimit.resetsAt });
  try {
    for (let attempt = 1; ;) {
      Object.assign(handle, { progressed: false, retryNetworkFailure: Boolean(request.scheduledRun) && attempt < SCHEDULED_RUN_ATTEMPTS });
      let result;
      try {
        result = await prepareAndRunBot(event, runRequest, handle);
      } catch (error) {
        // Setup failures before the agent starts end the run like any other failure instead of rejecting the IPC call.
        if (!handle.retryNetworkFailure || handle.controller.signal.aborted || !isNetworkError(error)) return fail(runErrorMessage(error), { stage: "prepare" });
        result = { ok: false, error: runErrorMessage(error), networkRetry: true };
      }
      if (!result?.networkRetry && !result?.usageFallback) return result;
      // Stop must still reach the run while it waits, so the handle stays registered without the finished session's controls.
      Object.assign(handle, { abort: () => handle.controller.abort(), steer: undefined, followUp: undefined });
      activeRuns.set(request.runId, handle);
      if (result.usageFallback) {
        if (handle.controller.signal.aborted) return fail("Run stopped");
        switchModel(result.usageLimit, result.usageFallback, result.usageLimit.resetsAt);
        continue;
      }
      emit(win, { runId: request.runId, type: "run.phase", phase: "Waiting for network" });
      lifecycleLog.write("run.network-retry", { runId: request.runId, attempt });
      const ready = await waitToRetryScheduledRun({ attempt, signal: handle.controller.signal, isOnline: () => net.isOnline() });
      if (handle.controller.signal.aborted) return fail("Run stopped");
      if (!ready) return fail(result.error, { stage: "network-retry" });
      attempt += 1;
    }
  } finally {
    if (activeRuns.get(request.runId) === handle) activeRuns.delete(request.runId);
    await handle.dataSession?.close().catch(() => {}); // Also expires if the account goes offline.
    if (!handle.detached) cloud.forgetRun(request.runId);
    runJournal.finish(request.runId);
  }
}

/** Follows cloud turns that kept working while Outpost was closed. */
function resumeCloudRuns(runs) {
  for (const { runId, turnDir, request } of runs) {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    lifecycleLog.write("run.cloud-resume", { runId });
    void runBot({ sender: mainWindow.webContents }, request, { cloudTurn: { turnDir } });
  }
}

/** The local workspace server entries attached for list_teammates. */
function accountMcpServerEntries(definitions = []) {
  return definitions.filter(Boolean).map((definition) => ({
    id: definition.id,
    name: definition.displayName || definition.name,
    sourceLabel: "Local workspace",
    accountManaged: true,
    authorized: true,
  }));
}

async function prepareAndRunBot(event, request, handle) {
  // Independent lookups run together so time to first token is the slowest one, not the sum.
  // Every run gets the same workspace tools; a folder linked to a Project sends that Project as its binding.
  const [, pluginContext, workspaceContext] = await Promise.all([
    refreshPiSnapshot().catch(() => {}),
    enabledAgentPluginContext(request.prompt, request.capabilities || [], request.skillAccess, request.mcpAccess, { defaultMcp: true }),
    workspaceProviderRegistry.agentContext(request.workspaceBinding, { upkeep: !request.threadId && !request.scheduledRun && !request.internalRelay, topic: threadTopic(request) }),
  ]);
  const workspaceMcpDefinition = withRunIdentity(workspaceContext.mcpDefinition, request);
  const enrichedRequest = {
    ...request,
    ...pluginContext,
    workspaceProviderId: workspaceContext.providerId,
    workspaceInstructions: [
      workspaceContext.instructions,
      workspaceContext.memoryInstructions,
      isFolderRun(request) ? workspaceBindingInstruction(request.workspaceBinding) : "",
    ].filter(Boolean).join("\n\n"),
    accountMcpServers: accountMcpServerEntries([workspaceMcpDefinition]),
    mcpDefinitions: await prepareRunBrowserDefinitions(request, [
      ...pluginContext.mcpDefinitions,
      ...(workspaceMcpDefinition ? [workspaceMcpDefinition] : []),
    ]),
    searchProvider: DEFAULT_SEARCH_PROVIDER,
  };
  return runPiBot(event, enrichedRequest, handle);
}

async function configureComputer() {
  store.set("browser.enabled", true);
  outpostBrowser.service.resume();
  store.set("computer.driver", "browser");
  store.delete("computer.cuaEnabled");
  return liveComputerStatus();
}

async function disconnectComputer() {
  store.delete("browser.enabled");
  store.delete("computer.cuaEnabled");
  outpostBrowser.service.pause();
  // Computer use shares the driver; leave it running while that is on.
  if (!computerUseEnabled()) await cuaBrowser.stop();
  chromeBridge?.releaseTabs();
  return computerStatus();
}

/** How long a ChatGPT sign-in in the browser may take before Outpost gives up on it. */
const CODEX_SIGN_IN_TIMEOUT_MS = 10 * 60_000;
let activeCodexSignIn = null;

/**
 * Signs Codex in with ChatGPT through its own browser flow. Codex keeps the
 * tokens in its home; Outpost only opens the page and waits for Codex to report
 * the result.
 */
async function signInToCodex() {
  activeCodexSignIn?.cancel();
  const started = await codexClient.request("account/login/start", { type: "chatgpt" });
  const loginId = started?.loginId || null;
  if (!started?.authUrl) throw new Error("Codex did not start ChatGPT sign-in.");
  let cleanup = () => {};
  const finished = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      codexClient.request("account/login/cancel", { loginId }).catch(() => {});
      reject(new Error("ChatGPT sign-in timed out. Try again."));
    }, CODEX_SIGN_IN_TIMEOUT_MS);
    const unsubscribe = codexClient.onNotification((method, params) => {
      if (method !== "account/login/completed" || (loginId && params.loginId && params.loginId !== loginId)) return;
      cleanup();
      if (params.success) resolve();
      else reject(new Error(params.error || "ChatGPT sign-in did not finish."));
    });
    const unwatchExit = codexClient.onExit((error) => {
      cleanup();
      reject(error);
    });
    cleanup = () => {
      clearTimeout(timer);
      unsubscribe();
      unwatchExit();
      if (activeCodexSignIn?.loginId === loginId) activeCodexSignIn = null;
    };
    activeCodexSignIn = {
      loginId,
      cancel: () => {
        cleanup();
        codexClient.request("account/login/cancel", { loginId }).catch(() => {});
        reject(new Error("ChatGPT sign-in was replaced by a new one."));
      },
    };
  });
  await shell.openExternal(started.authUrl);
  await finished;
}

async function configureCodexProvider(request = {}) {
  await signInToCodex();
  const codex = await codexStatus.refresh({ force: true });
  if (request.makeDefault !== false) {
    // A null selection follows Codex's live default. Only a user choice pins a model.
    const saved = isCodexProvider(store.get("ai.provider")) ? store.get("ai.model", null) : null;
    store.set("ai.provider", CODEX_PROVIDER_ID);
    const options = codexProviderGroups(codex)[0]?.models;
    if (!saved || (options?.length && !options.some((option) => option.value === saved))) {
      store.set("ai.model", null);
    }
  }
  return aiProviderStatus();
}

async function configureAiProvider(_event, request) {
  if (request?.providerId === "grok-build") {
    const model = await grok.configure({ apiKey: request.apiKey, action: request.action === "cancel" ? "cancel" : undefined });
    if (model && request.makeDefault !== false) {
      store.set("ai.provider", "grok-build");
      store.set("ai.model", model);
    }
    return aiProviderStatus();
  }
  if (isAntigravityProvider(request?.providerId)) {
    if (request.action === "cancel") {
      antigravitySetup?.abort(new Error("Antigravity setup canceled."));
      return aiProviderStatus();
    }
    if (request.action === "code") {
      if (!submitAntigravityCode) throw new Error("Antigravity is not waiting for a code. Sign in again.");
      submitAntigravityCode(request.code);
      return { ok: true };
    }
    if ([...activeRuns.values()].some((run) => run.antigravity || run.antigravityImage)) throw new Error("Stop active Antigravity chats before reconnecting.");
    await checkAntigravity({ action: "login" });
    if (request.makeDefault !== false) {
      store.set("ai.provider", ANTIGRAVITY_PROVIDER.value);
      store.set("ai.model", (antigravityStatus.models.find(({ isDefault }) => isDefault) || antigravityStatus.models[0]).value);
    }
    return aiProviderStatus();
  }
  if (isCodexProvider(request?.providerId)) return configureCodexProvider(request || {});
  const host = await ensurePiHost();
  piSnapshot = await host.configure({
    providerId: request?.providerId,
    apiKey: request?.apiKey,
    makeDefault: request?.makeDefault !== false,
    openExternal: (url) => shell.openExternal(url),
  });
  return aiProviderStatus();
}

async function fireworksUsage(_event, request) {
  const apiKey = modelProviderApiKey("fireworks");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    return await loadFireworksUsage({ apiKey, startTime: request?.startTime, endTime: request?.endTime, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

/** Reads the limits of the ChatGPT account Outpost's Codex is signed in to; an empty command reports the install step. */
async function codexUsage() {
  return loadCodexUsage({ command: resolveCodexExecutable(), env: { ...process.env, CODEX_HOME: codexHomeDir(app.getPath("userData")) } });
}

async function codexConsumeResetCredit(_event, { idempotencyKey } = {}) {
  return consumeCodexResetCredit({ idempotencyKey, command: resolveCodexExecutable(), env: { ...process.env, CODEX_HOME: codexHomeDir(app.getPath("userData")) } });
}

async function openRouterUsage() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    return await loadOpenRouterUsage({ apiKey: modelProviderApiKey("openrouter"), signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function claudeCodeUsage() {
  const status = await claudeCodeStatus.refresh();
  return loadClaudeCodeUsage({ executablePath: status.executable, appVersion: app.getVersion() });
}

async function selectAiModel(_event, request) {
  const host = await ensurePiHost();
  piSnapshot = await host.selectModel({
    providerId: request?.providerId,
    model: request?.model,
    extraGroups: [...codexGroups(), ...claudeCodeProviderGroups(claudeCodeStatus.current()), ...antigravityProviderGroups(antigravityStatus), ...grok.groups()],
  });
  return aiProviderStatus();
}

function selectOpenRouterRouting() {
  return aiProviderStatus();
}

function setAiModelEnabled() {
  return aiProviderStatus();
}

function selectComputerHandoffModel() {
  return aiProviderStatus();
}

function disconnectAiProvider() {
  store.set("ai.provider", "openai-codex");
  store.delete("ai.model");
  return aiProviderStatus();
}

async function signOutCodexProvider() {
  await codexClient.request("account/logout").catch(() => {});
  await codexStatus.refresh({ force: true });
  if (isCodexProvider(store.get("ai.provider", null))) {
    const next = aiProviderStatus().providerGroups.find((group) => !isCodexProvider(group.id) && group.models?.length);
    if (next) {
      store.set("ai.provider", next.id);
      store.set("ai.model", next.models[0].value);
    }
  }
  return aiProviderStatus();
}

async function signOutAiProvider(_event, request = {}) {
  if (request.providerId === "grok-build") {
    await grok.configure({ action: "logout" });
    if (store.get("ai.provider") === "grok-build") {
      const next = aiProviderStatus().providerGroups.find(group => group.models?.length);
      store.set("ai.provider", next?.id || CODEX_PROVIDER_ID);
      store.set("ai.model", next?.models[0].value || null);
    }
    return aiProviderStatus();
  }
  if (isAntigravityProvider(request.providerId)) {
    if ([...activeRuns.values()].some((run) => run.antigravity || run.antigravityImage)) throw new Error("Stop active Antigravity chats before signing out.");
    await checkAntigravity({ action: "logout" });
    if (isAntigravityProvider(store.get("ai.provider", null))) {
      const status = aiProviderStatus();
      store.set("ai.provider", status.configured ? status.providerId : CODEX_PROVIDER_ID);
      store.set("ai.model", status.configured ? status.model : null);
    }
    return aiProviderStatus();
  }
  if (isCodexProvider(request.providerId)) return signOutCodexProvider();
  const host = await ensurePiHost();
  piSnapshot = await host.signOut(request.providerId);
  return aiProviderStatus();
}

const workspaceMedia = createWorkspaceMediaStore({ directory: join(app.getPath("userData"), "workspace-state") });
const chatMedia = createChatMedia();
const imageLibrary = createImageLibrary({ userDataPath: app.getPath("userData") });
const workspaceState = createWorkspaceStateClient({
  directory: join(app.getPath("userData"), "workspace-state"),
  readLegacy: () => store.get("workspace", null),
  clearLegacy: () => store.delete("workspace"),
});
ipcMain.handle("outpost:get-startup-state", () => workspaceState.loadStartup());
ipcMain.handle("outpost:get-state", () => workspaceState.loadAsync());
ipcMain.handle("outpost:load-archive", (_event, request) => workspaceState.loadArchive(request));
ipcMain.handle("outpost:find-archive-by-message", (_event, request) => workspaceState.findArchiveByMessageId(request));
ipcMain.handle("outpost:update-archive-images", (_event, request) => workspaceState.updateArchiveImages(request));
ipcMain.handle("outpost:set-state", (_event, state) => workspaceState.save(state));
ipcMain.on("outpost:flush-state", (event, state) => {
  workspaceState.save(state).then((result) => { event.returnValue = result; }, (error) => { event.returnValue = { ok: false, error: error.message }; });
});
// A reloaded renderer reads these while restoring state, so runs that outlived the old page are not settled as interrupted.
ipcMain.on("outpost:run-journal-ids-sync", (event) => {
  event.returnValue = runJournal.runIds();
});
ipcMain.handle("outpost:run-journal-ids", () => runJournal.runIds());
ipcMain.handle("outpost:run-journals", (_event, runIds) => runJournal.snapshot(runIds));
ipcMain.handle("outpost:play-completion-sound", (event, sound) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== event.sender.mainFrame) return false;
  return playCompletionSound(sound);
});
const showDesktopNotification = createDesktopNotifier({
  Notification,
  onClick: (target) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    if (target) mainWindow.webContents.send("outpost:open-notification-target", target);
  },
});
ipcMain.handle("outpost:show-notification", (event, request) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== event.sender.mainFrame) return false;
  return showDesktopNotification(request);
});
// Keep only one short-lived render so a multi-page phone preview stays consistent.
const renderPhoneCanvas=createCanvasRenderCheck({BrowserWindow});
let phonePreview;
ipcMain.handle("outpost:phone-canvas",async (_event,{id,page=0})=>{
  if(!Number.isSafeInteger(page)||page<0)throw new Error("Invalid page.");
  if(!page || phonePreview?.id!==id || phonePreview.expires<Date.now()){
    const {bundle,state}=await canvasManager.load(id);
    const result=await renderPhoneCanvas({id,bundle,state});
    if(!result.screenshots?.length)throw new Error("Outpost could not render this canvas.");
    phonePreview={id,images:result.screenshots,expires:Date.now()+60000,warning:result.warnings?.find(w=>w.includes("screenshots cover"))};
  }
  const src=phonePreview.images[page];
  if(!src)throw new Error("Refresh this canvas.");
  return {src,pages:phonePreview.images.length,warning:phonePreview.warning};
});
ipcMain.handle("outpost:load-canvas", (_event, request) => canvasManager.load(request?.id, { version: request?.version }));
ipcMain.handle("outpost:load-canvas-markup", (_event, request) => canvasManager.markup(request?.id, { version: request?.version }));
ipcMain.handle("outpost:save-canvas-markup", (_event, request) => canvasManager.saveMarkup(request?.id, { version: request?.version, width: request?.width, shapes: request?.shapes }));
ipcMain.handle("outpost:canvas-revision", (_event, request) => canvasManager.revision(request?.id));
ipcMain.handle("outpost:compile-inline-canvas", (_event, request) => canvasManager.compileInline(request?.source));
ipcMain.handle("outpost:set-canvas-state", (_event, request) => canvasManager.setState(request?.id, request?.key, request?.value));
ipcMain.handle("outpost:delete-canvas", (_event, request) => removeCanvas({ fileId: request?.id, canvasId: request?.canvasId }));
ipcMain.handle("outpost:workspace-provider-status", () => workspaceProviderRegistry.status());
ipcMain.handle("outpost:workspace-provider-catalog", () => workspaceProviderRegistry.workspaceCatalog());
ipcMain.handle("outpost:list-workspace-projects", () => workspaceProviderRegistry.listProjects());
ipcMain.handle("outpost:list-workspace-today", () => workspaceProviderRegistry.listToday());
ipcMain.handle("outpost:list-mits", () => workspaceProviderRegistry.listMits());
ipcMain.handle("outpost:set-mit", (_event, request) => mutateMits(() => workspaceProviderRegistry.setMit(request || {})));
ipcMain.handle("outpost:remove-mit", (_event, request) => mutateMits(() => workspaceProviderRegistry.removeMit(request || {})));
ipcMain.handle("outpost:complete-mit", (_event, request) => mutateMits(() => workspaceProviderRegistry.completeMit(request || {})));
ipcMain.handle("outpost:create-mit", (_event, request) => mutateMits(() => workspaceProviderRegistry.createMit(request || {})));
ipcMain.on("outpost:chrome-status", (event, status) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
  const count = (value) => (Number.isInteger(value) && value >= 0 ? Math.min(value, 999) : 0);
  chromeChatStatus = {
    working: count(status?.working),
    waiting: count(status?.waiting),
    waitingRuns: (Array.isArray(status?.waitingRuns) ? status.waitingRuns : []).filter((id) => typeof id === "string").slice(0, 50),
  };
  chromeBridge?.setChatStatus(chromeChatStatus);
});
// The Chrome side panel's Open in Outpost: the renderer selects the chat, then asks to come forward.
ipcMain.handle("outpost:focus-main-window", (event) => {
  if (appQuitting || !mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  app.focus({ steal: true });
  return true;
});
ipcMain.handle("outpost:get-workspace-project", (_event, request) => workspaceProviderRegistry.getProject(request || {}));
ipcMain.handle("outpost:get-canvas-placement", (_event, request) => workspaceProviderRegistry.getCanvasPlacement(request?.canvasId));
ipcMain.handle("outpost:place-canvas-in-project", (_event, request) => workspaceProviderRegistry.placeCanvasInProject(request?.projectId, request?.canvasId, { title: request?.title }));
ipcMain.handle("outpost:list-secrets", () => secretVault.list());
// Values go in only. No handler ever returns a saved value to the renderer.
ipcMain.handle("outpost:save-secret", async (_event, request = {}) => secretVault.save({
  name: request.name,
  value: request.value,
  env: request.env,
  hosts: request.hosts,
  description: request.description,
}));
ipcMain.handle("outpost:delete-secret", (_event, request = {}) => secretVault.remove(request.name));
ipcMain.handle("outpost:get-workspace-memory", (_event, request) => workspaceProviderRegistry.getWorkspaceMemory(request || {}));
ipcMain.handle("outpost:save-workspace-memory", (_event, request) => workspaceProviderRegistry.saveWorkspaceMemory(request || {}));
ipcMain.handle("outpost:project-data", async (_event, request) => {
  if (["start", "finish", "renew", "save"].includes(request?.action)) throw new Error("Run-only operation.");
  try {
    return await workspaceProviderRegistry.projectData(request);
  } catch (error) {
    if (error.conflict) return { conflict: error.conflict };
    throw error;
  }
});
ipcMain.handle("outpost:list-workspace-skills", (_event, request) => workspaceProviderRegistry.listWorkspaceSkills(request || {}));
ipcMain.handle("outpost:get-workspace-skill", (_event, request) => workspaceProviderRegistry.getWorkspaceSkill(request || {}));
ipcMain.handle("outpost:save-workspace-skill", (_event, request) => workspaceProviderRegistry.saveWorkspaceSkill(request || {}));
ipcMain.handle("outpost:delete-workspace-skill", (_event, request) => workspaceProviderRegistry.deleteWorkspaceSkill(request || {}));
ipcMain.handle("outpost:list-learning-proposals", (_event, request) => workspaceProviderRegistry.listLearningProposals(request || {}));
ipcMain.handle("outpost:create-learning-proposal", (_event, request) => workspaceProviderRegistry.createLearningProposal(request || {}));
ipcMain.handle("outpost:review-learning-proposal", (_event, request) => workspaceProviderRegistry.reviewLearningProposal(request || {}));
ipcMain.handle("outpost:review-local-skill-proposal", async (_event, request = {}) => ({ proposal: await skillEditor.reviewLocalProposal(request.proposal, request.decision) }));
ipcMain.handle("outpost:get-database", (_event, request) => workspaceProviderRegistry.getDatabase(request || {}));
ipcMain.handle("outpost:list-database-records", (_event, request) => workspaceProviderRegistry.listDatabaseRecords(request || {}));
ipcMain.handle("outpost:get-database-record", (_event, request) => workspaceProviderRegistry.getDatabaseRecord(request || {}));
ipcMain.handle("outpost:create-database-record", (_event, request) => workspaceProviderRegistry.createDatabaseRecord(request || {}));
ipcMain.handle("outpost:update-database-record", (_event, request) => workspaceProviderRegistry.updateDatabaseRecord(request || {}));
ipcMain.handle("outpost:relate-database-record", (_event, request) => workspaceProviderRegistry.relateDatabaseRecord(request || {}));
ipcMain.handle("outpost:unrelate-database-record", (_event, request) => workspaceProviderRegistry.unrelateDatabaseRecord(request || {}));
ipcMain.handle("outpost:update-database", (_event, request) => workspaceProviderRegistry.updateDatabase(request || {}));
ipcMain.handle("outpost:add-database-property", (_event, request) => workspaceProviderRegistry.addDatabaseProperty(request || {}));
ipcMain.handle("outpost:update-database-property", (_event, request) => workspaceProviderRegistry.updateDatabaseProperty(request || {}));
ipcMain.handle("outpost:update-database-layout", (_event, request) => workspaceProviderRegistry.updateDatabaseLayout(request || {}));
ipcMain.handle("outpost:create-database", (_event, request) => workspaceProviderRegistry.createDatabase(request || {}));
ipcMain.handle("outpost:create-relation-type", (_event, request) => workspaceProviderRegistry.createRelationType(request || {}));
ipcMain.handle("outpost:delete-database-record", (_event, request) => workspaceProviderRegistry.deleteDatabaseRecord(request || {}));
ipcMain.handle("outpost:open-external", (_event, url) => {
  const href = String(url || "").trim();
  if (!/^https?:\/\//i.test(href)) return false;
  return shell.openExternal(href).then(() => true, () => false);
});
ipcMain.handle("outpost:open-path", (_event, filePath) => {
  const target = String(filePath || "").trim();
  if (!target) return false;
  return shell.openPath(target).then((error) => !error, () => false);
});
ipcMain.handle("outpost:preview-chat-file", (event, path) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) return "";
  if (typeof path !== "string" || !isAbsolute(path)) return "";
  if (/\.pdf$/i.test(path) && process.platform === "darwin") {
    mainWindow.previewFile(path);
    return "quick-look";
  }
  return chatMedia.register(path);
});
ipcMain.on("outpost:release-chat-media", (event, url) => {
  if (event.sender === mainWindow?.webContents) chatMedia.release(url);
});
ipcMain.handle("outpost:inspect-local-path", async (_event, request = {}) => {
  const target = await inspectLocalPath(request.path, request.root);
  if (request.detectBinary && target.kind === "file") target.binary = await isBinaryAsset(target.path).catch(() => false);
  return target;
});
ipcMain.handle("outpost:reveal-local-path", async (_event, request = {}) => {
  const target = await inspectLocalPath(request.path, request.root);
  if (!target.exists) return false;
  shell.showItemInFolder(target.path);
  return true;
});
ipcMain.handle("outpost:list-local-editors", async () => Promise.all((await listInstalledEditors()).map(async (editor) => ({ ...editor, icon: await readAppIcon(editor.appPath) }))));
ipcMain.handle("outpost:open-local-path-with", async (_event, request = {}) => {
  const target = await inspectLocalPath(request.path, request.root);
  return target.exists ? openLocalPathWithEditor(target.path, request.editorId) : false;
});
ipcMain.handle("outpost:login-status", loginStatus);
ipcMain.handle("outpost:run-bot", runBot);
ipcMain.handle("outpost:mcp-tool-catalog", () => mcpToolCatalog().read());
ipcMain.handle("outpost:answer-permission", (_event, request = {}) => ({
  ok: toolPermissions.answer(request.runId, request.allowed, { remember: request.remember, id: request.permissionId }),
}));
ipcMain.handle("outpost:name-chat", async (_event, request = {}) => {
  const status = aiProviderStatus();
  const requestedProviderId = request.providerId || status.providerId;
  const providerId = connectedTitleProviderId(requestedProviderId, status.savedProviderIds);
  const requestedModel = request.model || (request.providerId ? "" : status.model || "");
  return generateChatTitle({
    messages: request.messages,
    providerId,
    model: providerId === requestedProviderId ? requestedModel : "",
    sideJobProviderId: connectedTitleProviderId(sideJobProviderId(providerId, status), status.savedProviderIds),
    currentTitle: request.currentTitle || "",
    readClaudeCodeTitle: async () => (await loadClaudeCodeSessionModule()).claudeCodeSessionTitle(claudeCodeSessionId(request.threadId), { dir: request.workingDirectory || "" }),
    complete: completeText,
  });
});
ipcMain.handle("outpost:name-commit", async (_event, request = {}) => {
  const status = aiProviderStatus();
  return generateCommitMessage({
    files: request.files,
    patch: request.patch,
    providerId: status.providerId,
    model: status.model,
    complete: (options) => completeText({
      providerId: options.providerId || status.providerId,
      model: options.model || status.model,
      ...options,
    }),
  });
});
ipcMain.on("outpost:lifecycle-log", (event, { event: name = "", details = {} } = {}) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return;
  const safeName = String(name).replace(/[^a-z0-9.-]/gi, "").slice(0, 60);
  if (safeName) lifecycleLog.write(`renderer.${safeName}`, details && typeof details === "object" ? details : {});
});
ipcMain.handle("outpost:stop-bot", (_event, runId, reason = "", guestId) => {
  const active = activeRuns.get(runId);
  lifecycleLog.write("run.stop-requested", { runId, reason: String(reason || "unspecified"), active: Boolean(active) });
  if (active && reason === "browser stop button")
    active.browserTakeover = !outpostBrowser.takeOverGuest(guestId, runId);
  toolPermissions.reject(runId);
  if (!active) return false;
  (active.abort || (() => active.controller.abort()))();
  return true;
});
ipcMain.handle("outpost:steer-bot", async (_event, request = {}) => {
  const active = activeRuns.get(request.runId);
  if (!active?.steer) return { ok: false };
  // Claude Code refuses once its prompt stream has closed at the end of the run.
  if (await active.steer(request.prompt, workspaceMedia.resolveImages(request.images)) === false) return { ok: false };
  return { ok: true, deferred: active.steerDelivery === "deferred" };
});
ipcMain.handle("outpost:follow-up-bot", async (_event, request = {}) => {
  const active = activeRuns.get(request.runId);
  if (!active?.followUp) return { ok: false };
  await active.followUp(request.prompt, workspaceMedia.resolveImages(request.images));
  return { ok: true };
});
ipcMain.handle("outpost:computer-status", liveComputerStatus);
ipcMain.handle("outpost:ai-provider-status", async () => {
  markWindowRestored();
  await refreshPiSnapshot();
  return aiProviderStatus();
});
ipcMain.handle("outpost:update-claude-code", async () => {
  await claudeCodeUpdater.check({ manual: true });
  return aiProviderStatus();
});
ipcMain.handle("outpost:openrouter-image-models", () => listOpenRouterImageModels({ force: true }));
ipcMain.handle("outpost:refresh-ai-catalogs", async () => {
  await refreshPiSnapshot({ force: true });
  return aiProviderStatus();
});
ipcMain.handle("outpost:list-agent-plugins", listAgentPlugins);
ipcMain.handle("outpost:delete-agent-skill", deleteAgentSkill);
  ipcMain.handle("outpost:configure-connector", configureConnector);
  ipcMain.handle("outpost:authorize-mcp-connector", authorizeMcpConnector);
ipcMain.handle("outpost:catalog-provider-status", catalogProviderStatus);
ipcMain.handle("outpost:select-catalog-provider", selectCatalogProvider);
ipcMain.handle("outpost:configure-catalog-provider", configureCatalogProvider);
ipcMain.handle("outpost:list-catalog-provider", listCatalogProvider);
ipcMain.handle("outpost:enable-catalog-item", enableCatalogItem);
ipcMain.handle("outpost:verify-catalog-item", verifyCatalogItem);
ipcMain.handle("outpost:disable-catalog-item", disableCatalogItem);
ipcMain.handle("outpost:list-catalog-item-tools", listCatalogItemTools);
ipcMain.handle("outpost:update-catalog-item-tools", updateCatalogItemTools);
ipcMain.handle("outpost:list-catalog-item-accounts", listCatalogItemAccounts);
ipcMain.handle("outpost:remove-catalog-item-account", removeCatalogItemAccount);
ipcMain.handle("outpost:configure-ai-provider", configureAiProvider);
ipcMain.handle("outpost:fireworks-usage", fireworksUsage);
ipcMain.handle("outpost:codex-usage", codexUsage);
ipcMain.handle("outpost:codex-reset-credit", codexConsumeResetCredit);
ipcMain.handle("outpost:openrouter-usage", openRouterUsage);
ipcMain.handle("outpost:grok-usage", () => grok.usage());
ipcMain.handle("outpost:antigravity-usage", () => loadAntigravityUsage(app.getPath("userData")));
ipcMain.handle("outpost:claude-code-usage", claudeCodeUsage);
ipcMain.handle("outpost:select-ai-model", selectAiModel);
ipcMain.handle("outpost:select-openrouter-routing", selectOpenRouterRouting);
ipcMain.handle("outpost:set-ai-model-enabled", setAiModelEnabled);
ipcMain.handle("outpost:select-computer-handoff-model", selectComputerHandoffModel);
ipcMain.handle("outpost:disconnect-ai-provider", disconnectAiProvider);
ipcMain.handle("outpost:sign-out-ai-provider", signOutAiProvider);
ipcMain.handle("outpost:browser-show", async (event) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid browser request.");
  await outpostBrowser.show();
});
ipcMain.handle("outpost:cua-status", async (event) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid browser request.");
  return cuaBrowser.status();
});
ipcMain.handle("outpost:cua-permissions", async (event) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid browser request.");
  await app.whenReady();
  return cuaBrowser.requestPermissions();
});
ipcMain.handle("outpost:computer-use-state", async (event) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid computer use request.");
  return computerUseState();
});
ipcMain.handle("outpost:set-computer-use", async (event, request) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid computer use request.");
  return setComputerUse(event, request);
});
ipcMain.handle("outpost:cua-permission-settings", async (event, permission) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid browser request.");
  if (!["Accessibility", "ScreenCapture"].includes(permission)) throw new Error("Unknown permission.");
  await shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?Privacy_${permission}`);
});
ipcMain.handle("outpost:browser-pair-chrome", async (event) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid browser request.");
  return { code: (await ensureChromeBridge()).pairingCode() };
});
// HTTP sign-in for a page in the inline browser pane asks the user there; other requests keep Electron's default.
app.on("login", (event, contents, details, authInfo, callback) => browserPane?.login(event, contents, details, authInfo, callback));
// Site info in the address bar: count or clear one page's cookies and storage in Outpost's browser session.
const browserSiteDataByPartition = new Map();
const siteData = (partition = "") => {
  const key = String(partition || "") || BROWSER_PARTITION;
  let helper = browserSiteDataByPartition.get(key);
  if (!helper) {
    helper = createBrowserSiteData(session.fromPartition(key));
    browserSiteDataByPartition.set(key, helper);
  }
  return helper;
};
ipcMain.handle("outpost:browser-agent-downloads", () => ({ allow: store.get("browser.agentDownloads", "ask") === "allow" }));
ipcMain.handle("outpost:set-browser-agent-downloads", (_event, request) => {
  const allow = request?.allow === true;
  if (allow) store.set("browser.agentDownloads", "allow");
  else store.delete("browser.agentDownloads");
  browserPane?.setAgentDownloads?.(allow);
  lifecycleLog.write("browser.agent-downloads-setting", { allow });
  return { allow };
});
ipcMain.handle("outpost:browser-site-data", async (event, url, partition) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid browser request.");
  return siteData(partition).count(url);
});
ipcMain.handle("outpost:browser-clear-site-data", async (event, url, partition) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid browser request.");
  return siteData(partition).clear(url);
});
/** Copies the bundled extension (with its built side panel) to a stable folder Chrome loads unpacked, and pairs it. */
async function installChromeExtensionFolder({ cp, mkdir }) {
  const folder = chromeExtensionFolder();
  await mkdir(folder, { recursive: true });
  await cp(join(currentDir, "computers/chrome-extension"), folder, { recursive: true });
  store.set("chromeBridge.extensionInstalled", true);
  await ensureChromeBridge();
  await writeChromePairing();
  return folder;
}
ipcMain.handle("outpost:browser-extension-folder", async (event) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid browser request.");
  const { cp, mkdir } = await import("node:fs/promises");
  const folder = await installChromeExtensionFolder({ cp, mkdir });
  await shell.openPath(folder);
  return folder;
});
ipcMain.handle("outpost:configure-computer", configureComputer);
ipcMain.handle("outpost:disconnect-computer", () => disconnectComputer());
ipcMain.handle("outpost:computer-setup-status", async () => computerStatus());
ipcMain.handle("outpost:computer-display", async () => {
  if (!computerStatus().configured) {
    throw new Error("Turn on Browser Use in Settings first.");
  }
  return { driver: "browser", local: true, configured: true, isolated: true };
});
ipcMain.handle("outpost:choose-workspace", async (event, request = {}) => {
  const { BrowserWindow, dialog } = await import("electron");
  const win = BrowserWindow.fromWebContents(event.sender);
  const options = await chooseFolderDialogOptions({ defaultPath: request?.defaultPath, message: request?.message });
  const result = await dialog.showOpenDialog(win || undefined, options);
  const path = result.canceled ? null : result.filePaths[0];
  if (path) recordRecentCodeFolder(path);
  return path;
});
ipcMain.handle("outpost:push-recent-folder", (_event, request = {}) => {
  recordRecentCodeFolder(request.path);
  return recentCodeFolders();
});
ipcMain.handle("outpost:save-transcript", async (event, request = {}) => {
  const text = String(request.text || "");
  if (!text.trim()) return { ok: false, error: "Nothing to export yet." };
  const { BrowserWindow, dialog } = await import("electron");
  const win = BrowserWindow.fromWebContents(event.sender);
  const defaultName = `${String(request.defaultName || "outpost-chat").replace(/[\\/:*?"<>|]/g, "-").slice(0, 80) || "outpost-chat"}.md`;
  const result = await dialog.showSaveDialog(win || undefined, {
    title: "Export chat as Markdown",
    defaultPath: defaultName,
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });
  if (result.canceled || !result.filePath) return { ok: true, canceled: true };
  try {
    await writeFile(result.filePath, text, "utf8");
  } catch (error) {
    return { ok: false, error: error.message || "Could not save that file." };
  }
  return { ok: true, path: result.filePath };
});

function gitResult(promise) {
  return promise
    .then((value) => ({ ok: true, ...value }))
    .catch((error) => ({ ok: false, error: error.message || "Git command failed.", code: error.code || "GIT_FAILED" }));
}
ipcMain.handle("outpost:git-status", (_event, request = {}) => gitResult(gitStatus(request.path)));
ipcMain.handle("outpost:git-diff", (_event, request = {}) => gitResult(gitDiff(request.path, { path: request.file || "", untracked: Boolean(request.untracked) })));
ipcMain.handle("outpost:git-discard-changes", (_event, request = {}) => gitResult(gitDiscardChanges(request.path, { confirmed: request.confirmed })));
ipcMain.handle("outpost:checkpoint-changes", (_event, request = {}) => gitResult(checkpointChanges(request.path, request.checkpoints)));
ipcMain.handle("outpost:restore-checkpoint", (_event, request = {}) => gitResult(restoreFileCheckpoint(request.path, request.checkpoints)));
ipcMain.handle("outpost:git-discard-file", (_event, request = {}) => gitResult(gitDiscardFile(request.path, { file: request.file, confirmed: request.confirmed })));
ipcMain.handle("outpost:git-commit", (_event, request = {}) => gitResult(gitCommit(request.path, { message: request.message, files: request.files })));
ipcMain.handle("outpost:git-push", (_event, request = {}) => gitResult(gitPush(request.path)));
ipcMain.handle("outpost:git-branches", (_event, request = {}) => gitResult(gitListBranches(request.path)));
ipcMain.handle("outpost:git-switch-branch", (_event, request = {}) => gitResult(gitSwitchBranch(request.path, { name: request.name })));
ipcMain.handle("outpost:git-create-branch", (_event, request = {}) => gitResult(gitCreateBranch(request.path, { name: request.name })));
ipcMain.handle("outpost:worktree-create", (_event, request = {}) => gitResult(createThreadWorktree(request.path, { title: request.title, worktreesDir: outpostWorktreesDir(app.getPath("home")) })));
ipcMain.handle("outpost:worktree-status", (_event, request = {}) => gitResult(threadWorktreeStatus(request.worktree)));
ipcMain.handle("outpost:worktree-merge", (_event, request = {}) => gitResult(cloud.beforeMerge(request.worktree)
  .then(() => mergeThreadWorktree(request.worktree, { message: request.message, worktreesDir: outpostWorktreesDir(app.getPath("home")) }))
  .finally(cloud.afterRemoval)));
ipcMain.handle("outpost:worktree-remove", (_event, request = {}) => gitResult((request.discard === true ? Promise.resolve() : cloud.beforeMerge(request.worktree))
  .then(() => removeThreadWorktree(request.worktree, { discard: request.discard === true, worktreesDir: outpostWorktreesDir(app.getPath("home")) }))
  .finally(cloud.afterRemoval)));
ipcMain.handle("outpost:worktree-sweep", (_event, request = {}) => gitResult(sweepThreadWorktrees(request.path, { keepRoots: request.keepRoots, worktreesDir: outpostWorktreesDir(app.getPath("home")) }).finally(cloud.afterRemoval)));
ipcMain.handle("outpost:git-create-pr", (_event, request = {}) => gitResult(gitCreatePullRequest(request.path, { title: request.title, body: request.body })));
function processResult(promise) {
  return promise
    .then((value) => ({ ok: true, ...value }))
    .catch((error) => ({ ok: false, error: error.message || "Could not read processes.", code: error.code || "PROCESS_FAILED" }));
}
ipcMain.handle("outpost:node-processes", (_event, request = {}) => processResult(sharedNodeProcesses({ codebase: request.path, gpu: request.gpu !== false })));
ipcMain.handle("outpost:quit-node-process", (_event, request = {}) => processResult(quitNodeProcess({ pid: request.pid, force: Boolean(request.force) }).finally(clearSharedNodeProcesses)));
function codeFileResult(promise) {
  return promise
    .then((value) => ({ ok: true, ...value }))
    .catch((error) => ({ ok: false, error: error.message || "Could not read that file.", code: error.code || "CODE_FILE_FAILED" }));
}
ipcMain.handle("outpost:code-list", (_event, request = {}) => codeFileResult(listCodeDirectory(request.path, request.dir)));
ipcMain.handle("outpost:code-read", (_event, request = {}) => codeFileResult(readCodeFile(request.path, request.file)));
ipcMain.handle("outpost:code-image", (_event, request = {}) => codeFileResult(readCodeImage(request.path, request.file)));
ipcMain.handle("outpost:save-chat-images", (event, request = {}) => codeFileResult((async () => {
  const files = (Array.isArray(request.files) ? request.files : []).map(String).filter(Boolean);
  if (!files.length) throw new Error("There are no images to save.");
  const sources = await Promise.all(files.map((file) => resolveExportImage(request.path, file)));
  const win = BrowserWindow.fromWebContents(event.sender);
  const downloads = app.getPath("downloads");
  let saved;
  if (sources.length === 1) {
    const result = await dialog.showSaveDialog(win || undefined, {
      title: "Save image",
      defaultPath: join(downloads, basename(sources[0])),
    });
    if (result.canceled || !result.filePath) return { canceled: true, paths: [] };
    await copyFile(sources[0], result.filePath);
    saved = [result.filePath];
  } else {
    const result = await dialog.showOpenDialog(win || undefined, {
      title: `Save ${sources.length} images`,
      buttonLabel: "Save",
      defaultPath: downloads,
      properties: ["openDirectory", "createDirectory"],
    });
    const folder = result.canceled ? "" : result.filePaths[0];
    if (!folder) return { canceled: true, paths: [] };
    saved = await saveImagesToFolder(sources, folder);
  }
  shell.showItemInFolder(saved[0]);
  return { canceled: false, paths: saved };
})()));
/** The Images page: list what is on disk, trash and restore for Delete and Undo, and Save as. */
ipcMain.handle("outpost:log-list", () => workLog.list());
ipcMain.handle("outpost:log-count", () => workLog.count());
ipcMain.handle("outpost:log-mark", (_event, change) => workLog.mark(change));
ipcMain.handle("outpost:log-seen", () => workLog.seen());
ipcMain.handle("outpost:images-list", () => codeFileResult(imageLibrary.list().then((images) => ({ images: images.map(({ path: _path, ...image }) => image) }))));
ipcMain.handle("outpost:images-trash", (_event, request = {}) => codeFileResult(imageLibrary.trash(request.images).then((images) => ({ images }))));
ipcMain.handle("outpost:images-restore", (_event, request = {}) => codeFileResult(imageLibrary.restore(request.images).then((images) => ({ images }))));
ipcMain.handle("outpost:images-save", (event, request = {}) => codeFileResult((async () => {
  const source = imageLibrary.libraryPath(request.kind, request.name);
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showSaveDialog(win || undefined, {
    title: "Save image",
    defaultPath: join(app.getPath("downloads"), basename(String(request.fileName || "")) || basename(source)),
  });
  if (result.canceled || !result.filePath) return { canceled: true, paths: [] };
  await copyFile(source, result.filePath);
  shell.showItemInFolder(result.filePath);
  return { canceled: false, paths: [result.filePath] };
})()));
ipcMain.handle("outpost:copy-chat-image", (_event, request = {}) => codeFileResult((async () => {
  const source = await resolveExportImage(request.path, request.file);
  await copyImageToClipboard(source, { nativeImage, clipboard, ClipboardItem });
  return { path: source };
})()));
ipcMain.handle("outpost:code-write", (_event, request = {}) => codeFileResult(writeCodeFile(request.path, request.file, request.contents)));
const gitWatcher = createGitWatcher();
const gitWatchByContents = new WeakMap();
const gitWatchOwners = new WeakSet();
function bindGitWatch(contents, path) {
  const previous = gitWatchByContents.get(contents);
  const nextPath = String(path || "").trim();
  if (previous?.path === nextPath) return { ok: true };
  previous?.unsubscribe?.();
  if (!nextPath) {
    gitWatchByContents.delete(contents);
    return { ok: true };
  }
  const unsubscribe = gitWatcher.subscribe(nextPath, (status) => {
    if (!contents.isDestroyed()) contents.send("outpost:git-status-changed", status);
  });
  gitWatchByContents.set(contents, { path: nextPath, unsubscribe });
  if (!gitWatchOwners.has(contents)) {
    gitWatchOwners.add(contents);
    contents.once("destroyed", () => {
      gitWatchByContents.get(contents)?.unsubscribe();
      gitWatchByContents.delete(contents);
    });
  }
  return { ok: true };
}
ipcMain.handle("outpost:git-watch", (event, request = {}) => {
  try {
    return bindGitWatch(event.sender, request.path);
  } catch (error) {
    return { ok: false, error: error.message || "Could not watch git status.", code: error.code || "GIT_WATCH_FAILED" };
  }
});
ipcMain.handle("outpost:open-code-terminal", async (_event, request = {}) => {
  try {
    return await openGhostty({ cwd: request.path, title: request.title });
  } catch (error) {
    return { ok: false, error: error.message || "Could not open a terminal.", code: error.code || "GHOSTTY_FAILED" };
  }
});
function terminalResult(run) {
  try {
    return { ok: true, ...run() };
  } catch (error) {
    return { ok: false, error: error.message || "Could not use the terminal.", code: error.code || "TERMINAL_FAILED" };
  }
}
ipcMain.handle("outpost:terminal-start", (event, request = {}) => terminalResult(() => {
  codeTerminalSenders.set(request.id, event.sender);
  killTerminalsWithOwner(event.sender);
  return codeTerminals.start(request);
}));
ipcMain.handle("outpost:terminal-write", (_event, request = {}) => terminalResult(() => codeTerminals.write(request.id, request.data)));
ipcMain.handle("outpost:terminal-resize", (_event, request = {}) => terminalResult(() => codeTerminals.resize(request.id, request.cols, request.rows)));
ipcMain.handle("outpost:terminal-kill", (_event, request = {}) => {
  codeTerminalSenders.delete(request.id);
  return terminalResult(() => codeTerminals.kill(request.id));
});

let appUpdates = null;
ipcMain.handle("outpost:update-state", () => appUpdates?.state() || IDLE_UPDATE_STATE);

async function installDownloadedUpdate() {
  const status = appUpdates?.state().status;
  if (status !== "ready" && status !== "relaunch") return false;
  // A newer release may have shipped since this one was staged. When it has, it downloads instead
  // and the restart button comes back for it, so one restart lands on the newest version.
  if (!(await appUpdates.prepareInstall())) return false;
  // quitAndInstall closes every window before before-quit fires, and the Outpost Browser window hides
  // instead of closing while it holds tabs, which would stop the install. Quit cleanup runs first.
  appQuitting = true;
  await cleanUpBeforeQuit();
  if (appUpdates.installUpdate()) return true;
  app.quit();
  return false;
}
ipcMain.handle("outpost:install-update", installDownloadedUpdate);
// Reopens the app after it quits, for a macOS permission that only a freshly started app can see.
ipcMain.handle("outpost:relaunch-app", (event) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid relaunch request.");
  app.relaunch();
  app.quit();
});

/**
 * Outpost > Check for Updates...: checks now and says what it found. A
 * downloaded update offers Restart Now; a new one keeps downloading in the
 * background and shows the usual restart button when it is ready.
 */
async function checkForUpdatesFromMenu() {
  const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const show = (options) => dialog.showMessageBox(parent, { type: "info", buttons: ["OK"], ...options });
  if (!appUpdates) {
    const detail = app.isPackaged
      ? `This build of Outpost (${app.getVersion()}) was packaged without an update server configured.`
      : `This copy of Outpost (${app.getVersion()}) is not the packaged app, so it cannot update itself.`;
    await show({ message: "Automatic updates are not configured for this build.", detail });
    return;
  }
  const result = await appUpdates.check();
  if (result.status === "relaunch") {
    const { response } = await show({ message: "Restart Outpost to finish updating.", detail: "Outpost on disk was replaced while this session stayed open. Restart to load the updated app and enable automatic updates.", buttons: ["Restart Now", "Later"], defaultId: 0, cancelId: 1 });
    if (response === 0) installDownloadedUpdate();
    return;
  }
  if (result.status === "ready") {
    const { response } = await show({ message: `Outpost ${result.version} is ready to install.`, detail: "Outpost will restart to finish updating.", buttons: ["Restart Now", "Later"], defaultId: 0, cancelId: 1 });
    if (response === 0) installDownloadedUpdate();
    return;
  }
  if (result.status === "downloading") {
    await show({ message: `Downloading Outpost ${result.version}.`, detail: "Outpost will show a restart button when the update is ready." });
    return;
  }
  if (result.status === "current") {
    await show({ message: "Outpost is up to date.", detail: `Version ${app.getVersion()} is the latest version.` });
    return;
  }
  await show({ type: "warning", message: "Outpost couldn't check for updates.", detail: result.error || "Check your internet connection and try again." });
}

app.whenReady().then(async () => {
  protocol.handle(IMAGE_LIBRARY_SCHEME, (request) => chatMedia.response(request) ?? imageLibraryResponse(imageLibrary, request, net.fetch));
  await migrateSupportFiles({
    appSupport: app.getPath("appData"),
    destDir: app.getPath("userData"),
  });
  let connectorRecords = store.get("connectors.custom", []);
  try {
    const parsed = JSON.parse(readFileSync(join(app.getPath("userData"), "connectors.json"), "utf8"));
    if (Array.isArray(parsed)) connectorRecords = [...connectorRecords, ...parsed];
  } catch {
    // Localhost connector file is optional in the Electron profile.
  }
  applyDockIcon();
  nativeTheme.on("updated", applyDockIcon);
  browserExtensions = createBrowserExtensions({
    userDataPath: app.getPath("userData"),
    parentWindow: () => mainWindow,
    log: (event, details) => lifecycleLog.write(`browser.${event}`, details),
  });
  browserExtensions.subscribe((state) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("outpost:browser-extensions-changed", state);
  });
  browserExtensions.ready.catch((error) => console.warn("Outpost browser extensions failed to load:", error.message));
  browserPane = createBrowserPane({
    browserSession: session.fromPartition(BROWSER_PARTITION),
    userDataPath: app.getPath("userData"),
    downloadsPath: () => app.getPath("downloads"),
    mainWindow: () => mainWindow,
    extensionPermission: (permission, requestingUrl) => browserExtensions?.extensionPermission(permission, requestingUrl) ?? null,
    isAgentGuest: (webContentsId) => outpostBrowser.isAgentGuest(webContentsId),
    agentDownloadsAllowed: () => store.get("browser.agentDownloads", "ask") === "allow",
    onAllowAgentDownloads: (allow) => {
      if (allow) store.set("browser.agentDownloads", "allow");
      else store.delete("browser.agentDownloads");
    },
    onDownloadFinished: (path) => { if (process.platform === "darwin") app.dock?.downloadFinished(path); },
    log: (event, details) => lifecycleLog.write(`browser.${event}`, details),
  });
  // Their journals must exist before the window asks which runs are still live.
  const cloudRuns = cloud.unfinishedRuns();
  for (const { runId, request } of cloudRuns) runJournal.start(runId, { botId: request.botId, seq: Date.now() });
  // Opened by the login setting under Settings > Dictation: wait in the Dock instead of covering the desktop.
  createWindow({ show: !app.getLoginItemSettings().wasOpenedAtLogin });
  refreshAppMenu();
  remoteMain.start();
  // Once the Chrome extension is set up, keep its folder current with this build and its bridge listening.
  if (store.get("chromeBridge.extensionInstalled", false) || existsSync(join(chromeExtensionFolder(), "manifest.json"))) {
    import("node:fs/promises")
      .then(({ cp, mkdir }) => installChromeExtensionFolder({ cp, mkdir }))
      .catch((error) => lifecycleLog.write("chrome-bridge.start-failed", { error: error.message }));
  }
  scheduleChatStorageSweep();
  appUpdates = startAutoUpdates({
    isPackaged: app.isPackaged,
    relaunchApp: () => {
      app.relaunch();
      app.quit();
    },
    // Squirrel.Mac staging errors only reach this log in a packaged app, so keep them in the lifecycle log too.
    log: {
      warn: (message) => {
        console.warn(message);
        lifecycleLog.write("update.failed", { message: String(message) });
      },
    },
    onUpdateState: (state) => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send("outpost:update-state", state);
    },
  });
  app.on("activate", () => {
    if (appQuitting) return;
    if (!mainWindow || mainWindow.isDestroyed()) createWindow();
    else mainWindow.show();
  });
  // The Pi engine below takes a quarter of a second of this process to load, and the window cannot open its chats meanwhile.
  await Promise.race([windowRestored, new Promise((resolve) => setTimeout(resolve, WINDOW_RESTORE_LIMIT_MS))]);
  await migrateKeychainSecrets({
    readSecret: readDarwinKeychain,
    writeSecret: writeDarwinKeychain,
    services: keychainTargetsFromSettings(store.store, connectorRecords),
  });
  await hydrateStoreSecretsFromKeychain(readDarwinKeychain);
  // Search is built in now (OpenRouter on Parallel, or Parallel's free search), so the old setting and key go.
  if (store.has("search.provider")) store.delete("search.provider");
  if (store.has("search.parallelApiKey")) store.delete("search.parallelApiKey");
  await refreshPiSnapshot().catch((error) => {
    console.warn("Outpost Pi provider catalog failed to load:", error.message);
  });
  claudeCodeUpdater.start();
  dictation.start();
  codexUpdater.start();
  resumeCloudRuns(cloudRuns);
  void cloud.service.startUp().catch((error) => lifecycleLog.write("cloud.start-failed", { error: error.message }));
  // Threads that went idle while Outpost was closed. Waits so it never competes with startup.
  setTimeout(() => void workLog.runDue(), 90_000).unref();
  setInterval(() => void workLog.runDue(), 15 * 60_000).unref();
  setTimeout(() => void memoryPasses.runDue(), 60_000).unref();
  setInterval(() => void memoryPasses.runDue(), 15 * 60_000).unref();
});

app.on("second-instance", () => {
  if (!app.isReady() || appQuitting) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
