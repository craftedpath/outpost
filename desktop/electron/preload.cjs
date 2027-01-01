const { contextBridge, ipcRenderer } = require("electron");

const HOME_DIRECTORY_FLAG = "--outpost-home-directory=";
const homeDirectory = (process.argv.find((argument) => argument.startsWith(HOME_DIRECTORY_FLAG)) || "").slice(HOME_DIRECTORY_FLAG.length);
const developmentBuild = process.argv.includes("--outpost-development-build");
const browserActionSubscribers = new Set();
const notifyBrowserActionSubscribers = () => {
  for (const callback of browserActionSubscribers) callback();
};

contextBridge.exposeInMainWorld("outpost", {
  getState: () => ipcRenderer.invoke("outpost:get-state"),
  getStartupState: () => ipcRenderer.invoke("outpost:get-startup-state"),
  loadArchive: (request) => ipcRenderer.invoke("outpost:load-archive", request),
  findArchiveByMessageId: (request) => ipcRenderer.invoke("outpost:find-archive-by-message", request),
  updateArchiveImages: (request) => ipcRenderer.invoke("outpost:update-archive-images", request),
  playCompletionSound: (sound) => ipcRenderer.invoke("outpost:play-completion-sound", sound),
  showNotification: (request) => ipcRenderer.invoke("outpost:show-notification", request),
  onNotificationClick: (callback) => {
    const listener = (_event, target) => callback(target);
    ipcRenderer.on("outpost:open-notification-target", listener);
    return () => ipcRenderer.removeListener("outpost:open-notification-target", listener);
  },
  setState: (state) => ipcRenderer.invoke("outpost:set-state", state),
  flushState: (state) => ipcRenderer.sendSync("outpost:flush-state", state),
  runJournalIdsSync: () => ipcRenderer.sendSync("outpost:run-journal-ids-sync"),
  runJournalIds: () => ipcRenderer.invoke("outpost:run-journal-ids"),
  runJournals: (runIds) => ipcRenderer.invoke("outpost:run-journals", runIds),
  phoneCanvas: (request) => ipcRenderer.invoke("outpost:phone-canvas",request),
  loadCanvas: (request) => ipcRenderer.invoke("outpost:load-canvas", request),
  canvasRevision: (request) => ipcRenderer.invoke("outpost:canvas-revision", request),
  compileInlineCanvas: (request) => ipcRenderer.invoke("outpost:compile-inline-canvas", request),
  setCanvasState: (request) => ipcRenderer.invoke("outpost:set-canvas-state", request),
  loadCanvasMarkup: (request) => ipcRenderer.invoke("outpost:load-canvas-markup", request),
  saveCanvasMarkup: (request) => ipcRenderer.invoke("outpost:save-canvas-markup", request),
  deleteCanvas: (request) => ipcRenderer.invoke("outpost:delete-canvas", request),
  listSecrets: () => ipcRenderer.invoke("outpost:list-secrets"),
  saveSecret: (request) => ipcRenderer.invoke("outpost:save-secret", request),
  deleteSecret: (request) => ipcRenderer.invoke("outpost:delete-secret", request),
  workspaceProviderStatus: () => ipcRenderer.invoke("outpost:workspace-provider-status"),
  workspaceProviderCatalog: () => ipcRenderer.invoke("outpost:workspace-provider-catalog"),
  listWorkspaceProjects: () => ipcRenderer.invoke("outpost:list-workspace-projects"),
  listWorkspaceToday: () => ipcRenderer.invoke("outpost:list-workspace-today"),
  listMits: () => ipcRenderer.invoke("outpost:list-mits"),
  setMit: (request) => ipcRenderer.invoke("outpost:set-mit", request),
  removeMit: (request) => ipcRenderer.invoke("outpost:remove-mit", request),
  completeMit: (request) => ipcRenderer.invoke("outpost:complete-mit", request),
  createMit: (request) => ipcRenderer.invoke("outpost:create-mit", request),
  focusMainWindow: () => ipcRenderer.invoke("outpost:focus-main-window"),
  setChromeStatus: (status) => ipcRenderer.send("outpost:chrome-status", status),
  onRefreshMits: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("outpost:refresh-mits", listener);
    return () => ipcRenderer.removeListener("outpost:refresh-mits", listener);
  },
  getWorkspaceProject: (request) => ipcRenderer.invoke("outpost:get-workspace-project", request),
  getCanvasPlacement: (canvasId) => ipcRenderer.invoke("outpost:get-canvas-placement", { canvasId }),
  placeCanvasInProject: (projectId, canvasId, title) => ipcRenderer.invoke("outpost:place-canvas-in-project", { projectId, canvasId, title }),
  getWorkspaceMemory: (request) => ipcRenderer.invoke("outpost:get-workspace-memory", request),
  saveWorkspaceMemory: (request) => ipcRenderer.invoke("outpost:save-workspace-memory", request),
  projectData: (request) => ipcRenderer.invoke("outpost:project-data", request),
  listWorkspaceSkills: (request) => ipcRenderer.invoke("outpost:list-workspace-skills", request),
  getWorkspaceSkill: (request) => ipcRenderer.invoke("outpost:get-workspace-skill", request),
  saveWorkspaceSkill: (request) => ipcRenderer.invoke("outpost:save-workspace-skill", request),
  deleteWorkspaceSkill: (request) => ipcRenderer.invoke("outpost:delete-workspace-skill", request),
  listLearningProposals: (request) => ipcRenderer.invoke("outpost:list-learning-proposals", request),
  createLearningProposal: (request) => ipcRenderer.invoke("outpost:create-learning-proposal", request),
  reviewLearningProposal: (request) => ipcRenderer.invoke("outpost:review-learning-proposal", request),
  reviewLocalSkillProposal: (request) => ipcRenderer.invoke("outpost:review-local-skill-proposal", request),
  getDatabase: (request) => ipcRenderer.invoke("outpost:get-database", request),
  listDatabaseRecords: (request) => ipcRenderer.invoke("outpost:list-database-records", request),
  getDatabaseRecord: (request) => ipcRenderer.invoke("outpost:get-database-record", request),
  createDatabaseRecord: (request) => ipcRenderer.invoke("outpost:create-database-record", request),
  updateDatabaseRecord: (request) => ipcRenderer.invoke("outpost:update-database-record", request),
  relateDatabaseRecord: (request) => ipcRenderer.invoke("outpost:relate-database-record", request),
  unrelateDatabaseRecord: (request) => ipcRenderer.invoke("outpost:unrelate-database-record", request),
  updateDatabase: (request) => ipcRenderer.invoke("outpost:update-database", request),
  addDatabaseProperty: (request) => ipcRenderer.invoke("outpost:add-database-property", request),
  updateDatabaseProperty: (request) => ipcRenderer.invoke("outpost:update-database-property", request),
  updateDatabaseLayout: (request) => ipcRenderer.invoke("outpost:update-database-layout", request),
  createDatabase: (request) => ipcRenderer.invoke("outpost:create-database", request),
  createRelationType: (request) => ipcRenderer.invoke("outpost:create-relation-type", request),
  deleteDatabaseRecord: (request) => ipcRenderer.invoke("outpost:delete-database-record", request),
  openExternal: (url) => ipcRenderer.invoke("outpost:open-external", url),
  openPath: (filePath) => ipcRenderer.invoke("outpost:open-path", filePath),
  previewChatFile: (path) => ipcRenderer.invoke("outpost:preview-chat-file", path),
  releaseChatMedia: (url) => ipcRenderer.send("outpost:release-chat-media", url),
  inspectLocalPath: (request) => ipcRenderer.invoke("outpost:inspect-local-path", request),
  revealLocalPath: (request) => ipcRenderer.invoke("outpost:reveal-local-path", request),
  listLocalEditors: () => ipcRenderer.invoke("outpost:list-local-editors"),
  openLocalPathWith: (request) => ipcRenderer.invoke("outpost:open-local-path-with", request),
  loginStatus: () => ipcRenderer.invoke("outpost:login-status"),
  browserState: () => ipcRenderer.invoke("outpost:browser-state"),
  cuaStatus: () => ipcRenderer.invoke("outpost:cua-status"),
  requestCuaPermissions: () => ipcRenderer.invoke("outpost:cua-permissions"),
  openCuaPermissionSettings: (permission) => ipcRenderer.invoke("outpost:cua-permission-settings", permission),
  computerUseState: () => ipcRenderer.invoke("outpost:computer-use-state"),
  setComputerUse: (request) => ipcRenderer.invoke("outpost:set-computer-use", request),
  showBrowser: () => ipcRenderer.invoke("outpost:browser-show"),
  openBrowser: (url) => ipcRenderer.invoke("outpost:browser-open", url),
  pauseBrowser: (paused) => ipcRenderer.invoke("outpost:browser-pause", paused),
  pairChrome: () => ipcRenderer.invoke("outpost:browser-pair-chrome"),
  browserExtensionFolder: () => ipcRenderer.invoke("outpost:browser-extension-folder"),
  editBrowserGroup: (request) => ipcRenderer.invoke("outpost:browser-edit-group", request),
  registerBrowserGuest: (request) => ipcRenderer.invoke("outpost:browser-register-guest", request),
  browserGuestShown: (request) => ipcRenderer.invoke("outpost:browser-guest-shown", request),
  browserSiteData: (url, partition) => ipcRenderer.invoke("outpost:browser-site-data", url, partition),
  browserAgentDownloads: () => ipcRenderer.invoke("outpost:browser-agent-downloads"),
  setBrowserAgentDownloads: (request) => ipcRenderer.invoke("outpost:set-browser-agent-downloads", request),
  clearBrowserSiteData: (url, partition) => ipcRenderer.invoke("outpost:browser-clear-site-data", url, partition),
  listBrowserExtensions: () => ipcRenderer.invoke("outpost:browser-extensions"),
  installBrowserExtension: (input) => ipcRenderer.invoke("outpost:browser-extension-install", input),
  removeBrowserExtension: (id) => ipcRenderer.invoke("outpost:browser-extension-remove", id),
  approveBrowserExtensionUpdate: (id) => ipcRenderer.invoke("outpost:browser-extension-approve-update", id),
  onBrowserExtensions: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("outpost:browser-extensions-changed", listener);
    return () => ipcRenderer.removeListener("outpost:browser-extensions-changed", listener);
  },
  // Toolbar actions go through electron-chrome-extensions' remote channel for Outpost's browser session.
  browserExtensionActions: () => ipcRenderer.invoke("crx-msg-remote", "persist:orbit-code-browser", "browserAction.getState"),
  activateBrowserExtension: (details) => ipcRenderer.invoke("crx-msg-remote", "persist:orbit-code-browser", "browserAction.activate", details),
  selectBrowserExtensionTab: (tabId) => ipcRenderer.invoke("outpost:browser-extension-select-tab", tabId),
  onBrowserExtensionActions: (callback) => {
    // The library keeps one observer per Outpost window, so every browser tab's menu shares it.
    // Removing it when one tab closes would stop updates for the tabs still open.
    browserActionSubscribers.add(callback);
    if (browserActionSubscribers.size === 1) {
      ipcRenderer.on("browserAction.update", notifyBrowserActionSubscribers);
      void ipcRenderer.invoke("crx-msg-remote", "persist:orbit-code-browser", "browserAction.addObserver").catch(() => {});
    }
    return () => {
      if (!browserActionSubscribers.delete(callback) || browserActionSubscribers.size) return;
      ipcRenderer.removeListener("browserAction.update", notifyBrowserActionSubscribers);
      void ipcRenderer.invoke("crx-msg-remote", "persist:orbit-code-browser", "browserAction.removeObserver").catch(() => {});
    };
  },
  onBrowserState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("outpost:browser-state", listener);
    return () => ipcRenderer.removeListener("outpost:browser-state", listener);
  },
  onBrowserFocusGuest: (callback) => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on("outpost:browser-focus-guest", listener);
    return () => ipcRenderer.removeListener("outpost:browser-focus-guest", listener);
  },
  answerBrowserInline: (request) => ipcRenderer.invoke("outpost:browser-answer-inline", request),
  onBrowserOpenInline: (callback) => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on("outpost:browser-open-inline", listener);
    return () => ipcRenderer.removeListener("outpost:browser-open-inline", listener);
  },
  onBrowserGroupInline: (callback) => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on("outpost:browser-group-inline", listener);
    return () => ipcRenderer.removeListener("outpost:browser-group-inline", listener);
  },
  onBrowserCloseInline: (callback) => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on("outpost:browser-close-inline", listener);
    return () => ipcRenderer.removeListener("outpost:browser-close-inline", listener);
  },
  /** Main asks Outpost's window to encode a recorded proof clip; the reply goes back by id. */
  onProofEncode: (callback) => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on("outpost:proof-encode", listener);
    return () => ipcRenderer.removeListener("outpost:proof-encode", listener);
  },
  proofEncoded: (id, result) => ipcRenderer.send("outpost:proof-encoded", id, result),
  onBrowserMobileGuest: (callback) => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on("outpost:browser-mobile-guest", listener);
    return () => ipcRenderer.removeListener("outpost:browser-mobile-guest", listener);
  },
  browserAgentGuests: () => ipcRenderer.invoke("outpost:browser-agent-guests"),
  onBrowserAgentGuests: (callback) => {
    const listener = (_event, guests) => callback(guests);
    ipcRenderer.on("outpost:browser-agent-guests", listener);
    return () => ipcRenderer.removeListener("outpost:browser-agent-guests", listener);
  },
  browserAgentCurrent: () => ipcRenderer.invoke("outpost:browser-agent-current"),
  onBrowserAgentCurrent: (callback) => {
    const listener = (_event, guests) => callback(guests);
    ipcRenderer.on("outpost:browser-agent-current", listener);
    return () => ipcRenderer.removeListener("outpost:browser-agent-current", listener);
  },
  onBrowserPointer: (callback) => {
    const listener = (_event, pointer) => callback(pointer);
    ipcRenderer.on("outpost:browser-pointer", listener);
    return () => ipcRenderer.removeListener("outpost:browser-pointer", listener);
  },
  // Inline browser pane: permission and sign-in prompts, downloads, and what a page guest reports.
  browserPrompts: () => ipcRenderer.invoke("outpost:browser-prompts"),
  answerBrowserPrompt: (answer) => ipcRenderer.invoke("outpost:browser-answer-prompt", answer),
  onBrowserPrompts: (callback) => {
    const listener = (_event, prompts) => callback(prompts);
    ipcRenderer.on("outpost:browser-prompts", listener);
    return () => ipcRenderer.removeListener("outpost:browser-prompts", listener);
  },
  browserSitePermissions: (url) => ipcRenderer.invoke("outpost:browser-site-permissions", url),
  resetBrowserSitePermission: (request) => ipcRenderer.invoke("outpost:browser-reset-site-permission", request),
  browserDownloads: () => ipcRenderer.invoke("outpost:browser-downloads"),
  browserDownloadAction: (request) => ipcRenderer.invoke("outpost:browser-download-action", request),
  clearBrowserDownloads: () => ipcRenderer.invoke("outpost:browser-downloads-clear"),
  onBrowserDownloads: (callback) => {
    const listener = (_event, downloads) => callback(downloads);
    ipcRenderer.on("outpost:browser-downloads", listener);
    return () => ipcRenderer.removeListener("outpost:browser-downloads", listener);
  },
  setBrowserMuted: (request) => ipcRenderer.invoke("outpost:browser-set-muted", request),
  browserNavHistory: (request) => ipcRenderer.invoke("outpost:browser-nav-history", request),
  browserNavGo: (request) => ipcRenderer.invoke("outpost:browser-nav-go", request),
  copyBrowserImage: (request) => ipcRenderer.invoke("outpost:browser-copy-image", request),
  addBrowserDictionaryWord: (word) => ipcRenderer.invoke("outpost:browser-add-dictionary-word", word),
  onBrowserGuestKey: (callback) => {
    const listener = (_event, key) => callback(key);
    ipcRenderer.on("outpost:browser-guest-key", listener);
    return () => ipcRenderer.removeListener("outpost:browser-guest-key", listener);
  },
  onBrowserAudio: (callback) => {
    const listener = (_event, audio) => callback(audio);
    ipcRenderer.on("outpost:browser-audio", listener);
    return () => ipcRenderer.removeListener("outpost:browser-audio", listener);
  },
  onBrowserGuestSleeping: (callback) => {
    const listener = (_event, guest) => callback(guest);
    ipcRenderer.on("outpost:browser-guest-sleeping", listener);
    return () => ipcRenderer.removeListener("outpost:browser-guest-sleeping", listener);
  },
  onBrowserZoom: (callback) => {
    const listener = (_event, zoom) => callback(zoom);
    ipcRenderer.on("outpost:browser-zoom", listener);
    return () => ipcRenderer.removeListener("outpost:browser-zoom", listener);
  },
  onBrowserCloseGuest: (callback) => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on("outpost:browser-close-guest", listener);
    return () => ipcRenderer.removeListener("outpost:browser-close-guest", listener);
  },
  computerStatus: () => ipcRenderer.invoke("outpost:computer-status"),
  aiProviderStatus: () => ipcRenderer.invoke("outpost:ai-provider-status"),
  openRouterImageModels: () => ipcRenderer.invoke("outpost:openrouter-image-models"),
  refreshAiCatalogs: () => ipcRenderer.invoke("outpost:refresh-ai-catalogs"),
  updateClaudeCode: () => ipcRenderer.invoke("outpost:update-claude-code"),
  configureAiProvider: (request) => ipcRenderer.invoke("outpost:configure-ai-provider", request),
  fireworksUsage: (request) => ipcRenderer.invoke("outpost:fireworks-usage", request),
  codexUsage: () => ipcRenderer.invoke("outpost:codex-usage"),
  codexConsumeResetCredit: (request) => ipcRenderer.invoke("outpost:codex-reset-credit", request),
  openRouterUsage: () => ipcRenderer.invoke("outpost:openrouter-usage"),
  grokUsage: () => ipcRenderer.invoke("outpost:grok-usage"),
  antigravityUsage: () => ipcRenderer.invoke("outpost:antigravity-usage"),
  claudeCodeUsage: () => ipcRenderer.invoke("outpost:claude-code-usage"),
  selectAiModel: (request) => ipcRenderer.invoke("outpost:select-ai-model", request),
  selectOpenRouterRouting: (request) => ipcRenderer.invoke("outpost:select-openrouter-routing", request),
  setAiModelEnabled: (request) => ipcRenderer.invoke("outpost:set-ai-model-enabled", request),
  selectComputerHandoffModel: (request) => ipcRenderer.invoke("outpost:select-computer-handoff-model", request),
  disconnectAiProvider: () => ipcRenderer.invoke("outpost:disconnect-ai-provider"),
  signOutAiProvider: (request) => ipcRenderer.invoke("outpost:sign-out-ai-provider", request),
  listAgentPlugins: () => ipcRenderer.invoke("outpost:list-agent-plugins"),
  deleteAgentSkill: (request) => ipcRenderer.invoke("outpost:delete-agent-skill", request),
  configureConnector: (request) => ipcRenderer.invoke("outpost:configure-connector", request),
  authorizeMcpConnector: (request) => ipcRenderer.invoke("outpost:authorize-mcp-connector", request),
  catalogProviderStatus: () => ipcRenderer.invoke("outpost:catalog-provider-status"),
  selectCatalogProvider: (request) => ipcRenderer.invoke("outpost:select-catalog-provider", request),
  configureCatalogProvider: (request) => ipcRenderer.invoke("outpost:configure-catalog-provider", request),
  listCatalogProvider: (request) => ipcRenderer.invoke("outpost:list-catalog-provider", request),
  enableCatalogItem: (request) => ipcRenderer.invoke("outpost:enable-catalog-item", request),
  verifyCatalogItem: (request) => ipcRenderer.invoke("outpost:verify-catalog-item", request),
  disableCatalogItem: (request) => ipcRenderer.invoke("outpost:disable-catalog-item", request),
  listCatalogItemTools: (request) => ipcRenderer.invoke("outpost:list-catalog-item-tools", request),
  updateCatalogItemTools: (request) => ipcRenderer.invoke("outpost:update-catalog-item-tools", request),
  listCatalogItemAccounts: (request) => ipcRenderer.invoke("outpost:list-catalog-item-accounts", request),
  removeCatalogItemAccount: (request) => ipcRenderer.invoke("outpost:remove-catalog-item-account", request),
  configureComputer: (request) => ipcRenderer.invoke("outpost:configure-computer", request),
  disconnectComputer: () => ipcRenderer.invoke("outpost:disconnect-computer"),
  computerSetupStatus: () => ipcRenderer.invoke("outpost:computer-setup-status"),
  computerDisplay: (request) => ipcRenderer.invoke("outpost:computer-display", request),
  runBot: (request) => ipcRenderer.invoke("outpost:run-bot", request),
  answerPermission: (request) => ipcRenderer.invoke("outpost:answer-permission", request),
  mcpToolCatalog: () => ipcRenderer.invoke("outpost:mcp-tool-catalog"),
  nameChat: (request) => ipcRenderer.invoke("outpost:name-chat", request),
  nameCommit: (request) => ipcRenderer.invoke("outpost:name-commit", request),
  stopBot: (runId, reason = "", guestId) => ipcRenderer.invoke("outpost:stop-bot", runId, reason, guestId),
  logLifecycle: (event, details = {}) => ipcRenderer.send("outpost:lifecycle-log", { event, details }),
  steerBot: (request) => ipcRenderer.invoke("outpost:steer-bot", request),
  followUpBot: (request) => ipcRenderer.invoke("outpost:follow-up-bot", request),
  chooseWorkspace: (options = {}) => ipcRenderer.invoke("outpost:choose-workspace", options),
  pushRecentFolder: (path) => ipcRenderer.invoke("outpost:push-recent-folder", { path }),
  saveTranscript: (request) => ipcRenderer.invoke("outpost:save-transcript", request),
  onMenuAction: (callback) => {
    const listener = (_event, action) => callback(action);
    ipcRenderer.on("outpost:menu-action", listener);
    return () => ipcRenderer.removeListener("outpost:menu-action", listener);
  },
  gitStatus: (request) => ipcRenderer.invoke("outpost:git-status", request),
  gitDiscardChanges: (request) => ipcRenderer.invoke("outpost:git-discard-changes", request),
  gitDiscardFile: (request) => ipcRenderer.invoke("outpost:git-discard-file", request),
  checkpointChanges: (request) => ipcRenderer.invoke("outpost:checkpoint-changes", request),
  restoreCheckpoint: (request) => ipcRenderer.invoke("outpost:restore-checkpoint", request),
  gitDiff: (request) => ipcRenderer.invoke("outpost:git-diff", request),
  gitCommit: (request) => ipcRenderer.invoke("outpost:git-commit", request),
  gitPush: (request) => ipcRenderer.invoke("outpost:git-push", request),
  gitListBranches: (request) => ipcRenderer.invoke("outpost:git-branches", request),
  gitSwitchBranch: (request) => ipcRenderer.invoke("outpost:git-switch-branch", request),
  gitCreateBranch: (request) => ipcRenderer.invoke("outpost:git-create-branch", request),
  gitCreatePullRequest: (request) => ipcRenderer.invoke("outpost:git-create-pr", request),
  createThreadWorktree: (request) => ipcRenderer.invoke("outpost:worktree-create", request),
  threadWorktreeStatus: (request) => ipcRenderer.invoke("outpost:worktree-status", request),
  mergeThreadWorktree: (request) => ipcRenderer.invoke("outpost:worktree-merge", request),
  removeThreadWorktree: (request) => ipcRenderer.invoke("outpost:worktree-remove", request),
  sweepThreadWorktrees: (request) => ipcRenderer.invoke("outpost:worktree-sweep", request),
  listNodeProcesses: (request) => ipcRenderer.invoke("outpost:node-processes", request),
  quitNodeProcess: (request) => ipcRenderer.invoke("outpost:quit-node-process", request),
  listCodeDirectory: (request) => ipcRenderer.invoke("outpost:code-list", request),
  readCodeFile: (request) => ipcRenderer.invoke("outpost:code-read", request),
  readCodeImage: (request) => ipcRenderer.invoke("outpost:code-image", request),
  saveChatImages: (request) => ipcRenderer.invoke("outpost:save-chat-images", request),
  copyChatImage: (request) => ipcRenderer.invoke("outpost:copy-chat-image", request),
  listWorkLog: () => ipcRenderer.invoke("outpost:log-list"),
  countWorkLog: () => ipcRenderer.invoke("outpost:log-count"),
  markWorkLog: (change) => ipcRenderer.invoke("outpost:log-mark", change),
  seenWorkLog: () => ipcRenderer.invoke("outpost:log-seen"),
  onWorkLogChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("outpost:log-changed", listener);
    return () => ipcRenderer.removeListener("outpost:log-changed", listener);
  },
  listImages: () => ipcRenderer.invoke("outpost:images-list"),
  trashImages: (request) => ipcRenderer.invoke("outpost:images-trash", request),
  restoreImages: (request) => ipcRenderer.invoke("outpost:images-restore", request),
  saveLibraryImage: (request) => ipcRenderer.invoke("outpost:images-save", request),
  writeCodeFile: (request) => ipcRenderer.invoke("outpost:code-write", request),
  watchGit: (request) => ipcRenderer.invoke("outpost:git-watch", request),
  onGitStatusChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("outpost:git-status-changed", listener);
    return () => ipcRenderer.removeListener("outpost:git-status-changed", listener);
  },
  openCodeTerminal: (request) => ipcRenderer.invoke("outpost:open-code-terminal", request),
  cloudStatus: (request) => ipcRenderer.invoke("outpost:cloud-status", request),
  cloudSetLimit: (request) => ipcRenderer.invoke("outpost:cloud-set-limit", request),
  cloudSetCodex: (request) => ipcRenderer.invoke("outpost:cloud-set-codex", request),
  cloudSetPi: (request) => ipcRenderer.invoke("outpost:cloud-set-pi", request),
  cloudSetPiLimit: (request) => ipcRenderer.invoke("outpost:cloud-set-pi-limit", request),
  cloudSignIn: (request) => ipcRenderer.invoke("outpost:cloud-sign-in", request),
  cloudSignOut: () => ipcRenderer.invoke("outpost:cloud-sign-out"),
  cloudIgnoredFiles: (request) => ipcRenderer.invoke("outpost:cloud-ignored-files", request),
  cloudDeleteMachine: (request) => ipcRenderer.invoke("outpost:cloud-delete-machine", request),
  onCloudChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("outpost:cloud-changed", listener);
    return () => ipcRenderer.removeListener("outpost:cloud-changed", listener);
  },
  onCloudSignInPhase: (callback) => {
    const listener = (_event, { phase }) => callback(phase);
    ipcRenderer.on("outpost:cloud-sign-in-phase", listener);
    return () => ipcRenderer.removeListener("outpost:cloud-sign-in-phase", listener);
  },
  startCodeTerminal: (request) => ipcRenderer.invoke("outpost:terminal-start", request),
  writeCodeTerminal: (request) => ipcRenderer.invoke("outpost:terminal-write", request),
  resizeCodeTerminal: (request) => ipcRenderer.invoke("outpost:terminal-resize", request),
  killCodeTerminal: (request) => ipcRenderer.invoke("outpost:terminal-kill", request),
  onCodeTerminalData: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("outpost:terminal-data", listener);
    return () => ipcRenderer.removeListener("outpost:terminal-data", listener);
  },
  onCodeTerminalExit: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("outpost:terminal-exit", listener);
    return () => ipcRenderer.removeListener("outpost:terminal-exit", listener);
  },
  updateState: () => ipcRenderer.invoke("outpost:update-state"),
  installUpdate: () => ipcRenderer.invoke("outpost:install-update"),
  relaunchApp: () => ipcRenderer.invoke("outpost:relaunch-app"),
  onUpdateState: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("outpost:update-state", listener);
    return () => ipcRenderer.removeListener("outpost:update-state", listener);
  },
  remoteStatus: () => ipcRenderer.invoke("outpost:remote-status"),
  exportRemoteRelay: () => ipcRenderer.invoke("outpost:remote-export-relay"),
  setRemoteEnabled: (enabled) => ipcRenderer.invoke("outpost:remote-set-enabled", enabled),
  setRemoteConfig: (config) => ipcRenderer.invoke("outpost:remote-set-config", config),
  createRemotePairing: () => ipcRenderer.invoke("outpost:remote-create-pairing"),
  cancelRemotePairing: () => ipcRenderer.invoke("outpost:remote-cancel-pairing"),
  revokeRemoteDevice: (deviceId) => ipcRenderer.invoke("outpost:remote-revoke-device", deviceId),
  setRemoteKeepAwake: (enabled) => ipcRenderer.invoke("outpost:remote-set-keep-awake", enabled),
  setRemoteLidClosedAwake: (enabled) => ipcRenderer.invoke("outpost:remote-set-lid-closed-awake", enabled),
  onRemoteStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("outpost:remote-status-changed", listener);
    return () => ipcRenderer.removeListener("outpost:remote-status-changed", listener);
  },
  // Outpost Remote: the phone's subscriptions and commands arrive here; projections go back to main.
  onRemoteSubscriptions: (callback) => {
    const listener = (_event, subscriptions) => callback(subscriptions);
    ipcRenderer.on("outpost:remote-subscriptions", listener);
    return () => ipcRenderer.removeListener("outpost:remote-subscriptions", listener);
  },
  onRemoteCommand: (callback) => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on("outpost:remote-command", listener);
    return () => ipcRenderer.removeListener("outpost:remote-command", listener);
  },
  remoteCommandResult: (result) => ipcRenderer.send("outpost:remote-command-result", result),
  remotePublish: (update) => ipcRenderer.send("outpost:remote-publish", update),
  remoteRendererReady: () => ipcRenderer.send("outpost:remote-renderer-ready"),
  onBotEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("outpost:bot-event", listener);
    return () => ipcRenderer.removeListener("outpost:bot-event", listener);
  },
  dictationState: () => ipcRenderer.invoke("outpost:dictation-state"),
  updateDictation: (patch) => ipcRenderer.invoke("outpost:dictation-update", patch),
  listenForDictation: () => ipcRenderer.invoke("outpost:dictation-listen"),
  finishDictation: () => ipcRenderer.invoke("outpost:dictation-finish"),
  cancelDictation: () => ipcRenderer.invoke("outpost:dictation-cancel"),
  claimDictation: (request) => ipcRenderer.invoke("outpost:dictation-claim", request),
  previewDictationSound: () => ipcRenderer.invoke("outpost:dictation-preview-sound"),
  downloadDictation: () => ipcRenderer.invoke("outpost:dictation-download"),
  allowDictation: (permission) => ipcRenderer.invoke("outpost:dictation-allow", permission),
  setDictationOpenAtLogin: (open) => ipcRenderer.invoke("outpost:dictation-open-at-login", open),
  onDictationStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("outpost:dictation-status", listener);
    return () => ipcRenderer.removeListener("outpost:dictation-status", listener);
  },
  onDictationEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("outpost:dictation-event", listener);
    return () => ipcRenderer.removeListener("outpost:dictation-event", listener);
  },
  onDictationLevel: (callback) => {
    const listener = (_event, db) => callback(db);
    ipcRenderer.on("outpost:dictation-level", listener);
    return () => ipcRenderer.removeListener("outpost:dictation-level", listener);
  },
  platform: process.platform,
  homeDirectory,
  developmentBuild,
});
