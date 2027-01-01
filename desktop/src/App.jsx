import {reviewedDiff,verifyReview} from "./remoteCode";
import {phoneWorkspace} from "./remoteWorkspace";
import { AppHeader, ShellPaneTitlebarSlot, ShellTitlebarSlot } from "./AppHeader";
import { Children, cloneElement, Fragment, memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import {
  AppWindow,
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowCounterClockwise,
  ArrowRight,
  ArrowSquareOut,
  ArrowUp,
  ArrowsInSimple,
  ArrowsOutSimple,
  Bell,
  Briefcase,
  CalendarBlank,
  CaretDown,
  CaretRight,
  ListDashes,
  ChartBar,
  ChatDots,
  CheckSquare,
  Check,
  CircleNotch,
  ClockCounterClockwise,
  CopySimple,
  Cpu,
  Desktop,
  DotsThree,
  EnvelopeSimple,
  Eraser,
  Folder,
  FolderOpen,
  FolderSimpleMinus,
  FolderSimplePlus,
  Globe,
  FolderPlus,
  GitBranch,
  GitFork,
  GitDiff,
  Hash,
  Palette,
  GearSix,
  LinkBreak,
  MagnifyingGlass,
  NotePencil,
  PencilSimple,
  Pause,
  Plus,
  Images,
  Notebook,
  PushPin,
  PuzzlePiece,
  ShieldCheck,
  SidebarSimple,
  Stack,
  Stop,
  TerminalWindow,
  Trash,
  SignOut,
  UserCircle,
  X,
} from "@phosphor-icons/react";
import { ShelfSection, ShelfThread, SnoozeButton, useSnoozeWakeup } from "./ThreadShelf";
import { ThreadShelfMotion } from "./ThreadShelfMotion";
import { ThreadStateRow, ThreadStatusMark, threadRowState } from "./ThreadStatusMark.jsx";
import { MotionBackdrop, MotionMatrix, MotionPresence, MotionSurface, MotionTabs, MotionToggle } from "./Motion";
import { ActivityStack } from "./ActivityStackView";
import { ChoiceAnswered } from "./ChoiceAnswered.jsx";
import { WorkCanvasContext, WorkTranscript } from "./WorkTranscript.jsx";
import { createWorkMessage, chatTranscriptMarkdown, deliverPendingSteer, inlineCanvasMessageIds, placeCanvasInWork, requeueUndeliveredSteers, reviseRunReply, runShowsWorkTranscript, steerWorkTranscript, steeredReplyText, updateWorkTranscript, workFinalText } from "./workTranscript.js";
import { ComposerModelPicker, MODEL_EFFORTS, MODEL_SPEEDS } from "./ComposerModelPicker";
import { moveFavoriteModel, normalizeFavoriteModels, toggleFavoriteModel } from "./modelFavorites";
import { ComposerPermissionsPicker } from "./ComposerPermissionsPicker";
import { ComposerAddMenu } from "./ComposerAddMenu";
import { Button } from "./Button";
import { Field, Input } from "./Input";
import { Popup } from "./Popup";
import { SectionHeading } from "./SectionHeading";
import { DecisionWindow } from "./DecisionWindow";
import { ComposerRunOnPicker } from "./ComposerRunOnPicker";
import { CloudMergeWarning } from "./CloudMergeWarning";
import { TermsNotice } from "./TermsNotice";
import { cloudIgnoredFiles, cloudReady, cloudStatus, deleteCloudMachine, onCloudChanged } from "./cloudClient.js";
import { ComposerToolbarButton } from "./ComposerToolbarButton";
import { ComposerQueue } from "./ComposerQueue";
import { ComposerCapabilityChip, ComposerMentionChip, ComposerMentionPicker } from "./ComposerMentionPicker";
import { ContextMenu } from "./ContextMenu";
import { CanvasPreview } from "./CanvasPreview";
import { CanvasPublishControl } from "./CanvasPublishControl";
import { CanvasProjectControl } from "./CanvasProjectControl";
import { canvasPlacementProjectsToRefresh } from "./canvasPlacement";
import { ColumnResizeHandle } from "./ColumnResizeHandle";
import { clampColumnWidth, clearColumnWidth, columnWidthFromPointer, COMPACT_LAYOUT_WIDTH, defaultColumnWidth, responsiveCollapse, sidebarCollapsesFromPointer, widestColumnWidth } from "./columnLayout";
import { appendCanvasMessage, findCanvasRecord, findDeletedCanvasRecord, findPublishedCanvasRecord, removeCanvasMessage, workspaceCanvasCatalog } from "./canvas";
import { deleteCanvas, openExternal, openPath } from "./canvasClient";
import { HandoffBatchMessage, HandoffInboundMessage, HandoffPeek, HandoffSourceMessage } from "./HandoffMessage";
import { RoutineEventMessage } from "./RoutineEventMessage.jsx";
import { branchConversation, branchSource, canBranchFromMessage } from "./conversationBranch.js";
import { editableUserMessageId, lastEditableUserMessageId, messageVersions, replacedFileCheckpoints, rewindForEdit, switchMessageVersion, userMessagePrompt } from "./userMessageEdit.js";
import { MessageVersionNav } from "./MessageVersionNav";
import { ConversationBranchNotice } from "./ConversationBranchNotice.jsx";
import { BotMessageFooter } from "./BotMessageFooter";
import { ComposerRunMarker, GoalEventMessage, GoalFooterNote } from "./ComposerGoal";
import { applyGoalUpdate, currentGoal, dismissGoal, goalSuggestions, goalCommandError, parseGoalCommand } from "./goalStatus.js";
import { UserMessageEditor } from "./UserMessageEditor";
import { useConversationViewport } from "./useConversationViewport.js";
import { showsBotReplyFooter } from "./botReplyCopy";
import { MessageAttachments } from "./MessageAttachments";
import { WorkspaceBindingCard } from "./WorkspaceBindingCard";
import { MessageCodeActionsContext, MessageFileRootContext, MessageReplyContext, MessageText } from "./MessageText";
import { liveReplyButton, replyKeyNumber } from "./markdownReplyButtons";
import { InlineCanvasActionContext, InlineCanvasLiveContext } from "./InlineCanvas";
import { replaceCanvasBlocks } from "./markdownInlineCanvas";
import { LearningProposalEvent, LearningProposalReview, SkillSaveEvent } from "./LearningProposalMessage";
import { appendLearningProposals, appendSkillSaveMessage, findPendingLearningProposal, learningProposalMessage, updateLearningProposal } from "./learningProposal";
import { PermissionPrompt } from "./PermissionPrompt";
import { PopupMenu } from "./PopupMenu";
import { PopupSurface } from "./PopupSurface";
import { CodebasePicker } from "./CodebasePicker";
import { ChatDetailsCard } from "./ChatDetailsCard.jsx";
import { CodePaneLauncher } from "./CodePaneLauncher.jsx";
import { CustomSelect } from "./CustomSelect";
import { buildComposedHandoffMessage, buildDelegatedMessage, buildHandoffRelayMessage, buildSourceMentionPrompt, buildTeammateBrief, buildWorkspaceHandoff, classifyMentionIntent, dropTeamHandoffMessages, groupConversationHandoffs, handoffMentions, handoffStatusText, mentionTokenAtCaret, skillTokenAtCaret, splitSourceMentionReply, visibleSourceMentionText } from "./mentionUtils";
import { canDispatchQueuedRun } from "./runRouting";
import { PERMISSION_ALLOW_ALWAYS, TOOL_MODE_FULL, TOOL_MODE_REQUEST, TOOL_MODE_REVIEW, normalizeToolMode, permissionAllowedFromChoice, permissionRememberFromChoice } from "./toolMode";
import { normalizeToolRules } from "./toolPolicyTable";
import { addToolGrant, normalizeToolGrants, toolGrantKeys } from "./toolPermissionView";
import { runFailureConversationState } from "./runFailure";
import { appendModelFallbackNotice, modelFallbackForRun, normalizeModelFallbacks, usageLimitContinuation } from "./modelFallback";
import { appendSpeedFallbackNotice, withModelSpeedOption } from "./modelSpeed.js";
import { useDisplayedRunModel } from "./useDisplayedRunModel";
import { ModelFallbackNotice } from "./ModelFallbackNotice";
import { InlineEvent } from "./InlineEvent";
import { setImagesDeleted } from "./imageLibrary.js";
import { isArchiveSummary } from "./workspaceArchiveSummary.js";
import { chromeChatStatus } from "./chromeStatus.js";
import { ARCHIVE_UNDO_MS, LIVE_THREAD_ID, RESTART_INTERRUPTED_TEXT, appendRestartNotice, archiveLiveToArchives, archiveParkedChat, renameThread, threadAfterArchive, formatArchiveDate, formatArchiveLabel, hasLiveChat, isRunningStatus, moveThreadBetween, normalizeConversationHistory, openParkedChat, parkedChatTitle, parkLiveChat, restoreArchivedChat, settleRunState, sidebarThreadList, setThreadSnooze, togglePinnedChat, unarchiveToPreviousChats } from "./chatArchive";
import { advanceRunEventCursor, createRunEventGate, isTerminalRunEvent, journalEventsToReplay, journalLastSeq, reattachableRuns } from "./runReattach";
import { moveThread, threadRunPlace, mergeConflictPrompt, mergedPlaceNote, ownedWorktreeRoots, releaseThreadWorktree, shouldStartThreadOnBranch, threadBranchTitle, threadFolder, threadFolderById, threadWorktree } from "./threadWorktrees";
import { conversationForRun, conversationForStartedRun, conversationHasRunningThread, projectParkedThread, runThreadId, runningParkedThreads, updateOriginThread, updateRunThread } from "./runThreads";
import { NEW_THREAD_ID, parseRemoteThreadKey, remoteThreadKey } from "./remoteProtocol.js";
import { remoteOlderMessages } from "./remoteProjection.js";
import { useRemoteBridge } from "./useRemoteBridge.js";
import { hasStartedThread, seedStartedThread, startedThreadOrigin, threadStartMessages } from "./threadStart";
import { ArchiveToast } from "./ArchiveToast";
import { Toast } from "./Toast";
import { normalizeImageProvider, normalizeOpenRouterImageModel } from "./imageProvider.js";
import { chatTitleRequestCount, conversationNeedsModelTitle, conversationNeedsRetitle, namedChatFields, withFallbackChatTitle } from "./chatTitle";
import { composerDraftKey, moveComposerDraft, parkComposerDraft, readComposerDraft, swapInComposerDraft, writeComposerDraft } from "./composerDrafts";
import { createDraftStore } from "./composerDraftStore";
import { ComposerDictation, DictationButton } from "./ComposerDictation";
import { dictation } from "./dictation";
import { insertDictation } from "./dictationText";
import { composerEntityIds, composerSegments, insertComposerEntity, serializeComposerEntities, shiftComposerEntities, spokenComposerMessage } from "./composerEntities";
import { activityStackAttachesToFooter, activityStackInsertIndex, hasVisibleRunStreamStarted, isRunReply, mergeRunActivity, settleActivities, visibleConversationMessages, workingActivityHeading } from "./activityStack";
import { appendThought, buildProgressJournal } from "./progressJournal";
import { mergeAssistantReply } from "./assistantText";
import { composerSendAction } from "./composerSendAction";
import { canMarkConversationUnread, conversationHasSidebarUnread, conversationHasUnread, lastUnreadMessageId, markConversationRead, markConversationUnread, setThreadUnread, unreadDividerMessageId } from "./conversationUnread";
import { awaitingInputNotification, completedWorkNotification, failedWorkNotification, notificationDelivery } from "./completionNotification";
import { normalizeCompletionSound } from "./completionSound";
import { accentColor, applyAccentColor, DEFAULT_ACCENT_COLOR, normalizeAccentColor, storeAccentColor } from "./accentColor";
import { useAgentRunTabClasses } from "./agentRunSlots.js";
import { DEFAULT_PROMPT_SUGGESTION_MODE, normalizePromptSuggestionMode, visiblePromptSuggestion } from "./promptSuggestion";
import { DEFAULT_WORKING_SEND_MODE, normalizeWorkingSendMode, shouldSteerWorkingRun } from "./workingSend.js";
import { clearVisibleQueue, createQueueHolds, editInQueue, isQueueLocked, moveToQueueFront, removeFromQueue, visibleQueue } from "./messageQueue.js";
import { REMOTE_QUEUE_LOCKED, runRemoteQueueCommand } from "./remoteQueue.js";
import { runRemoteRunPlaceCommand } from "./remoteRunPlace.js";
import { sidebarLastMessageTime, stampNewMessages } from "./messageTime";
import { readBrowserWorkspace } from "./appIdentity";
import { AGENT_LIST_GROUP_KEY, appendBotToSidebarGroup, createSidebarSection, deleteSidebarSection, groupBotsBySection, moveBotToSection, moveSidebarSection, normalizeSections, TEAM_WORKROOM_GROUP_KEY, renameSidebarSection, reorderSidebarBots, sidebarBotGroupKey, UNASSIGNED_SECTION_ID } from "./sidebarSections";
import {
  appendTeammateDeleteRequest,
  applyTeammateDelete,
  applyTeammateDeleteResolution,
  collapseTeammateDeleteConfirmations,
  teammateDeletePermissionCopy,
  withTeammateDeleteOutcome,
} from "./teammateDelete";
import {
  appendSkillDeleteRequest,
  applySkillDeleteResolution,
  collapseSkillDeleteConfirmations,
  skillDeletePermissionCopy,
  withSkillDeleteOutcome,
} from "./skillDelete";
import {
  appendChoicePrompt,
  awaitingUserInput,
  buildChoicePromptRelay,
  choiceLetter,
  choicePromptQuestion,
  dismissChoicePromptsForRun,
  dismissedChoiceText,
  findPendingChoice,
  resolveChoicePromptMessage,
  withChoicePromptOutcome,
} from "./choicePrompt";
import {
  appendMcpInstallRequest,
  applyMcpInstallResolution,
  buildMcpInstallOutcomeRelay,
  dismissMcpInstallsForRun,
  findPendingMcpInstall,
  mcpInstallPermissionCopy,
  messageRetriesDeclinedMcp,
  shouldSuppressRunFailureForMcpAuth,
  skippedMcpIdsForRun,
  withMcpInstallOutcome,
} from "./mcpInstall";
import {
  appendSecretRequest,
  applySecretRequestResolution,
  buildSecretRequestRelay,
  dismissSecretRequestsForRun,
  findPendingSecretRequest,
  secretRequestFields,
  withSecretRequestOutcome,
} from "./secretRequest";
import { parseHostList, saveSecret } from "./secretsClient";
import { awayWorkingConversation, conversationSidebarStatus } from "./awayWorkingThread";
import { DelegatedInputPill } from "./DelegatedInputPill";
import {
  delegatedInputItems,
  findPendingPermissionInWorkspace,
  isOpenHandoffStatus,
  permissionHostId,
  permissionSurfaceForRun,
} from "./delegatedInput";
import {
  applyConversationReplySpace,
  conversationScrollKey,
  pinConversationToBottom,
  shouldPinConversationOnUpdate,
} from "./conversationScroll";
import { advanceGroupTurn, buildGroupParticipantPrompt, ensureGroupReplyMention, findGroupReplyMentions, groupParticipants, isGroupConversation, orderedGroupParticipants } from "./groupChatUtils";
import * as browserComputer from "./browserComputerClient";
import * as browserAiProvider from "./browserAiProviderClient";
import { ComposerUsageCheck } from "./ComposerUsageCheck";
import { useProviderUsage } from "./useProviderUsage";
import { USAGE_CHECK_PROVIDERS, USAGE_PROVIDER_LABELS } from "./usageCheck";
import * as agentPlugins from "./agentPluginClient";
import { scheduleMotionExit } from "./motionTiming";
import { AI_PROVIDERS, defaultModels, hasConnectedAiProvider, migrateProviderId, providerDefinition } from "../electron/ai/provider-registry.mjs";
import { createTeammateRecord, pickTeammateSettings, resolveTeammateModel, TEAMMATE_DEFAULT_COLORS } from "../electron/workspace/teammate-tools.mjs";
import { boundMcpInstruction, catalogMcpEntries, conversationMcpAccess, filterCapabilitiesForMcpAccess, resolveRunMcpCapabilities, setAllTeammateMcpsAllowed, setTeammateMcpAllowed, teammateAllowsMcp, teammateMcpAccess } from "../electron/plugins/mcp-access.mjs";
import { catalogSkillEntries, conversationSkillAccess, filterCapabilitiesForSkillAccess, setAllTeammateSkillsAllowed, setTeammateSkillAllowed, teammateAllowsSkill, teammateSkillAccess } from "../electron/plugins/skill-access.mjs";
import { holdSavedQueues, isDevelopmentBuild } from "./developmentBuild";
import { applyRoutineUpdate, collectDueRoutines, collectTriggeredRoutines, collectWorkspaceRoutines, createRoutineRecord, markRoutineDispatched, moveRoutineBetweenOwners, normalizeProjectLink, normalizeRoutine, projectLinkRecord, resolveRoutineOwner, routineOwnerKind, routineProject, sameProject, scheduledThreadRun, updateRoutine } from "./routineSchedule";
import { emptyNavigationHistory, navigationKey, navigationLocation, recordNavigation, stepNavigation } from "./navigationHistory";
import { agreeToTerms, completeSetup, hasCompletedSetup, needsTermsAgreement } from "./onboarding";
import { createDatabaseRecord, deleteDatabaseRecord, getDatabaseRecord, getWorkspaceProject, getWorkspaceProviderCatalog, getWorkspaceProviderStatus, listLearningProposals, listWorkspaceProjects, listWorkspaceToday, placeCanvasInProject, reviewLearningProposal, reviewLocalSkillProposal, routineTriggers, updateDatabaseRecord } from "./workspaceProviderClient";
import { TRIGGER_POLL_MS, triggerRoutineIndex, triggerRunResult } from "./routineTriggers";
import { createWorkspacePersister, flushWorkspaceState, seedWorkspaceState, writeWorkspaceState } from "./workspacePersistence";
import { requiredSelectDefaults } from "./workspaceRecord";
import { hydrateDesktopWorkspace } from "./workspaceStartup";
import { isPersistentProjectSpace, mergeProjectSpaces, normalizePinnedProjectSpaces, projectSpaces, upsertProjectSpacePin as upsertProjectSpacePinState } from "./projectSpaces";
import { SpaceAppearanceFields, spaceIconComponent } from "./spaceAppearance.jsx";
import { workspaceBinding, workspaceBindingInstruction } from "../electron/workspace-providers/contract.mjs";
import { browserUseConnected } from "../electron/computers/computer-driver.mjs";
import { dropExtraWorkTeammates, ensurePrimaryAgent, isPrimaryAgent, PRIMARY_AGENT_DEFAULTS } from "./primaryAgent";
import { failWorkSession, reconcileWorkSessions, startWorkSession, workSessionKey, workSessionPrompt } from "./workSessions";
import { qaDemoFolders } from "./qaDemoWorkspace";
import { isReadingInteraction, useReadDwell } from "./readDwell";
import { mostRecentThread, needsYouQueue, placeAtShortcut, placeShortcutLabel, placeShortcutOrder, stepNeedsYou, stepSidebarThread } from "./placeShortcuts";
import { ChatHistoryMenu } from "./ChatHistoryMenu";
import { CloudMark } from "./CloudMark.jsx";
import { ambientClock } from "./ambientMotion.js";
import { createStreamEventQueue } from "./streamEvents.js";
import { VirtualConversation } from "./VirtualConversation.jsx";
import { ChatSelectionAction } from "./ChatSelectionAction";
import { ChatQuotes } from "./ChatQuotes.jsx";
import { chatQuoteKey, normalizeChatQuotes } from "./chatQuotes.js";
import { ConversationFind } from "./ConversationFind.jsx";
import { ConversationThreadRail } from "./ConversationThreadRail.jsx";
import { ConversationOverflowProbe } from "./ConversationOverflowProbe.jsx";
import { threadRailExchanges } from "./conversationThreadRail";
import { archivedChatHistory, currentChatTitle } from "./chatHistory";
import { changeCodebaseFolder, codebaseFolderConflict, codebaseFolderConflictMessage, normalizeFolderPath, parentFolder } from "./codebaseFolder";
import { codebaseList, codebaseThreads, createCodebaseRecord, findCodebaseByPath, isCodebase, isWorkConversation, liveCodebaseSections, newChatConversationId, normalizeAppMode, normalizeCodebaseGroups, normalizeCodebaseGroupAssignments, openThreadCountLabel, resumeCodebaseId, shortenCodebasePath, normalizePinnedCodebaseIds, folderPickerSections, togglePinnedCodebase } from "./codebases";
import { FOLDER_COLORS, GROUP_NAME_LIMIT, applyGroupChanges, newGroupName, normalizeFolderColor, normalizeGroupName } from "./folderOrganization.js";
import { folderColorSwatch, runningFolderColor } from "./runningFolderColor.js";
import { normalizeItemOrder, orderItemsById, reorderItemOrder } from "./sidebarOrdering";
import { codebaseRelativePath, localImagePath } from "./codebaseFilePath";
import {
  COMPOSER_ATTACHMENT_LIMIT,
  COMPOSER_FILE_ACCEPT,
  attachmentImages,
  composerHasDraggedFiles,
  composerTransferFiles,
  readComposerFiles,
  userMessageFields,
} from "./composerAttachments";
import { CodeChangesPanel, CodeTerminalPanel } from "./lazyPanels.jsx";
import { AppSettingsNav, AppSettingsPane, CanvasInspector, CanvasLibrary, CanvasesPage, CodeBrowserPanel, CommandPalette, DatabaseWorkspace, ImagesLibrary, OutpostSetup, PluginsPage, preloadDeferredPanels, ProjectWorkspace, ProjectsWorkspace, RoutinesPage, TodayWorkspace } from "./lazyPanels.jsx";
import { CodeRunMenu } from "./CodeRunMenu";
import { SidebarFoot } from "./SidebarFoot";
import { WorkLog, useLogCount } from "./WorkLog.jsx";
import { SidebarPages } from "./SidebarPages";
import { normalizeSidebarPages } from "./sidebarPageLayout";
import { addCommandPreset, codebaseCanRun, commandPresetLabel, normalizeCommandPresets, recordRecentCommand, removeCommandPreset, runPickerEntries } from "./codeCommands";
import { remoteCommandGroups, remoteGitDiff, remoteGitPlan, remoteGitStatus } from "./remoteCode";
import { phoneSizedImage, threadMentionsImage } from "./remoteImage";
import { useLiveGitStatus } from "./useLiveGitStatus";
import { CodeGitButton } from "./CodeGitButton";
import { describeDiffStats } from "./codeChanges";
import { branchNameFromMessage, commitPushPlan, commitPushProgressToast, commitPushResultToast, DEFAULT_CODE_GIT_ACTION, gitActionToast, gitToastDurationMs, resolveCodeGitAction } from "./codeGitActions";
import { fallbackCommitMessage } from "./commitMessage";
import { createThreadWorktree, mergeThreadWorktree, removeThreadWorktree, sweepThreadWorktrees, threadWorktreeStatus, gitCommit, gitCreateBranch, gitCreatePullRequest, gitDiff, gitPush, gitStatus, listLocalEditors, nameCommit, openLocalPathWith, pickCodebaseFolder, readCodeFile, readCodeImage, resolveTypedCodebaseFolder, restoreCheckpoint } from "./codeHost";
import { subscribeWebAgentBrowser } from "./webAgentBrowser.js";
import { buildDesignCommentPrompt, designCommentAttachment, normalizeCodeBrowserSearchEngine, normalizeRecentCodeBrowserUrls, isLoopbackOAuthCallback, rememberCodeBrowserUrl } from "./codeBrowser";
import { openTerminalLink } from "./codeTerminalLinks";
import { groupBrowserTabs } from "./browserTabGroups";
import { CodePaneTabs, codePaneTabDomId } from "./CodePaneTabs";
import { browserTabLocations, closeCodePaneTab, codePaneAgentBrowserTab, codePaneInlineLink, codePaneKeyForBrowserScope, codebaseHasLiveBrowser, codebaseHasLiveTerminal, codePaneBrowserUrlPatch, codePaneTabForKind, codePaneTabKind, codePaneTabsOfKind, codePaneTerminalForPreset, codePaneThreadKey, dropCodebasePanes, codePaneSpaceTab, dropCodePane, dropCodePaneForThread, emptyCodePane, getCodePane, isCodePaneTab, migrateCodePaneScope, mountedCodePaneSessions, newCodePaneTabId, nextCodePaneTab, nextCodePaneTabAfterAgentClose, normalizeCodeSessionScope, openCodePaneTab, paneHostsTab, panesWithClosingPane, patchCodePane, previewSelection, replaceCodePaneTab, remapCodePaneOnOpenParked, remapCodePaneOnPark, visibleCodePaneTabs, withLivePaneFlags } from "./codePane";
import { listedModeModel, resolveCodeDefaultModel, resolveConversationRunModel, resolveWorkDefaultModel } from "./modeModels";
import { AgentIcon } from "./AgentIcon";
import { DomeMark } from "./DomeMark.jsx";
import { todayPriorityItems } from "./todayWork";

const COLORS = TEAMMATE_DEFAULT_COLORS;
const LOCAL_APP_FALLBACK_ICONS = { finder: FolderOpen, terminal: TerminalWindow };
const localAppIcons = new Map();

/** A menu icon for an installed app: its own Dock icon, or a matching glyph when that is unavailable. */
function localAppIconComponent(localApp) {
  if (!localApp.icon) return LOCAL_APP_FALLBACK_ICONS[localApp.kind] || AppWindow;
  if (!localAppIcons.has(localApp.icon)) {
    // macOS app icons carry their own transparent margin, so they draw a little larger to match the line icons beside them.
    localAppIcons.set(localApp.icon, function LocalAppIcon({ size = 16 }) {
      const side = Math.round(size * 1.25);
      return <img className="local-app-icon" src={localApp.icon} width={side} height={side} alt="" draggable="false" />;
    });
  }
  return localAppIcons.get(localApp.icon);
}
const MESSAGE_QUEUE_FIXTURE = import.meta.env.DEV && window.location.pathname === "/__qa/message-queue";
const LEARNING_REVIEW_FIXTURE = import.meta.env.DEV && window.location.pathname === "/__qa/learning-review";
const MENTION_FIXTURE = import.meta.env.DEV && window.location.pathname === "/__qa/mentions";
const BOT_CONTEXT_MENU_FIXTURE = import.meta.env.DEV && window.location.pathname === "/__qa/bot-context-menu";
const CANVAS_FIXTURE = import.meta.env.DEV && window.location.pathname === "/__qa/canvas-frame";
const CODE_BROWSER_FIXTURE = import.meta.env.DEV && window.location.pathname === "/__qa/code-browser";
const THREAD_RAIL_FIXTURE = import.meta.env.DEV && window.location.pathname === "/__qa/thread-rail";
const MODE_UNREAD_FIXTURE = import.meta.env.DEV && window.location.pathname === "/__qa/mode-unread";
// /__qa/sidebar-sections runs the same fixture under a heading design panel.
const CODE_SIDEBAR_FIXTURE = import.meta.env.DEV && ["/__qa/code-sidebar", "/__qa/sidebar-sections"].includes(window.location.pathname);
const SPEED_OPTIONS_FIXTURE = import.meta.env.DEV && window.location.pathname === "/__qa/speed-options";
const DOCUMENTS_FIXTURE = import.meta.env.DEV && window.location.pathname === "/__qa/documents";
/** Development builds run on a copy of the installed app's chats, so nothing saved in them starts by itself. */
const DEVELOPMENT_BUILD = isDevelopmentBuild(window.outpost, import.meta.env.DEV);
/** QA pages that run the real app on sample data: no account, network, saved state, or remote bridge. */
const ISOLATED_PREVIEW_FIXTURE = SPEED_OPTIONS_FIXTURE || DOCUMENTS_FIXTURE;

const DEMO_BOT_IDS = new Set(["chief", "sales", "inbox", "account", "paid", "expense"]);
const DEMO_APPROVAL_IDS = new Set(["approval-1", "approval-2"]);
const LEGACY_DEMO_RESPONSE = "I’ve broken that into a safe first pass. I’ll prepare the work here and stop before any external action that needs your approval. Open this in the Electron app to run the task through your signed-in Codex account.";
const LEGACY_RUN_LIMIT = "The model exceeded the computer tool-call limit.";
const RUN_LIMIT_MESSAGE = "This task is taking longer than expected.";
const AGENTS_LIST_COLLAPSE_ID = "agents";
const PROJECTS_LIST_COLLAPSE_ID = "projects";
// Needs you, Running and Snoozed start open.
const CODE_NEEDS_YOU_COLLAPSE_ID = "code-needs-you";
const CODE_RUNNING_COLLAPSE_ID = "code-running";
const CODE_SNOOZED_COLLAPSE_ID = "code-snoozed";
// Done starts folded, so this id in the collapsed-sections list means it is open.
const CODE_DONE_OPEN_ID = "code-done-open";
/** Folded picker sections start closed, so this id in the collapsed-sections list means one is open. */
const folderSectionOpenId = (sectionId) => `folders-open:${sectionId}`;
const FOLDER_DRAG_TYPE = "application/x-outpost-folder";
/** Longer than the panel open and close transitions (260ms, 220ms), plus a parked thread reopening. */
const PANEL_SNAP_MS = 500;
const WIDE_INSPECTOR_MODES = new Set(["canvas", "changes", "files", "browser", "terminal", "launcher", "space"]);

function workspaceProjectOrderKey(project) {
  return `${project?.providerId || ""}:${project?.id || ""}`;
}

function accountInitials(account) {
  const source = String(account?.name || account?.email || "").trim();
  if (!source) return "";
  return source.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

const qaThreadRailPairs = [
  ["user", "How should we structure the launch checklist?"],
  ["bot", "Start with owners, then dates. Owners first because every checklist item without a name drifts. Dates second so the order of work is visible. Keep the list under ten items or nobody reads it."],
  ["user", "Who owns the announcement?"],
  ["bot", "Priya owns the announcement."],
  ["user", "Draft the announcement for the spring release, warm but professional, aimed at existing customers."],
  ["bot", "Here is a draft. Subject: what is new this spring. Opening: thank them for a busy winter and name the two most requested improvements. Body: three short paragraphs, one per improvement, each ending with where to find it. Closing: office hours next Thursday and a reply-to address that a human reads. Total length stays under two hundred words so it survives the inbox."],
  ["user", "What did we decide about pricing?"],
  ["bot", "Annual billing stays the default. Monthly stays available at a small premium. The reasoning: annual plans cut churn nearly in half, and the premium keeps monthly honest without punishing anyone. No change to existing contracts until renewal."],
  ["user", "Remind me of the support hours."],
  ["bot", "Weekdays, 8am to 8pm Eastern."],
  ["user", "Summarize the churn analysis from last quarter in enough detail to brief the board."],
  ["bot", "Net revenue retention landed at 104 percent. Gross retention was 91 percent, up two points. Expansion came mostly from seats, not price. The top churn reasons were stalled onboarding, missing integrations, and champion turnover. The plan going in: onboarding checklists for every trial, two native integrations this half, and a champion-change playbook. Risks: services capacity in May and the migration backlog."],
  ["user", "Did the migration finish?"],
  ["bot", "Yes, finished Tuesday. Four accounts needed manual mapping and those are done too."],
  ["user", "Write the retro notes."],
  ["bot", "Went well: daily check-ins, frozen scope after Wednesday, one staging environment. Improve: flaky seed data, no owner on docs, late perf pass. Actions: fix seed data this week, docs owner by Monday, perf budget before the next migration."],
  ["user", "What is the headline for the board?"],
  ["bot", "Retention up, churn concentrated, plan funded."],
  ["user", "Explain the new onboarding flow step by step, including the trial emails and the handoff to sales."],
  ["bot", "Day zero: welcome email with one job, connecting a data source. Day two: checklist nudge naming the workspace admin. Day five: template gallery matched to their industry. Day nine: usage review with three concrete observations. Day fourteen: handoff. Sales gets a packet with seats added, features touched, support tickets, and a suggested agenda. Trials that finish the checklist convert at roughly twice the rate, so every nudge points back to it."],
  ["user", "Thanks."],
  ["bot", "Anytime."],
  ["user", "One more thing: list the hiring priorities for Q3 in priority order with one line each."],
  ["bot", "One: support lead, to cover evening hours. Two: integrations engineer, for the two native builds. Three: docs writer, shared with product. Four: data analyst, part time, for the retention dashboard. Five: hold on the second designer until fall."],
];
const qaThreadRailBot = {
  id: "qa-thread-rail",
  name: "Outpost",
  title: "Your agent",
  role: "Internal thread-rail visual fixture.",
  color: COLORS[0],
  shape: "round",
  status: "idle",
  notifications: false,
  workspace: "~/Outpost/qa-thread-rail",
  threadId: null,
  threadFinished: false,
  computer: { provider: "browser", status: "not-started", instanceId: null, previewDataUrl: null },
  messages: qaThreadRailPairs.map(([author, text], index) => ({ id: `qa-rail-${index}`, author, text, time: "Now" })),
  messageQueue: [],
  queuePaused: false,
  activities: [],
  activityRunId: null,
  routines: [],
};
const qaRailWideShot = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1200" viewBox="0 0 2400 1200"><rect width="2400" height="1200" fill="#20242b"/><rect x="40" y="40" width="2320" height="1120" fill="#2b313b"/><text x="120" y="640" fill="#9aa4b2" font-family="monospace" font-size="72">2400 x 1200 screenshot fixture</text></svg>')}`;
qaThreadRailBot.messages[12].attachments = [{ id: "qa-rail-shot", name: "retention-dashboard.png", kind: "image", dataUrl: qaRailWideShot }];
const qaQueuedBot = {
  id: "qa-queue",
  name: "Maven",
  title: "General",
  role: "A capable teammate.",
  color: COLORS[0],
  shape: "round",
  status: "working",
  notifications: false,
  workspace: "~/Outpost/qa-queue",
  threadId: "qa-thread",
  threadFinished: false,
  runId: "qa-active-run",
  computer: { provider: "browser", status: "not-started", instanceId: null, previewDataUrl: null },
  messages: [{ id: "qa-user", runId: "qa-active-run", author: "user", text: "Finish the first task", time: "Now" }],
  messageQueue: [{ id: "qa-queued", text: "lets add this", prompt: "lets add this", time: "Now" }],
  activities: [],
  activityRunId: null,
  routines: [],
};
const qaLearningReviewBot = {
  id: "qa-learning-review",
  name: "Outpost",
  title: "Your agent",
  role: "Internal learning-review visual fixture.",
  color: COLORS[0],
  shape: "round",
  status: "idle",
  notifications: false,
  workspace: "~/Outpost/qa-learning-review",
  threadId: "qa-learning-review-thread",
  threadFinished: false,
  computer: { provider: "browser", status: "not-started", instanceId: null, previewDataUrl: null },
  messages: [
    {
      id: "qa-learning-request",
      author: "user",
      text: "Run the GSC report for Acme.",
      time: "Now",
    },
    {
      id: "qa-learning-report",
      author: "bot",
      text: "Here is the Acme search report for the last 90 days. Clicks are up 14% to 3,120, impressions are up 22% to 186,400, and product guide pages drove most of the growth.",
      time: "Now",
    },
    {
      id: "qa-learning-user",
      author: "user",
      text: "Actually, lead with impressions instead of clicks from now on.",
      time: "Now",
    },
    {
      id: "qa-learning-reply",
      author: "bot",
      text: "Reordered this report so impressions come first. I also proposed the same change to the gsc-report skill, so future reports open with impressions. Approve it below to save it.",
      time: "Now",
    },
    learningProposalMessage({
      id: "qa-learning-review-proposal",
      provider_id: "local",
      local: true,
      proposal_type: "revision",
      skill: { name: "gsc-report", title: "gsc-report" },
      file: { path: "~/.outpost/plugins/acme/skills/gsc-report/SKILL.md", base_hash: "qa" },
      source: { run_id: "qa-learning-run", teammate_id: "qa-learning-review", teammate_name: "Outpost" },
      summary: "Lead every GSC report with impressions, then clicks.",
      rationale: "The user corrected the order of the headline metrics and asked for it from now on.",
      evidence: [
        { type: "preference", source: "user", excerpt: "Actually, lead with impressions instead of clicks from now on." },
      ],
      original_content: "## Summary card\n\nOpen with total clicks and the change versus the prior 90 days.\nFollow with impressions, average position, and CTR.",
      proposed_content: "## Summary card\n\nOpen with total impressions and the change versus the prior 90 days.\nFollow with clicks, average position, and CTR.",
      status: "pending",
      created_at: "2026-10-16T18:43:00.000Z",
      updated_at: "2026-10-16T18:43:00.000Z",
    }),
  ],
  messageQueue: [],
  queuePaused: false,
  activities: [],
  activityRunId: null,
  routines: [],
};
const qaCanvasBot = {
  id: "qa-canvas-teammate",
  name: "Analyst",
  title: "Research",
  role: "Internal managed-canvas visual fixture.",
  color: COLORS[1],
  shape: "drop",
  status: "idle",
  notifications: false,
  workspace: "~/Outpost/qa-canvas",
  threadId: "qa-canvas-thread",
  threadFinished: false,
  computer: { provider: "browser", status: "not-started", instanceId: null, previewDataUrl: null },
  messages: [{
    id: "qa-canvas-message",
    author: "canvas",
    text: "Quarterly support review for enterprise resolution time",
    time: "12:00 PM",
    canvas: {
      id: "qa-canvas",
      title: "Quarterly support review for enterprise resolution time",
      kind: "canvas",
      summary: "Resolution time improved while enterprise volume grew.",
      source: "QA fixture",
      timeRange: "Q2 2026",
      file: { id: "qa-canvas", fileName: "qa-canvas.canvas.tsx", revision: 1, updatedAt: "2026-08-20T12:00:00.000Z" },
    },
  }],
  messageQueue: [],
  queuePaused: false,
  activities: [],
  activityRunId: null,
  routines: [],
};
const qaMentionBots = [
  {
    id: "qa-maven",
    name: "Maven",
    title: "General",
    role: "Coordinates day-to-day work.",
    color: COLORS[0],
    shape: "round",
    status: "idle",
    notifications: false,
    workspace: "~/Outpost/qa-maven",
    threadId: null,
    threadFinished: false,
    messages: [{ id: "qa-welcome", author: "bot", text: "What should we work on?", time: "Now" }],
    messageQueue: [],
    queuePaused: false,
    activities: [],
    activityRunId: null,
    routines: [],
  },
  {
    id: "qa-researcher",
    name: "Researcher",
    title: "Research",
    role: "Finds and verifies useful information.",
    color: COLORS[1],
    shape: "drop",
    status: "idle",
    notifications: false,
    workspace: "~/Outpost/qa-researcher",
    threadId: null,
    threadFinished: false,
    messages: [],
    messageQueue: [],
    queuePaused: false,
    activities: [],
    activityRunId: null,
    routines: [],
  },
];

const defaultPreferences = {
  autoPause: true,
  notifyCompleted: true,
  notifyNeedsInput: true,
  notifyRoutines: false,
  playCompletionSound: false,
  completionSound: "Glass",
  toolMode: "review",
  toolRules: [],
  toolGrants: [],
  shellSandbox: false,
  reasoningEffort: "medium",
  speedMode: "standard",
  promptSuggestions: DEFAULT_PROMPT_SUGGESTION_MODE,
  workingSend: DEFAULT_WORKING_SEND_MODE,
  planMode: false,
  appMode: "work",
  lastCodebaseId: "",
  pinnedCodebaseIds: [],
  codeGitAction: DEFAULT_CODE_GIT_ACTION,
  codeSessionScope: "codebase",
  codeProviderId: "",
  codeModel: "",
  modelFallbacks: [],
  favoriteModels: [],
  imageProvider: "auto",
  browserRecentUrls: [],
  browserSearchEngine: "google",
  accentColor: DEFAULT_ACCENT_COLOR,
  sidebarPages: normalizeSidebarPages(),
  columnWidths: {},
};

function defaultUsageDates() {
  const end = new Date();
  const start = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

function fireworksUsageBounds(period, customDates) {
  const end = new Date();
  if (period === "custom") {
    const startTime = new Date(`${customDates.start}T00:00:00.000Z`);
    const endTime = new Date(`${customDates.end}T00:00:00.000Z`);
    endTime.setUTCDate(endTime.getUTCDate() + 1);
    return { startTime: startTime.toISOString(), endTime: endTime.toISOString() };
  }
  const days = period === "today" ? 1 : period === "30d" ? 30 : 7;
  return { startTime: new Date(end.getTime() - days * 24 * 60 * 60 * 1000).toISOString(), endTime: end.toISOString() };
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * @param {object[]} savedBots
 * @param {Set<string>} [liveRunIds] runs the main process still journals; their threads reattach instead of settling as interrupted.
 */
function migrateBots(savedBots, liveRunIds = new Set()) {
  const migrated = (Array.isArray(savedBots) ? savedBots : []).filter((bot) => !DEMO_BOT_IDS.has(bot.id) && !isGroupConversation(bot)).map((bot) => {
    const liveRun = Boolean(bot.runId) && liveRunIds.has(bot.runId);
    // Saved Orgo computers are gone; every bot starts on Browser Use.
    const computer = { provider: "browser", status: "not-started", instanceId: null, previewDataUrl: null };
    let lastUserMessage = null;
    let messages = (Array.isArray(bot.messages) ? bot.messages : [])
      .filter((message) => message.text !== LEGACY_DEMO_RESPONSE)
      .map((message) => {
        if (message.author === "user") {
          lastUserMessage = { id: makeId("legacy-retry"), text: message.text, prompt: message.text, time: "Now" };
          return message;
        }
        if (message.text !== LEGACY_RUN_LIMIT) return message;
        return {
          ...message,
          text: RUN_LIMIT_MESSAGE,
          ...(lastUserMessage ? { recovery: "run-limit", retryMessage: lastUserMessage } : {}),
        };
      });
    messages = dropTeamHandoffMessages(messages);
    // A run that did not survive the reload never gets its pending steers, so they go back to the queue.
    const undeliveredSteers = liveRun ? [] : messages.filter((message) => message.steerPending).map((message) => message.steerMessage).filter(Boolean);
    if (!liveRun) messages = messages.filter((message) => !message.steerPending);
    if (bot.status === "working" && bot.runId && !messages.some((message) => message.runId === bot.runId)) {
      const lastMessage = messages.at(-1);
      if (lastMessage?.author === "user") messages = messages.map((message) => message.id === lastMessage.id ? { ...message, runId: bot.runId } : message);
    }
    const activities = (Array.isArray(bot.activities) ? bot.activities : []).filter((activity) => activity.label !== "OpenWork demo" && !String(activity.id || "").startsWith("demo-activity"));
    const removedDemoOutput = messages.length !== (bot.messages || []).length || activities.length !== (bot.activities || []).length;
    const interruptedRun = bot.status === "working" && !liveRun;
    const pendingChoice = findPendingChoice(messages) || findPendingMcpInstall(messages) || findPendingSecretRequest(messages);
    if (interruptedRun && !pendingChoice) messages = appendRestartNotice(messages, bot.runId);
    const normalized = {
      ...bot,
      status: pendingChoice ? "needs-input" : interruptedRun ? "idle" : bot.status,
      runId: interruptedRun ? null : bot.runId,
      thinking: interruptedRun ? "" : bot.thinking,
      title: bot.title ?? "",
      shape: bot.shape ?? "round",
      model: bot.model || "",
      providerId: bot.providerId || "",
      reasoningEffort: bot.reasoningEffort || "",
      speedMode: bot.speedMode || "",
      skillsEnabled: bot.skillsEnabled !== false,
      allowedSkillIds: Array.isArray(bot.allowedSkillIds) ? bot.allowedSkillIds : null,
      mcpEnabled: bot.mcpEnabled !== false,
      allowedMcpIds: teammateMcpAccess(bot).allowedMcpIds,
      computer,
      threadFinished: pendingChoice || removedDemoOutput ? false : bot.threadFinished ?? false,
      lastReadMessageId: bot.lastReadMessageId ?? (interruptedRun && !pendingChoice ? null : lastUnreadMessageId(messages)),
      holdUnread: Boolean(bot.holdUnread),
      messages,
      messageQueue: [...undeliveredSteers, ...(Array.isArray(bot.messageQueue) ? bot.messageQueue : [])].filter((message) => !message.groupChatId),
      queuePaused: interruptedRun || pendingChoice ? true : bot.queuePaused ?? false,
      activities,
      activityRunId: bot.activityRunId ?? null,
      routines: (Array.isArray(bot.routines) ? bot.routines : []).map((routine) => normalizeRoutine(routine)).filter(Boolean),
      ...namedChatFields(bot),
      ...normalizeConversationHistory(bot, { liveRunIds }),
      sectionId: bot.sectionId || UNASSIGNED_SECTION_ID,
      pendingGroupTaskIds: [],
      groupTurn: null,
    };
    return collapseSkillDeleteConfirmations(collapseTeammateDeleteConfirmations(normalized));
  });
  return dropExtraWorkTeammates(ensurePrimaryAgent(migrated, () => createTeammateRecord({
    ...PRIMARY_AGENT_DEFAULTS,
    existingCount: migrated.length,
  })));
}

function withNormalizedPreferences(preferences = {}) {
  const rest = { ...preferences };
  delete rest.advancedTeammates;
  return {
    ...defaultPreferences,
    ...rest,
    toolMode: normalizeToolMode(rest.toolMode),
    toolRules: normalizeToolRules(rest.toolRules),
    toolGrants: normalizeToolGrants(rest.toolGrants),
    shellSandbox: rest.shellSandbox === true,
    codeSessionScope: normalizeCodeSessionScope(rest.codeSessionScope),
    codeProviderId: String(rest.codeProviderId || "").trim(),
    codeModel: String(rest.codeModel || "").trim(),
    modelFallbacks: normalizeModelFallbacks(rest.modelFallbacks),
    favoriteModels: normalizeFavoriteModels(rest.favoriteModels),
    imageProvider: normalizeImageProvider(rest.imageProvider),
    openRouterImageModel: normalizeOpenRouterImageModel(rest.openRouterImageModel),
    lastCodebaseId: String(rest.lastCodebaseId || "").trim(),
    pinnedCodebaseIds: normalizePinnedCodebaseIds(rest.pinnedCodebaseIds),
    playCompletionSound: Boolean(rest.playCompletionSound),
    completionSound: normalizeCompletionSound(rest.completionSound),
    promptSuggestions: normalizePromptSuggestionMode(rest.promptSuggestions),
    workingSend: normalizeWorkingSendMode(rest.workingSend),
    browserRecentUrls: normalizeRecentCodeBrowserUrls(rest.browserRecentUrls),
    browserSearchEngine: normalizeCodeBrowserSearchEngine(rest.browserSearchEngine),
    accentColor: normalizeAccentColor(rest.accentColor),
    sidebarPages: normalizeSidebarPages(rest.sidebarPages),
  };
}

function workspaceSnapshot(saved, { liveRunIds } = {}) {
  const liveBots = migrateBots(saved?.bots, liveRunIds);
  const liveIds = new Set(liveBots.map((bot) => bot.id));
  return {
    bots: liveBots,
    selectedId: liveIds.has(saved?.selectedId) ? saved.selectedId : liveBots[0]?.id || null,
    approvals: (saved?.approvals || []).filter((approval) => !DEMO_APPROVAL_IDS.has(approval.id) && liveIds.has(approval.botId)),
    preferences: withNormalizedPreferences(saved?.preferences),
    sidebarSections: normalizeSections(saved?.sidebarSections),
    collapsedSectionIds: (saved?.collapsedSectionIds || []).map((id) => String(id || "").trim()).filter(Boolean),
    expandedProjectKeys: normalizeExpandedProjectKeys(saved?.expandedProjectKeys),
    codebaseOrder: normalizeItemOrder(saved?.codebaseOrder),
    codebaseGroups: normalizeCodebaseGroups(saved?.codebaseGroups),
    codebaseGroupAssignments: normalizeCodebaseGroupAssignments(saved?.codebaseGroupAssignments, saved?.codebaseGroups, liveBots.filter(isCodebase)),
    projectOrder: normalizeItemOrder(saved?.projectOrder),
    pinnedProjectSpaces: normalizePinnedProjectSpaces(saved?.pinnedProjectSpaces),
    archivedProjectKeys: normalizeArchivedProjectKeys(saved?.archivedProjectKeys),
  };
}

function normalizeExpandedProjectKeys(value) {
  return [...new Set((Array.isArray(value) ? value : []).map((key) => String(key || "").trim()).filter(Boolean))];
}

function normalizeArchivedProjectKeys(value) {
  return [...new Set((Array.isArray(value) ? value : []).map((key) => String(key || "").trim()).filter(Boolean))];
}

/** Matches `--shell-frame-inset`: the frame strip right of the content card. */
const SHELL_FRAME_INSET = 5;
/** Pages from the sidebar's pages that are not Work-only, so Code mode keeps them open. */
const SHELL_PAGE_KINDS = new Set(["plugins", "canvases", "images", "log"]);
/** How long the window must stop resizing before column changes animate again. */
const WINDOW_RESIZE_SETTLE_MS = 150;
/** How long a message sent by picking a reply keeps `is-reply-sent`: longer than its rise-in, so a later remount does not replay it. */
const REPLY_SENT_MOTION_MS = 1000;

function isQaFixtureRoute() {
  return CANVAS_FIXTURE || MENTION_FIXTURE || BOT_CONTEXT_MENU_FIXTURE || MESSAGE_QUEUE_FIXTURE || LEARNING_REVIEW_FIXTURE || CODE_BROWSER_FIXTURE || THREAD_RAIL_FIXTURE || MODE_UNREAD_FIXTURE || CODE_SIDEBAR_FIXTURE || ISOLATED_PREVIEW_FIXTURE;
}

function previewAppUpdate() {
  if (!import.meta.env.DEV) return null;
  const params = new URLSearchParams(window.location.search);
  if (params.has("update-downloading")) {
    const percent = params.get("update-downloading");
    return { status: "downloading", version: params.get("update") || "0.2.0", percent: percent === "" ? null : Number(percent) };
  }
  const version = params.get("update") || (params.has("update-ready") ? "0.2.0" : "");
  return version ? { status: "ready", version } : null;
}

function readStartupSnapshot() {
  if (typeof window === "undefined" || isQaFixtureRoute()) {
    return { ready: false, snapshot: null };
  }
  try {
    if (!window.outpost) {
      return { ready: true, snapshot: workspaceSnapshot(readBrowserWorkspace(window.localStorage)) };
    }
  } catch {
    // Fall through to async hydration.
  }
  return { ready: false, snapshot: null };
}

function ConversationAvatar({ conversation, size = "md" }) {
  if (!isGroupConversation(conversation)) return null;
  return <span className={`project-mark project-mark--${size}`} aria-hidden="true">#</span>;
}

function hasComputerView(bot) {
  const computer = bot.computer || {};
  if (computer.status === "paused") return false;
  return Boolean((computer.status === "running" && computer.instanceId) || computer.previewDataUrl);
}

function sharedComputerFromConnection(connection) {
  if (!connection?.configured || !browserUseConnected(connection)) return { provider: "browser", status: "not-started", instanceId: null, previewDataUrl: null, error: null };
  return {
    provider: "browser",
    local: true,
    status: "running",
    instanceId: null,
    previewDataUrl: null,
    error: connection.error || null,
  };
}

function computerEmptyState(bot, providerConfigured = false) {
  const status = bot.computer?.status;
  if (!providerConfigured) return { title: "No browser", detail: "Turn on Browser Use in Settings." };
  if (bot.computer?.error) return { title: "Computer couldn’t start", detail: bot.computer.error };
  if (bot.computer?.provider === "browser" || bot.computer?.local) {
    return { title: "Browser Use", detail: "Outpost can open pages in an isolated browser." };
  }
  if (["starting", "resuming"].includes(status)) return { title: "Computer is starting", detail: "The virtual desktop will appear here." };
  if (status === "paused") return { title: "Computer paused", detail: "" };
  return { title: "Computer not started", detail: "Start it to open a virtual desktop." };
}

function ComputerSurface({ bot, providerConfigured = false }) {
  const computer = bot.computer || {};
  const isStarting = ["starting", "resuming"].includes(computer.status);
  if (computer.status === "paused") {
    return <div className="computer-surface-empty is-paused" role="img" aria-label="Computer paused"><Pause size={28} weight="fill" /></div>;
  }
  if (computer.previewDataUrl) {
    return <img src={computer.previewDataUrl} alt={`${bot.name} virtual computer`} />;
  }
  const empty = computerEmptyState(bot, providerConfigured);
  return <div className="computer-surface-empty" role="img" aria-label={empty.title} aria-live={isStarting ? "polite" : undefined}><span className={isStarting ? "is-loading" : undefined}>{isStarting ? <CircleNotch size={28} className="is-spinning" /> : <Desktop size={24} />}</span><strong>{empty.title}</strong><small>{empty.detail}</small></div>;
}

function routineItemsFor(bot) {
  return (bot?.routines || []).map((routine) => normalizeRoutine(routine)).filter(Boolean);
}

const NOTIFICATION_CLICK_EVENT = "outpost:notification-click";

/**
 * Posts a desktop notification. `target` names the conversation and run that
 * raised it, so clicking the notification opens that thread.
 */
function notifyDesktop(title, body, target = null) {
  if (window.outpost?.showNotification) {
    window.outpost.showNotification({ title, body, target }).catch?.(() => {});
    return;
  }
  if (typeof Notification === "undefined") return;
  const detail = String(body || "").replace(/\s+/g, " ").trim().slice(0, 140);
  const show = () => {
    const notification = new Notification(title, detail ? { body: detail } : undefined);
    notification.onclick = () => {
      window.focus();
      if (target) window.dispatchEvent(new CustomEvent(NOTIFICATION_CLICK_EVENT, { detail: target }));
    };
  };
  if (Notification.permission === "granted") {
    show();
    return;
  }
  if (Notification.permission === "default") {
    Notification.requestPermission().then((permission) => {
      if (permission === "granted") show();
    });
  }
}

function notifyRoutineReport(bot, routine, text, target, send = notifyDesktop) {
  send(`${bot?.name || "Outpost"} finished ${routine?.name || "a routine"}`, text, target);
}

function ChoiceDismissedEvent() {
  return <InlineEvent label={dismissedChoiceText()} className="choice-event" kind="choice-dismissed" />;
}

function notifyChoicePrompt(bot, question, target, send = notifyDesktop) {
  send(`${bot?.name || "Outpost"} needs input`, question, target);
}

/**
 * The sidebar toggle, Back, Forward, Search and New chat beside the traffic
 * lights, in the window title band. The band stays put when the sidebar hides, so this is
 * the only copy of these controls.
 */
/**
 * Cmd+arrows move the caret in a text field that has text, so thread and Needs you
 * shortcuts only take them from an empty field or from outside one.
 */
function editingText(target) {
  if (!target) return false;
  if (target.isContentEditable) return Boolean(target.textContent?.trim());
  if (target.tagName === "TEXTAREA") return Boolean(target.value);
  if (target.tagName === "INPUT") return !["checkbox", "radio", "button", "submit", "range", "color"].includes(target.type) && Boolean(target.value);
  return false;
}

function WindowNavControls({ navigation, sidebarToggle = null, search = null, onNewChat = null }) {
  return (
    <div className="window-nav" role="group" aria-label="Navigation">
      {sidebarToggle ? (
        <button type="button" className="icon-button" onClick={sidebarToggle.hidden ? sidebarToggle.onShow : sidebarToggle.onHide} aria-label={sidebarToggle.hidden ? "Show sidebar" : "Hide sidebar"}>
          <SidebarSimple size={18} />
        </button>
      ) : null}
      <button type="button" className="icon-button" onClick={navigation.back} disabled={!navigation.canGoBack} aria-label="Back" aria-keyshortcuts="Meta+BracketLeft">
        <ArrowLeft size={16} />
      </button>
      <button type="button" className="icon-button" onClick={navigation.forward} disabled={!navigation.canGoForward} aria-label="Forward" aria-keyshortcuts="Meta+BracketRight">
        <ArrowRight size={16} />
      </button>
      {search ? (
        <button
          ref={search.ref}
          type="button"
          className={`icon-button${search.open ? " is-open" : ""}`}
          onClick={search.onOpen}
          aria-label="Search"
          aria-keyshortcuts="Meta+K"
          aria-haspopup="dialog"
          aria-expanded={search.open}
          title="Search (⌘K)"
        >
          <MagnifyingGlass size={16} />
        </button>
      ) : null}
      {onNewChat ? (
        <button type="button" className="icon-button" onClick={onNewChat} aria-label="New chat" aria-keyshortcuts="Meta+N" title="New chat (⌘N)">
          <NotePencil size={16} />
        </button>
      ) : null}
    </div>
  );
}

function SidebarSectionHeading({ section, editing, collapsed = false, onToggle, onCommit, onContextMenu }) {
  const [draft, setDraft] = useState(section.name);
  useEffect(() => { setDraft(section.name); }, [section.name]);
  if (editing) {
    return (
      <input
        className="bot-section__input"
        id={`bot-section-${section.id}`}
        value={draft}
        autoFocus
        aria-label="Section name"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => onCommit(draft)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onCommit(draft);
          }
          if (event.key === "Escape") {
            event.preventDefault();
            setDraft(section.name);
            onCommit(section.name);
          }
        }}
      />
    );
  }
  return (
    <button
      type="button"
      className={`bot-section__title${collapsed ? " is-collapsed" : ""}`}
      id={`bot-section-${section.id}`}
      onClick={onToggle}
      onContextMenu={onContextMenu}
      onKeyDown={(event) => {
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) onContextMenu?.(event);
      }}
      aria-expanded={!collapsed}
      aria-haspopup={onContextMenu ? "menu" : undefined}
    >
      <span>{section.name}</span>
      {collapsed ? <CaretRight size={12} weight="bold" /> : <CaretDown size={12} weight="bold" />}
    </button>
  );
}

/** Keeps unchecked menu rows in line with the checked one. */
function MenuIconSpace() { return <span />; }
const FOLDER_COLOR_DOTS = Object.fromEntries(FOLDER_COLORS.map(({ id }) => [id, () => <span className="folder-color-dot" style={{ background: folderColorSwatch(id) }} />]));
const FOLDER_COLOR_CHECKS = Object.fromEntries(FOLDER_COLORS.map(({ id }) => [id, () => <Check size={14} weight="bold" color={folderColorSwatch(id)} />]));

/** Renames a folder group as you type. Enter or clicking away keeps it, and Escape puts the old name back. */
function FolderGroupNameField({ name, onRename, onDone }) {
  const fieldRef = useRef(null);
  const [original] = useState(name);
  const [draft, setDraft] = useState(name);
  const readyRef = useRef(false);
  // The right-click menu this opens from hands focus back as it closes, so wait for that.
  useEffect(() => {
    const timer = setTimeout(() => {
      readyRef.current = true;
      fieldRef.current?.focus();
      fieldRef.current?.select();
    }, 200);
    return () => clearTimeout(timer);
  }, []);
  return (
    <input
      ref={fieldRef}
      className="codebase-picker__rename"
      value={draft}
      maxLength={GROUP_NAME_LIMIT}
      aria-label="Group name"
      onChange={(event) => { setDraft(event.target.value); onRename(event.target.value.trim() || original); }}
      onBlur={() => { if (readyRef.current) onDone(); }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Escape") onRename(original);
        onDone();
      }}
    />
  );
}

/**
 * The thread list of one codebase. Only the rows present when the list first
 * appears, on opening or switching to the codebase, are marked to rise in. A
 * row that arrives later, such as a new chat or a thread that was just parked,
 * appears in place without replaying the entrance.
 */
function CodebaseThreadGroup({ children, ...props }) {
  const rows = Children.toArray(children);
  const keys = rows.map((row) => row.key);
  const entering = useRef(null);
  entering.current = new Set(entering.current ? keys.filter((key) => entering.current.has(key)) : keys);
  return (
    <div {...props}>
      {rows.map((row) => (entering.current.has(row.key) ? cloneElement(row, { "data-entering": "" }) : row))}
    </div>
  );
}

/** One thread in the sidebar. It is drawn again only when its thread changes, not on every update of a streaming reply. */
const CodebaseThreadRow = memo(function CodebaseThreadRow({ placeId, thread, index, codebaseOpen, modelLabel, actions, ...props }) {
  const rowState = threadRowState(thread);
  const hasStatus = Boolean(rowState);
  return (
    <ThreadStateRow
      state={rowState}
      {...props}
      style={{ "--thread-index": index }}
      onContextMenu={(event) => actions.current.openMenu({ id: placeId }, thread, event)}
      className={`codebase-thread is-detailed${thread.current && codebaseOpen ? " is-selected" : ""}${thread.unread ? " is-unread" : ""}${thread.pinned ? " is-pinned" : ""}${hasStatus ? " has-status" : ""}`}
      role="listitem"
    >
      <button
        type="button"
        className="codebase-thread__open"
        onClick={() => actions.current.open(placeId, thread)}
        onKeyDown={(event) => {
          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) actions.current.openMenu({ id: placeId }, thread, event);
        }}
        aria-haspopup="menu"
        aria-current={thread.current && codebaseOpen ? "page" : undefined}
        title={[thread.title, thread.branch, modelLabel, thread.cloud && "Cloud"].filter(Boolean).join(" · ")}
      >
        <span className="codebase-thread__line">
          <span className="codebase-thread__title">{thread.title}</span>
          {thread.cloud ? <CloudMark /> : null}
        </span>
      </button>
      <div className="codebase-thread__actions">
        {hasStatus ? (
          <span className="codebase-thread__status">
            <ThreadStatusMark state={rowState} />
          </span>
        ) : null}
        <button
          type="button"
          className="codebase-thread__pin"
          aria-label={thread.pinned ? `Unpin ${thread.title}` : `Pin ${thread.title}`}
          onClick={(event) => {
            event.stopPropagation();
            actions.current.pin(placeId, thread.id);
          }}
        >
          <PushPin size={14} weight={thread.pinned ? "fill" : "regular"} />
        </button>
        <SnoozeButton place={{ id: placeId }} thread={thread} onSnooze={(place, item, until) => actions.current.snooze(place, item, until)} />
        <button
          type="button"
          className="codebase-thread__archive codebase-thread__done"
          aria-label={`Mark ${thread.title} as done`}
          title={thread.current ? "Mark as done (⇧⌘D)" : "Mark as done"}
          onClick={(event) => {
            event.stopPropagation();
            actions.current.done(placeId, thread.id);
          }}
        >
          <Check size={14} />
          <span>Done</span>
        </button>
      </div>
    </ThreadStateRow>
  );
});

function SidebarListHeading({ children, collapsed = false, separated = false, selected = false, onToggle, onOpen, onCreate, createLabel = "New", createIcon: CreateIcon = Plus }) {
  return (
    <div className={`bot-list__heading${separated ? " bot-list__heading--separated" : ""}${collapsed ? " is-collapsed" : ""}${selected ? " is-selected" : ""}`}>
      <button
        type="button"
        className="bot-list__heading-label"
        onClick={onOpen || onToggle}
        aria-current={selected ? "page" : undefined}
      >
        {children}
      </button>
      <span className="bot-list__heading-actions">
        {onCreate ? (
          <button
            type="button"
            className="bot-list__heading-create"
            aria-label={createLabel}
            title={createLabel}
            onClick={onCreate}
          >
            <CreateIcon size={CreateIcon === Plus ? 12 : 13} weight={CreateIcon === Plus ? "bold" : "regular"} />
          </button>
        ) : null}
        <button
          type="button"
          className="bot-list__heading-caret"
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Expand ${children}` : `Collapse ${children}`}
          onClick={onToggle}
        >
          {collapsed ? <CaretRight size={12} weight="bold" /> : <CaretDown size={12} weight="bold" />}
        </button>
      </span>
    </div>
  );
}

/** Minimum gap between canvas-initiated sends, so a canvas cannot flood a chat. */
const CANVAS_SEND_INTERVAL_MS = 1500;
let lastCanvasSendAt = 0;

function ComposerInputArea({
  draftStore,
  composerHasEntities,
  composerEntities,
  bots,
  selected,
  composerInputRef,
  onSegmentChange,
  onChange,
  onKeyDown,
  onBlur,
  onRemoveEntity,
  pendingChoice,
  pendingMcpInstall,
  pendingSecretRequest,
  pendingLearningProposal,
  pendingDecision,
  mentionOpen,
  promptSuggestion,
  promptSuggestionsMode,
  suggestionBlocked,
}) {
  const draft = useSyncExternalStore(draftStore.subscribe, draftStore.get);
  const composerSuggestion = visiblePromptSuggestion({
    suggestion: promptSuggestion,
    conversation: selected,
    draft,
    mode: promptSuggestionsMode,
    blocked: suggestionBlocked,
  });
  return (
    <>
      {composerHasEntities ? <div className="composer__inline-mention" aria-label={`Message ${selected.name}`}>
        {composerSegments(draft, composerEntities).map((segment) => (
          segment.type === "entity" ? (
            segment.entity.kind === "bot"
              ? <ComposerMentionChip key={segment.key} bot={segment.entity.bot || bots.find((bot) => bot.id === segment.entity.id) || segment.entity} onRemove={() => onRemoveEntity(segment.entity.key)} />
              : <ComposerCapabilityChip key={segment.key} capability={segment.entity} onRemove={() => onRemoveEntity(segment.entity.key)} />
          ) : (
            <input
              key={segment.key}
              ref={segment.tail ? composerInputRef : undefined}
              className={`composer__mention-segment${segment.tail ? " composer__mention-segment--after" : " composer__mention-segment--before"}`}
              data-segment-start={segment.start}
              value={segment.value}
              onChange={(event) => onSegmentChange(segment.start, segment.end, event, segment.afterEntity)}
              onKeyDown={onKeyDown}
              placeholder={segment.tail ? "Add a message" : undefined}
              aria-label={segment.tail ? "Message after selected items" : "Message text"}
              disabled={Boolean(pendingDecision)}
            />
          )
        ))}
      </div> : <textarea
        ref={composerInputRef}
        value={draft}
        onChange={onChange}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        placeholder={pendingChoice ? "Answer the question above to continue" : pendingMcpInstall || pendingSecretRequest ? "Choose an option above to continue" : pendingLearningProposal ? "Review the skill update above to continue" : composerSuggestion || `Message ${selected.name}`}
        rows={1}
        aria-label={`Message ${selected.name}`}
        aria-description={composerSuggestion ? `Suggested reply: ${composerSuggestion}. Press Tab to use it.` : undefined}
        aria-autocomplete="list"
        aria-expanded={mentionOpen}
        disabled={Boolean(pendingDecision)}
      />}
      {composerSuggestion && <kbd className="composer__suggestion-key" aria-hidden="true">Tab</kbd>}
    </>
  );
}

function ComposerSendControls({
  draftStore,
  selected,
  workingSendMode,
  composerModelError,
  speedPreview,
  onSubmitSpeedPreview,
  onStopRun,
  pendingChoice,
  pendingMcpInstall,
  pendingSecretRequest,
  pendingLearningProposal,
  pendingDecision,
}) {
  const draft = useSyncExternalStore(draftStore.subscribe, draftStore.get);
  const sendAction = selected ? composerSendAction({ status: selected.status, draft, runId: selected.runId }) : "send";
  return (
    <div className="composer__controls">
      {composerModelError && <span className="composer__model-error" role="alert">{composerModelError}{speedPreview && <Button size="sm" variant="text" onClick={() => onSubmitSpeedPreview(draft.trim(), "standard")}>Retry with Standard</Button>}</span>}
      <DictationButton disabled={Boolean(pendingDecision)} />
      {sendAction === "stop" ? (
        <ComposerToolbarButton type="button" variant="accent" className="composer__send" onClick={onStopRun} aria-label="Stop run"><Stop size={16} weight="fill" /></ComposerToolbarButton>
      ) : (
        <ComposerToolbarButton type="submit" variant="accent" className="composer__send" disabled={!draft.trim() || Boolean(pendingDecision)} aria-label={pendingChoice ? "Answer the question to continue" : pendingMcpInstall || pendingSecretRequest ? "Choose an option to continue" : pendingLearningProposal ? "Review the skill update to continue" : selected.status === "working" ? (shouldSteerWorkingRun({ mode: workingSendMode, conversation: selected }) ? "Steer the run" : "Queue message") : "Send message"}><ArrowUp size={20} weight="bold" /></ComposerToolbarButton>
      )}
    </div>
  );
}

export function App({ speedPreview: suppliedSpeedPreview = null, documentsPreview: suppliedDocumentsPreview = null } = {}) {
  const speedPreview = SPEED_OPTIONS_FIXTURE ? suppliedSpeedPreview : null;
  const documentsPreview = DOCUMENTS_FIXTURE ? suppliedDocumentsPreview : null;
  const isolatedPreview = speedPreview || documentsPreview;
  const [startup] = useState(() => isolatedPreview ? { ready: true, snapshot: workspaceSnapshot(isolatedPreview.workspace) } : readStartupSnapshot());
  const [bots, setBots] = useState(startup.snapshot?.bots || []);
  const [selectedId, setSelectedId] = useState(startup.snapshot?.selectedId ?? null);
  const [expandedThreadBotId, setExpandedThreadBotId] = useState(null);
  const [unreadDividerId, setUnreadDividerId] = useState(null);
  const [approvals, setApprovals] = useState(startup.snapshot?.approvals || []);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [routinesOpen, setRoutinesOpen] = useState(false);
  const [workspaceView, setWorkspaceView] = useState({ kind: documentsPreview?.view || "agent", providerId: "", projectId: "", databaseId: "", recordId: "", spaceId: "" });
  const logCount = useLogCount();
  const pluginsOpen = workspaceView.kind === "plugins";
  const [expandedProjectKeys, setExpandedProjectKeys] = useState(() => startup.snapshot?.expandedProjectKeys || []);
  const [codebaseOrder, setCodebaseOrder] = useState(() => startup.snapshot?.codebaseOrder || []);
  // Codebase groups have no UI now that the picker searches. Saved groups are kept and written back unchanged.
  const [codebaseGroups, setCodebaseGroups] = useState(() => startup.snapshot?.codebaseGroups || []);
  const [codebaseGroupAssignments, setCodebaseGroupAssignments] = useState(() => startup.snapshot?.codebaseGroupAssignments || {});
  const folderGroupsRef = useRef(null);
  folderGroupsRef.current = { groups: codebaseGroups, assignments: codebaseGroupAssignments };
  const [editingFolderGroupId, setEditingFolderGroupId] = useState(null);
  const [folderGroupMenu, setFolderGroupMenu] = useState(null);
  const [folderDropGroupId, setFolderDropGroupId] = useState(null);
  const [projectOrder, setProjectOrder] = useState(() => startup.snapshot?.projectOrder || []);
  const [creatingProject, setCreatingProject] = useState(false);
  const [pendingSpaceCreateId, setPendingSpaceCreateId] = useState("");
  const [pinnedProjectSpaces, setPinnedProjectSpaces] = useState(() => startup.snapshot?.pinnedProjectSpaces || {});
  const [archivedProjectKeys, setArchivedProjectKeys] = useState(() => startup.snapshot?.archivedProjectKeys || []);
  const [spaceRenameDraft, setSpaceRenameDraft] = useState(null);
  const [spaceAppearanceDraft, setSpaceAppearanceDraft] = useState(null);
  const [spaceDeleteDraft, setSpaceDeleteDraft] = useState(null);
  const [projectRenameDraft, setProjectRenameDraft] = useState(null);
  const [projectCreateDraft, setProjectCreateDraft] = useState(null);
  const [projectDeleteDraft, setProjectDeleteDraft] = useState(null);
  const [workspaceProviderRevision, setWorkspaceProviderRevision] = useState(0);
  const [workspaceProviderState, setWorkspaceProviderState] = useState({
    loading: true,
    loaded: false,
    providers: [],
    workspaces: [],
    projects: [],
    today: { items: [], summary: {}, sources: [] },
    projectDetails: {},
    projectErrors: {},
    loadingProjects: {},
    todayError: "",
    projectsError: "",
  });
  const [workSessions, setWorkSessions] = useState({});
  const projectLoadsRef = useRef(new Set());
  const threadRowActionsRef = useRef({});
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [navigationHistory, setNavigationHistory] = useState(emptyNavigationHistory);
  const [shellTitlebarSlot, setShellTitlebarSlot] = useState(null);
  // On a narrow window the column the user reached for last stays; the other steps aside.
  const [responsiveKeep, setResponsiveKeep] = useState("panel");
  const panelSqueezedRef = useRef(false);
  const [shellPaneTitlebarSlot, setShellPaneTitlebarSlot] = useState(null);
  const navigationHistoryRef = useRef(navigationHistory);
  navigationHistoryRef.current = navigationHistory;
  const stepWindowNavigationRef = useRef(null);
  const placeShortcutsRef = useRef(null);
  const needsYouAnchorRef = useRef(null);
  const threadFolderOrderRef = useRef(null);
  const [liveColumnWidths, setLiveColumnWidths] = useState(null);
  /** Where each browser tab's page is now, keyed `${paneKey}|${tab}`, so tab labels follow navigation. */
  const [browserLocations, setBrowserLocations] = useState({});
  // Pane browser tabs a run is using, keyed `${paneKey}|${tab}`, so the tab strip can mark them.
  const [browserAgentRuns, setBrowserAgentRuns] = useState({});
  // Pane tabs whose run is working in them now, by `${paneKey}|${tab}`; a tab a run uses but is not in reads as held.
  const [browserAgentCurrent, setBrowserAgentCurrent] = useState({});
  /** Each browser tab's page title, favicon and sound, keyed `${paneKey}|${tab}`, for the tab strip. */
  const [browserPages, setBrowserPages] = useState({});
  const [resizingColumn, setResizingColumn] = useState("");
  const [windowResizing, setWindowResizing] = useState(false);
  // Set for a moment while switching threads or folders, so the side panel opens or closes without sliding.
  const [panelSnap, setPanelSnap] = useState(false);
  const panelSnapTimerRef = useRef(null);
  const [closingCodePane, setClosingCodePane] = useState(null);
  const closingCodePaneTimerRef = useRef(null);
  // Column math runs on the content card's width: the window minus the right frame strip.
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === "undefined" ? 1440 : window.innerWidth) - SHELL_FRAME_INSET);
  const [skillListQuery, setSkillListQuery] = useState("");
  const [mcpListQuery, setMcpListQuery] = useState("");
  const draftStoreRef = useRef(null);
  if (!draftStoreRef.current) draftStoreRef.current = createDraftStore("");
  const [editingQueuedMessageId, setEditingQueuedMessageId] = useState(null);
  const [remoteQueueHoldVersion, setRemoteQueueHoldVersion] = useState(0);
  const remoteQueueHoldsRef = useRef(null);
  if (!remoteQueueHoldsRef.current) remoteQueueHoldsRef.current = createQueueHolds({ onChange: () => setRemoteQueueHoldVersion((version) => version + 1) });
  const [composerEntities, setComposerEntities] = useState([]);
  const [composerQuotes, setComposerQuotes] = useState([]);
  const composerEntitiesRef = useRef(composerEntities);
  const composerQuotesRef = useRef(composerQuotes);
  composerEntitiesRef.current = composerEntities;
  composerQuotesRef.current = composerQuotes;
  const composerDraftsRef = useRef({});
  const composerDraftOwnerRef = useRef(selectedId);
  const [mentionToken, setMentionToken] = useState(null);
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);
  const setDraft = useCallback((next) => {
    draftStoreRef.current.set(next);
    composerDraftsRef.current = writeComposerDraft(
      composerDraftsRef.current,
      composerDraftKey(composerDraftOwnerRef.current),
      { text: draftStoreRef.current.get(), entities: composerEntitiesRef.current, quotes: composerQuotesRef.current },
    );
  }, []);
  // Each thread keeps its unsent composer text. The open conversation's draft
  // mirrors into the store; selecting another conversation loads its draft.
  useEffect(() => {
    composerDraftsRef.current = writeComposerDraft(composerDraftsRef.current, composerDraftKey(composerDraftOwnerRef.current), { text: draftStoreRef.current.get(), entities: composerEntities, quotes: composerQuotes });
  }, [composerEntities, composerQuotes]);
  useEffect(() => {
    if (composerDraftOwnerRef.current === selectedId) return;
    composerDraftOwnerRef.current = selectedId;
    const saved = readComposerDraft(composerDraftsRef.current, composerDraftKey(selectedId));
    setDraft(saved.text);
    setComposerEntities(saved.entities);
    setComposerQuotes(saved.quotes || []);
    setMentionToken(null);
  }, [selectedId]);
  const [agentPluginCatalog, setAgentPluginCatalog] = useState([]);
  const [attachments, setAttachments] = useState([]);
  /** The message just sent by picking a reply, while its rise-in plays (`is-reply-sent`). */
  const [replySentMessageId, setReplySentMessageId] = useState(null);
  /** The latest suggested reply: `{ conversationId, runId, text }`. Shown only while that reply ends its conversation. */
  const [promptSuggestion, setPromptSuggestion] = useState(null);
  const [composerDropActive, setComposerDropActive] = useState(false);
  const [composerInvocations, setComposerInvocations] = useState([]);
  const [editingMessageId, setEditingMessageId] = useState(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [codePanes, setCodePanes] = useState({});
  const [commandScripts, setCommandScripts] = useState({ workspace: "", packageJson: "", composerJson: "" });
  const [codeFocusFile, setCodeFocusFile] = useState(null);
  const [codeGitAction, setCodeGitAction] = useState({ kind: "", error: "", notice: "" });
  const [cloudMergeWarning, setCloudMergeWarning] = useState(null);
  const [chatDetailsOpen, setChatDetailsOpen] = useState(true);
  const [codebaseFolderPrompt, setCodebaseFolderPrompt] = useState({ open: false, path: "", error: "", saving: false });
  const [inspectorMode, setInspectorMode] = useState("screen");
  const [openCanvasId, setOpenCanvasId] = useState(null);
  const openCanvasIdRef = useRef(openCanvasId);
  openCanvasIdRef.current = openCanvasId;
  const [canvasFocus, setCanvasFocus] = useState(false);
  const [canvasLibraryQuery, setCanvasLibraryQuery] = useState("");
  const [canvasPublications, setCanvasPublications] = useState(() => CANVAS_FIXTURE && new URLSearchParams(window.location.search).has("published") ? {
    "qa-canvas": { canvasId: "qa-canvas", live: true, slug: "qa-preview", url: "https://example.com/a/qa-preview", revision: 1 },
  } : {});
  // Several chat previews can publish or move independently of the open pane.
  const [canvasOperations, setCanvasOperations] = useState({});
  const [canvasLinkCopiedId, setCanvasLinkCopiedId] = useState("");
  const [canvasPlacements, setCanvasPlacements] = useState({});
  const canvasPlacementsRef = useRef(canvasPlacements);
  canvasPlacementsRef.current = canvasPlacements;
  const canvasCopyTimerRef = useRef(0);
  const [settingsTab, setSettingsTab] = useState("defaults");
  const [routineLimitNotice, setRoutineLimitNotice] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [handoffPeek, setHandoffPeek] = useState(null);
  const [appSettingsOpen, setAppSettingsOpen] = useState(false);
  const [appSettingsSection, setAppSettingsSection] = useState("agents");
  const [outpostAccount] = useState({ configured: false, signedIn: true, localOnly: true, account: null, loading: false, busy: false, error: "" });
  const [appUpdate, setAppUpdate] = useState(previewAppUpdate);
  const [botContextMenu, setBotContextMenu] = useState(null);
  const [codeThreadMenu, setCodeThreadMenu] = useState(null);
  const [threadRenameDraft, setThreadRenameDraft] = useState(null);
  const [localApps, setLocalApps] = useState([]);
  useEffect(() => {
    if (ISOLATED_PREVIEW_FIXTURE) return undefined;
    let cancelled = false;
    listLocalEditors().then((apps) => {
      if (cancelled) return;
      setLocalApps(Array.isArray(apps) ? apps : []);
    });
    return () => { cancelled = true; };
  }, []);
  const [sectionContextMenu, setSectionContextMenu] = useState(null);
  const [spaceContextMenu, setSpaceContextMenu] = useState(null);
  const [projectContextMenu, setProjectContextMenu] = useState(null);
  const [codebaseContextMenu, setCodebaseContextMenu] = useState(null);
  const [codebasePickerOpen, setCodebasePickerOpen] = useState(false);
  useEffect(() => { if (!codebasePickerOpen) setEditingFolderGroupId(null); }, [codebasePickerOpen]);
  const [codebasePickerQuery, setCodebasePickerQuery] = useState("");
  const codebasePickerPopupGroupId = useId();
  const [orderedSidebarDrag, setOrderedSidebarDrag] = useState(null);
  const orderedSidebarDragIdRef = useRef("");
  const orderedSidebarDragImageRef = useRef(null);
  const [sidebarSections, setSidebarSections] = useState(startup.snapshot?.sidebarSections || []);
  const [editingSectionId, setEditingSectionId] = useState(null);
  const [collapsedSectionIds, setCollapsedSectionIds] = useState(startup.snapshot?.collapsedSectionIds || []);
  // The place whose open thread was unread when the user opened it: that row keeps its unread
  // place in the sidebar until another thread opens, so reading it does not move it.
  const [heldUnreadPlaceId, setHeldUnreadPlaceId] = useState(null);
  // The visit to the open thread (`conversationId:firstMessageId`) still being timed before it counts as read.
  const [readPendingKey, setReadPendingKey] = useState(null);
  // The visit that already counted as read, so replies arriving while you watch are read at once.
  const readSettledKeyRef = useRef(null);
  const [sidebarDrag, setSidebarDrag] = useState(null);
  const sidebarDragIdRef = useRef("");
  const suppressBotClickRef = useRef(false);
  const [deleteCandidateId, setDeleteCandidateId] = useState(null);
  const [sectionDeleteCandidateId, setSectionDeleteCandidateId] = useState(null);
  const [deleteState, setDeleteState] = useState({ busy: false, error: "" });
  const [teammateDeleteBusyId, setTeammateDeleteBusyId] = useState(null);
  const [teammateDeleteError, setTeammateDeleteError] = useState(null);
  const [skillDeleteBusyId, setSkillDeleteBusyId] = useState(null);
  const [skillDeleteError, setSkillDeleteError] = useState(null);
  const [mcpInstallBusyId, setMcpInstallBusyId] = useState(null);
  const [mcpInstallError, setMcpInstallError] = useState(null);
  const [secretRequestBusyId, setSecretRequestBusyId] = useState(null);
  const [secretRequestError, setSecretRequestError] = useState(null);
  const [learningReviewBusyId, setLearningReviewBusyId] = useState(null);
  const [learningReviewError, setLearningReviewError] = useState(null);
  const mcpAuthorizeTicketRef = useRef(0);
  const mcpAuthorizeControllerRef = useRef(null);
  const [computerConnection, setComputerConnection] = useState({ provider: "browser", configured: false, local: true, label: "Browser Use off" });
  const [sharedComputer, setSharedComputer] = useState({ provider: "browser", status: "not-started", instanceId: null, previewDataUrl: null, error: null });
  const [computerConfigState, setComputerConfigState] = useState({ saving: false, error: "" });
  const [aiConnection, setAiConnection] = useState(() => isolatedPreview?.aiConnection || { providerId: "openai-codex", providerLabel: "OpenAI Codex", configured: false, model: null, modelLabel: null, models: [], source: null });
  const [aiProviderDraft, setAiProviderDraft] = useState("openai-codex");
  const [aiApiKey, setAiApiKey] = useState("");
  const [aiConfigState, setAiConfigState] = useState({ saving: false, error: "" });
  const [setupDeparting, setSetupDeparting] = useState(false);
  const [composerModelError, setComposerModelError] = useState("");
  const [fireworksUsagePeriod, setFireworksUsagePeriod] = useState("7d");
  const [fireworksUsageDates, setFireworksUsageDates] = useState(defaultUsageDates);
  const [fireworksUsageState, setFireworksUsageState] = useState({ loading: false, error: "", data: null });
  const [usageSource, setUsageSource] = useState("openai-codex");
  const [codexUsageState, setCodexUsageState] = useState({ loading: false, error: "", data: null });
  const [openRouterUsageState, setOpenRouterUsageState] = useState({ loading: false, error: "", data: null });
  const [claudeCodeUsageState, setClaudeCodeUsageState] = useState({ loading: false, error: "", data: null });
  const [preferences, setPreferences] = useState(startup.snapshot?.preferences || defaultPreferences);
  const [hydrated, setHydrated] = useState(startup.ready);
  /** Paints the saved accent and mirrors it to localStorage so other windows and the next launch start in it. */
  useLayoutEffect(() => {
    if (!hydrated) return;
    applyAccentColor(preferences.accentColor);
    if (!ISOLATED_PREVIEW_FIXTURE) storeAccentColor(preferences.accentColor);
  }, [hydrated, preferences.accentColor]);
  const [editingRoutineId, setEditingRoutineId] = useState(null);
  const [archiveToast, setArchiveToast] = useState(null);
  const pendingOpenThreadRef = useRef(null);
  const [noticeToast, setNoticeToast] = useState(null);
  const noticeToastTimerRef = useRef(null);
  const [activityToast, setActivityToast] = useState(null);
  const activityToastTimerRef = useRef(null);
  const notificationContextRef = useRef({ selectedId: null, viewingChat: false });
  const runSettleWaitersRef = useRef(new Map());
  const runMap = useRef(new Map());
  const runMessageMap = useRef(new Map());
  const liveRunIdsRef = useRef(startup.liveRunIds || new Set());
  const runEventGateRef = useRef(null);
  if (!runEventGateRef.current) {
    runEventGateRef.current = createRunEventGate();
    runEventGateRef.current.hold(reattachableRuns(startup.snapshot?.bots, liveRunIdsRef.current).map((run) => run.runId));
  }
  const namingInFlightRef = useRef(new Set());
  const archiveToastTimerRef = useRef(null);
  const gitToastTimerRef = useRef(null);
  const botsRef = useRef([]);
  const switchAppModeRef = useRef(null);
  const toggleCodeBrowserRef = useRef(null);
  const toggleCodeTerminalRef = useRef(null);
  const toggleCodeFilesRef = useRef(null);
  const runCommitPushRef = useRef(null);
  const codePanesRef = useRef({});
  const liveCodeSessionsRef = useRef([]);
  /** `${paneKey}|${tab}` → Electron open request id, or the web build's agent tab id. */
  const agentBrowserTabsRef = useRef(new Map());
  const openAgentBrowserRef = useRef(null);
  const closeAgentBrowserRef = useRef(null);
  const webAgentBrowserEventRef = useRef(null);
  const sidebarSectionsRef = useRef([]);
  const runStarterRef = useRef(null);
  const abandonedRunIds = useRef(new Set());
  const queueDispatchingRef = useRef(new Set());
  const groupQueueDispatchingRef = useRef(new Set());
  const groupResponseRef = useRef(new Map());
  const dispatchedHandoffsRef = useRef(new Set());
  const handoffResponseRef = useRef(new Map());
  const citationsByRun = useRef(new Map());
  const routineTickRef = useRef(new Set());
  const routineDispatcherRef = useRef(null);
  const preferencesRef = useRef(defaultPreferences);
  const conversationRef = useRef(null);
  const conversationTurnsRef = useRef(null);
  const virtualConversationRef = useRef(null);
  const replySpaceRef = useRef(null);
  const liftedTurnRef = useRef(null);
  const sidebarRef = useRef(null);
  const inspectorRef = useRef(null);
  const columnDragRef = useRef(null);
  const pinnedThreadRef = useRef(null);
  const attachmentInputRef = useRef(null);
  const composerInputRef = useRef(null);
  const composerPrefixRef = useRef(null);
  const searchTriggerRef = useRef(null);

  function focusComposer({ caretToEnd = false } = {}) {
    requestAnimationFrame(() => {
      const node = composerInputRef.current;
      if (node && document.contains(node) && !node.disabled) {
        if (document.activeElement !== node) node.focus({ preventScroll: true });
        if (caretToEnd && typeof node.setSelectionRange === "function") {
          try {
            const pos = node.value?.length ?? 0;
            node.setSelectionRange(pos, pos);
          } catch {
            /* keep focus even when caret cannot move */
          }
        }
        return;
      }
      const fallback = document.querySelector(".composer__mention-segment--after, .composer textarea, .composer input:not([type='file'])");
      if (fallback && fallback !== document.activeElement && !fallback.disabled) fallback.focus({ preventScroll: true });
    });
  }

  function composerMayTakeFocus() {
    const active = document.activeElement;
    if (!active || active === document.body) return true;
    if (active === composerInputRef.current) return false;
    if (active.closest?.('.composer')) return false;
    if (active.closest?.('[role="dialog"], [role="menu"], [role="listbox"], input, textarea, select, [contenteditable="true"]')) {
      const tag = active.tagName;
      if (tag === "SECTION" || tag === "MAIN") return true;
      return false;
    }
    return true;
  }

  const appMode = normalizeAppMode(preferences.appMode);
  const codeSessionScope = normalizeCodeSessionScope(preferences.codeSessionScope);
  const codeMode = appMode === "code";
  function currentCodeSessionScope() {
    return normalizeCodeSessionScope(preferencesRef.current?.codeSessionScope);
  }
  function paneThreadKey(codebaseId, threadId = LIVE_THREAD_ID) {
    return codePaneThreadKey(codebaseId, threadId, currentCodeSessionScope());
  }
  /**
   * Codebases get the full Code pane. Work chats get a browser-only pane that
   * stays with the Work agent across its threads. Anything else has none.
   */
  function paneKeyFor(bot) {
    if (isCodebase(bot)) return paneThreadKey(bot.id);
    return isWorkConversation(bot) ? codePaneThreadKey(bot.id, LIVE_THREAD_ID, "codebase") : "";
  }
  const showBrowserPreviewRef = useRef(null);
  useEffect(() => window.outpost?.onBrowserFocusGuest?.(async ({ scope, webContentsId, previewSandbox }) => {
    if (previewSandbox) {
      const { key, tab } = guestPaneTab(webContentsId);
      showBrowserPreviewRef.current?.(key, tab, previewSandbox);
      return;
    }
    const sessions = liveCodeSessionsRef.current.filter(item => item.sessionId === scope && item.kind === "browser");
    const guestPage = [...document.querySelectorAll(".code-pane__page--browser webview")].find((node) => {
      try { return node.getWebContentsId() === webContentsId; } catch { return false; }
    })?.closest("[data-code-pane-tab]");
    const session = sessions.find(item => item.tab === guestPage?.dataset.codePaneTab) || sessions[0];
    if (!session) return;
    const owner = botsRef.current.find((bot) => bot.id === session.codebaseId);
    if (isCodebase(owner) && currentCodeSessionScope() === "thread" && session.threadId !== LIVE_THREAD_ID) await openParkedBotChat(session.codebaseId, session.threadId);
    setSelectedId(session.codebaseId);
    setWorkspaceView({ kind: "agent", providerId: "", projectId: "", databaseId: "", spaceId: "" });
    setAppSettingsOpen(false);
    setRoutinesOpen(false);
    setPreferences(previous => ({ ...previous, appMode: isCodebase(owner) ? "code" : "work" }));
    setCodePanes(previous => patchCodePane(previous, paneKeyFor(owner), { inspectorOpen: true, activeTab: session.tab }));
    setInspectorMode(session.tab);
    setInspectorOpen(true);
  }), []);
  useEffect(() => window.outpost?.onBrowserOpenInline?.((request) => {
    const accepted = Boolean(openAgentBrowserRef.current?.(request));
    window.outpost.answerBrowserInline({ requestId: request.requestId, accepted }).catch(() => {});
  }), []);
  useEffect(() => window.outpost?.onBrowserGroupInline?.(({ webContentsIds, group }) => {
    groupAgentPages(webContentsIds.map(guestPaneTab), group);
  }), []);
  // Like parallel opens, cleanup events may arrive before React commits the previous tab list.
  useEffect(() => window.outpost?.onBrowserCloseInline?.(({ webContentsId }) => flushSync(() => closeAgentBrowserRef.current?.(webContentsId))), []);
  useEffect(() => ISOLATED_PREVIEW_FIXTURE ? undefined : subscribeWebAgentBrowser((message) => webAgentBrowserEventRef.current?.(message)), []);
  const homeDirectory = window.outpost?.homeDirectory || "";
  const selectedBot = bots.find((bot) => bot.id === selectedId && (codeMode ? isCodebase(bot) : !isCodebase(bot)))
    || (codeMode ? null : bots.find((bot) => isWorkConversation(bot)))
    || null;
  botsRef.current = bots;

  /** Fetches the deferred screens once the first screen is up so their first open has no blank frame. */
  useEffect(() => {
    if (!hydrated) return undefined;
    const schedule = globalThis.requestIdleCallback || ((callback) => globalThis.setTimeout(callback, 1));
    const cancel = globalThis.cancelIdleCallback || globalThis.clearTimeout;
    const handle = schedule(() => preloadDeferredPanels(), { timeout: 3000 });
    return () => cancel(handle);
  }, [hydrated]);

  /** Opens the thread queued by archiveParkedBotChat or moveThreadToPlace once the bots update lands. */
  useEffect(() => {
    const pending = pendingOpenThreadRef.current;
    if (!pending) return;
    const bot = bots.find((candidate) => candidate.id === pending.botId);
    if (!bot || !(bot.previousChats || []).some((thread) => thread.id === pending.threadId)) {
      pendingOpenThreadRef.current = null;
      return;
    }
    // An archived thread has to leave the live slot first. A moved thread opens in a place that may already have one.
    if (!pending.moved && hasLiveChat(bot)) return;
    pendingOpenThreadRef.current = null;
    openParkedBotChat(pending.botId, pending.threadId);
  }, [bots]);
  codePanesRef.current = codePanes;
  sidebarSectionsRef.current = sidebarSections;
  preferencesRef.current = preferences;
  const selectedCodebaseId = isCodebase(selectedBot) ? selectedBot.id : "";
  /** Remember the open codebase so Code mode returns to it after Work. */
  useEffect(() => {
    if (!selectedCodebaseId || selectedCodebaseId === preferencesRef.current.lastCodebaseId) return;
    setPreferences((current) => ({ ...current, lastCodebaseId: selectedCodebaseId }));
  }, [selectedCodebaseId]);
  const selected = selectedBot
    ? isGroupConversation(selectedBot)
      ? selectedBot
      : { ...selectedBot, computer: sharedComputer }
    : null;
  const [archivedBranchLookup, setArchivedBranchLookup] = useState({ key: "", source: null });
  const selectedBranchKey = selected?.branchOrigin?.messageId ? `${selected.id}:${selected.branchOrigin.messageId}` : "";
  const selectedDirectBranchSource = selected?.branchOrigin?.messageId ? branchSource(selected) : null;
  useEffect(() => {
    if (!selectedBranchKey || selectedDirectBranchSource || !window.outpost?.findArchiveByMessageId) return undefined;
    let cancelled = false;
    window.outpost.findArchiveByMessageId({ botId: selected.id, messageId: selected.branchOrigin.messageId })
      .then((source) => { if (!cancelled) setArchivedBranchLookup({ key: selectedBranchKey, source: source || null }); })
      .catch(() => { if (!cancelled) setArchivedBranchLookup({ key: selectedBranchKey, source: null }); });
    return () => { cancelled = true; };
  }, [selectedBranchKey, selectedDirectBranchSource, selected?.id, selected?.branchOrigin?.messageId]);
  const selectedBranchSource = selectedDirectBranchSource || (archivedBranchLookup.key === selectedBranchKey ? archivedBranchLookup.source : null);
  const pageCanvasId = workspaceView.kind === "canvases" ? workspaceView.recordId || "" : "";
  const viewingCanvasId = pageCanvasId || (isCodebase(selected)
    ? getCodePane(codePanes, paneThreadKey(selected.id)).canvasId
    : openCanvasId);
  // A thread on its own branch works in its worktree; every other thread shares the folder.
  const selectedFolder = isCodebase(selected) ? threadFolder(selected) : "";
  const selectedWorktree = isCodebase(selected) ? threadWorktree(selected) : null;
  // Runs whose cloud branch is still being made. Copying dependencies into it can take a while.
  const [cloudStarts, setCloudStarts] = useState(() => new Set());
  const runPlace = threadRunPlace(selected, { startingInCloud: cloudStarts.has(selected?.runId) });
  const [cloudAvailable, setCloudAvailable] = useState(false);
  useEffect(() => {
    const check = () => { void cloudStatus().then((status) => setCloudAvailable(cloudReady(status)), () => {}); };
    check();
    return onCloudChanged(check);
  }, []);
  const selectedPlace = selected && selectedFolder && selectedFolder !== selected.workspace ? { ...selected, workspace: selectedFolder } : selected;
  const liveGit = useLiveGitStatus(selectedFolder);
  const changeStats = describeDiffStats(liveGit.status);
  const liveGitBranch = isCodebase(selected) && liveGit.path === selectedFolder ? liveGit.status?.branch?.name || "" : "";
  /** Where the open thread's branch stands against its base; re-read whenever its folder's git status changes. */
  const [branchStatus, setBranchStatus] = useState({ root: "", status: null });
  const selectedWorktreeRoot = selectedWorktree?.root || "";
  useEffect(() => {
    if (!selectedWorktree) return undefined;
    let cancelled = false;
    threadWorktreeStatus({ worktree: selectedWorktree }).then((result) => {
      if (!cancelled) setBranchStatus({ root: selectedWorktree.root, status: result?.ok ? result : null });
    });
    return () => { cancelled = true; };
  }, [selectedWorktreeRoot, liveGit.status]);
  const selectedBranchStatus = selectedWorktreeRoot && branchStatus.root === selectedWorktreeRoot ? branchStatus.status : null;
  /**
   * Close the loop on branches no thread owns (a crash, a deleted thread): once
   * per folder after the workspace loads, remove the ones with nothing to merge.
   */
  const sweptFoldersRef = useRef(new Set());
  useEffect(() => {
    if (!hydrated || ISOLATED_PREVIEW_FIXTURE) return;
    // Several open folders can share a Git repo. Each sweep sees all its worktrees.
    let keepRoots;
    for (const codebase of bots) {
      if (!isCodebase(codebase) || !codebase.workspace || codebase.workspace.startsWith("~") || sweptFoldersRef.current.has(codebase.id)) continue;
      sweptFoldersRef.current.add(codebase.id);
      keepRoots ??= bots.filter(isCodebase).flatMap(ownedWorktreeRoots);
      void sweepThreadWorktrees({ path: codebase.workspace, keepRoots });
    }
  }, [hydrated, bots]);

  /** A working Code thread records the branch its run is on, so the sidebar can show it after the thread is parked. */
  useEffect(() => {
    if (!liveGitBranch || selected?.status !== "working" || selected.gitBranch === liveGitBranch) return;
    updateBot(selected.id, (bot) => (bot.status === "working" && bot.gitBranch !== liveGitBranch ? { ...bot, gitBranch: liveGitBranch } : bot));
  }, [liveGitBranch, selected?.id, selected?.status, selected?.gitBranch]);
  const viewingAgentWorkspace = workspaceView.kind === "agent" && !routinesOpen;
  // One visit to the open thread: its conversation and the first message of the chat on screen.
  const readVisitKey = selectedId && viewingAgentWorkspace ? `${selectedId}:${selected?.messages?.[0]?.id || ""}` : null;
  // The open thread counts as read in lists, counts, and the Needs you queue only once its visit has.
  const readExemptId = viewingAgentWorkspace && !readPendingKey ? selected?.id || null : null;
  const activeGroupParticipant = selected && isGroupConversation(selected)
    ? bots.find((bot) => bot.id === selected.groupTurn?.activeParticipantId) || groupParticipants(selected, bots)[0] || null
    : null;
  const workingAnimationBot = activeGroupParticipant || selected;
  const workingAway = awayWorkingConversation(selected, bots);
  const workingHeadingText = workingActivityHeading(selected?.activities, { away: workingAway });
  const workingProgress = workingAway
    ? []
    : buildProgressJournal({
      thinking: selected?.thinking,
      thoughts: selected?.thoughts,
      activities: selected?.activities,
      working: selected?.status === "working",
      insertions: changeStats?.insertions || 0,
    });
  const workingHeadingLabel = workingAway
    ? `${workingAnimationBot?.name || selected?.name} is working in another thread.`
    : `${workingAnimationBot?.name || selected?.name} is working.`;
  const needsSetup = hydrated && !isQaFixtureRoute() && !hasCompletedSetup(preferences.setup, null);
  const needsTerms = hydrated && !isQaFixtureRoute() && needsTermsAgreement(preferences.setup);
  notificationContextRef.current = {
    selectedId: selected?.id || null,
    viewingChat: Boolean(viewingAgentWorkspace && !appSettingsOpen && !pluginsOpen && !needsSetup),
  };

  useEffect(() => {
    if (ISOLATED_PREVIEW_FIXTURE || !window.outpost?.onUpdateState) return undefined;
    let cancelled = false;
    window.outpost.updateState?.().then((state) => {
      if (!cancelled && state) setAppUpdate(state);
    }).catch(() => {});
    const unsubscribe = window.outpost.onUpdateState((state) => setAppUpdate(state));
    return () => { cancelled = true; unsubscribe?.(); };
  }, []);

  useEffect(() => {
    if (ISOLATED_PREVIEW_FIXTURE) return undefined;
    let cancelled = false;
    setWorkspaceProviderState((current) => ({ ...current, loading: true, todayError: "", projectsError: "" }));
    Promise.allSettled([getWorkspaceProviderStatus(), getWorkspaceProviderCatalog(), listWorkspaceProjects(), listWorkspaceToday(), listLearningProposals()])
      .then(([statusResult, catalogResult, projectsResult, todayResult, learningResult]) => {
        if (cancelled) return;
        const status = statusResult.status === "fulfilled" ? statusResult.value : { providers: [] };
        const catalog = catalogResult.status === "fulfilled" ? catalogResult.value : { workspaces: [] };
        const projects = projectsResult.status === "fulfilled" ? projectsResult.value : { projects: [] };
        const today = todayResult.status === "fulfilled" ? todayResult.value : { items: [], summary: {}, sources: [] };
        const resultError = (result) => result.status === "rejected"
          ? result.reason?.message || "Workspace data is unavailable."
          : "";
        setWorkspaceProviderState((current) => ({
          ...current,
          loading: false,
          loaded: true,
          providers: status.providers || [],
          workspaces: catalog.workspaces || [],
          projects: projects.projects || [],
          today: { items: today.items || [], summary: today.summary || {}, sources: today.sources || [] },
          todayError: resultError(todayResult),
          projectsError: resultError(projectsResult),
        }));
        if (learningResult.status === "fulfilled" && learningResult.value?.proposals?.length) {
          setBots((current) => appendLearningProposals(current, learningResult.value.proposals, { fallback: isWorkConversation }));
        }
      });
    return () => { cancelled = true; };
  }, [workspaceProviderRevision, outpostAccount.signedIn]);

  // Opening Agent hides a codebase's pane but keeps its sessions, so switching back finds them.
  // Work chats keep their browser panes: an agent opening a page changes inspectorMode.
  useEffect(() => {
    if (codeMode) return;
    const workPanel = isWorkConversation(selected) && (paneHostsTab(inspectorMode, { codebase: false }) || inspectorMode === "canvas");
    if (isCodePaneTab(inspectorMode) && !workPanel) setInspectorOpen(false);
  }, [codeMode, inspectorMode]);

  const selectedProjectLink = isCodebase(selected) ? normalizeProjectLink(selected.projectLink) : null;
  const selectedProjectKey = selectedProjectLink ? `${selectedProjectLink.providerId}:${selectedProjectLink.id}` : "";
  useEffect(() => {
    const keys = new Set(expandedProjectKeys);
    if (workspaceView.kind === "project" && workspaceView.providerId && workspaceView.projectId) {
      keys.add(`${workspaceView.providerId}:${workspaceView.projectId}`);
    }
    if (selectedProjectKey) keys.add(selectedProjectKey);
    for (const key of keys) {
      if (workspaceProviderState.projectDetails[key] || workspaceProviderState.projectErrors[key] || projectLoadsRef.current.has(key)) continue;
      const separator = key.indexOf(":");
      const providerId = key.slice(0, separator);
      const projectId = key.slice(separator + 1);
      if (!providerId || !projectId) continue;
      projectLoadsRef.current.add(key);
      setWorkspaceProviderState((current) => ({ ...current, loadingProjects: { ...current.loadingProjects, [key]: true } }));
      getWorkspaceProject(providerId, projectId)
        .then((project) => {
          setWorkspaceProviderState((current) => ({
            ...current,
            projectDetails: { ...current.projectDetails, [key]: project },
            projectErrors: { ...current.projectErrors, [key]: "" },
            loadingProjects: { ...current.loadingProjects, [key]: false },
          }));
        })
        .catch((error) => {
          setWorkspaceProviderState((current) => ({
            ...current,
            projectErrors: { ...current.projectErrors, [key]: error.message || "Project data is unavailable." },
            loadingProjects: { ...current.loadingProjects, [key]: false },
          }));
        })
        .finally(() => {
          projectLoadsRef.current.delete(key);
        });
    }
  }, [workspaceProviderRevision, workspaceView.kind, workspaceView.projectId, workspaceView.providerId, expandedProjectKeys, selectedProjectKey]);

  useEffect(() => () => window.clearTimeout(canvasCopyTimerRef.current), []);

  useEffect(() => window.outpost?.onRefreshMits?.(refreshWorkspaceProviders), []);

  useEffect(() => {
    if (!selectedId || !viewingAgentWorkspace) return;
    const conversation = botsRef.current.find((bot) => bot.id === selectedId);
    setUnreadDividerId(conversation ? unreadDividerMessageId(conversation) : null);
  }, [selectedId, viewingAgentWorkspace]);

  /**
   * Mark the open conversation read. Replies arriving while you watch skip a thread
   * you marked unread on purpose; a counted visit (`clearHeld`) clears that mark too.
   */
  function markOpenConversationRead(conversationId, { clearHeld = false } = {}) {
    setBots((current) => {
      const conversation = current.find((bot) => bot.id === conversationId);
      if (!conversation || (conversation.holdUnread && !clearHeld)) return current;
      const next = markConversationRead(conversation);
      return next === conversation ? current : current.map((bot) => bot.id === conversationId ? next : bot);
    });
  }

  /**
   * Opening a thread with unread replies does not read it. It counts as read after
   * READ_DWELL_MS with the window in front, or at the first scroll, click, or typed key.
   * Leaving sooner (stepping on through Needs you) leaves it unread. Once a visit counts,
   * replies that arrive while it stays open are read on arrival.
   */
  useEffect(() => {
    if (!readVisitKey) {
      setReadPendingKey(null);
      return;
    }
    const conversation = botsRef.current.find((bot) => bot.id === selectedId);
    if (!conversation) {
      setReadPendingKey(null);
      return;
    }
    if (readSettledKeyRef.current === readVisitKey) {
      markOpenConversationRead(selectedId);
      return;
    }
    if (!conversationHasUnread(conversation, null)) {
      readSettledKeyRef.current = readVisitKey;
      setReadPendingKey(null);
      return;
    }
    setReadPendingKey(readVisitKey);
  }, [readVisitKey, selected?.messages]);

  function commitThreadRead(key) {
    if (!key) return;
    readSettledKeyRef.current = key;
    setReadPendingKey((current) => (current === key ? null : current));
    markOpenConversationRead(key.slice(0, key.indexOf(":")), { clearHeld: true });
  }

  useReadDwell(readPendingKey, commitThreadRead);

  /** A scroll, click, or typed key in the open thread reads it at once. */
  function readOnInteraction(event) {
    if (!readPendingKey || !isReadingInteraction(event)) return;
    if (event.target?.closest?.(".composer-below")) return;
    commitThreadRead(readPendingKey);
  }

  const runId = selected?.runId || selected?.activityRunId;
  const conversationMessages = useMemo(() => {
    const visible = visibleConversationMessages(selected?.messages);
    // Cards a work transcript shows where the run presented them are not repeated at the end of the turn.
    const inlineCanvases = inlineCanvasMessageIds(visible);
    return groupConversationHandoffs(inlineCanvases.size ? visible.filter((message) => !(message.author === "canvas" && inlineCanvases.has(message.id))) : visible);
  }, [selected?.messages]);
  const lastUserMessageId = useMemo(
    () => [...conversationMessages].reverse().find((message) => message.author === "user")?.id || null,
    [conversationMessages],
  );
  const editableMessageId = editableUserMessageId(selected);
  const lastEditableMessageId = lastEditableUserMessageId(selected);
  const editingUserMessageId = editingMessageId && editingMessageId === editableMessageId ? editingMessageId : null;
  const [imageJump, setImageJump] = useState(null);
  const conversationViewport = useConversationViewport(conversationRef, conversationTurnsRef, conversationScrollKey(selected), viewingAgentWorkspace && !outpostAccount.loading && (outpostAccount.signedIn || isQaFixtureRoute()) && !needsSetup && !appSettingsOpen, selected?.messages, virtualConversationRef);
  // Open chat on the Images page lands on the image's message once that chat is showing.
  useEffect(() => {
    if (!imageJump || workspaceView.kind !== "agent" || selected?.id !== imageJump.botId) return undefined;
    if (!(selected.messages || []).some((message) => message.id === imageJump.messageId)) return undefined;
    const frame = requestAnimationFrame(() => {
      conversationViewport.jumpToMessage(imageJump.messageId);
      setImageJump(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [imageJump, workspaceView.kind, selected, conversationViewport]);
  const threadRailItems = useMemo(() => threadRailExchanges(conversationMessages), [conversationMessages]);
  const openCanvasRecord = findCanvasRecord(bots, viewingCanvasId);
  const openCanvas = openCanvasRecord?.canvas || null;

  const showWorkingHeading = selected?.status === "working";
  const streamStarted = hasVisibleRunStreamStarted(selected?.messages, runId);
  const hasWorkTranscript = selected?.messages?.some((message) => message.work && message.runId === (selected.runId || selected.activityRunId));
  const hasActivityStack = !hasWorkTranscript && (Boolean(selected?.activities?.length) || showWorkingHeading);
  const activityInsertIndex = activityStackInsertIndex(conversationMessages, runId, hasActivityStack);
  const activityInFooter = activityStackAttachesToFooter(
    conversationMessages,
    runId,
    hasActivityStack,
    showWorkingHeading && !streamStarted,
  );
  const contextBot = bots.find((bot) => bot.id === botContextMenu?.botId) || null;
  const contextThreadCodebase = bots.find((bot) => bot.id === codeThreadMenu?.codebaseId && (isCodebase(bot) || isPrimaryAgent(bot))) || null;
  const contextCodeThread = contextThreadCodebase
    ? codebaseThreads(contextThreadCodebase, new Date(), viewingAgentWorkspace ? selected?.id : null).find((thread) => thread.id === codeThreadMenu.threadId) || null
    : null;
  const contextCodeThreadMessages = contextCodeThread
    ? sidebarThreadList(contextThreadCodebase).find((thread) => thread.id === contextCodeThread.id)?.messages || []
    : [];
  const contextCodebase = bots.find((bot) => bot.id === codebaseContextMenu?.codebaseId) || null;
  const contextSection = sidebarSections.find((section) => section.id === sectionContextMenu?.sectionId) || null;
  const deleteCandidate = bots.find((bot) => bot.id === deleteCandidateId) || null;
  const sectionDeleteCandidate = sidebarSections.find((section) => section.id === sectionDeleteCandidateId) || null;
  const computerViewAvailable = selected ? hasComputerView(selected) : false;
  const teammateConversations = useMemo(() => bots.filter((bot) => isWorkConversation(bot)), [bots]);
  const listedCodebases = useMemo(() => codebaseList(bots), [bots]);
  const codebases = useMemo(() => orderItemsById(listedCodebases, codebaseOrder), [listedCodebases, codebaseOrder]);
  const currentCodebase = isCodebase(selected) ? selected : codebases[0] || null;
  const primaryAgent = teammateConversations.find(isPrimaryAgent) || teammateConversations[0] || null;
  const teamworkEnabled = false;
  const singleAgentSidebar = true;
  // One sidebar: Agent and every codebase folder are places, and the picker holds one at a time.
  // The others appear only while they have a live thread.
  const sidebarPlaces = useMemo(() => [primaryAgent, ...codebases].filter(Boolean), [primaryAgent, codebases]);
  const currentPlace = sidebarPlaces.find((place) => place.id === selected?.id) || primaryAgent || codebases[0] || null;
  const [snoozeRevision, setSnoozeRevision] = useState(0);
  const refreshSnoozes = useCallback(() => setSnoozeRevision((revision) => revision + 1), []);
  const liveCodebases = useMemo(
    () => liveCodebaseSections(sidebarPlaces, currentPlace?.id || null, readExemptId),
    [sidebarPlaces, currentPlace?.id, readExemptId, snoozeRevision],
  );
  useSnoozeWakeup(liveCodebases.snoozed, refreshSnoozes);
  // Leaving the place whose open thread is held lets that thread sort as read again.
  const previousSelectedIdRef = useRef(selected?.id || null);
  useEffect(() => {
    const previousId = previousSelectedIdRef.current;
    previousSelectedIdRef.current = selected?.id || null;
    if (previousId && previousId !== selected?.id && previousId === heldUnreadPlaceId) setHeldUnreadPlaceId(null);
  }, [selected?.id, heldUnreadPlaceId]);
  const singleAgentSettings = isPrimaryAgent(selected);
  const runSkillAccess = (bot) => (isCodebase(bot) || (!teamworkEnabled && isPrimaryAgent(bot))
    ? { skillsEnabled: true, allowedSkillIds: null }
    : teammateSkillAccess(bot));
  const runMcpAccess = (bot) => (isCodebase(bot) || (!teamworkEnabled && isPrimaryAgent(bot))
    ? { mcpEnabled: true, allowedMcpIds: null }
    : teammateMcpAccess(bot));
  useEffect(() => {
    setWorkSessions((current) => reconcileWorkSessions(current, bots));
  }, [bots]);

  useEffect(() => {
    if (singleAgentSettings && inspectorOpen && inspectorMode === "settings") setInspectorOpen(false);
  }, [singleAgentSettings, inspectorOpen, inspectorMode]);
  const selectedWorkspaceProject = workspaceView.kind === "project"
    ? workspaceProviderState.projects.find((project) => project.providerId === workspaceView.providerId && project.id === workspaceView.projectId) || null
    : null;
  const visibleWorkspaceProjects = useMemo(
    () => orderItemsById(
      workspaceProviderState.projects.filter((project) => !archivedProjectKeys.includes(workspaceProjectOrderKey(project))),
      projectOrder,
      workspaceProjectOrderKey,
    ),
    [workspaceProviderState.projects, archivedProjectKeys, projectOrder],
  );
  const workspaceProjectsRef = useRef([]);
  workspaceProjectsRef.current = workspaceProviderState.projects;
  const projectSingular = workspaceProviderState.workspaces[0]?.projectDatabase?.name || "Project";
  const workspaceDatabases = useMemo(
    () => workspaceProviderState.workspaces.flatMap((workspace) => (
      workspace.databases || []
    ).map((database) => ({ ...database, providerId: workspace.providerId || database.providerId }))),
    [workspaceProviderState.workspaces],
  );
  const sidebarGroups = useMemo(() => groupBotsBySection(teammateConversations, sidebarSections), [teammateConversations, sidebarSections]);
  const workspaceRoutines = useMemo(() => collectWorkspaceRoutines(bots), [bots]);
  const workspaceRoutineGroups = useMemo(
    () => bots.filter((bot) => isWorkConversation(bot) || isCodebase(bot)).map((bot) => ({ bot, routines: routineItemsFor(bot) })),
    [bots],
  );
  const selectedSkillAccess = useMemo(
    () => conversationSkillAccess(selected, bots),
    [bots, selected],
  );
  const selectedMcpAccess = useMemo(
    () => conversationMcpAccess(selected, bots),
    [bots, selected],
  );
  const teammateSkillCatalog = useMemo(() => catalogSkillEntries(agentPluginCatalog), [agentPluginCatalog]);
  const teammateMcpCatalog = useMemo(() => catalogMcpEntries(agentPluginCatalog), [agentPluginCatalog]);
  const visibleTeammateSkills = useMemo(() => {
    const normalized = skillListQuery.trim().toLowerCase();
    if (!normalized) return teammateSkillCatalog;
    return teammateSkillCatalog.filter((skill) => `${skill.name} ${skill.sourceLabel} ${skill.description}`.toLowerCase().includes(normalized));
  }, [skillListQuery, teammateSkillCatalog]);
  const visibleTeammateMcps = useMemo(() => {
    const normalized = mcpListQuery.trim().toLowerCase();
    if (!normalized) return teammateMcpCatalog;
    return teammateMcpCatalog.filter((server) => `${server.name} ${server.sourceLabel} ${server.description}`.toLowerCase().includes(normalized));
  }, [mcpListQuery, teammateMcpCatalog]);
  const allTeammateSkillsAllowed = Boolean(selected)
    && teammateSkillCatalog.length > 0
    && teammateSkillCatalog.every((skill) => teammateAllowsSkill(selected, skill.keys));
  const allTeammateMcpsAllowed = Boolean(selected)
    && teammateMcpCatalog.length > 0
    && teammateMcpCatalog.every((server) => teammateAllowsMcp(selected, server.keys));
  const mentionPlugins = useMemo(() => {
    if (!mentionToken || mentionToken.trigger !== "@") return [];
    const selectedIds = composerEntityIds(composerEntities);
    const normalized = mentionToken.query.trim().toLowerCase();
    const seen = new Set();
    return agentPluginCatalog
      .filter((plugin) => plugin.enabled !== false && plugin.kind !== "skill" && plugin.kind !== "mcp" && plugin.skills?.length && !selectedIds.has(plugin.id))
      .filter((plugin) => (plugin.skills || []).some((skill) => teammateAllowsSkill(selectedSkillAccess, [`${plugin.id}:${skill.id}`, skill.id, skill.name])))
      .filter((plugin) => !normalized || `${plugin.displayName || plugin.name} ${plugin.description || ""}`.toLowerCase().includes(normalized))
      .filter((plugin) => {
        const key = String(plugin.displayName || plugin.name).toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 8)
      .map((plugin) => ({
        kind: "plugin",
        id: plugin.id,
        name: plugin.displayName || plugin.name,
        description: plugin.details?.shortDescription || plugin.description || "",
        typeLabel: "Plugin",
        skillNames: (plugin.skills || []).filter((skill) => teammateAllowsSkill(selectedSkillAccess, [`${plugin.id}:${skill.id}`, skill.id, skill.name])).map((skill) => skill.name),
        connection: plugin.connection || "",
      }));
  }, [agentPluginCatalog, composerEntities, mentionToken, selectedSkillAccess]);
  const mentionMcps = useMemo(() => {
    if (!mentionToken || mentionToken.trigger !== "@") return [];
    const selectedIds = composerEntityIds(composerEntities);
    const normalized = mentionToken.query.trim().toLowerCase();
    const seen = new Set();
    return agentPluginCatalog
      .filter((plugin) => plugin.enabled !== false && plugin.kind === "mcp" && plugin.mcp?.supported && !selectedIds.has(plugin.id))
      .filter((plugin) => teammateAllowsMcp(selectedMcpAccess, [plugin.id, plugin.name, plugin.displayName]))
      .filter((plugin) => !normalized || `${plugin.displayName || plugin.name} ${plugin.description || ""} ${plugin.source?.label || ""}`.toLowerCase().includes(normalized))
      .filter((plugin) => {
        const key = String(plugin.id || `${plugin.source?.id}:${plugin.displayName || plugin.name}`).toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 12)
      .map((plugin) => ({
        kind: "mcp",
        id: plugin.id,
        name: plugin.displayName || plugin.name,
        description: plugin.runtimeStatus === "unavailable" ? "Unavailable" : "",
        typeLabel: "MCP",
      }));
  }, [agentPluginCatalog, composerEntities, mentionToken, selectedMcpAccess]);
  const skillSuggestions = useMemo(() => {
    if (!mentionToken || mentionToken.trigger !== "/") return [];
    const selectedIds = composerEntityIds(composerEntities);
    const normalized = mentionToken.query.trim().toLowerCase();
    const seen = new Set();
    return agentPluginCatalog
      .filter((plugin) => plugin.enabled !== false)
      .flatMap((plugin) => (plugin.skills || []).map((skill) => ({ plugin, skill })))
      .filter(({ plugin, skill }) => !selectedIds.has(`${plugin.id}:${skill.id}`) && teammateAllowsSkill(selectedSkillAccess, [`${plugin.id}:${skill.id}`, skill.id, skill.name]))
      .filter(({ skill }) => !normalized || `${skill.name} ${skill.description || ""}`.toLowerCase().includes(normalized))
      .filter(({ skill }) => {
        const key = String(skill.name).toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 12)
      .map(({ plugin, skill }) => ({
        kind: "skill",
        id: `${plugin.id}:${skill.id}`,
        skillId: skill.id,
        name: skill.name,
        description: skill.description || plugin.description || plugin.source?.label || "Reusable skill",
        typeLabel: "Skill",
        pluginName: plugin.displayName || plugin.name,
      }));
  }, [agentPluginCatalog, composerEntities, mentionToken, selectedSkillAccess]);
  const composerHasEntities = composerEntities.length > 0;
  const composerModelGroups = useMemo(() => {
    if (Array.isArray(aiConnection.providerGroups)) {
      return aiConnection.providerGroups
        .map((group) => ({
          ...group,
          models: (group.models || []).map((model) => withModelSpeedOption(model, group.id)),
        }))
        .filter((group) => group.models.length > 0);
    }
    const availableProviderIds = new Set([aiConnection.providerId, ...(aiConnection.savedProviderIds || [])]);
    return AI_PROVIDERS
      .filter((provider) => availableProviderIds.has(provider.value))
      .map((provider) => ({
        id: provider.value,
        label: provider.label,
        models: (provider.value === aiConnection.providerId ? aiConnection.models : defaultModels(provider.value)).map((model) => withModelSpeedOption(model, provider.value)),
      }))
      .filter((group) => group.models.length > 0);
  }, [aiConnection]);
  const workDefaultModel = useMemo(
    () => resolveWorkDefaultModel(aiConnection),
    [aiConnection.model, aiConnection.providerId],
  );
  const codeDefaultModel = useMemo(
    () => resolveCodeDefaultModel(preferences, workDefaultModel, composerModelGroups),
    [composerModelGroups, preferences.codeModel, preferences.codeProviderId, workDefaultModel],
  );
  const modeDefaultModel = codeMode ? codeDefaultModel : workDefaultModel;
  const selectedPreferredModel = useMemo(() => {
    if (selected && !isGroupConversation(selected) && selected.model) {
      try {
        return resolveTeammateModel({ model: selected.model, providerId: selected.providerId }, composerModelGroups);
      } catch {
        return resolveConversationRunModel(selected, modeDefaultModel);
      }
    }
    return modeDefaultModel;
  }, [composerModelGroups, modeDefaultModel, selected]);
  const selectedRunModel = useDisplayedRunModel(selected, selectedPreferredModel);
  const teammateModelOptions = useMemo(() => [
    { value: "", label: "Use app default", description: aiConnection.modelLabel || aiConnection.model || "Application model" },
    ...composerModelGroups.flatMap((group) => (group.models || []).map((model) => ({
      value: `${group.id}:${model.value}`,
      label: model.label,
      description: group.label.replace(/ account$/i, "").replace(/ AI$/i, ""),
    }))),
  ], [aiConnection.model, aiConnection.modelLabel, composerModelGroups]);
  const selectedCatalogModel = useMemo(() => (
    composerModelGroups
      .flatMap((group) => (group.models || []).map((model) => ({ ...model, providerId: group.id })))
      .find((model) => model.providerId === selectedRunModel.providerId && model.value === selectedRunModel.model)
    || null
  ), [composerModelGroups, selectedRunModel.model, selectedRunModel.providerId]);
  const composerSuggestionSections = useMemo(() => mentionToken?.trigger === "/"
    ? [
        { id: "commands", label: "Commands", items: goalSuggestions(mentionToken, selectedRunModel.providerId, selectedCatalogModel) },
        { id: "skills", label: "Skills", items: skillSuggestions },
      ]
    : [
        { id: "plugins", label: "Plugins", items: mentionPlugins },
        { id: "mcps", label: "MCPs", items: mentionMcps },
      ], [mentionMcps, mentionPlugins, mentionToken, skillSuggestions, selectedRunModel.providerId, selectedCatalogModel]);
  const composerSuggestions = useMemo(() => composerSuggestionSections.flatMap((section) => section.items), [composerSuggestionSections]);
  const selectedSupportsFast = Boolean(selectedCatalogModel?.supportsFast);
  const selectedEffort = selected && !isGroupConversation(selected) && selected.reasoningEffort
    ? selected.reasoningEffort
    : preferences.reasoningEffort;
  const selectedSpeed = selected && !isGroupConversation(selected) && selected.speedMode
    ? selected.speedMode
    : preferences.speedMode;
  const teammateEffortOptions = useMemo(() => [
    { value: "", label: "Use app default", description: MODEL_EFFORTS.find((item) => item.value === preferences.reasoningEffort)?.label || "Medium" },
    ...MODEL_EFFORTS.map((item) => ({ value: item.value, label: item.label, description: item.detail })),
  ], [preferences.reasoningEffort]);
  const teammateSpeedOptions = useMemo(() => [
    { value: "", label: "Use app default", description: MODEL_SPEEDS.find((item) => item.value === preferences.speedMode)?.label || "Standard" },
    ...MODEL_SPEEDS.map((item) => ({ value: item.value, label: item.label, description: item.detail })),
  ], [preferences.speedMode]);
  const pendingForSelected = selected ? approvals.filter((item) => item.botId === selected.id && item.status === "pending") : [];
  const editingSchedule = editingRoutineId
    ? workspaceRoutineGroups.flatMap(({ bot, routines }) => routines.map((routine) => ({ bot, routine }))).find((entry) => entry.routine.id === editingRoutineId) || null
    : null;
  const computerCaption = selected
    ? computerViewAvailable
      ? (browserUseConnected(computerConnection) || selected.computer?.provider === "browser" ? "Browser Use" : "Shared computer")
      : computerEmptyState(selected, computerConnection.configured).detail
    : "";
  const visibleSelectedQueue = visibleQueue(selected);
  const pendingChoice = findPendingChoice(selected?.messages);
  const pendingMcpInstall = findPendingMcpInstall(selected?.messages);
  const pendingSecretRequest = findPendingSecretRequest(selected?.messages);
  const pendingLearningProposal = findPendingLearningProposal(selected?.messages);
  const pendingDecision = pendingChoice || pendingMcpInstall || pendingSecretRequest || pendingLearningProposal;
  const suggestionBlocked = Boolean(pendingDecision || attachments.length || composerQuotes.length || composerHasEntities);
  const currentComposerSuggestion = (value) => visiblePromptSuggestion({
    suggestion: promptSuggestion,
    conversation: selected,
    draft: value,
    mode: preferences.promptSuggestions,
    blocked: suggestionBlocked,
  });
  const delegatedNotices = useMemo(() => delegatedInputItems(selected), [selected]);
  const pendingDecisionFields = pendingMcpInstall ? mcpInstallFields(pendingMcpInstall) : [];

  const prevComposerStatusRef = useRef(null);
  useEffect(() => {
    const status = selected?.status;
    const prev = prevComposerStatusRef.current;
    prevComposerStatusRef.current = selected ? `${selected.id}:${status}` : null;
    if (!selected || !viewingAgentWorkspace || !hydrated) return;
    if (appSettingsOpen || commandPaletteOpen || routinesOpen || handoffPeek || pendingDecision || needsSetup || needsTerms) return;
    const finished = prev && prev.startsWith(`${selected.id}:working`) && status !== "working";
    if (!finished) return;
    if (!composerMayTakeFocus()) return;
    focusComposer({ caretToEnd: true });
  }, [selected?.id, selected?.status, viewingAgentWorkspace, hydrated, appSettingsOpen, commandPaletteOpen, routinesOpen, handoffPeek, pendingDecision, needsSetup, needsTerms]);

  const prevComposerThreadRef = useRef(null);
  useEffect(() => {
    const key = selected ? selected.id : null;
    const prev = prevComposerThreadRef.current;
    prevComposerThreadRef.current = key;
    if (!selected || !viewingAgentWorkspace || !hydrated) return;
    if (prev === key) return;
    if (appSettingsOpen || commandPaletteOpen || routinesOpen || handoffPeek || pendingDecision || needsSetup || needsTerms) return;
    if (!composerMayTakeFocus()) return;
    focusComposer();
  }, [selected?.id, viewingAgentWorkspace, hydrated, appSettingsOpen, commandPaletteOpen, routinesOpen, handoffPeek, pendingDecision, needsSetup, needsTerms]);

  useEffect(() => {
    if (ISOLATED_PREVIEW_FIXTURE) return undefined;
    let cancelled = false;
    agentPlugins.listAgentPlugins()
      .then((status) => {
        // Opening or closing a panel refreshes the catalog mid-animation; an unchanged one must not re-render the app.
        if (!cancelled) setAgentPluginCatalog((current) => agentPlugins.keepUnchangedPluginCatalog(current, status?.plugins));
      })
      .catch(() => {
        if (!cancelled) setAgentPluginCatalog((current) => agentPlugins.keepUnchangedPluginCatalog(current, []));
      });
    return () => { cancelled = true; };
  }, [inspectorOpen, pluginsOpen]);

  useEffect(() => {
    function handleKeyDown(event) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      setCommandPaletteOpen((current) => !current);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    if (!canvasFocus) return undefined;
    function handleEscape(event) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setCanvasFocus(false);
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [canvasFocus]);

  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      if (ISOLATED_PREVIEW_FIXTURE) return;
      if (CODE_BROWSER_FIXTURE) {
        const now = Date.parse("2026-09-15T12:00:00.000Z");
        // `?codebase=/abs/path` points the fixture at a real folder so the Changes panel has something to show.
        const codebase = createCodebaseRecord(new URLSearchParams(window.location.search).get("codebase") || "/Users/qa/outpost", {
          createTeammateRecord,
          id: "qa-codebase",
          notifications: false,
          now,
        });
        // `?demo` fills the page with several folders and threads in every state.
        const demoFolders = new URLSearchParams(window.location.search).has("demo") ? qaDemoFolders(now) : null;
        const demoBots = (demoFolders || []).slice(1).map((folder, index) => ({
          ...createCodebaseRecord(folder.path, { createTeammateRecord, id: `qa-demo-${index}`, notifications: false, now: now + index + 1 }),
          messages: [],
          previousChats: folder.threads,
        }));
        setBots([{
          ...codebase,
          chatTitle: "Live thread",
          messages: [{ id: "qa-live-msg", author: "user", text: "Live thread", createdAt: "2026-09-15T12:00:00.000Z" }],
          previousChats: [{
            id: "qa-parked-thread",
            archivedAt: "2026-09-15T11:00:00.000Z",
            chatTitle: "Parked thread",
            preview: "Parked thread",
            // `?unread` leaves the parked thread unread, to preview unread marks.
            holdUnread: new URLSearchParams(window.location.search).has("unread"),
            messages: [{ id: "qa-parked-msg", author: "user", text: "Parked thread", createdAt: "2026-09-15T11:00:00.000Z" }],
          }, ...(demoFolders ? demoFolders[0].threads : [])],
        }, ...demoBots]);
        setSelectedId(codebase.id);
        setPreferences((current) => ({
          ...current,
          appMode: "code",
          codeSessionScope: "thread",
          browserRecentUrls: [
            "https://example.com/app",
            "http://localhost:5174",
            "https://github.com/example/outpost",
          ],
        }));
        setCodePanes({
          [codePaneThreadKey("qa-codebase", LIVE_THREAD_ID, "thread")]: {
            tabs: ["browser"],
            inspectorOpen: true,
            activeTab: "browser",
            browserUrl: "",
            sessionId: "qa-live-session",
          },
          [codePaneThreadKey("qa-codebase", "qa-parked-thread", "thread")]: {
            tabs: ["terminal"],
            inspectorOpen: true,
            activeTab: "terminal",
            browserUrl: "",
            sessionId: "qa-parked-session",
          },
        });
        setInspectorMode("browser");
        setInspectorOpen(true);
        setHydrated(true);
        return;
      }
      if (CANVAS_FIXTURE) {
        setBots([qaCanvasBot]);
        setSelectedId(qaCanvasBot.id);
        setOpenCanvasId("qa-canvas-message");
        setInspectorMode("canvas");
        setInspectorOpen(true);
        setHydrated(true);
        return;
      }
      if (MENTION_FIXTURE || BOT_CONTEXT_MENU_FIXTURE) {
        const fixtureBots = BOT_CONTEXT_MENU_FIXTURE
          ? qaMentionBots.map((bot, index) => ({ ...bot, threadId: `qa-thread-${index + 1}` }))
          : qaMentionBots;
        setBots(fixtureBots);
        setSelectedId(qaMentionBots[0].id);
        setHydrated(true);
        requestAnimationFrame(() => composerInputRef.current?.focus());
        return;
      }
      if (MESSAGE_QUEUE_FIXTURE) {
        setBots([qaQueuedBot]);
        setSelectedId(qaQueuedBot.id);
        setHydrated(true);
        return;
      }
      if (LEARNING_REVIEW_FIXTURE) {
        const fixture = new URLSearchParams(window.location.search).has("saved")
          ? appendSkillSaveMessage({ ...qaLearningReviewBot, messages: [
            { id: "qa-update-user", author: "user", text: "Update the ads-reporting skill with that formatting rule." },
            { id: "qa-update-reply", author: "bot", text: "Updated ads-reporting. Dates appear once at the top, followed by the data." },
          ] }, { type: "workspace.skill.updated", name: "ads-reporting", runId: "qa-update", skills: [{ id: "qa-skill", file: { revision: 2 } }], changes: {
            original_content: "# Ads reporting\n\nShow campaign names, dates, status, and commentary in each section.\nKeep necessary qualifications in table cells.",
            proposed_content: "# Ads reporting\n\nShow a short heading followed directly by data. Dates appear once at the top.\nKeep necessary qualifications in table cells.",
          } })
          : qaLearningReviewBot;
        setBots([fixture]);
        setSelectedId(qaLearningReviewBot.id);
        setHydrated(true);
        return;
      }
      if (CODE_SIDEBAR_FIXTURE) {
        // The open folder's threads sort pinned, then unread, then by last activity: an older
        // unread result and a thread marked unread rise above newer read ones. Below them,
        // Needs you lists every other place with an open thread that is not working (waiting
        // ones first, then read open threads such as Agent and dotfiles), Running lists docs,
        // and archived-site has no open threads, so it is only in the picker.
        const at = (time) => `2026-09-15T${time}:00.000Z`;
        const said = (id, author, text, time) => ({ id, author, text, createdAt: at(time) });
        const make = (name, fields) => ({
          ...createCodebaseRecord(`/Users/qa/${name}`, { createTeammateRecord, id: `qa-${name}`, notifications: false, now: Date.parse(at("09:00")) }),
          ...fields,
        });
        const parked = (id, title, time, reply, fields = {}) => ({
          id: `qa-outpost-${id}`,
          archivedAt: at(time),
          chatTitle: title,
          messages: [said(`qa-outpost-${id}-1`, "user", title, time), said(`qa-outpost-${id}-2`, "bot", reply, time)],
          lastReadMessageId: `qa-outpost-${id}-2`,
          ...fields,
        });
        const agent = {
          ...ensurePrimaryAgent([], () => createTeammateRecord({ ...PRIMARY_AGENT_DEFAULTS, notifications: false }))[0],
          chatTitle: "Weekly client update",
          messages: [said("qa-agent-1", "user", "Draft the weekly client update", "07:30"), said("qa-agent-2", "bot", "The draft is ready.", "07:35")],
          lastReadMessageId: "qa-agent-2",
        };
        const outpost = make("outpost", {
          lastOpenedAt: Date.parse(at("12:00")),
          chatTitle: "Sidebar picker",
          messages: [said("qa-outpost-1", "user", "Build the sidebar picker", "11:58"), said("qa-outpost-2", "bot", "The picker is in place.", "11:58")],
          lastReadMessageId: "qa-outpost-2",
          previousChats: [
            parked("release", "Release checklist", "08:10", "The checklist is up to date.", { pinned: true, pinnedAt: at("08:15") }),
            parked("deps", "Update dependencies", "11:45", "Dependencies are current."),
            parked("build", "Fix the failing build", "10:30", "The build passes again.", { lastReadMessageId: "qa-outpost-build-1" }),
            parked("copy", "Pricing copy review", "09:00", "Two edits suggested.", { holdUnread: true }),
            parked("refactor", "Split the settings modal", "08:00", "The modal is split."),
          ],
          // Done threads, so the Done section shows at the foot of the sidebar.
          chatArchives: [
            parked("done-mobile", "Mobile composer layout", "07:40", "The composer fits on mobile."),
            parked("done-notes", "Release notes for 0.7.3", "07:20", "The notes are written."),
            parked("done-ghost", "Fix sidebar drag ghost", "07:00", "The ghost follows the pointer."),
            parked("done-usage", "Codex usage ring", "06:40", "The ring hides on setup errors."),
            parked("done-fallback", "Model fallback notice", "06:20", "The notice names both models."),
          ],
        });
        setBots([
          agent,
          outpost,
          make("client-site", {
            chatTitle: "Pricing table",
            messages: [said("qa-site-1", "user", "Rebuild the pricing table", "11:40"), said("qa-site-2", "bot", "The pricing table is rebuilt.", "11:50")],
            lastReadMessageId: "qa-site-1",
          }),
          make("ads-mcp", { chatTitle: "Negative keywords", status: "needs-input", messages: [said("qa-ads-1", "user", "Add the negative keyword tool", "11:00")] }),
          make("docs", { chatTitle: "Rewrite the quickstart", status: "working", messages: [{ ...said("qa-docs-1", "user", "Rewrite the quickstart", "11:55"), createdAt: new Date(Date.now() - 48000).toISOString() }] }),
          make("dotfiles", {
            chatTitle: "zsh startup time",
            messages: [said("qa-dot-1", "user", "Why is zsh slow to start?", "08:00"), said("qa-dot-2", "bot", "nvm loads eagerly.", "08:05")],
            lastReadMessageId: "qa-dot-2",
          }),
          make("archived-site", {}),
          // ?folders=20 adds that many quiet folders, enough for the picker to fold and group.
          ...Array.from({ length: Number(new URLSearchParams(window.location.search).get("folders")) || 0 }, (_, index) => {
            const opened = Date.parse(at("08:00")) - (index + 1) * 86400000;
            return make(`folder-${String(index + 1).padStart(2, "0")}`, { openedAt: opened, lastOpenedAt: opened });
          }),
        ]);
        setSelectedId(outpost.id);
        setPreferences((current) => ({ ...current, appMode: "code" }));
        setHydrated(true);
        return;
      }
      if (MODE_UNREAD_FIXTURE) {
        // Opens in Code with an unread Work reply; switching to Work reveals an unread Code thread.
        const agent = {
          ...ensurePrimaryAgent([], () => createTeammateRecord({ ...PRIMARY_AGENT_DEFAULTS, notifications: false }))[0],
          messages: [
            { id: "qa-work-user", author: "user", text: "Draft the weekly client update.", createdAt: "2026-09-15T11:00:00.000Z" },
            { id: "qa-work-reply", author: "bot", text: "The weekly update draft is ready for review.", createdAt: "2026-09-15T11:05:00.000Z" },
          ],
          lastReadMessageId: "qa-work-user",
        };
        const codebase = createCodebaseRecord("/Users/qa/outpost", { createTeammateRecord, id: "qa-codebase", notifications: false, now: Date.parse("2026-09-15T12:00:00.000Z") });
        setBots([agent, {
          ...codebase,
          chatTitle: "Live thread",
          messages: [{ id: "qa-live-msg", author: "user", text: "Live thread", createdAt: "2026-09-15T12:00:00.000Z" }],
          previousChats: [{
            id: "qa-parked-thread",
            archivedAt: "2026-09-15T11:30:00.000Z",
            chatTitle: "Fix the failing build",
            messages: [
              { id: "qa-parked-user", author: "user", text: "Fix the failing build", createdAt: "2026-09-15T11:20:00.000Z" },
              { id: "qa-parked-reply", author: "bot", text: "The build passes again.", createdAt: "2026-09-15T11:30:00.000Z" },
            ],
            lastReadMessageId: "qa-parked-user",
          }],
        }]);
        setSelectedId(codebase.id);
        setPreferences((current) => ({ ...current, appMode: "code" }));
        setHydrated(true);
        return;
      }
      if (THREAD_RAIL_FIXTURE) {
        setBots([qaThreadRailBot]);
        setSelectedId(qaThreadRailBot.id);
        setHydrated(true);
        return;
      }
      function applyWorkspace(saved, liveRunIds = new Set(), complete = true) {
        const snapshot = workspaceSnapshot(saved, { liveRunIds });
        if (DEVELOPMENT_BUILD) snapshot.bots = holdSavedQueues(snapshot.bots, liveRunIds);
        liveRunIdsRef.current = liveRunIds;
        runEventGateRef.current.hold(reattachableRuns(snapshot.bots, liveRunIds).map((run) => run.runId));
        if (complete) seedWorkspaceState({ bots: snapshot.bots });
        setPreferences(snapshot.preferences);
        setBots(snapshot.bots);
        setSidebarSections(snapshot.sidebarSections);
        setCollapsedSectionIds(snapshot.collapsedSectionIds);
        setExpandedProjectKeys(snapshot.expandedProjectKeys);
        setCodebaseOrder(snapshot.codebaseOrder);
        setCodebaseGroups(snapshot.codebaseGroups);
        setCodebaseGroupAssignments(snapshot.codebaseGroupAssignments);
        setProjectOrder(snapshot.projectOrder);
        setPinnedProjectSpaces(snapshot.pinnedProjectSpaces);
        setArchivedProjectKeys(snapshot.archivedProjectKeys);
        setSelectedId(snapshot.selectedId);
        setApprovals(snapshot.approvals);
        setHydrated(complete);
      }

      if (window.outpost) {
        const connectionPromise = window.outpost.computerStatus().then((connection) => {
          if (cancelled) return;
          setComputerConnection(connection);
          setSharedComputer((current) => sharedComputerFromConnection(connection, current));
        }).catch(() => {});
        const workspacePromise = !cancelled && !startup.ready
          ? hydrateDesktopWorkspace({
            api: window.outpost,
            apply: applyWorkspace,
            holdRuns: (runIds) => runEventGateRef.current.hold(runIds),
            isCancelled: () => cancelled,
          })
          : Promise.resolve();
        // Checking providers loads the Pi engine, which holds up the main process, so the saved chats go first.
        const aiStatusPromise = workspacePromise.catch(() => {})
          .then(() => new Promise((resolve) => requestIdleCallback(resolve, { timeout: 1000 })))
          .then(() => window.outpost.aiProviderStatus())
          .then((aiStatus) => {
            if (cancelled) return;
            setAiConnection(aiStatus);
            setAiProviderDraft(aiStatus.providerId);
          }).catch(() => {});
        await Promise.all([workspacePromise, connectionPromise, aiStatusPromise]);
      } else {
        try {
          if (!cancelled && !startup.ready) applyWorkspace(readBrowserWorkspace(window.localStorage));
        } catch {
          if (!cancelled) setHydrated(true);
        }
        try {
          const computerStatus = await browserComputer.status();
          if (!cancelled) {
            setComputerConnection(computerStatus);
            setSharedComputer((current) => sharedComputerFromConnection(computerStatus, current));
          }
        } catch {
          // The static production build has no localhost computer companion.
        }
        try {
          const aiStatus = await browserAiProvider.status();
          if (!cancelled) {
            setAiConnection(aiStatus);
            setAiProviderDraft(aiStatus.providerId);
          }
        } catch {
          // The static production build has no localhost AI provider companion.
        }
        if (!cancelled) setHydrated(true);
      }
    }
    hydrate();
    return () => { cancelled = true; };
  }, []);

  const workspacePersisterRef = useRef(null);
  if (!workspacePersisterRef.current) workspacePersisterRef.current = createWorkspacePersister({ write: writeWorkspaceState });

  useEffect(() => {
    if (!hydrated || isQaFixtureRoute()) return;
    workspacePersisterRef.current.schedule({ bots, selectedId, approvals, preferences, sidebarSections, collapsedSectionIds, expandedProjectKeys, pinnedProjectSpaces, archivedProjectKeys, codebaseOrder, codebaseGroups, codebaseGroupAssignments, projectOrder });
  }, [bots, selectedId, approvals, preferences, sidebarSections, collapsedSectionIds, expandedProjectKeys, codebaseOrder, codebaseGroups, codebaseGroupAssignments, projectOrder, pinnedProjectSpaces, archivedProjectKeys, hydrated]);

  useEffect(() => {
    if (ISOLATED_PREVIEW_FIXTURE) return undefined;
    const persister = workspacePersisterRef.current;
    const flush = (event) => {
      persister.flush();
      if (!flushWorkspaceState() && event?.type === "beforeunload") {
        event.preventDefault();
        event.returnValue = false;
      }
    };
    const flushWhenHidden = () => { if (document.visibilityState === "hidden") persister.flush(); };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      document.removeEventListener("visibilitychange", flushWhenHidden);
      persister.flush();
    };
  }, []);

  useEffect(() => {
    let settleTimer = null;
    function onResize() {
      setViewportWidth(window.innerWidth - SHELL_FRAME_INSET);
      // Columns follow the window directly while it resizes, so crossing the compact width never animates mid-drag.
      setWindowResizing(true);
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => setWindowResizing(false), WINDOW_RESIZE_SETTLE_MS);
    }
    window.addEventListener("resize", onResize);
    return () => {
      clearTimeout(settleTimer);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  useEffect(() => () => closingCodePaneTimerRef.current?.(), []);

  useEffect(() => {
    if (ISOLATED_PREVIEW_FIXTURE || !window.outpost) return undefined;
    // A frame of streamed text is committed in one go, in the same frame that moves the status animations.
    const queue = createStreamEventQueue({
      applySnapshots: (events) => flushSync(() => events.forEach(handleBotEvent)),
      apply: handleBotEvent,
      nextFrame: ambientClock.next,
    });
    const unsubscribe = window.outpost.onBotEvent(queue.push);
    return () => {
      unsubscribe();
      queue.flush();
    };
  }, []);

  // Outpost Remote: the iPhone app reads these chats and sends through the same run paths.
  const remoteCommitWaitersRef = useRef([]);
  const remoteMessageKeysRef = useRef(new Map());
  useEffect(() => {
    const waiters = remoteCommitWaitersRef.current.splice(0);
    waiters.forEach((resolve) => resolve());
  }, [bots]);
  // What the phone's model picker offers, and which model each thread runs on.
  const remoteCatalog = useMemo(() => ({
    groups: composerModelGroups.map((group) => ({
      id: group.id,
      label: group.label,
      models: group.models.map((model) => ({ value: model.value, label: model.label, detail: model.detail || model.description || "", supportsFast: Boolean(model.supportsFast) })),
    })),
    efforts: MODEL_EFFORTS.map(({ value, label, detail }) => ({ value, label, detail })),
    speeds: MODEL_SPEEDS.map(({ value, label, detail }) => ({ value, label, detail })),
    defaults: { agent: workDefaultModel, folder: codeDefaultModel, effort: preferences.reasoningEffort || "medium", speed: preferences.speedMode || "standard" },
    userName: String(outpostAccount.account?.name || "").trim().split(/\s+/)[0] || "",
    // Working marks on the phone wear the Mac's accent.
    accent: accentColor(preferences.accentColor).accent,
    toolMode: normalizeToolMode(preferences.toolMode),
    workingSend: normalizeWorkingSendMode(preferences.workingSend),
    // Tells the phone this Mac takes the sidebar thread menu's commands.
    threadActions: true,
    mobileTools: true,
    // Whether new chats can start in the cloud, for the phone's Local and Cloud picker.
    cloudThreads: cloudAvailable,
  }), [cloudAvailable, codeDefaultModel, composerModelGroups, outpostAccount.account?.name, preferences.accentColor, preferences.reasoningEffort, preferences.speedMode, preferences.toolMode, preferences.workingSend, workDefaultModel]);
  const describeRemoteModel = useCallback((conversation) => {
    const { providerId, model } = resolveConversationRunModel(conversation, isCodebase(conversation) ? codeDefaultModel : workDefaultModel);
    const label = composerModelGroups.find((group) => group.id === providerId)?.models.find((option) => option.value === model)?.label || model || "";
    return { providerId, model, label, effort: conversation.reasoningEffort || preferences.reasoningEffort || "medium", speed: conversation.speedMode || preferences.speedMode || "standard" };
  }, [codeDefaultModel, composerModelGroups, preferences.reasoningEffort, preferences.speedMode, workDefaultModel]);
  useRemoteBridge({ bots, selectedId, hydrated: hydrated && !ISOLATED_PREVIEW_FIXTURE, onCommand: handleRemoteCommand, catalog: remoteCatalog, describeModel: describeRemoteModel, cloudStarts });
  // The Chrome extension's badge, tab group and page overlay follow these counts.
  const chromeStatusJson = useMemo(() => JSON.stringify(chromeChatStatus(hydrated ? bots : [])), [bots, hydrated]);
  useEffect(() => {
    window.outpost?.setChromeStatus?.(JSON.parse(chromeStatusJson));
  }, [chromeStatusJson]);

  // Runs outlive a renderer reload in the main process. Reattach to each one a
  // restored thread still owns, replay the events the saved state missed, then
  // let the events that arrived meanwhile through.
  useEffect(() => {
    if (!hydrated || !window.outpost?.runJournals) return;
    const runs = reattachableRuns(botsRef.current, liveRunIdsRef.current);
    liveRunIdsRef.current = new Set();
    if (!runs.length) return;
    const gate = runEventGateRef.current;
    window.outpost.runJournals(runs.map((run) => run.runId)).catch(() => []).then((journals) => {
      for (const run of runs) {
        const journal = (journals || []).find((item) => item.runId === run.runId);
        runMap.current.set(run.runId, run.botId);
        const missed = journalEventsToReplay(journal, run.runEventSeq);
        replayRunEvents(missed);
        replayRunEvents(gate.release(run.runId, journalLastSeq(journal)));
        const settled = missed.some(isTerminalRunEvent);
        if (!journal || (journal.done && !settled)) {
          updateBotForRun(run.botId, run.runId, (bot) => bot.runId === run.runId ? settleRunState(bot, { reason: "restart" }) : bot);
          runMap.current.delete(run.runId);
        }
      }
    });
  }, [hydrated]);

  useLayoutEffect(() => {
    const node = conversationRef.current;
    const spacer = replySpaceRef.current;
    const threadId = conversationScrollKey(selected);
    if (!node || !threadId) {
      pinnedThreadRef.current = null;
      return undefined;
    }
    const working = selected.status === "working";
    const startingEmptyChat = working && pinnedThreadRef.current === conversationScrollKey({ id: selected.id, messages: [] });
    const switchedThread = pinnedThreadRef.current !== threadId && !startingEmptyChat;
    if (switchedThread) {
      liftedTurnRef.current = null;
    }
    pinnedThreadRef.current = threadId;

    function syncReplySpace(turnNode) {
      applyConversationReplySpace(node, turnNode, spacer);
    }

    if (switchedThread) {
      liftedTurnRef.current = working && lastUserMessageId ? `${threadId}:${lastUserMessageId}` : null;
      syncReplySpace(null);
      return undefined;
    }

    const turn = node.querySelector("[data-turn-start]");
    const lastIsUser = conversationMessages.at(-1)?.author === "user";
    const liftKey = lastUserMessageId ? `${threadId}:${lastUserMessageId}` : null;
    const keepTurnSpace = Boolean(turn && (working || lastIsUser || liftedTurnRef.current));
    if (keepTurnSpace) {
      const shouldLift = Boolean(liftKey && liftedTurnRef.current !== liftKey && (working || lastIsUser));
      if (shouldLift) liftedTurnRef.current = liftKey;
      syncReplySpace(turn);
      if (shouldLift) conversationViewport.liftTurn(turn);
      const turns = conversationTurnsRef.current;
      if (typeof ResizeObserver !== "function") return undefined;
      const observer = new ResizeObserver(() => {
        syncReplySpace(node.querySelector("[data-turn-start]"));
      });
      if (turns) observer.observe(turns);
      observer.observe(node);
      return () => observer.disconnect();
    }

    syncReplySpace(null);
    if (shouldPinConversationOnUpdate({ switchedThread: false, node })) pinConversationToBottom(node);
    return undefined;
  }, [selected?.id, selected?.messages, selected?.messageQueue?.length, selected?.status, pendingDecision, lastUserMessageId, conversationMessages, viewingAgentWorkspace, outpostAccount.loading, outpostAccount.signedIn, needsSetup, setupDeparting, appSettingsOpen]);


  useEffect(() => {
    if (!handoffPeek) return undefined;
    function onKeyDown(event) {
      if (event.key === "Escape") setHandoffPeek(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handoffPeek]);

  useEffect(() => {
    if (!hydrated || MESSAGE_QUEUE_FIXTURE) return;
    const starter = runStarterRef.current;
    if (!starter) return;
    const bot = bots.find((candidate) => (
      !isGroupConversation(candidate)
      && candidate.status === "idle"
      && !candidate.queuePaused
      && candidate.messageQueue?.length
      && !queueDispatchingRef.current.has(candidate.id)
      && candidate.messageQueue[0].id !== editingQueuedMessageId
      && !remoteQueueHoldsRef.current.has(candidate.messageQueue[0].id)
      && canDispatchQueuedRun({
        message: candidate.messageQueue[0],
        conversations: bots,
        computerConfigured: computerConnection.configured,
        capabilities: resolveRunMcpCapabilities(
          filterCapabilitiesForMcpAccess(
            filterCapabilitiesForSkillAccess(candidate.messageQueue[0].capabilities || [], agentPluginCatalog, runSkillAccess(candidate)),
            agentPluginCatalog,
            runMcpAccess(candidate),
          ),
          agentPluginCatalog,
          { ...runMcpAccess(candidate), skippedMcpIds: skippedMcpIdsForRun(candidate.messages, candidate.messageQueue[0]) },
        ),
      })
    ));
    if (!bot) return;
    const [nextMessage] = bot.messageQueue;
    queueDispatchingRef.current.add(bot.id);
    const started = starter(bot, nextMessage, { appendUserMessage: !nextMessage.internalRelay && !nextMessage.groupChatId });
    setBots((current) => current.map((candidate) => candidate.id === bot.id ? { ...candidate, messageQueue: candidate.messageQueue.slice(1) } : candidate));
    Promise.resolve(started).finally(() => queueDispatchingRef.current.delete(bot.id));
  }, [agentPluginCatalog, bots, computerConnection.configured, editingQueuedMessageId, hydrated, preferences.toolMode, remoteQueueHoldVersion]);

  useEffect(() => {
    // The installed app runs these same schedules. Test run still works here.
    if (!hydrated || DEVELOPMENT_BUILD) return undefined;
    function tick(now = new Date()) {
      for (const item of collectDueRoutines(botsRef.current, now)) {
        const key = `${item.botId}:${item.routine.id}:${item.tick.toISOString()}`;
        if (routineTickRef.current.has(key)) continue;
        routineTickRef.current.add(key);
        routineDispatcherRef.current?.(item.botId, item.routine, item.tick);
      }
    }
    tick();
    const timer = setInterval(() => tick(), 15000);
    return () => clearInterval(timer);
  }, [hydrated]);

  useEffect(() => {
    if (!hydrated || MESSAGE_QUEUE_FIXTURE) return;
    const group = bots.find((candidate) => isGroupConversation(candidate)
      && candidate.status === "idle"
      && !candidate.groupTurn
      && candidate.messageQueue?.length
      && !groupQueueDispatchingRef.current.has(candidate.id));
    if (!group) return;
    groupQueueDispatchingRef.current.add(group.id);
    startGroupTurn(group, group.messageQueue[0], { consumeQueued: true });
    setTimeout(() => groupQueueDispatchingRef.current.delete(group.id), 0);
  }, [bots, hydrated]);

  async function updateClaudeCode() {
    try {
      const status = window.outpost?.updateClaudeCode ? await window.outpost.updateClaudeCode() : await browserAiProvider.updateClaudeCode();
      setAiConnection(status);
    } catch {
      // The card keeps the last known status; the next automatic check retries.
    }
  }

  async function refreshAiProviders() {
    try {
      const status = window.outpost ? await window.outpost.refreshAiCatalogs() : await browserAiProvider.refreshCatalogs();
      setAiConnection(status);
    } catch {
      // Keep the last status; the card shows what Outpost already knows.
    }
  }

  useEffect(() => {
    if (ISOLATED_PREVIEW_FIXTURE || ((!appSettingsOpen || (appSettingsSection !== "models" && appSettingsSection !== "providers")) && !needsSetup)) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const status = window.outpost
          ? await window.outpost.refreshAiCatalogs()
          : await browserAiProvider.refreshCatalogs();
        if (!cancelled) {
          setAiConnection(status);
          setAiProviderDraft((current) => current || status.providerId);
        }
      } catch {
        // Keep the retained catalog if Fireworks is temporarily unreachable.
      }
    })();
    return () => { cancelled = true; };
  }, [appSettingsOpen, appSettingsSection, needsSetup]);

  useEffect(() => {
    if (!hydrated || isQaFixtureRoute()) return undefined;
    let cancelled = false;
    let pending = false;
    const refresh = async () => {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const status = window.outpost ? await window.outpost.aiProviderStatus() : await browserAiProvider.status();
        if (!cancelled) setAiConnection((current) => {
          if (current.providerId !== status.providerId || current.model !== status.model) {
            return { ...current, providerGroups: status.providerGroups };
          }
          return { ...current, models: status.models, catalog: status.catalog, modelLabel: status.modelLabel, providerGroups: status.providerGroups };
        });
      } catch {
        // Retain the last catalog while offline.
      } finally {
        pending = false;
      }
    };
    const timer = setInterval(refresh, 5 * 60 * 1000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [hydrated]);

  useEffect(() => {
    if (!appSettingsOpen || appSettingsSection !== "usage" || usageSource !== "fireworks" || !aiConnection.savedProviderIds?.includes("fireworks")) return;
    if (fireworksUsagePeriod === "custom" && (!fireworksUsageDates.start || !fireworksUsageDates.end)) return;
    refreshFireworksUsage();
  }, [appSettingsOpen, appSettingsSection, usageSource, aiConnection.savedProviderIds, fireworksUsagePeriod, fireworksUsageDates.start, fireworksUsageDates.end]);

  useEffect(() => {
    if (!appSettingsOpen || appSettingsSection !== "usage" || usageSource !== "openai-codex") return;
    refreshCodexUsage();
  }, [appSettingsOpen, appSettingsSection, usageSource]);

  const [usageRefreshKey, setUsageRefreshKey] = useState(0);
  const selectedWasWorking = useRef(false);
  useEffect(() => {
    const working = selected?.status === "working";
    if (selectedWasWorking.current && !working) setUsageRefreshKey((key) => key + 1);
    selectedWasWorking.current = working;
  }, [selected?.status]);
  const usageProviderConnected = (providerId) => !ISOLATED_PREVIEW_FIXTURE && (providerId === "claude-code"
    ? Boolean(aiConnection.claudeCode?.signedIn)
    : Boolean(aiConnection.savedProviderIds?.includes(providerId) || (aiConnection.providerId === providerId && aiConnection.configured)));
  const usageProviders = USAGE_CHECK_PROVIDERS
    .filter(usageProviderConnected)
    .map((id) => ({ id, label: USAGE_PROVIDER_LABELS[id] }));
  const composerUsage = useProviderUsage(selectedRunModel.providerId, {
    available: !ISOLATED_PREVIEW_FIXTURE && usageProviderConnected(selectedRunModel.providerId),
    refreshKey: usageRefreshKey,
    model: { value: selectedRunModel.model, label: selectedCatalogModel?.label || "" },
  });

  useEffect(() => {
    if (!appSettingsOpen || appSettingsSection !== "usage" || usageSource !== "openrouter" || !aiConnection.savedProviderIds?.includes("openrouter")) return;
    refreshOpenRouterUsage();
  }, [appSettingsOpen, appSettingsSection, usageSource, aiConnection.savedProviderIds]);

  useEffect(() => {
    if (!appSettingsOpen || appSettingsSection !== "usage" || usageSource !== "claude-code" || !aiConnection.claudeCode?.signedIn) return;
    refreshClaudeCodeUsage();
  }, [appSettingsOpen, appSettingsSection, usageSource, aiConnection.claudeCode?.signedIn]);

  useEffect(() => () => {
    if (archiveToastTimerRef.current) clearInterval(archiveToastTimerRef.current);
    if (gitToastTimerRef.current) clearTimeout(gitToastTimerRef.current);
    if (activityToastTimerRef.current) clearTimeout(activityToastTimerRef.current);
  }, []);

  function isWindowFocused() {
    return typeof document !== "undefined" && document.visibilityState === "visible" && document.hasFocus();
  }

  function isViewingNotificationTarget(target) {
    const context = notificationContextRef.current;
    if (!context.viewingChat || !target?.conversationId) return false;
    if (context.selectedId !== target.conversationId) return false;
    if (!target.runId) return true;
    const conversation = botsRef.current.find((bot) => bot.id === target.conversationId);
    if (!conversation) return false;
    return runThreadId(conversation, target.runId) === LIVE_THREAD_ID;
  }

  function dismissActivityToast() {
    if (activityToastTimerRef.current) clearTimeout(activityToastTimerRef.current);
    activityToastTimerRef.current = null;
    setActivityToast(null);
  }

  function openActivityToast() {
    const target = activityToast?.target || null;
    dismissActivityToast();
    if (target) notificationClickRef.current?.(target);
  }

  function deliverNotification(title, body, target = null, { tone = "neutral" } = {}) {
    const delivery = notificationDelivery({
      focused: isWindowFocused(),
      viewingTarget: isViewingNotificationTarget(target),
    });
    if (delivery === "none") return delivery;
    if (delivery === "toast") {
      if (activityToastTimerRef.current) clearTimeout(activityToastTimerRef.current);
      const detail = String(body || "").replace(/\s+/g, " ").trim().slice(0, 140);
      setActivityToast({ title, detail, tone, target });
      activityToastTimerRef.current = setTimeout(() => {
        activityToastTimerRef.current = null;
        setActivityToast(null);
      }, 6000);
      return delivery;
    }
    notifyDesktop(title, body, target);
    return delivery;
  }

  function applyBotUpdate(bot, updater) {
    const next = updater(bot);
    if (!next || next === bot) return bot;
    const messages = stampNewMessages(bot.messages, next.messages);
    return messages === next.messages ? next : { ...next, messages };
  }

  function updateBot(botId, updater) {
    setBots((current) => current.map((bot) => (bot.id === botId ? applyBotUpdate(bot, updater) : bot)));
  }

  /**
   * Update the thread that owns `runId` on this conversation. Run events keep
   * streaming into a parked thread after the user switches chats; only when the
   * run started on the live thread does this touch the visible conversation.
   */
  function updateBotForRun(botId, runId, updater) {
    if (!runId) {
      updateBot(botId, updater);
      return;
    }
    setBots((current) => current.map((bot) => (
      bot.id === botId ? updateRunThread(bot, runId, (thread) => applyBotUpdate(thread, updater)) : bot
    )));
  }

  function updateBotForOrigin(botId, origin, updater) {
    setBots((current) => current.map((bot) => (
      bot.id === botId ? updateOriginThread(bot, origin, (thread) => applyBotUpdate(thread, updater)) : bot
    )));
  }

  function findConversationForRun(conversationId, runId) {
    const conversation = botsRef.current.find((candidate) => candidate.id === conversationId);
    return conversation && runId ? conversationForRun(conversation, runId) : conversation;
  }

  function updateHandoffSource(handoff, status, response = "") {
    if (!handoff?.sourceBotId || !handoff.id) return;
    let nextTranscript = handoff.transcript || [];
    updateBot(handoff.sourceBotId, (bot) => {
      const messages = bot.messages.map((message) => {
        if (message.id !== handoff.id) return message;
        const prior = message.handoff?.transcript || [];
        const withTask = prior.length
          ? prior
          : (handoff.delegatedTask ? [{
              id: `${handoff.id}-task`,
              fromId: handoff.sourceBotId,
              fromName: handoff.sourceBotName,
              text: handoff.delegatedTask,
            }] : []);
        nextTranscript = status === "completed" && response
          ? [...withTask.filter((entry) => entry.id !== `${handoff.id}-reply`), {
              id: `${handoff.id}-reply`,
              fromId: handoff.targetBotId,
              fromName: handoff.targetBotName,
              text: response,
            }]
          : withTask;
        return {
          ...message,
          handoffStatus: status,
          text: status === "completed" ? "" : handoffStatusText(handoff.targetBotName, status, response),
          handoff: { ...message.handoff, ...handoff, transcript: nextTranscript },
        };
      });
      const relayMessage = status === "completed" && handoff.intent !== "tell"
        ? buildHandoffRelayMessage({
            sourceBot: bot,
            targetBotName: handoff.targetBotName,
            response,
            handoffId: handoff.id,
            sourceRequest: handoff.sourceRequest,
            delegatedTask: handoff.delegatedTask,
          })
        : null;
      const messageQueue = relayMessage && !(bot.messageQueue || []).some((message) => message.id === relayMessage.id)
        ? [...(bot.messageQueue || []), relayMessage]
        : (bot.messageQueue || []);
      const hasPendingHandoff = messages.some((message) => message.author === "handoff" && isOpenHandoffStatus(message.handoffStatus));
      return {
        ...bot,
        messages,
        messageQueue,
        threadFinished: bot.status === "idle" && !messageQueue.length && !hasPendingHandoff,
      };
    });
    if (handoff.targetBotId && nextTranscript.length) {
      updateBot(handoff.targetBotId, (bot) => ({
        ...bot,
        messages: bot.messages.map((message) => message.handoff?.id === handoff.id
          ? { ...message, handoff: { ...message.handoff, ...handoff, transcript: nextTranscript } }
          : message),
      }));
    }
  }

  function queueWorkspaceHandoff(event) {
    const sourceBotId = event.sourceBotId || runMap.current.get(event.runId) || event.botId;
    const sourceBot = botsRef.current.find((bot) => bot.id === sourceBotId && !isGroupConversation(bot));
    const targetBot = botsRef.current.find((bot) => bot.id === event.targetBotId && !isGroupConversation(bot));
    const brief = String(event.brief || "").trim();
    if (!sourceBot || !targetBot || sourceBot.id === targetBot.id || !event.handoffId || !brief) return;
    const sourceMessage = event.runId ? runMessageMap.current.get(event.runId) : null;
    const { delegatedMessage, sourceEvent } = buildWorkspaceHandoff({
      sourceBot,
      targetBot,
      brief,
      handoffId: event.handoffId,
      sourceMessageId: sourceMessage?.id,
      sourceRequest: sourceMessage?.text || sourceMessage?.prompt || brief,
    });
    setBots((current) => current.map((bot) => {
      if (bot.id === sourceBot.id) return {
        ...bot,
        messages: bot.messages.some((message) => message.id === sourceEvent.id) ? bot.messages : [...bot.messages, sourceEvent],
        threadFinished: false,
      };
      if (bot.id === targetBot.id) return {
        ...bot,
        queuePaused: false,
        messageQueue: (bot.messageQueue || []).some((message) => message.id === delegatedMessage.id)
          ? bot.messageQueue
          : [...(bot.messageQueue || []), delegatedMessage],
      };
      return bot;
    }));
  }

  function deliverSourceMentionJobs(jobs, sourceBotId, replyText, runId = "") {
    const sourceBot = botsRef.current.find((bot) => bot.id === sourceBotId) || { id: sourceBotId, name: jobs?.[0]?.sourceBotName };
    const split = splitSourceMentionReply(replyText);
    const userText = visibleSourceMentionText(replyText) || split.user;
    if (runId && userText) {
      updateBot(sourceBotId, (bot) => ({
        ...bot,
        messages: bot.messages.map((message) => message.id === `stream-${runId}` ? { ...message, text: userText } : message),
      }));
    }
    (jobs || []).forEach((job) => {
      const brief = split.teammate || buildTeammateBrief({ sourceBot, job });
      if (!brief) return;
      const transcript = [{
        id: `${job.handoffId}-out`,
        fromId: sourceBotId,
        fromName: job.sourceBotName,
        text: brief,
      }];
      if (job.intent === "tell") {
        const inbound = {
          id: `delegated-${job.handoffId}`,
          author: "delegation",
          text: brief,
          time: "Now",
          handoff: {
            id: job.handoffId,
            sourceBotId: job.sourceBotId,
            sourceBotName: job.sourceBotName,
            sourceMessageId: job.sourceMessageId,
            targetBotId: job.targetBotId,
            targetBotName: job.targetBotName,
            sourceRequest: job.sourceRequest,
            delegatedTask: brief,
            intent: "tell",
            transcript,
          },
        };
        updateBot(job.targetBotId, (bot) => ({
          ...bot,
          messages: bot.messages.some((message) => message.id === inbound.id)
            ? bot.messages
            : [...bot.messages, inbound],
        }));
        updateBot(sourceBotId, (bot) => ({
          ...bot,
          messages: bot.messages.map((message) => message.id === job.handoffId
            ? {
                ...message,
                handoffStatus: "completed",
                text: "",
                handoff: { ...message.handoff, intent: "tell", delegatedTask: brief, transcript },
              }
            : message),
        }));
        return;
      }
      const delegatedMessage = buildComposedHandoffMessage({ sourceBot, job, brief });
      updateBot(sourceBotId, (bot) => ({
        ...bot,
        messages: bot.messages.map((message) => message.id === job.handoffId
          ? { ...message, handoff: { ...message.handoff, delegatedTask: brief, transcript } }
          : message),
      }));
      updateBot(job.targetBotId, (bot) => ({
        ...bot,
        queuePaused: false,
        messageQueue: (bot.messageQueue || []).some((message) => message.id === delegatedMessage.id)
          ? bot.messageQueue
          : [...(bot.messageQueue || []), delegatedMessage],
      }));
    });
  }

  function handoffPeekMessages(peek) {
    if (!peek) return [];
    const source = bots.find((bot) => bot.id === peek.sourceBotId);
    const target = bots.find((bot) => bot.id === peek.targetBotId);
    const event = source?.messages.find((message) => message.id === peek.handoffId);
    const inbound = target?.messages.find((message) => message.handoff?.id === peek.handoffId);
    const stored = event?.handoff?.transcript || inbound?.handoff?.transcript || [];
    const outbound = stored.find((entry) => entry.fromId === peek.sourceBotId)
      || (event?.handoff?.delegatedTask || inbound?.text
        ? [{
            id: `${peek.handoffId}-task`,
            fromId: peek.sourceBotId,
            fromName: source?.name || event?.handoff?.sourceBotName,
            text: event?.handoff?.delegatedTask || inbound.text,
          }]
        : []);
    const hasReply = stored.some((entry) => entry.fromId === peek.targetBotId && String(entry.text || "").trim());
    if (hasReply) return stored;
    const inboundIndex = target?.messages.findIndex((message) => message.handoff?.id === peek.handoffId) ?? -1;
    const reply = (target?.messages || [])
      .slice(inboundIndex >= 0 ? inboundIndex + 1 : 0)
      .find((message) => message.author === "bot" && String(message.text || "").trim());
    if (!reply) return stored.length ? stored : outbound;
    return [
      ...(stored.length ? stored.filter((entry) => entry.fromId !== peek.targetBotId) : outbound),
      {
        id: `${peek.handoffId}-reply`,
        fromId: peek.targetBotId,
        fromName: target?.name || event?.handoff?.targetBotName,
        text: reply.text,
      },
    ];
  }

  function openHandoffPeek(message, fallback = {}) {
    const handoff = message?.handoff || {};
    const handoffId = handoff.id || message?.id;
    const sourceBotId = handoff.sourceBotId || fallback.sourceBotId;
    const targetBotId = handoff.targetBotId || message?.targetBotId || fallback.targetBotId;
    if (!handoffId || !sourceBotId || !targetBotId) return;
    setHandoffPeek({ handoffId, sourceBotId, targetBotId });
  }

  function createGroupTaskMessage({ group, originalMessage, participant, participants, replies, sequenceIndex, turnId, phase = "open" }) {
    const taskId = makeId("group-task");
    return {
      ...originalMessage,
      id: taskId,
      groupTaskId: taskId,
      groupTurnId: turnId,
      groupChatId: group.id,
      groupParticipantId: participant.id,
      groupSequenceIndex: sequenceIndex,
      groupPreviousReplies: replies,
      groupPhase: phase,
      mentions: [],
      handoff: undefined,
      internalRelay: false,
      prompt: buildGroupParticipantPrompt({
        userPrompt: spokenComposerMessage(originalMessage),
        participants,
        participant,
        replies,
        conversationMessages: group.messages,
        phase,
      }),
    };
  }

  function finishGroupTask(message, participantId, error = "", runId = "") {
    if (!message?.groupChatId || !message.groupTaskId) return;
    const streamedResponseText = error ? "" : String(groupResponseRef.current.get(runId) || "").trim();
    if (runId) groupResponseRef.current.delete(runId);
    setBots((current) => {
      const group = current.find((candidate) => candidate.id === message.groupChatId);
      if (!group) return current;
      const participant = current.find((candidate) => candidate.id === participantId);
      const turn = group.groupTurn;
      const participants = turn?.participantIds.map((id) => current.find((candidate) => candidate.id === id)).filter(Boolean) || [];
      const normalizedReply = ensureGroupReplyMention(streamedResponseText, participantId, participants, message.groupPreviousReplies);
      const responseText = normalizedReply.text;
      const streamId = `group-stream-${runId}`;
      const completedMessages = responseText
        ? group.messages.map((item) => item.id === streamId ? {
            ...item,
            text: responseText,
            inlineMentions: normalizedReply.inlineMentions,
          } : item)
        : group.messages.filter((item) => item.id !== streamId);
      const baseMessages = error
        ? [...completedMessages, {
            id: makeId("group-error"),
            author: "error",
            botId: participantId,
            botName: participant?.name || "Teammate",
            text: error,
            time: "Now",
          }]
        : completedMessages;

      if (!turn || turn.id !== message.groupTurnId) {
        const pendingGroupTaskIds = (group.pendingGroupTaskIds || []).filter((id) => id !== message.groupTaskId);
        return current.map((candidate) => candidate.id === group.id ? {
          ...candidate,
          messages: stampNewMessages(group.messages, baseMessages),
          pendingGroupTaskIds,
          status: pendingGroupTaskIds.length ? "working" : "idle",
          responseComplete: pendingGroupTaskIds.length === 0,
          threadFinished: pendingGroupTaskIds.length === 0,
        } : candidate);
      }

      const replies = responseText
        ? [...turn.replies, { participantId, participantName: participant?.name || "Teammate", text: responseText }]
        : turn.replies;
      const step = advanceGroupTurn({
        remainingParticipantIds: turn.remainingParticipantIds,
        lastText: responseText,
        speakerId: participantId,
        participants,
        followUpsUsed: turn.followUpsUsed || 0,
      });
      const nextParticipant = step.nextId ? current.find((candidate) => candidate.id === step.nextId) : null;
      const groupWithMessages = { ...group, messages: turn.historyMessages || [] };
      const nextTask = nextParticipant
        ? createGroupTaskMessage({
            group: groupWithMessages,
            originalMessage: turn.originalMessage,
            participant: nextParticipant,
            participants,
            replies,
            sequenceIndex: (turn.replies?.length || 0) + 1,
            turnId: turn.id,
            phase: step.phase,
          })
        : null;

      return current.map((candidate) => {
        if (candidate.id === group.id) {
          if (!nextTask) return {
              ...candidate,
              messages: stampNewMessages(group.messages, baseMessages),
              pendingGroupTaskIds: [],
              groupTurn: null,
              status: "idle",
              responseComplete: true,
              threadFinished: true,
            };
          return {
            ...candidate,
            messages: stampNewMessages(group.messages, baseMessages),
            pendingGroupTaskIds: [nextTask.groupTaskId],
            groupTurn: {
              ...turn,
              replies,
              activeParticipantId: nextParticipant.id,
              activeTask: nextTask,
              activePhase: step.phase,
              remainingParticipantIds: step.remainingIds,
              followUpsUsed: step.followUpsUsed,
            },
            status: "working",
            responseComplete: false,
            threadFinished: false,
          };
        }
        if (nextTask && candidate.id === nextParticipant.id) return {
          ...candidate,
          queuePaused: false,
          messageQueue: [...(candidate.messageQueue || []), nextTask],
        };
        return candidate;
      });
    });
  }

  function handleBotEvent(event) {
    if (!runEventGateRef.current.accept(event)) return;
    applyBotEvent(event);
    if (isTerminalRunEvent(event)) settleRunWaiters(event.runId);
  }

  function settleRunWaiters(runId) {
    const waiters = runSettleWaitersRef.current.get(runId);
    runSettleWaitersRef.current.delete(runId);
    waiters?.forEach((resolve) => resolve());
  }

  /** Resolves once the run's final event has been applied, or after `timeoutMs`. */
  function waitForRunToSettle(runId, timeoutMs = 8000) {
    return new Promise((resolve) => {
      const waiters = runSettleWaitersRef.current.get(runId) || [];
      runSettleWaitersRef.current.set(runId, [...waiters, resolve]);
      setTimeout(resolve, timeoutMs);
    });
  }

  /**
   * Applies journaled events a reloaded renderer missed. Settling a run reads
   * the thread through `botsRef`, so everything queued before a terminal event
   * is committed first.
   */
  function replayRunEvents(events) {
    let batch = [];
    const commit = () => {
      if (!batch.length) return;
      const pending = batch;
      batch = [];
      flushSync(() => pending.forEach(applyBotEvent));
    };
    for (const event of events) {
      if (isTerminalRunEvent(event)) commit();
      batch.push(event);
    }
    commit();
  }

  function applyBotEvent(event) {
    if (event.type === "workspace.section.created" && event.section?.id) {
      setSidebarSections((current) => current.some((section) => section.id === event.section.id) ? current : [...current, event.section]);
    } else if (event.type === "workspace.teammate.updated" && event.teammateId && event.changes) {
      updateBot(event.teammateId, (bot) => ({ ...bot, ...pickTeammateSettings(event.changes) }));
    } else if (event.type === "workspace.handoff.requested") {
      queueWorkspaceHandoff(event);
    } else if (event.type === "workspace.teammate.delete_requested" && event.teammateId) {
      const requestedByBotId = event.requestedByBotId || runMap.current.get(event.runId) || event.botId;
      const target = botsRef.current.find((bot) => bot.id === event.teammateId);
      const teammateName = event.name || target?.name || "this teammate";
      if (requestedByBotId) {
        updateBot(requestedByBotId, (bot) => appendTeammateDeleteRequest(bot, {
          teammateId: event.teammateId,
          teammateName,
          requestedByBotId,
          runId: event.runId,
        }, { id: makeId("teammate-delete") }));
      }
    } else if (event.type === "workspace.skill.delete_requested" && event.name) {
      const requestedByBotId = event.requestedByBotId || runMap.current.get(event.runId) || event.botId;
      if (requestedByBotId) {
        updateBot(requestedByBotId, (bot) => appendSkillDeleteRequest(bot, {
          skillId: event.skillId || event.name,
          catalogId: event.catalogId || null,
          providerId: event.providerId || null,
          revision: event.revision || null,
          skillName: event.name,
          requestedByBotId,
          runId: event.runId,
        }, { id: makeId("skill-delete") }));
      }
    } else if (event.type === "workspace.routine.created" && event.teammateId && event.routine) {
      const routine = normalizeRoutine(event.routine);
      if (routine) {
        updateBot(event.teammateId, (bot) => (
          routineItemsFor(bot).some((item) => item.id === routine.id)
            ? bot
            : { ...bot, routines: [...routineItemsFor(bot), routine] }
        ));
      }
    } else if (event.type === "workspace.thread.requested" && event.requestId && event.instruction) {
      startRequestedThread(event);
    } else if (event.type === "workspace.codebase.folder.changed" && event.codebaseId && event.folder) {
      // A replayed event finds the entry already moved and stays quiet.
      const target = botsRef.current.find((bot) => bot.id === event.codebaseId);
      if (normalizeFolderPath(target?.workspace) !== normalizeFolderPath(event.folder)) {
        reportCodebaseRelink(event.folder, relinkCodebase(event.codebaseId, event.folder));
      }
    } else if (event.type === "workspace.folders.organized" && event.change) {
      changeFolderGroups((current) => applyGroupChanges(current, event.change, () => makeId("folder-group")));
      for (const { codebaseId, color } of event.change.folders || []) if (color !== undefined) setFolderColor(codebaseId, color);
    } else if (event.type === "workspace.routine.updated" && event.teammateId && event.routineId && event.changes) {
      updateBot(event.teammateId, (bot) => applyRoutineUpdate(bot, event));
    } else if (event.type === "workspace.routine.moved" && event.teammateId && event.targetId && event.routineId && event.changes) {
      moveRoutine(event.teammateId, event.routineId, event.targetId, event.changes);
    } else if (event.type === "workspace.routine.deleted" && event.teammateId && event.routineId) {
      // The agent's delete_routine takes the Schedules page's own delete path, trigger included.
      deleteRoutine(event.routineId, event.teammateId);
    } else if (["workspace.skill.created", "workspace.skill.updated", "workspace.plugin.created"].includes(event.type)) {
      const ownerId = runMap.current.get(event.runId) || event.botId;
      if (ownerId) updateBotForRun(ownerId, event.runId, (bot) => appendSkillSaveMessage(bot, event));
      agentPlugins.listAgentPlugins()
        .then((status) => setAgentPluginCatalog(Array.isArray(status?.plugins) ? status.plugins : []))
        .catch(() => {});
    } else if (event.type === "canvas.publication.changed" && event.fileId && event.publication) {
      setCanvasPublications((current) => ({ ...current, [event.fileId]: event.publication }));
      if (!event.publication.live) setCanvasLinkCopiedId((current) => (current === event.fileId ? "" : current));
    } else if (event.type === "canvas.placement.changed" && event.fileId) {
      const previousPlacement = canvasPlacementsRef.current[event.fileId] || null;
      setCanvasPlacements((current) => ({ ...current, [event.fileId]: event.placement || null }));
      canvasPlacementProjectsToRefresh(previousPlacement, event.placement).forEach(refreshWorkspaceProject);
    } else if (event.type === "canvas.deleted" && event.conversationId) {
      const record = findDeletedCanvasRecord(botsRef.current, event);
      forgetCanvas({ conversationId: event.conversationId, messageId: record?.message?.id || "", fileId: event.fileId || "" });
    } else if (event.type === "workspace.learning.proposal.created" && event.proposal?.id) {
      setBots((current) => appendLearningProposals(current, [event.proposal], { fallback: isWorkConversation }));
      return;
    } else if (event.type === "composer.suggestion") {
      if (event.botId && event.replyRunId && event.suggestion) {
        setPromptSuggestion({ conversationId: event.botId, runId: event.replyRunId, text: event.suggestion });
      }
      return;
    }

    if (event.runId && abandonedRunIds.current.has(event.runId)) return;

    const botId = runMap.current.get(event.runId) || event.botId;
    if (!botId) return;
    // The saved seq tells a reloaded renderer which journaled events it still needs.
    if (event.seq) updateBotForRun(botId, event.runId, (bot) => advanceRunEventCursor(bot, event));
    handleRunEvent(event, botId);
  }

  function handleRunEvent(event, botId) {
    const runId = event.runId || null;
    // Run events address the thread that owns the run. When the user has moved
    // on to another chat that thread is parked, so writes and reads go through
    // the run-aware helpers instead of the visible live thread.
    const updateBot = (conversationId, updater) => updateBotForRun(conversationId, runId, updater);
    const findConversation = (conversationId) => findConversationForRun(conversationId, runId);
    const runConversations = () => (runId ? botsRef.current.map((bot) => conversationForRun(bot, runId)) : botsRef.current);

    if (event.type === "run.model_fallback") {
      updateBot(botId, (bot) => updateWorkTranscript(bot, event));
      updateBot(runMessageMap.current.get(runId)?.groupChatId || botId, (bot) => appendModelFallbackNotice(bot, event));
      return;
    }
    if (event.type === "run.speed_fallback") {
      updateBotForRun(runMessageMap.current.get(runId)?.groupChatId || botId, runId, (bot) => appendSpeedFallbackNotice(bot, event));
      return;
    }

    if (["run.item", "run.phase", "run.plan", "run.persistent", "activity", "tool.permission", "prompt.choice", "prompt.secret", "run.completed", "run.failed", "run.reply.revised"].includes(event.type)) {
      updateBot(botId, (bot) => updateWorkTranscript(bot, event));
    }
    if (event.type === "run.reply.revised") {
      const groupChatId = runMessageMap.current.get(runId)?.groupChatId;
      if (groupChatId) {
        updateBot(groupChatId, (group) => reviseRunReply(group, runId, event.replacements));
        if (groupResponseRef.current.has(runId)) groupResponseRef.current.set(runId, replaceCanvasBlocks(groupResponseRef.current.get(runId), event.replacements));
      }
      if (handoffResponseRef.current.has(runId)) handoffResponseRef.current.set(runId, replaceCanvasBlocks(handoffResponseRef.current.get(runId), event.replacements));
      return;
    }
    if (event.type === "steer.delivered") {
      updateBot(botId, (bot) => deliverPendingSteer(bot, event.runId));
    } else if (event.type === "run.completed" || event.type === "run.failed") {
      updateBot(botId, (bot) => requeueUndeliveredSteers(bot, event.runId));
    }

    if (event.type === "goal") {
      // Native `/goal`: notices in the thread, the met goal on this run's reply, the activity line above the composer.
      updateBot(botId, (bot) => {
        const messages = applyGoalUpdate(bot.messages, event.value, { replyId: `stream-${event.runId}`, makeId: () => makeId("goal") });
        return messages === bot.messages ? bot : { ...bot, messages };
      });
    } else if (event.type === "thread.started") {
      updateBot(botId, (bot) => ({ ...bot, threadId: event.threadId, threadFinished: false }));
    } else if (event.type === "activity") {
      updateBot(botId, (bot) => {
        if (event.runId && bot.runId && event.runId !== bot.runId) return bot;
        if (event.runId && !bot.runId && bot.activityRunId && event.runId !== bot.activityRunId) return bot;
        const startsActivityRun = Boolean(event.runId && event.runId !== bot.activityRunId);
        const currentActivities = startsActivityRun ? [] : bot.activities;
        const activities = mergeRunActivity(currentActivities, event.activity);
        return {
          ...bot,
          activityRunId: event.runId || bot.activityRunId,
          activities,
          thoughts: startsActivityRun ? appendThought([], bot.thinking) : appendThought(bot.thoughts, bot.thinking),
        };
      });
    } else if (event.type === "thinking") {
      updateBot(botId, (bot) => ({ ...bot, thinking: event.text, thoughts: appendThought(bot.thoughts, event.text) }));
    } else if (event.type === "citations" && event.citations?.length) {
      citationsByRun.current.set(event.runId, event.citations);
      const runningMessage = runMessageMap.current.get(event.runId);
      const conversationId = runningMessage?.groupChatId || botId;
      const streamId = runningMessage?.groupChatId ? `group-stream-${event.runId}` : `stream-${event.runId}`;
      updateBot(conversationId, (bot) => ({
        ...bot,
        messages: bot.messages.map((message) => message.id === streamId ? { ...message, citations: event.citations } : message),
      }));
    } else if (event.type === "prompt.secret" && event.name) {
      const runningMessage = runMessageMap.current.get(event.runId);
      const surface = permissionSurfaceForRun(runningMessage, botId);
      updateBot(surface.conversationId, (bot) => appendSecretRequest(bot, {
        name: event.name,
        env: event.env,
        hosts: event.hosts,
        reason: event.reason,
        url: event.url,
        replacing: event.replacing,
        runId: event.runId,
        requestedByBotId: botId,
        hostConversationId: surface.conversationId,
        askingBotName: surface.askingBotName,
      }, { id: makeId("secret-request") }));
      if (surface.delegated && runningMessage?.handoff) updateHandoffSource(runningMessage.handoff, "needs-input");
    } else if (event.type === "connector.install_requested" && event.mcpId) {
      const runningMessage = runMessageMap.current.get(event.runId);
      const surface = permissionSurfaceForRun(runningMessage, botId);
      updateBot(surface.conversationId, (bot) => appendMcpInstallRequest(bot, {
        mcpId: event.mcpId,
        name: event.name,
        displayName: event.displayName,
        reason: event.reason,
        url: event.url,
        transport: event.transport,
        command: event.command,
        args: event.args,
        cwd: event.cwd,
        needsApiKey: event.needsApiKey,
        apiKeyHint: event.apiKeyHint,
        needsOauth: event.needsOauth,
        found: event.found,
        needsUrl: event.needsUrl,
        needsCommand: event.needsCommand,
        mode: event.mode,
        requestedByBotId: botId,
        runId: event.runId,
        groupChatId: surface.groupChatId,
        groupTask: surface.groupTask,
        hostConversationId: surface.conversationId,
        handoffId: surface.handoffId,
        askingBotName: surface.askingBotName,
      }, {
        id: makeId("mcp-install"),
        retry: messageRetriesDeclinedMcp(runningMessage, event.mcpId),
      }));
      if (surface.delegated && runningMessage?.handoff) updateHandoffSource(runningMessage.handoff, "needs-input");
    } else if (event.type === "canvas.presented" && event.canvas?.title) {
      const runningMessage = runMessageMap.current.get(event.runId);
      const conversationId = runningMessage?.groupChatId || botId;
      updateBot(conversationId, (bot) => {
        const next = appendCanvasMessage(bot, {
          canvas: event.canvas,
          replace: event.replace !== false,
          runId: event.runId,
          botId,
          groupChatId: runningMessage?.groupChatId || null,
        }, { id: makeId("canvas") });
        if (next === bot) return next;
        // The new or replaced card is the last canvas message; the run's work transcript shows it where it was presented.
        return placeCanvasInWork(next, event.runId, next.messages.findLast((message) => message.author === "canvas")?.id);
      });
    } else if (event.type === "prompt.choice" || event.type === "tool.permission") {
      const runningMessage = runMessageMap.current.get(event.runId);
      const surface = permissionSurfaceForRun(runningMessage, botId);
      updateBot(surface.conversationId, (bot) => appendChoicePrompt(bot, {
        question: event.question,
        detail: event.detail || "",
        choices: event.choices,
        allowCustom: event.type === "tool.permission" ? false : event.allowCustom,
        livePermission: event.type === "tool.permission",
        permission: event.type === "tool.permission"
          ? { category: event.category, icon: event.icon, rows: event.rows, grants: event.grants, standing: event.standing, risky: event.risky, permissionId: event.permissionId }
          : null,
        runId: event.runId,
        botId,
        groupChatId: surface.groupChatId,
        groupTask: surface.groupTask,
        hostConversationId: surface.conversationId,
        handoffId: surface.handoffId,
        askingBotName: surface.askingBotName,
      }, { id: makeId("choice") }));
      if (surface.delegated && runningMessage?.handoff) updateHandoffSource(runningMessage.handoff, "needs-input");
      // A live permission holds the run open, so run.completed never reports it.
      if (event.type === "tool.permission") {
        const notification = awaitingInputNotification({
          conversation: findConversation(surface.conversationId),
          question: event.question,
          approval: true,
          preferences: preferencesRef.current,
        });
        if (notification) deliverNotification(notification.title, notification.body, { conversationId: surface.conversationId, runId });
      }
    } else if (event.type === "agent.message") {
      if (!String(event.text || "").trim()) return;
      const runningMessage = runMessageMap.current.get(event.runId);
      const visibleText = runningMessage?.mentionJobs?.length ? visibleSourceMentionText(event.text) : event.text;
      if (runningMessage?.mentionJobs?.length && !String(visibleText || "").trim()) return;
      if (runningMessage?.handoff || runningMessage?.mentionJobs?.length) {
        handoffResponseRef.current.set(event.runId, mergeAssistantReply(handoffResponseRef.current.get(event.runId) || "", event.text));
      }
      if (runningMessage?.groupChatId) {
        const participant = findConversation(botId);
        updateBot(runningMessage.groupChatId, (group) => {
          const streamId = `group-stream-${event.runId}`;
          const existing = group.messages.find((message) => message.id === streamId);
          const nextText = mergeAssistantReply(existing?.text, event.text);
          groupResponseRef.current.set(event.runId, nextText);
          const inlineMentions = findGroupReplyMentions(nextText, botId, groupParticipants(group, botsRef.current));
          const streamedMessage = {
            id: streamId,
            author: "bot",
            botId,
            botName: participant?.name || "Teammate",
            text: nextText,
            inlineMentions,
            time: "Now",
            ...(citationsByRun.current.get(event.runId)?.length ? { citations: citationsByRun.current.get(event.runId) } : {}),
          };
          return {
            ...group,
            messages: existing
              ? group.messages.map((message) => message.id === streamId ? { ...message, text: nextText, inlineMentions, ...(citationsByRun.current.get(event.runId)?.length ? { citations: citationsByRun.current.get(event.runId) } : {}) } : message)
              : [...group.messages, streamedMessage],
          };
        });
        return;
      }
      updateBot(botId, (bot) => {
        const streamId = `stream-${event.runId}`;
        const exists = bot.messages.some((message) => message.id === streamId);
        const handoffMeta = runningMessage?.handoff
          ? { privateHandoff: true, handoff: runningMessage.handoff, runId: event.runId }
          : {};
        let messages;
        if (exists) {
          messages = bot.messages.map((message) => message.id === streamId ? { ...message, ...(message.work ? { streamText: visibleText } : {}), text: mergeAssistantReply(message.text, steeredReplyText(message, visibleText)), ...handoffMeta, ...(citationsByRun.current.get(event.runId)?.length ? { citations: citationsByRun.current.get(event.runId) } : {}) } : message);
        } else {
          const streamedMessage = { id: streamId, author: "bot", text: visibleText, time: "Now", ...handoffMeta, ...(citationsByRun.current.get(event.runId)?.length ? { citations: citationsByRun.current.get(event.runId) } : {}) };
          const handoffIndex = (runningMessage?.mentions?.length || runningMessage?.mentionJobs?.length)
            ? bot.messages.findIndex((message) => message.author === "handoff" && message.sourceMessageId === runningMessage.id)
            : -1;
          messages = handoffIndex >= 0
            ? [...bot.messages.slice(0, handoffIndex), streamedMessage, ...bot.messages.slice(handoffIndex)]
            : [...bot.messages, streamedMessage];
        }
        return { ...bot, messages };
      });
    } else if (event.type === "agent.completed") {
      updateBot(botId, (bot) => bot.runId === event.runId ? ({ ...bot, responseComplete: true, thinking: "" }) : bot);
    } else if (event.type === "run.completed") {
      refreshWorkspaceProviders();
      const completedMessage = runMessageMap.current.get(event.runId);
      const conversationId = completedMessage?.groupChatId || botId;
      const conversation = findConversation(conversationId);
      const hostedPermission = findPendingPermissionInWorkspace(runConversations(), event.runId);
      const pendingChoice = hostedPermission?.message
        || findPendingChoice(conversation?.messages, event.runId)
        || findPendingMcpInstall(conversation?.messages, event.runId)
        || findPendingSecretRequest(conversation?.messages, event.runId);
      if (completedMessage?.triggerEventId) {
        const report = conversation?.messages?.find((message) => message.id === `stream-${event.runId}`)?.text || event.finalResponse || "";
        settleTriggerEvent(completedMessage.triggerEventId, pendingChoice ? "failed" : "completed", pendingChoice ? "The run stopped to ask a question. Open its thread in Outpost to answer." : report);
      }
      if (pendingChoice) {
        const askingBot = findConversation(botId);
        const hostId = hostedPermission?.conversation?.id || conversationId;
        if (preferencesRef.current.notifyNeedsInput && !pendingChoice.livePermission) {
          notifyChoicePrompt(completedMessage?.groupChatId ? conversation : askingBot, pendingChoice.text, { conversationId: hostId, runId }, deliverNotification);
        }
        if (completedMessage?.groupChatId) {
          updateBot(completedMessage.groupChatId, (group) => ({
            ...group,
            status: "needs-input",
            queuePaused: true,
            responseComplete: true,
            threadFinished: false,
          }));
        }
        if (hostId && hostId !== botId && hostId !== completedMessage?.groupChatId) {
          updateBot(hostId, (bot) => ({
            ...bot,
            status: "needs-input",
            queuePaused: true,
            threadFinished: false,
          }));
        }
        if (completedMessage?.handoff) updateHandoffSource(completedMessage.handoff, "needs-input");
        updateBot(botId, (bot) => bot.runId === event.runId ? ({
          ...bot,
          status: completedMessage?.groupChatId && hostId === completedMessage.groupChatId ? "idle" : "needs-input",
          queuePaused: true,
          responseComplete: true,
          threadFinished: false,
          runId: null,
          threadId: event.threadId || bot.threadId,
          thinking: "",
          activities: settleActivities(bot.activities),
        }) : bot);
        runMap.current.delete(event.runId);
        runMessageMap.current.delete(event.runId);
        return;
      }
      if (completedMessage?.groupChatId) finishGroupTask(completedMessage, botId, "", event.runId);
      if (completedMessage?.mentionJobs?.length) {
        const replyText = handoffResponseRef.current.get(event.runId)
          || event.finalResponse
          || findConversation(botId)?.messages
            ?.find((message) => message.id === `stream-${event.runId}`)?.text
          || "";
        deliverSourceMentionJobs(completedMessage.mentionJobs, botId, replyText, event.runId);
        handoffResponseRef.current.delete(event.runId);
      }
      if (completedMessage?.handoff) {
        updateHandoffSource(completedMessage.handoff, "completed", handoffResponseRef.current.get(event.runId) || "");
        handoffResponseRef.current.delete(event.runId);
      }
      const completionTarget = { conversationId: completedMessage?.groupChatId || botId, runId };
      const completionDelivery = notificationDelivery({
        focused: isWindowFocused(),
        viewingTarget: isViewingNotificationTarget(completionTarget),
      });
      if (preferencesRef.current.playCompletionSound && completionDelivery !== "none" && completedMessage && !completedMessage.handoff && !completedMessage.internalRelay) {
        window.outpost?.playCompletionSound?.(preferencesRef.current.completionSound)?.catch?.(() => {});
      }
      const notificationConversation = findConversation(completedMessage?.groupChatId || botId);
      const completedResponse = notificationConversation?.messages?.find((message) => message.id === `stream-${event.runId}`)?.text || event.finalResponse || "";
      if (completedMessage?.routine && preferencesRef.current.notifyRoutines) {
        const bot = findConversation(botId);
        notifyRoutineReport(bot, completedMessage.routine, completedResponse, { conversationId: botId, runId }, deliverNotification);
      } else {
        const notification = completedWorkNotification({
          conversation: notificationConversation,
          message: completedMessage,
          preferences: preferencesRef.current,
          response: completedResponse,
        });
        if (notification) deliverNotification(notification.title, notification.body, completionTarget);
      }
      updateBot(botId, (bot) => {
        if (bot.runId !== event.runId) return bot;
        const hasPendingHandoff = bot.messages.some((message) => message.author === "handoff" && isOpenHandoffStatus(message.handoffStatus));
        return { ...bot, status: "idle", queuePaused: false, responseComplete: true, threadFinished: !(bot.messageQueue?.length) && !hasPendingHandoff, runId: null, threadId: event.threadId || bot.threadId, thinking: "", activities: settleActivities(bot.activities) };
      });
      runMap.current.delete(event.runId);
      runMessageMap.current.delete(event.runId);
      citationsByRun.current.delete(event.runId);
      if (!completedMessage?.internalRelay && !completedMessage?.handoff) {
        requestConversationTitle(completedMessage?.groupChatId || botId, event.runId, event.threadId);
      }
    } else if (event.type === "run.failed") {
      const failedTriggerEventId = runMessageMap.current.get(event.runId)?.triggerEventId;
      if (failedTriggerEventId) settleTriggerEvent(failedTriggerEventId, "failed", event.error || "The run failed.");
      const failedWorkKey = runMessageMap.current.get(event.runId)?.workSessionKey;
      if (failedWorkKey && !shouldSuppressRunFailureForMcpAuth(event, findConversation(botId))) {
        setWorkSessions((sessions) => failWorkSession(sessions, failedWorkKey));
      }
      if (event.error === "Run stopped") {
        const stoppedMessage = runMessageMap.current.get(event.runId);
        updateBot(stoppedMessage?.groupChatId || botId, (bot) => dismissSecretRequestsForRun(dismissMcpInstallsForRun(dismissChoicePromptsForRun(bot, event.runId), event.runId), event.runId));
        if (stoppedMessage?.groupChatId) finishGroupTask(stoppedMessage, botId, "This teammate's group reply was stopped.", event.runId);
        if (stoppedMessage?.mentionJobs?.length) {
          stoppedMessage.mentionJobs.forEach((job) => {
            updateBot(job.sourceBotId || botId, (bot) => ({
              ...bot,
              messages: bot.messages.map((message) => message.id === job.handoffId
                ? { ...message, handoffStatus: "failed", text: "The message could not be sent." }
                : message),
            }));
          });
        }
        if (stoppedMessage?.handoff) {
          updateHandoffSource(stoppedMessage.handoff, "failed", "The delegated run was stopped.");
          handoffResponseRef.current.delete(event.runId);
        }
        // The user stopped the run, so steers waiting for it stay queued (paused)
        // until the user sends them.
        updateBot(botId, (bot) => bot.runId === event.runId ? ({ ...bot, status: "idle", queuePaused: true, runId: null, thinking: "", activities: settleActivities(bot.activities) }) : bot);
        runMap.current.delete(event.runId);
        runMessageMap.current.delete(event.runId);
        return;
      }
      const interruptedMessage = runMessageMap.current.get(event.runId);
      const failedConversationId = interruptedMessage?.groupChatId || botId;
      const failedConversation = findConversation(failedConversationId);
      const hostedAuth = findPendingPermissionInWorkspace(runConversations(), event.runId);
      if (shouldSuppressRunFailureForMcpAuth(event, hostedAuth?.conversation || failedConversation)) {
        const hostId = hostedAuth?.conversation?.id || failedConversationId;
        updateBot(hostId, (bot) => ({
          ...bot,
          status: "needs-input",
          queuePaused: true,
          threadFinished: false,
          activities: settleActivities(bot.activities),
          ...(bot.id === botId ? { runId: null, thinking: "" } : {}),
        }));
        if (hostId !== botId) {
          updateBot(botId, (bot) => bot.runId === event.runId ? ({ ...bot, status: "needs-input", queuePaused: true, runId: null, thinking: "" }) : bot);
        }
        if (interruptedMessage?.handoff) updateHandoffSource(interruptedMessage.handoff, "needs-input");
        if (interruptedMessage?.groupChatId && interruptedMessage.groupChatId !== hostId) {
          updateBot(interruptedMessage.groupChatId, (group) => ({
            ...group,
            status: "needs-input",
            queuePaused: true,
            threadFinished: false,
          }));
        }
        runMap.current.delete(event.runId);
        runMessageMap.current.delete(event.runId);
        return;
      }
      if (interruptedMessage?.groupChatId) {
        finishGroupTask(interruptedMessage, botId, event.error || "This teammate could not finish the group request.", event.runId);
        updateBot(botId, (bot) => bot.runId === event.runId ? ({ ...bot, status: "idle", queuePaused: false, runId: null, thinking: "", activities: settleActivities(bot.activities) }) : bot);
        runMap.current.delete(event.runId);
        runMessageMap.current.delete(event.runId);
        return;
      }
      if (interruptedMessage?.mentionJobs?.length) {
        interruptedMessage.mentionJobs.forEach((job) => {
          updateBot(job.sourceBotId || botId, (bot) => ({
            ...bot,
            messages: bot.messages.map((message) => message.id === job.handoffId
              ? { ...message, handoffStatus: "failed", text: event.error || "The message could not be sent." }
              : message),
          }));
        });
      }
      if (interruptedMessage?.handoff) {
        updateHandoffSource(interruptedMessage.handoff, "failed", event.error || "The delegated run failed.");
        handoffResponseRef.current.delete(event.runId);
      }
      // A thread whose first run failed still gets a title from its request.
      if (!interruptedMessage?.internalRelay && !interruptedMessage?.handoff) requestConversationTitle(botId, event.runId, event.threadId);
      const failureState = runFailureConversationState(event, interruptedMessage);
      const failureNotification = failedWorkNotification({
        conversation: failedConversation,
        message: interruptedMessage,
        error: event.error,
        preferences: preferencesRef.current,
      });
      if (failureNotification) {
        deliverNotification(failureNotification.title, failureNotification.body, { conversationId: failedConversationId, runId }, { tone: "error" });
      }
      updateBot(botId, (bot) => bot.runId === event.runId ? ({
        ...bot,
        status: failureState.status,
        // A steer the user already sent still goes out after a failed response.
        queuePaused: bot.messageQueue?.[0]?.steered ? false : failureState.queuePaused,
        threadFinished: false,
        runId: null,
        thinking: "",
        activities: settleActivities(bot.activities),
        messages: [...bot.messages, {
          id: makeId("error"),
          author: "error",
          text: event.error,
          time: "Now",
          ...(failureState.requiresRecovery ? { recovery: failureState.recovery, retryMessage: interruptedMessage, ...(event.fallback ? { fallback: event.fallback } : {}) } : {}),
        }],
      }) : bot);
      runMap.current.delete(event.runId);
      runMessageMap.current.delete(event.runId);
    }
  }

  async function resolveLearningProposal(message, decision) {
    const proposal = message?.proposal;
    if (!proposal?.id || proposal.status !== "pending" || learningReviewBusyId) return;
    const applyProposal = (reviewed) => {
      if (!reviewed?.id) return;
      setBots((current) => updateLearningProposal(current, reviewed));
    };
    if (LEARNING_REVIEW_FIXTURE) {
      applyProposal({ ...proposal, status: decision === "approve" ? "approved" : "rejected" });
      return;
    }
    const providerId = proposal.provider_id || "orbitos";
    setLearningReviewBusyId(proposal.id);
    setLearningReviewError(null);
    if (proposal.local) {
      try {
        const result = await reviewLocalSkillProposal(proposal, decision);
        applyProposal(result.proposal);
        if (result.proposal?.status === "approved") {
          agentPlugins.listAgentPlugins()
            .then((status) => setAgentPluginCatalog(Array.isArray(status?.plugins) ? status.plugins : []))
            .catch(() => {});
        }
      } catch (error) {
        setLearningReviewError({ proposalId: proposal.id, text: error.message || "Outpost could not review this skill change." });
      } finally {
        setLearningReviewBusyId(null);
      }
      return;
    }
    try {
      const result = await reviewLearningProposal(providerId, proposal.id, decision);
      applyProposal(result.proposal);
    } catch (error) {
      try {
        const stale = await listLearningProposals("stale", providerId);
        const refreshed = stale.proposals?.find((item) => item.id === proposal.id);
        if (refreshed) applyProposal(refreshed);
        else setLearningReviewError({ proposalId: proposal.id, text: error.message || "Outpost could not review this proposal." });
      } catch {
        setLearningReviewError({ proposalId: proposal.id, text: error.message || "Outpost could not review this proposal." });
      }
    } finally {
      setLearningReviewBusyId(null);
    }
  }

  function selectBot(botId, { fromSidebar = false } = {}) {
    const target = botsRef.current.find((bot) => bot.id === botId);
    if (target && isCodebase(target) !== (normalizeAppMode(preferencesRef.current.appMode) === "code")) {
      setPreferences((current) => ({ ...current, appMode: isCodebase(target) ? "code" : "work" }));
      setRoutinesOpen(false);
    }
    if (fromSidebar && viewingAgentWorkspace && botId === selectedId) {
      const conversation = botsRef.current.find((bot) => bot.id === botId);
      if (sidebarThreadList(conversation).length) {
        setExpandedThreadBotId((current) => current === botId ? null : botId);
      }
      return;
    }
    if (botId !== selectedId || !viewingAgentWorkspace) {
      const conversation = botsRef.current.find((bot) => bot.id === botId);
      setUnreadDividerId(conversation ? unreadDividerMessageId(conversation) : null);
      setExpandedThreadBotId(null);
    }
    setSelectedId(botId);
    setWorkspaceView({ kind: "agent", providerId: "", projectId: "", databaseId: "", spaceId: "" });
    setMentionToken(null);
    setSettingsTab("defaults");
    setSkillListQuery("");
    setMcpListQuery("");
    setEditingRoutineId(null);
    setRoutinesOpen(false);
    setOpenCanvasId(null);
    if (isGroupConversation(botsRef.current.find((bot) => bot.id === botId))) setInspectorOpen(false);
    focusComposer();
  }

  function openTodayWorkspace(reason = "unspecified") {
    window.outpost?.logLifecycle?.("view.today", { reason: typeof reason === "string" ? reason : "unspecified" });
    setWorkspaceView({ kind: "today", providerId: "", projectId: "", databaseId: "", spaceId: "" });
    setExpandedThreadBotId(null);
    setRoutinesOpen(false);
    setInspectorOpen(false);
    setCommandPaletteOpen(false);
  }

  function switchAppMode(nextMode) {
    const mode = normalizeAppMode(nextMode);
    setAppSettingsOpen(false);
    if (mode === appMode) return;
    setPreferences((current) => ({ ...current, appMode: mode }));
    setInspectorOpen(false);
    setCodePanes((panes) => dropCodebasePanes(panes, botsRef.current.filter(isCodebase).map((bot) => bot.id)));
    setOpenCanvasId(null);
    setRoutinesOpen(false);
    setCommandPaletteOpen(false);
    setExpandedThreadBotId(null);
    setWorkspaceView({ kind: "agent", providerId: "", projectId: "", databaseId: "", spaceId: "" });
    if (mode === "code") {
      const current = botsRef.current.find((bot) => bot.id === selectedId);
      if (!isCodebase(current)) setSelectedId(resumeCodebaseId(botsRef.current, preferencesRef.current.lastCodebaseId));
      return;
    }
    const current = botsRef.current.find((bot) => bot.id === selectedId);
    // Work opens on its chat. Today is its own page.
    if (!current || isCodebase(current)) {
      const fallback = botsRef.current.find((bot) => isPrimaryAgent(bot)) || botsRef.current.find((bot) => isWorkConversation(bot));
      setSelectedId(fallback?.id || null);
    }
  }

  switchAppModeRef.current = switchAppMode;

  /** Closes a finished git result, such as a push, before its timer. */
  function dismissGitToast() {
    if (gitToastTimerRef.current) clearTimeout(gitToastTimerRef.current);
    gitToastTimerRef.current = null;
    setCodeGitAction({ kind: "", error: "", notice: "" });
  }

  function flashNotice(notice) {
    if (noticeToastTimerRef.current) clearTimeout(noticeToastTimerRef.current);
    setNoticeToast(notice);
    noticeToastTimerRef.current = setTimeout(() => {
      noticeToastTimerRef.current = null;
      setNoticeToast(null);
    }, 5000);
  }

  async function exportSelectedChat() {
    const conversation = botsRef.current.find((bot) => bot.id === selectedId);
    if (!conversation || isCodebase(conversation)) {
      flashNotice({ tone: "error", title: "Nothing to export", detail: "Open a chat first." });
      return;
    }
    const title = currentChatTitle(conversation, conversation.name);
    const text = chatTranscriptMarkdown(conversation, title, primaryAgent?.name || "Outpost");
    const result = await window.outpost?.saveTranscript?.({ defaultName: title, text }).catch(() => null);
    if (!result || result.canceled) return;
    if (result.ok) {
      flashNotice({ tone: "success", title: "Chat exported", detail: result.path || "" });
    } else {
      flashNotice({ tone: "error", title: "Export failed", detail: result.error || "" });
    }
  }

  /**
   * File > New Chat (Cmd+N). Parks the live chat of the open conversation and
   * focuses an empty composer. Code keeps its codebase and side panels; Work
   * returns to the conversation from Today, Projects, or a Database.
   */
  function startNewChat() {
    setAppSettingsOpen(false);
    setCommandPaletteOpen(false);
    setRoutinesOpen(false);
    setExpandedThreadBotId(null);
    const targetId = newChatConversationId(botsRef.current, selectedId, appMode, preferencesRef.current.lastCodebaseId);
    if (!targetId) return;
    if (codeMode) {
      if (targetId !== selectedId) openCodebase(targetId);
    } else {
      setInspectorOpen(false);
      if (targetId !== selectedId) selectBot(targetId);
      else setWorkspaceView({ kind: "agent", providerId: "", projectId: "", databaseId: "", spaceId: "" });
    }
    const target = botsRef.current.find((bot) => bot.id === targetId);
    if (hasLiveChat(target)) clearBotChat(targetId);
    else focusComposer();
  }

  /**
   * Plugin page "Try now" and example prompts: open a fresh Work chat with the
   * agent, the plugin attached as a composer chip, and the prompt ready to send.
   */
  function tryPlugin(plugin, prompt = "") {
    const agent = botsRef.current.find((bot) => isPrimaryAgent(bot));
    if (!agent || !plugin) return;
    if (appMode !== "work") switchAppMode("work");
    if (hasLiveChat(agent)) clearBotChat(agent.id);
    const entity = {
      kind: "plugin",
      id: plugin.id,
      name: plugin.displayName || plugin.name,
      description: plugin.details?.shortDescription || plugin.description || "",
      typeLabel: "Plugin",
      skillNames: (plugin.skills || []).map((skill) => skill.name),
      connection: plugin.connection || "",
    };
    composerDraftsRef.current = writeComposerDraft(composerDraftsRef.current, composerDraftKey(agent.id), { text: prompt || " ", entities: [entity] });
    showComposerDraftIfOpen(agent.id);
    setWorkspaceView({ kind: "agent", providerId: "", projectId: "", databaseId: "", spaceId: "" });
    if (agent.id !== selectedId) selectBot(agent.id);
    focusComposer({ caretToEnd: true });
  }

  // macOS File menu actions arrive from the main process. The ref keeps the
  // single subscription fresh without re-subscribing on every render.
  const menuHandlerRef = useRef(null);
  menuHandlerRef.current = (action) => {
    const type = action?.type;
    // File > Close with focus in a browser tab's bar: Electron already checked, so close that tab.
    if (type === "close") {
      const page = document.activeElement?.closest?.(".code-pane__page--browser");
      if (page) {
        closeAgentBrowserTab(page.dataset.codePaneKey || "", page.dataset.codePaneTab || "");
        return;
      }
      return;
    }
    if (!hydrated) return;
    if (type === "new-chat") {
      startNewChat();
    } else if (type === "new-project") {
      openCreateProject();
    } else if (type === "new-todo") {
      // Any unmatched id falls back to the project's Work database.
      if (workspaceView.kind === "project" && workspaceView.projectId) {
        setPendingSpaceCreateId("menu:new-todo");
      } else if (visibleWorkspaceProjects.length === 1) {
        openWorkspaceProject(visibleWorkspaceProjects[0]);
        setPendingSpaceCreateId("menu:new-todo");
      } else {
        openProjectsWorkspace();
      }
    } else if (type === "open-folder") {
      openCodebaseFolder();
    } else if (type === "open-folder-path") {
      if (String(action.path || "").trim()) addCodebaseFromPath(action.path);
    } else if (type === "export-chat") {
      exportSelectedChat();
    } else if (type === "archive-thread") {
      archiveCurrentThread();
    }
  };

  useEffect(() => window.outpost?.onMenuAction?.((action) => menuHandlerRef.current?.(action)), []);

  /**
   * Opens the thread behind a clicked desktop notification. The thread is
   * resolved from the run id at click time because the user may have parked
   * or reopened chats since the notification was posted.
   */
  const notificationClickRef = useRef(null);
  notificationClickRef.current = (target) => {
    if (!hydrated) return;
    const conversation = botsRef.current.find((bot) => bot.id === target?.conversationId);
    if (!conversation) return;
    setAppSettingsOpen(false);
    setCommandPaletteOpen(false);
    if (isCodebase(conversation)) openCodebase(conversation.id);
    else selectBot(conversation.id);
    const threadId = runThreadId(conversation, target.runId || null);
    if (threadId !== LIVE_THREAD_ID) openParkedBotChat(conversation.id, threadId);
  };

  useEffect(() => {
    const open = (target) => notificationClickRef.current?.(target);
    const openFromBrowser = (event) => open(event.detail);
    window.addEventListener(NOTIFICATION_CLICK_EVENT, openFromBrowser);
    const unsubscribe = window.outpost?.onNotificationClick?.(open);
    return () => {
      window.removeEventListener(NOTIFICATION_CLICK_EVENT, openFromBrowser);
      unsubscribe?.();
    };
  }, []);

  const currentNavigationLocation = navigationLocation({ appMode, selectedId, workspaceView, routinesOpen, appSettingsOpen, appSettingsSection });
  const currentNavigationKey = navigationKey(currentNavigationLocation);
  const currentNavigationChatId = currentNavigationLocation.selectedId;

  useEffect(() => {
    if (!hydrated) return;
    setNavigationHistory((history) => recordNavigation(history, currentNavigationLocation));
  }, [hydrated, currentNavigationKey, currentNavigationChatId]);

  function navigationLocationAvailable(location) {
    if (location.kind !== "chat" || !location.selectedId) return true;
    return botsRef.current.some((bot) => bot.id === location.selectedId);
  }

  /** Restores a history entry without running the extra redirects that the open* helpers apply. */
  function applyNavigationLocation(location) {
    setCommandPaletteOpen(false);
    setExpandedThreadBotId(null);
    setEditingRoutineId(null);
    if (normalizeAppMode(preferencesRef.current.appMode) !== location.appMode) {
      setPreferences((current) => ({ ...current, appMode: location.appMode }));
    }
    if (location.kind === "settings") {
      openAppSettings(location.section || "agents");
      return;
    }
    setAppSettingsOpen(false);
    if (location.kind === "chat") {
      if (location.selectedId) {
        selectBot(location.selectedId);
      } else {
        setSelectedId(null);
        setRoutinesOpen(false);
        setWorkspaceView({ kind: "agent", providerId: "", projectId: "", databaseId: "", spaceId: "" });
      }
      return;
    }
    if (location.selectedId && botsRef.current.some((bot) => bot.id === location.selectedId)) setSelectedId(location.selectedId);
    setInspectorOpen(false);
    if (location.kind === "routines") {
      openRoutinesPage();
      return;
    }
    setRoutinesOpen(false);
    const { kind, providerId, projectId, databaseId, recordId, spaceId } = location;
    setWorkspaceView({ kind, providerId, projectId, databaseId, recordId, spaceId });
  }

  function stepWindowNavigation(delta) {
    const step = stepNavigation(navigationHistoryRef.current, delta, navigationLocationAvailable);
    if (!step) return;
    navigationHistoryRef.current = step.history;
    setNavigationHistory(step.history);
    applyNavigationLocation(step.location);
  }

  stepWindowNavigationRef.current = stepWindowNavigation;

  /** Folders in keyboard order: Agent, pinned folders, then the rest by when they were first opened. */
  function placeKeyboardOrder() {
    return placeShortcutOrder(sidebarPlaces, { agentId: primaryAgent?.id || null, pinnedIds: preferences.pinnedCodebaseIds });
  }

  function stepThread(delta) {
    const entry = stepSidebarThread(currentPlace, liveCodebases, {
      selectedId: viewingAgentWorkspace ? selected?.id : null,
      readExemptId,
      heldUnreadPlaceId,
    }, delta, threadFolderOrderRef.current);
    if (!entry) return;
    threadFolderOrderRef.current = { placeId: entry.placeId, order: entry.order };
    openFolderThread(entry.placeId, entry.thread);
    requestAnimationFrame(() => {
      sidebarRef.current?.querySelector(".codebase-thread.is-selected")?.scrollIntoView({ block: "nearest" });
    });
  }

  /** Cmd+1 to 9: that folder; 9 is the last. */
  function jumpToFolder(digit) {
    const place = placeAtShortcut(placeKeyboardOrder(), digit);
    if (place && place.id !== currentPlace?.id) switchCodebase(place.id);
  }

  /**
   * Cmd+Left/Right: the previous or next thread that needs the user, in any folder.
   * The last stop is remembered, so a thread that drops out once read does not send
   * the next press back to the top of the queue.
   */
  function stepNeedsYouThread(delta) {
    const openPlaceId = viewingAgentWorkspace ? selected?.id || null : null;
    const queue = needsYouQueue(sidebarPlaces, { selectedId: readExemptId, now: new Date() });
    const anchor = needsYouAnchorRef.current?.placeId === openPlaceId ? needsYouAnchorRef.current : null;
    const entry = stepNeedsYou(queue, { placeId: openPlaceId, threadId: LIVE_THREAD_ID }, delta, anchor);
    if (!entry) {
      flashNotice({ title: "Nothing needs you" });
      return;
    }
    needsYouAnchorRef.current = { placeId: entry.placeId, reason: entry.reason, timestamp: entry.thread.timestamp };
    openFolderThread(entry.placeId, entry.thread);
  }

  placeShortcutsRef.current = { stepThread, jumpToFolder, stepNeedsYouThread };

  useEffect(() => {
    if (!hydrated) return undefined;
    function resetThreadOrder() {
      threadFolderOrderRef.current = null;
    }
    function handleKeyDown(event) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.repeat || event.defaultPrevented || event.isComposing) return;
      const key = event.key.toLowerCase();
      if (event.shiftKey) {
        if (key === "d") {
          event.preventDefault();
          menuHandlerRef.current?.({ type: "archive-thread" });
        }
        return;
      }
      if (/^[1-9]$/.test(event.key)) {
        event.preventDefault();
        placeShortcutsRef.current?.jumpToFolder(Number(event.key));
        return;
      }
      if (event.key.startsWith("Arrow") && !editingText(event.target)) {
        event.preventDefault();
        if (event.key === "ArrowUp" || event.key === "ArrowDown") placeShortcutsRef.current?.stepThread(event.key === "ArrowUp" ? -1 : 1);
        else placeShortcutsRef.current?.stepNeedsYouThread(event.key === "ArrowLeft" ? -1 : 1);
        return;
      }
      if (event.key === "[" || event.key === "]") {
        event.preventDefault();
        stepWindowNavigationRef.current?.(event.key === "[" ? -1 : 1);
        return;
      }
      if (key === "b") {
        event.preventDefault();
        toggleCodeBrowserRef.current?.();
        return;
      }
      if (key === "t") {
        event.preventDefault();
        toggleCodeTerminalRef.current?.();
        return;
      }
      if (key === "f") {
        event.preventDefault();
        toggleCodeFilesRef.current?.();
        return;
      }
      if (key === "p") {
        event.preventDefault();
        runCommitPushRef.current?.();
      }
    }
    window.addEventListener("pointerdown", resetThreadOrder, true);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", resetThreadOrder, true);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [hydrated]);

  function restoreCodePaneInspector(pane) {
    if (pane?.inspectorOpen && (pane.tabs?.length || isCodePaneTab(pane.activeTab))) {
      setInspectorOpen(true);
      setInspectorMode(pane.activeTab || visibleCodePaneTabs(pane.tabs, pane.activeTab)[0] || "browser");
      return;
    }
    setInspectorOpen(false);
  }

  function openCodebase(codebaseId) {
    const codebase = botsRef.current.find((bot) => bot.id === codebaseId);
    if (!isCodebase(codebase)) return;
    updateBot(codebaseId, (current) => ({ ...current, lastOpenedAt: Date.now() }));
    if (inspectorOpen && !isCodePaneTab(inspectorMode)) setInspectorOpen(false);
    selectBot(codebaseId);
    restoreCodePaneInspector(getCodePane(codePanesRef.current, paneThreadKey(codebaseId)));
  }

  /**
   * Switch the sidebar to another codebase. The picker and the codebase rows
   * change at once; only the new codebase's threads animate, rising in.
   */
  /** Switching folders, by any route, opens that folder's most recent thread; one with no threads opens a new chat. */
  function switchCodebase(codebaseId) {
    setCodebasePickerOpen(false);
    setCodebasePickerQuery("");
    const place = botsRef.current.find((bot) => bot.id === codebaseId);
    const latest = mostRecentThread(codebaseThreads(place, new Date(), viewingAgentWorkspace ? selected?.id || null : null));
    snapPanelForSwitch();
    if (latest) {
      openFolderThread(codebaseId, latest);
      return;
    }
    openPlace(codebaseId);
  }

  function addCodebaseFromPath(path) {
    const folder = String(path || "").trim();
    if (!folder) return;
    const existing = findCodebaseByPath(botsRef.current, folder);
    if (existing) {
      openCodebase(existing.id);
      return;
    }
    const codebase = createCodebaseRecord(folder, {
      createTeammateRecord,
      id: makeId("codebase"),
      existingCount: botsRef.current.length,
      notifications: preferences.notifyCompleted,
    });
    setBots((current) => [...current, codebase]);
    setExpandedThreadBotId(null);
    selectBot(codebase.id);
    window.outpost?.pushRecentFolder?.(folder).catch(() => {});
  }

  async function openCodebaseFolder() {
    setCodebasePickerOpen(false);
    const picked = await pickCodebaseFolder();
    if (picked.needsPath) {
      setCodebaseFolderPrompt({ open: true, path: "", error: picked.error || "", saving: false });
      return;
    }
    if (!picked.path) return;
    addCodebaseFromPath(picked.path);
  }

  /**
   * Points a folder entry at another folder on disk. The id stays, so its
   * threads, routines, Project link, pin, group and order carry over, and the
   * next run in any of its threads uses the new folder. Returns an error
   * message, or "" when the entry now points at `path`.
   */
  function relinkCodebase(codebaseId, path) {
    const codebase = botsRef.current.find((bot) => bot.id === codebaseId);
    if (!isCodebase(codebase)) return "That folder is no longer in the sidebar.";
    const folder = normalizeFolderPath(path);
    if (!folder) return "Choose a folder.";
    const conflict = codebaseFolderConflict(codebaseList(botsRef.current), codebaseId, folder);
    if (conflict) return codebaseFolderConflictMessage(conflict, folder);
    if (normalizeFolderPath(codebase.workspace) === folder) return "";
    updateBot(codebaseId, (current) => changeCodebaseFolder(current, folder));
    window.outpost?.pushRecentFolder?.(folder).catch(() => {});
    return "";
  }

  function reportCodebaseRelink(folder, error) {
    if (error) flashNotice({ tone: "error", title: "Folder not changed", detail: error });
    else flashNotice({ tone: "success", title: "Folder changed", detail: shortenCodebasePath(normalizeFolderPath(folder), homeDirectory) });
  }

  /** "Change folder…": the native picker opens beside the current folder, which may no longer exist. */
  async function changeCodebaseFolderFromPicker(codebaseId) {
    const codebase = botsRef.current.find((bot) => bot.id === codebaseId);
    if (!isCodebase(codebase)) return;
    const picked = await pickCodebaseFolder({ defaultPath: parentFolder(codebase.workspace), message: `Choose the new folder for ${codebase.name}.` });
    if (picked.needsPath) {
      setCodebaseFolderPrompt({ open: true, path: codebase.workspace, error: picked.error || "", saving: false, relinkId: codebaseId });
      return;
    }
    if (!picked.path) return;
    reportCodebaseRelink(picked.path, relinkCodebase(codebaseId, picked.path));
  }

  async function submitCodebaseFolder(event) {
    event?.preventDefault();
    const typed = codebaseFolderPrompt.path;
    const relinkId = codebaseFolderPrompt.relinkId || "";
    setCodebaseFolderPrompt((current) => ({ ...current, saving: true, error: "" }));
    try {
      const resolved = await resolveTypedCodebaseFolder(typed);
      if (relinkId) {
        const error = relinkCodebase(relinkId, resolved.path);
        if (error) throw new Error(error);
        reportCodebaseRelink(resolved.path, "");
      } else {
        addCodebaseFromPath(resolved.path);
      }
      setCodebaseFolderPrompt({ open: false, path: "", error: "", saving: false });
    } catch (error) {
      setCodebaseFolderPrompt((current) => ({ ...current, saving: false, error: error.message || "That folder could not be opened." }));
    }
  }

  async function startCodebaseThread(codebaseId) {
    const codebase = botsRef.current.find((bot) => bot.id === codebaseId);
    if (!isCodebase(codebase) && !isPrimaryAgent(codebase)) return;
    if (hasLiveChat(codebase)) await clearBotChat(codebaseId);
    openPlace(codebaseId);
  }

  /** Opens a sidebar place: a codebase with its panes, or the Agent chat. */
  function openPlace(placeId) {
    const place = botsRef.current.find((bot) => bot.id === placeId);
    if (isCodebase(place)) openCodebase(placeId);
    else if (place) selectBot(placeId);
  }

  function removeCodebase(codebaseId) {
    const codebase = botsRef.current.find((bot) => bot.id === codebaseId);
    if (!isCodebase(codebase)) return;
    void stopConversationRun(codebase);
    runningParkedThreads(codebase).forEach((thread) => { void stopParkedThreadRun(codebaseId, thread); });
    setCodePanes((panes) => dropCodebasePanes(panes, codebaseId));
    setCodebaseOrder((current) => current.filter((id) => id !== codebaseId));
    setCodebaseGroupAssignments((current) => {
      const next = { ...current };
      delete next[codebaseId];
      return next;
    });
    const nextBots = botsRef.current.filter((bot) => bot.id !== codebaseId);
    const nextSelected = codebaseList(nextBots)[0]?.id || null;
    cleanupDeletedTeammate(codebaseId, nextBots, nextSelected);
  }

  async function nameCodebaseCommit(path, files) {
    const diff = await gitDiff({ path });
    const named = await nameCommit({ path, files, patch: diff?.ok ? diff.patch || "" : "" });
    return named?.message || fallbackCommitMessage(files);
  }

  function finishCodeGitAction({ error = "", notice = "", toast = null }) {
    setCodeGitAction({ kind: "", error, notice, toast });
    if (gitToastTimerRef.current) clearTimeout(gitToastTimerRef.current);
    gitToastTimerRef.current = setTimeout(() => {
      gitToastTimerRef.current = null;
      setCodeGitAction({ kind: "", error: "", notice: "" });
    }, gitToastDurationMs(error || (toast?.tone === "error" ? toast.detail : "")));
  }

  /** Whether a cloud thread's merge may go on: asks first when its machine has files the merge would lose. */
  async function confirmCloudMerge(worktree) {
    let files = [];
    let problem = "";
    try { files = await cloudIgnoredFiles(worktree.root); } catch (error) { problem = error.message; }
    if (!files.length && !problem) return true;
    return new Promise((resolve) => {
      const answer = (merge) => { setCloudMergeWarning(null); resolve(merge); };
      setCloudMergeWarning({ base: worktree.base, files, problem, onCancel: () => answer(false), onMerge: () => answer(true) });
    });
  }

  /**
   * Finishes the open thread's branch: commits what is left, brings in the
   * latest base, merges, and removes the branch and its worktree. Conflicts go
   * to the thread's agent, which resolves them inside the worktree.
   */
  async function mergeSelectedBranch() {
    const worktree = selectedWorktree;
    const botId = selected?.id;
    if (!worktree || !botId || codeGitAction.kind) return;
    if (isRunningStatus(selected.status)) {
      flashNotice({ tone: "neutral", title: "This thread is still working", detail: `Merge into ${worktree.base} when it finishes.` });
      return;
    }
    try {
      if (worktree.cloud) {
        setCodeGitAction({ kind: "merge-check", error: "", notice: "" });
        if (!await confirmCloudMerge(worktree)) {
          setCodeGitAction({ kind: "", error: "", notice: "" });
          return;
        }
      }
      setCodeGitAction({ kind: "merge", error: "", notice: "" });
      const status = await gitStatus({ path: worktree.root });
      const files = status?.ok ? status.files || [] : [];
      const message = files.length ? await nameCodebaseCommit(worktree.root, files) : "";
      const result = await mergeThreadWorktree({ worktree, message });
      if (!result?.ok) throw new Error(result?.error || "Could not merge this branch.");
      if (!result.merged) {
        const count = result.conflicts.length;
        finishCodeGitAction({ notice: `Conflicts with ${worktree.base}`, toast: { tone: "neutral", title: `${count} ${count === 1 ? "file conflicts" : "files conflict"} with ${worktree.base}`, detail: "The agent is resolving them. Merge again when it finishes." } });
        const origin = botsRef.current.find((bot) => bot.id === botId);
        if (origin && threadWorktree(origin)?.root === worktree.root && !isRunningStatus(origin.status)) {
          void startMessageRun(origin, { id: makeId("merge"), text: `Resolve the merge conflicts with ${worktree.base}`, prompt: mergeConflictPrompt({ base: worktree.base, conflicts: result.conflicts }), time: "Now", attachments: [], images: [] });
        }
        return;
      }
      const place = mergedPlaceNote(botsRef.current.find((bot) => bot.id === botId), worktree);
      updateBot(botId, (bot) => releaseThreadWorktree(bot, worktree.root, { base: worktree.base }));
      const merged = result.commits ? `${result.commits} ${result.commits === 1 ? "commit" : "commits"} from ${worktree.branch}. The branch is removed.` : "The branch had nothing to merge and is removed.";
      finishCodeGitAction({ notice: `Merged into ${worktree.base}`, toast: { tone: "success", title: `Merged into ${worktree.base}`, detail: [merged, place].filter(Boolean).join(" ") } });
    } catch (error) {
      const message = error.message || "Could not merge this branch.";
      finishCodeGitAction({ error: message, toast: { tone: "error", title: "Could not merge", detail: message } });
    }
  }

  /** Moves the open thread between this Mac and the cloud. Its cloud machine is deleted once its files are here. */
  async function moveSelectedThread(toCloud) {
    const worktree = selectedWorktree;
    const botId = selected?.id;
    if (!botId) return;
    if (worktree?.cloud && !toCloud) {
      try { await deleteCloudMachine(worktree.root); } catch (error) {
        flashNotice({ tone: "error", title: "Could not move this thread to your Mac", detail: error.message });
        return;
      }
    }
    updateBot(botId, (bot) => (threadWorktree(bot)?.root === worktree?.root ? moveThread(bot, toCloud) : bot));
  }

  /** Throws away the open thread's branch and its worktree. The Git menu asks twice before calling this. */
  async function discardSelectedBranch() {
    const worktree = selectedWorktree;
    const botId = selected?.id;
    if (!worktree || !botId || codeGitAction.kind) return;
    if (isRunningStatus(selected.status)) {
      flashNotice({ tone: "neutral", title: "This thread is still working", detail: "Stop the run before discarding its branch." });
      return;
    }
    setCodeGitAction({ kind: "discard-branch", error: "", notice: "" });
    const result = await removeThreadWorktree({ worktree, discard: true });
    if (!result?.ok) {
      finishCodeGitAction({ error: result?.error || "Could not discard this branch.", toast: { tone: "error", title: "Could not discard the branch", detail: result?.error || "" } });
      return;
    }
    updateBot(botId, (bot) => releaseThreadWorktree(bot, worktree.root, { base: worktree.base }));
    finishCodeGitAction({ notice: `Discarded ${worktree.branch}`, toast: { tone: "neutral", title: "Branch discarded", detail: `${worktree.branch} and its changes are gone.` } });
  }

  /**
   * A thread cannot be closed around a branch: one with nothing to merge is
   * removed, and one with work has to be merged or discarded first. Returns
   * whether the thread may close.
   */
  async function settleThreadBranch(botId, thread) {
    const worktree = threadWorktree(thread);
    if (!worktree) return true;
    const result = await removeThreadWorktree({ worktree });
    if (result?.ok || result?.code === "MISSING_FOLDER") {
      updateBot(botId, (bot) => releaseThreadWorktree(bot, worktree.root, { base: worktree.base }));
      return true;
    }
    flashNotice(result?.code === "UNMERGED_WORK"
      ? { tone: "neutral", title: `${worktree.branch} has work that is not merged`, detail: `Merge it into ${worktree.base} or discard the branch from the Git menu, then close the thread.` }
      : { tone: "error", title: "Could not remove this thread's branch", detail: result?.error || "" });
    return false;
  }

  /**
   * Runs a Code git action. The header button remembers the chosen action;
   * Cmd+P passes `rememberAction: false` and a fresh status so the shortcut
   * never changes the button and shows its own progress toast.
   */
  async function runCodeGitAction(actionId, { status: freshStatus = null, rememberAction = true, showProgress = false } = {}) {
    const path = selectedFolder;
    const status = freshStatus || liveGit.status;
    const files = status?.files || [];
    const action = resolveCodeGitAction(actionId);
    if (!path || codeGitAction.kind) return;
    if (rememberAction) setPreferences((current) => ({ ...current, codeGitAction: action.id }));
    if (gitToastTimerRef.current) {
      clearTimeout(gitToastTimerRef.current);
      gitToastTimerRef.current = null;
    }
    setCodeGitAction({ kind: action.id, error: "", notice: "", progress: showProgress ? commitPushProgressToast(status) : null });
    const notes = [];
    const commitPush = action.id === "commit-push";
    let committed = null;
    let pushed = null;
    let stage = "commit";
    try {
      let message = "";
      if (action.createBranch || (action.commit && files.length)) {
        message = files.length
          ? await nameCodebaseCommit(path, files)
          : status?.lastCommit?.subject || `Work on ${status?.branch?.name || "changes"}`;
      }
      if (action.createBranch) {
        const created = await gitCreateBranch({ path, name: branchNameFromMessage(message) });
        if (!created?.ok) throw new Error(created?.error || "Could not create a branch.");
        notes.push(`Created ${created.branch}`);
      }
      if (action.commit && files.length) {
        if (!message) throw new Error("Could not write a commit message.");
        const result = await gitCommit({ path, message, files: files.map((file) => file.path) });
        if (!result?.ok) throw new Error(result?.error || "Commit failed.");
        committed = { hash: result.hash, message };
        notes.push(`Committed ${result.hash}`);
      }
      if (action.push || action.pullRequest) {
        stage = "push";
        pushed = await gitPush({ path });
        if (!pushed?.ok) throw new Error(pushed?.error || "Push failed.");
        notes.push(`Pushed to ${pushed.upstream}`);
      }
      if (action.pullRequest) {
        const pull = await gitCreatePullRequest({ path, title: message || status?.lastCommit?.subject || "Update" });
        if (!pull?.ok) throw new Error(pull?.error || "Could not create a pull request.");
        notes.push(pull.url || "Opened a pull request");
      }
      finishCodeGitAction({
        error: "",
        notice: notes.join(" · ") || `${action.label} finished`,
        toast: commitPush ? commitPushResultToast({ commit: committed, push: pushed, aheadBefore: status?.branch?.ahead, branch: status?.branch }) : null,
      });
      await liveGit.refresh({ silent: true });
    } catch (error) {
      const message = error.message || "Git action failed.";
      finishCodeGitAction({
        error: message,
        notice: notes.join(" · "),
        toast: commitPush ? commitPushResultToast({ commit: committed, branch: status?.branch, stage, error: message }) : null,
      });
      await liveGit.refresh({ silent: true });
    }
  }

  function openCodePane(tab, codebaseId = selected?.id, patch = {}) {
    const owner = botsRef.current.find((bot) => bot.id === codebaseId);
    const key = paneKeyFor(owner);
    if (!isCodePaneTab(tab) || !key) return;
    // Agent chats host Browser, launcher, and database tabs; folders host every kind.
    if (!paneHostsTab(tab, { codebase: isCodebase(owner) })) return;
    if (codePaneTabKind(tab) === "browser") widenPaneForBrowser();
    else widenPaneToHalf();
    // An empty launcher on screen turns into whatever tool opens next, from any control.
    const launcherTab = activeLauncherTab(key, tab);
    setCodePanes((panes) => patchCodePane(panes, key, (pane) => ({
      tabs: launcherTab ? replaceCodePaneTab(pane.tabs, launcherTab, tab) : openCodePaneTab(pane.tabs, tab),
      inspectorOpen: true,
      activeTab: tab,
      ...(typeof patch === "function" ? patch(pane) : patch),
    })));
    setInspectorMode(tab);
    setEditingRoutineId(null);
    setInspectorOpen(true);
  }

  /** Kind-level openers land on that kind's current or first tab, or start one. */
  function codePaneTabOfKind(kind, codebaseId = selected?.id) {
    const pane = getCodePane(codePanesRef.current, paneKeyFor(botsRef.current.find((bot) => bot.id === codebaseId)));
    return codePaneTabForKind(pane.tabs, kind, codebaseId === selected?.id ? inspectorMode : pane.activeTab);
  }

  function openCodePaneKind(kind, codebaseId = selected?.id) {
    openCodePane(codePaneTabOfKind(kind, codebaseId), codebaseId);
  }

  function openCodeBrowserUrl(url, codebaseId = selected?.id) {
    const tab = codePaneTabOfKind("browser", codebaseId);
    openCodePane(tab, codebaseId, (pane) => codePaneBrowserUrlPatch(pane, tab, url));
  }

  /**
   * A local preview link selects its live tab. Other links use a new tab or
   * the selected Browser tab when it is blank. Cmd-click (Ctrl elsewhere) and chats
   * without a Browser open the default browser instead.
   */
  function openChatLink(href, event) {
    const owner = selected && (isCodebase(selected) || isWorkConversation(selected)) ? selected : null;
    const openExternally = (url) => { openExternal(url).catch(() => {}); };
    openTerminalLink(href, event, {
      openInApp: (url) => {
        if (!owner) return openExternally(url);
        const key = paneKeyFor(owner);
        const pane = getCodePane(codePanesRef.current, key);
        const locations = browserTabLocations(pane.browserUrls, browserLocations, key);
        const { tab, patch } = codePaneInlineLink(pane, url, { locations });
        openCodePane(tab, owner.id, patch);
      },
      openExternally,
    });
  }

  /** Leaves Settings for the current Work or Code chat (or the Work agent) and opens `url` in its browser pane. */
  function openUrlInOutpostBrowser(url) {
    const owner = selected && (isCodebase(selected) || isWorkConversation(selected))
      ? selected
      : botsRef.current.find((bot) => isWorkConversation(bot));
    if (!owner) return;
    setSelectedId(owner.id);
    setWorkspaceView({ kind: "agent", providerId: "", projectId: "", databaseId: "", spaceId: "" });
    setAppSettingsOpen(false);
    setRoutinesOpen(false);
    setPreferences((previous) => ({ ...previous, appMode: isCodebase(owner) ? "code" : "work" }));
    openCodeBrowserUrl(url, owner.id);
  }

  /**
   * Opens a browser page inline in a run's Code pane so the user can watch it
   * work. Returns false when no pane can host it.
   */
  function openAgentBrowser({ requestId, scope, url, group, foreground = false, openerWebContentsId }) {
    const owners = botsRef.current.filter((bot) => isCodebase(bot) || isWorkConversation(bot));
    const scopeKey = codePaneKeyForBrowserScope(codePanesRef.current, scope, {
      ownerIds: owners.map((bot) => bot.id),
      liveKey: (id) => paneKeyFor(owners.find((bot) => bot.id === id)),
    });
    const key = scopeKey;
    if (!key) return false;
    const pane = getCodePane(codePanesRef.current, key);
    // Follow the first open only when there is no selection to interrupt.
    const running = pane.tabs.some((tab) => browserAgentRuns[`${key}|${tab}`]);
    const background = !foreground && (pane.inspectorOpen || running);
    const source = openerWebContentsId && guestPaneTab(openerWebContentsId);
    const { tab, patch } = source?.key === key && pane.tabs.includes(source.tab)
      ? codePaneInlineLink(pane, url, { opener: source.tab, background })
      : codePaneAgentBrowserTab(pane, url, { background, group });
    agentBrowserTabsRef.current.set(`${key}|${tab}`, requestId);
    // Parallel opens can arrive before React renders. Reserve the tab id now.
    flushSync(() => setCodePanes(panes => patchCodePane(panes, key, patch)));
    if (background || (!foreground && key === paneKeyFor(selected) && inspectorOpen)) return true;
    if (key === paneKeyFor(selected) && !appSettingsOpen && !routinesOpen) {
      widenPaneForBrowser();
      setInspectorMode(tab);
      setEditingRoutineId(null);
      setInspectorOpen(true);
    }
    return true;
  }
  openAgentBrowserRef.current = openAgentBrowser;

  /**
   * A browser that comes into view opens the pane at its widest, leaving the
   * workspace its minimum width. A browser already on screen keeps the width
   * the user dragged it to.
   */
  /**
   * Side-panel tabs open as an even split with the chat: half of the room
   * beside the sidebar. A panel already at least that wide keeps its width.
   */
  function widenPaneToHalf() {
    const sidebar = sidebarCollapsed ? 0 : paneWidth(sidebarRef.current, preferences.columnWidths?.sidebar);
    const half = Math.round((viewportWidth - sidebar) / 2);
    if (inspectorVisible && paneWidth(inspectorRef.current, 0) >= half - 4) return;
    setColumnWidth("canvasInspector", clampColumnWidth(half, { column: "inspector", canvas: true, viewportWidth, otherFixed: sidebar }));
  }

  function widenPaneForBrowser() {
    if (inspectorOpen && codePaneTabKind(inspectorMode) === "browser") return;
    setColumnWidth("canvasInspector", widestColumnWidth("inspector", {
      canvas: true,
      viewportWidth,
      otherFixed: sidebarCollapsed ? 0 : paneWidth(sidebarRef.current, preferences.columnWidths?.sidebar),
    }));
  }

  /** The pane key and tab that host an Electron browser guest. */
  function guestPaneTab(webContentsId) {
    const page = [...document.querySelectorAll(".code-pane__page--browser webview")].find((node) => {
      try { return node.getWebContentsId() === webContentsId; } catch { return false; }
    })?.closest("[data-code-pane-tab]");
    return { key: page?.dataset.codePaneKey || "", tab: page?.dataset.codePaneTab || "" };
  }

  /** Browser context-menu links and searches open next to their source. */
  function openBrowserTabInPane(key, opener, url) {
    if (!key || !url) return;
    const { tab, patch } = codePaneInlineLink(getCodePane(codePanesRef.current, key), url, { opener });
    setCodePanes((panes) => patchCodePane(panes, key, patch));
    if (key === paneKeyFor(selected) && !appSettingsOpen && !routinesOpen) {
      setInspectorMode(tab);
      setEditingRoutineId(null);
      setInspectorOpen(true);
    }
  }

  /** Closes the pane tab that hosts an agent-opened inline page. */
  function closeAgentBrowser(webContentsId) {
    const { key, tab } = guestPaneTab(webContentsId);
    closeAgentBrowserTab(key, tab);
  }
  closeAgentBrowserRef.current = closeAgentBrowser;

  /** Closing a background tab leaves the current selection and pane visibility alone. */
  function closeAgentBrowserTab(key, tab) {
    if (!key || !tab) return;
    agentBrowserTabsRef.current.delete(`${key}|${tab}`);
    const pane = getCodePane(codePanesRef.current, key);
    const selectedPane = key === paneKeyFor(selected);
    const next = nextCodePaneTabAfterAgentClose(pane, tab, selectedPane ? inspectorMode : pane.activeTab,
      candidate => agentBrowserTabsRef.current.has(`${key}|${candidate}`));
    const remaining = closeCodePaneTab(pane.tabs, tab);
    if (next) {
      setCodePanes((panes) => patchCodePane(panes, key, { tabs: remaining, activeTab: next }));
      if (selectedPane && inspectorMode === tab) setInspectorMode(next);
      return;
    }
    if (selectedPane && !remaining.length) {
      closeCodePaneTabView(tab);
      return;
    }
    const resting = nextCodePaneTab(pane.tabs, tab, pane.activeTab);
    setCodePanes((panes) => patchCodePane(panes, key, { tabs: remaining, inspectorOpen: false, activeTab: resting }));
    if (selectedPane) {
      setInspectorMode(resting);
      closeInspector();
    }
  }

  // A whole folder may share a pane. Never let a parked chat interrupt the live one.
  showBrowserPreviewRef.current = (key, tab, sandbox) => {
    if (!key || !tab || key !== paneKeyFor(selected) || selected?.messages?.[0]?.id !== sandbox
      || !viewingAgentWorkspace || appSettingsOpen || routinesOpen) return;
    if (!getCodePane(codePanesRef.current, key).tabs.includes(tab)) return;
    openCodePane(tab, selected.id, pane => previewSelection(pane, tab));
  };

  /** Only explicit focus requests change an existing web tab during browsing. */
  function focusAgentBrowserTab(key, tab) {
    const pane = getCodePane(codePanesRef.current, key);
    if (!key || !pane.tabs.includes(tab)) return false;
    if (!pane.inspectorOpen || pane.activeTab !== tab) setCodePanes((panes) => patchCodePane(panes, key, { inspectorOpen: true, activeTab: tab }));
    if (key === paneKeyFor(selected) && !appSettingsOpen && !routinesOpen && (!inspectorOpen || inspectorMode !== tab)) {
      setInspectorMode(tab);
      setEditingRoutineId(null);
      setInspectorOpen(true);
    }
    return true;
  }
  function groupAgentPages(pages, group) {
    setCodePanes(panes => {
      let next = panes;
      for (const key of new Set(pages.map(page => page.key))) {
        if (!next[key]) continue;
        const tabs = pages.filter(page => page.key === key).map(page => page.tab);
        next = patchCodePane(next, key, pane => ({ browserGroups: groupBrowserTabs(pane, tabs, group) }));
      }
      return next;
    });
  }

  /** Web build: the dev server's headless agent tabs open, surface and close panes here. */
  webAgentBrowserEventRef.current = (message) => {
    if (message.type === "group") {
      const pages = [...agentBrowserTabsRef.current].filter(([, id]) => message.tabIds.includes(id)).map(([location]) => {
        const [key, tab] = location.split("|");
        return { key, tab };
      });
      groupAgentPages(pages, message.group);
      return;
    }
    const entry = [...agentBrowserTabsRef.current].find(([, id]) => id === message.tabId);
    const [key = "", tab = ""] = entry ? entry[0].split("|") : [];
    if (message.type === "preview") {
      showBrowserPreviewRef.current(key, tab, message.sandbox);
      return;
    }
    if (message.type === "close") {
      flushSync(() => closeAgentBrowserTab(key, tab));
      return;
    }
    if (message.type === "open") {
      // Replayed tabs after a reload wait for the agent's next action to reappear.
      if (!entry && !message.replay) openAgentBrowser({ requestId: message.tabId, scope: message.scope, url: message.url, group: message.group });
      return;
    }
    if (message.type !== "activity" && message.type !== "focus") return;
    if (entry && message.type === "activity" && getCodePane(codePanesRef.current, key).tabs.includes(tab)) return;
    if (entry && message.type === "focus" && focusAgentBrowserTab(key, tab)) return;
    if (entry) agentBrowserTabsRef.current.delete(entry[0]);
    openAgentBrowser({ requestId: message.tabId, scope: message.scope, url: message.url, group: message.group, foreground: message.type === "focus" });
  };

  /** Open in: the folder in Finder, an editor, or a terminal, whichever of those apps are installed. */
  function openInMenuItems(folderPath) {
    return localApps.map((localApp) => ({
      id: `open-in-${localApp.id}`,
      label: localApp.name,
      icon: localAppIconComponent(localApp),
      onSelect: () => openLocalPathWith({ path: folderPath, editorId: localApp.id }),
    }));
  }

  /**
   * Link a folder to one Project, create a new one and link it, switch it, or
   * unlink it. The details card's ... and the sidebar folder menu share this.
   */
  function projectLinkMenuItems(codebase) {
    const canCreate = Boolean(projectCreateTarget());
    if (!isCodebase(codebase) || (!visibleWorkspaceProjects.length && !codebase.projectLink && !canCreate)) return [];
    const current = normalizeProjectLink(codebase.projectLink);
    return [
      ...visibleWorkspaceProjects.map((project) => {
        const linked = sameProject(current, normalizeProjectLink(project));
        return {
          id: `project-${project.providerId}-${project.id}`,
          label: project.name,
          checked: linked,
          onSelect: () => { if (!linked) linkCodebaseProject(codebase.id, project); },
        };
      }),
      ...(canCreate ? [{
        id: "new-project",
        label: `New ${projectSingular}…`,
        icon: Plus,
        pinned: true,
        queryLabel: (name) => `New ${projectSingular} “${name}”…`,
        onSelect: (name = "") => setProjectCreateDraft({ codebaseId: codebase.id, name, busy: false, error: "" }),
      }] : []),
      ...(codebase.projectLink ? [{
        id: "no-project",
        label: `Unlink ${projectSingular}`,
        icon: LinkBreak,
        pinned: true,
        onSelect: () => linkCodebaseProject(codebase.id, null),
      }] : []),
    ];
  }

  /** The workspace and Project database a new Project is created in, or null when none is connected. */
  function projectCreateTarget() {
    const catalog = workspaceProviderState.workspaces.find((workspace) => workspace.projectDatabase) || null;
    const database = catalog?.projectDatabase || null;
    const providerId = catalog?.providerId || database?.providerId || "";
    const identifier = database?.slug || database?.id || "";
    return providerId && identifier ? { providerId, database, identifier } : null;
  }

  async function submitCreateProject() {
    const draft = projectCreateDraft;
    const title = draft?.name?.trim();
    const target = projectCreateTarget();
    if (!draft || !title || draft.busy) return;
    if (!target) {
      setProjectCreateDraft((current) => current ? { ...current, error: `Could not create that ${projectSingular}.` } : current);
      return;
    }
    setProjectCreateDraft((current) => current ? { ...current, busy: true, error: "" } : current);
    try {
      const payload = await createDatabaseRecord(target.providerId, target.identifier, {
        title,
        data: requiredSelectDefaults(target.database),
      });
      const record = payload.record || {};
      if (!record.id) throw new Error(`Could not create that ${projectSingular}.`);
      const created = { id: record.id, providerId: target.providerId, name: record.title || title, database: target.database };
      linkCodebaseProject(draft.codebaseId, created);
      setProjectCreateDraft(null);
      refreshWorkspaceProviders();
    } catch (caught) {
      setProjectCreateDraft((current) => current ? { ...current, busy: false, error: caught.message || "Could not create that." } : current);
    }
  }

  /**
   * The header ... menu holds everything about this chat that is not a panel
   * tool: the thread (Rename, Pin, Fork from the latest finished reply, Copy
   * branch name) and, in a folder chat, the folder (Open in, Copy path, Pin
   * folder), then Close. Tools live in the + menus; the linked Project lives in
   * the details card.
   */
  function threadMenuItems() {
    if (!selected || isGroupConversation(selected)) return [];
    const folder = selectedFolder;
    const live = hasLiveChat(selected);
    const folderPinned = (preferences.pinnedCodebaseIds || []).includes(selected.id);
    const folderItems = folder ? [
      ...(localApps.length ? [{ id: "open-in", label: "Open in", icon: ArrowSquareOut, submenu: openInMenuItems(folder) }] : []),
      { id: "copy-path", label: "Copy path", icon: CopySimple, onSelect: () => copyText(folder) },
      { id: "pin-folder", label: folderPinned ? "Unpin folder" : "Pin folder", icon: PushPin, onSelect: () => toggleCodebasePin(selected.id) },
    ].map((item, index) => (index === 0 && live ? { ...item, separatorBefore: true } : item)) : [];
    if (!live) return folderItems;
    const thread = codebaseThreads(selected, new Date(), selected.id).find((entry) => entry.current);
    const title = currentChatTitle(selected, selected.name);
    const forkFrom = [...(selected.messages || [])].reverse().find((message) => canBranchFromMessage(selected, message));
    const branch = thread?.branch || (isCodebase(selected) ? liveGitBranch : "");
    return [
      { id: "rename", label: "Rename…", icon: PencilSimple, onSelect: () => setThreadRenameDraft({ botId: selected.id, threadId: LIVE_THREAD_ID, name: title }) },
      { id: "pin", label: thread?.pinned ? "Unpin" : "Pin", icon: PushPin, onSelect: () => pinParkedBotChat(selected.id, LIVE_THREAD_ID) },
      { id: "fork", label: "Fork", icon: GitFork, disabled: !forkFrom, onSelect: () => forkFrom && branchBotChat(forkFrom.id) },
      ...(branch ? [{ id: "copy-branch", label: "Copy branch name", icon: GitBranch, onSelect: () => copyText(branch) }] : []),
      ...folderItems,
      { id: "archive", label: "Mark as done", icon: Check, separatorBefore: true, hint: "⇧⌘D", disabled: isRunningStatus(selected.status), onSelect: () => archiveCurrentThread() },
    ];
  }

  /**
   * The + menu in the header and the side panel's tab bar: every tool this chat
   * can open, then the linked Project's databases (every Project for Agent).
   * Terminal, Files, and Browser open a fresh tab; Changes and Canvases focus theirs.
   */
  function paneToolMenuItems() {
    const folder = isCodebase(selected);
    const tool = (id, label, icon, onSelect) => ({ id, label, icon, onSelect });
    const tools = folder ? [
      tool("changes", "Changes", GitDiff, () => openCodePane("changes")),
      tool("terminal", "Terminal", TerminalWindow, () => addCodePaneTab("terminal")),
      tool("files", "Files", FolderOpen, () => addCodePaneTab("files")),
      tool("browser", "Browser", Globe, () => addCodePaneTab("browser")),
      tool("canvas", "Canvases", Stack, () => openCodePane("canvas")),
    ] : [tool("browser", "Browser", Globe, () => addCodePaneTab("browser"))];
    const places = folder
      ? (selectedProject ? [
        tool(`project:${selectedProjectKey}`, selectedProject.name, Hash, () => openSpaceTab(selectedProject)),
        ...selectedProjectSpaces.map((space) => tool(`space:${space.id}`, space.title, spaceIconComponent(space.icon) || CheckSquare, () => openSpaceTab(selectedProject, space))),
      ] : [])
      : visibleWorkspaceProjects.map((project) => tool(`project:${project.providerId}:${project.id}`, project.name, Hash, () => openSpaceTab(project)));
    return [...tools, ...places.map((item, index) => (index === 0 ? { ...item, separatorBefore: true } : item))];
  }

  /** The launcher tab showing in this pane right now, if any; the next tool opened takes its place. */
  function activeLauncherTab(key, opening = "") {
    if (!inspectorOpen || codePaneTabKind(inspectorMode) !== "launcher" || inspectorMode === opening) return "";
    const pane = getCodePane(codePanesRef.current, key);
    if (!pane.tabs.includes(inspectorMode) || (opening && pane.tabs.includes(opening))) return "";
    return inspectorMode;
  }

  /** Turns a launcher tab into a tool, in the same slot. A picked page opens in a new Browser tab. */
  function pickLauncherTool(launcherTab, kind, url = "") {
    const key = paneKeyFor(selected);
    if (!key) return;
    const pane = getCodePane(codePanesRef.current, key);
    const rest = closeCodePaneTab(pane.tabs, launcherTab);
    const target = kind === "changes" || kind === "canvas" ? kind : newCodePaneTabId(rest, kind);
    if (!target || !paneHostsTab(target, { codebase: isCodebase(selected) })) return;
    if (kind === "browser") widenPaneForBrowser();
    else widenPaneToHalf();
    setCodePanes((panes) => patchCodePane(panes, key, (current) => ({
      tabs: replaceCodePaneTab(current.tabs, launcherTab, target),
      inspectorOpen: true,
      activeTab: target,
      ...(kind === "browser" ? codePaneBrowserUrlPatch(current, target, url) : {}),
    })));
    setInspectorMode(target);
    setInspectorOpen(true);
  }

  /**
   * Opens a Project database as a side-panel tab, or focuses the tab already
   * showing it. With no space it opens the Project's overview. `replace` is the
   * launcher tab it was picked from.
   */
  function openSpaceTab(project, space = null, { replace = "" } = {}) {
    const key = paneKeyFor(selected);
    if (!key || !project?.providerId || !project?.id) return;
    replace = replace || activeLauncherTab(key);
    const target = {
      providerId: project.providerId,
      projectId: project.id,
      spaceId: space?.id || "",
      title: space ? space.title : project.name,
      icon: space?.icon || "",
    };
    const projectKey = `${project.providerId}:${project.id}`;
    setExpandedProjectKeys((current) => current.includes(projectKey) ? current : [...current, projectKey]);
    const pane = getCodePane(codePanesRef.current, key);
    const existing = codePaneSpaceTab(pane, target);
    widenPaneToHalf();
    const tab = existing || newCodePaneTabId(replace ? closeCodePaneTab(pane.tabs, replace) : pane.tabs, "space");
    setCodePanes((panes) => patchCodePane(panes, key, (current) => ({
      tabs: replace ? replaceCodePaneTab(current.tabs, replace, tab) : openCodePaneTab(current.tabs, tab),
      spaces: { ...current.spaces, [tab]: target },
      inspectorOpen: true,
      activeTab: tab,
    })));
    setInspectorMode(tab);
    setEditingRoutineId(null);
    setInspectorOpen(true);
  }

  function addCodePaneTab(kind, codebaseId = selected?.id) {
    const pane = getCodePane(codePanesRef.current, paneKeyFor(botsRef.current.find((bot) => bot.id === codebaseId)));
    const tab = newCodePaneTabId(pane.tabs, kind);
    if (!tab) return;
    openCodePane(tab, codebaseId, kind === "browser" ? (current) => codePaneBrowserUrlPatch(current, tab, "") : {});
  }

  function openChatCodeFile(file) {
    if (!isCodebase(selected)) return;
    const relative = codebaseRelativePath(selectedFolder, file);
    if (!relative || relative === ".") return;
    // A changed file opens on its diff in Changes; anything else opens in Files.
    const changed = (liveGit.status?.files || []).some((item) => item.path === relative);
    const tab = changed ? "changes" : codePaneTabOfKind("files");
    openCodePane(tab);
    setCodeFocusFile({ path: relative, at: Date.now(), tab });
  }
  const openChatCodeFileRef = useRef(openChatCodeFile);
  openChatCodeFileRef.current = openChatCodeFile;
  const openChatCodeFileStable = useCallback((file) => openChatCodeFileRef.current(file), []);
  const openChatLinkRef = useRef(null);
  openChatLinkRef.current = openChatLink;
  const openChatLinkStable = useCallback((href, event) => openChatLinkRef.current(href, event), []);
  const continueSelectedRunRef = useRef(null);
  continueSelectedRunRef.current = () => startMessageRun(selected, { id: makeId("continue"), text: "Continue", prompt: "Continue from where the previous response stopped. Check what already completed before repeating any actions." });
  const continueSelectedRunStable = useCallback(() => continueSelectedRunRef.current(), []);
  const sendReplyButtonRef = useRef(null);
  sendReplyButtonRef.current = (text) => {
    const reply = String(text || "").trim();
    if (!selected || !reply || isRunningStatus(selected.status)) return;
    if (findPendingChoice(selected.messages) || findPendingMcpInstall(selected.messages) || findPendingSecretRequest(selected.messages)) return;
    const id = makeId("reply");
    setReplySentMessageId(id);
    window.setTimeout(() => setReplySentMessageId((current) => (current === id ? null : current)), REPLY_SENT_MOTION_MS);
    void startMessageRun(selected, { id, text: reply, prompt: reply, time: "Now", attachments: [], images: [] });
  };
  const sendReplyButtonStable = useCallback((text) => sendReplyButtonRef.current?.(text), []);
  /** ```reply keys send only from the latest turn while nothing runs, wait dimmed while its run works, and are gone from answered turns. */
  const replyButtonsEnabled = useMemo(() => ({ onReply: sendReplyButtonStable, enabled: true, answered: false }), [sendReplyButtonStable]);
  const replyButtonsWaiting = useMemo(() => ({ onReply: sendReplyButtonStable, enabled: false, answered: false }), [sendReplyButtonStable]);
  const replyButtonsAnswered = useMemo(() => ({ onReply: sendReplyButtonStable, enabled: false, answered: true }), [sendReplyButtonStable]);
  const canvasMessagesById = useMemo(
    () => new Map((selected?.messages || []).filter((message) => message.author === "canvas").map((message) => [message.id, message])),
    [selected?.messages],
  );
  function renderInlineCanvas(messageId) {
    const message = canvasMessagesById.get(messageId);
    if (!message?.canvas) return null;
    const { canvas } = message;
    const active = inspectorOpen && inspectorMode === "canvas" && viewingCanvasId === message.id;
    return (
      <CanvasPreview
        key={message.id}
        message={message}
        active={active}
        onOpen={openCanvasInspector}
        onAction={(action) => {
          if (action?.type === "toggle-focus") return showCanvasInspector(message);
          handleCanvasAction(action, { ...canvas, conversationId: selected.id });
        }}
        publication={canvasPublications[canvas.file?.id || canvas.id]}
        controls={!active && renderCanvasControls(canvas, true)}
      />
    );
  }
  const messageFileRoot = selectedFolder || (typeof selected?.workspace === "string" && !selected.workspace.startsWith("~") ? selected.workspace : "");
  /** Appends a path from a chat reply to the composer draft, then focuses the composer at the end. */
  const addPathToComposer = useCallback((path) => {
    const value = String(path || "").trim();
    if (!value) return;
    setDraft((current) => {
      const base = current.replace(/\s+$/, "");
      return base ? `${base} ${value} ` : `${value} `;
    });
    requestAnimationFrame(() => {
      const input = composerInputRef.current;
      input?.focus();
      input?.setSelectionRange?.(input.value.length, input.value.length);
    });
  }, []);
  const messageCodeActions = useMemo(() => ({ onAddToMessage: addPathToComposer }), [addPathToComposer]);
  const inlineCanvasActionRef = useRef(null);
  inlineCanvasActionRef.current = (action) => handleCanvasAction(action, { title: "inline canvas", conversationId: selected?.id });
  const handleInlineCanvasAction = useCallback((action) => inlineCanvasActionRef.current?.(action), []);
  const addChatQuote = useCallback((quote) => {
    setComposerQuotes((current) => normalizeChatQuotes([...current, quote]));
    requestAnimationFrame(() => composerInputRef.current?.focus({ preventScroll: true }));
  }, []);
  const lastTurnIndex = useMemo(() => conversationMessages.findLastIndex((message) => message.work || message.author === "user"), [conversationMessages]);

  /** Command presets live on the codebase record, so every thread shares them. */
  function changeCommandPresets(action, codebaseId = selected?.id) {
    updateBot(codebaseId, (bot) => {
      const presets = normalizeCommandPresets(bot.commandPresets);
      const next = action.type === "add" ? addCommandPreset(presets, action)
        : action.type === "remove" ? removeCommandPreset(presets, action.id)
        : presets;
      return { ...bot, commandPresets: next };
    });
  }

  /** Re-read the codebase's package.json each time the Run picker opens, so new scripts show up. */
  /** Reads the folder's package.json and composer.json, whose scripts Run offers and which decide whether Run shows at all. */
  function refreshCommandScripts(codebase = selected) {
    const workspace = isCodebase(codebase) ? threadFolder(codebase) : "";
    if (!workspace) return;
    const read = (file) => readCodeFile({ path: workspace, file })
      .then((result) => (result?.ok ? result.contents || "" : ""))
      .catch(() => "");
    Promise.all([read("package.json"), read("composer.json")])
      .then(([packageJson, composerJson]) => setCommandScripts({ workspace, packageJson, composerJson }));
  }

  /**
   * A preset that already has a Terminal tab runs again in that tab, stopping
   * the previous run first; otherwise it gets a new tab. Either way it moves to
   * the top of the codebase's Recent.
   */
  function runCommandPreset(preset, codebaseId = selected?.id) {
    updateBot(codebaseId, (bot) => ({ ...bot, recentCommands: recordRecentCommand(bot.recentCommands, preset.command) }));
    const pane = getCodePane(codePanesRef.current, paneThreadKey(codebaseId));
    const existing = codePaneTerminalForPreset(pane, preset.id);
    if (existing) {
      openCodePane(existing, codebaseId, (current) => ({
        terminalRuns: {
          ...current.terminalRuns,
          [existing]: { ...current.terminalRuns[existing], command: preset.command, pending: true },
        },
      }));
      return;
    }
    const tab = newCodePaneTabId(pane.tabs, "terminal");
    openCodePane(tab, codebaseId, (current) => ({
      terminalRuns: {
        ...current.terminalRuns,
        [tab]: { presetId: preset.id, label: commandPresetLabel(preset), command: preset.command, pending: true },
      },
    }));
  }

  function closeCodePaneTabView(tab, nextTab = "") {
    const key = paneKeyFor(selected);
    if (!key) return;
    const pane = getCodePane(codePanesRef.current, key);
    agentBrowserTabsRef.current.delete(`${key}|${tab}`);
    const remaining = closeCodePaneTab(pane.tabs, tab);
    const nextActive = inspectorMode === tab ? (nextTab || nextCodePaneTab(pane.tabs, tab, inspectorMode)) : pane.activeTab;
    if (!remaining.length) holdCodePaneWhileClosing(key);
    setCodePanes((panes) => patchCodePane(panes, key, {
      tabs: remaining,
      inspectorOpen: remaining.length > 0,
      activeTab: nextActive,
      ...(tab === "canvas" ? { canvasId: "" } : {}),
    }));
    if (tab === "canvas") {
      setCanvasFocus(false);
      setOpenCanvasId(null);
    }
    if (!remaining.length) {
      closeInspector();
      return;
    }
    if (inspectorMode === tab) setInspectorMode(nextActive);
  }

  function changeBrowserGroup(id, action, name) {
    const key = paneKeyFor(selected);
    const pane = getCodePane(codePanesRef.current, key);
    const group = pane.browserGroups?.find(item => item.id === id);
    if (!group) return;
    if (action === "close") {
      const tabs = pane.tabs.filter(tab => !group.tabs.includes(tab));
      for (const tab of group.tabs) agentBrowserTabsRef.current.delete(`${key}|${tab}`);
      const activeTab = tabs.includes(inspectorMode) ? inspectorMode : tabs[0] || "";
      if (!tabs.length) holdCodePaneWhileClosing(key);
      setCodePanes(panes => patchCodePane(panes, key, { tabs, activeTab, inspectorOpen: !!tabs.length }));
      if (!tabs.length) closeInspector();
      else if (activeTab !== inspectorMode) setInspectorMode(activeTab);
      return;
    }
    if (action === "rename" || action === "ungroup") {
      window.outpost?.editBrowserGroup?.({ id, name: action === "rename" ? name : "" }).catch(() => {});
    }
    setCodePanes(panes => patchCodePane(panes, key, current => ({
      browserGroups: current.browserGroups?.flatMap(item => {
        if (item.id !== id) return [item];
        if (action === "ungroup") return [];
        if (action === "rename") return [{ ...item, name, automatic: false }];
        return [{ ...item, collapsed: !item.collapsed }];
      }),
    })));
  }

  function reorderCodePaneTabs(tabs) {
    const key = paneKeyFor(selected);
    if (!key) return;
    setCodePanes((panes) => patchCodePane(panes, key, { tabs }));
  }

  /**
   * Keeps the panel's sessions on screen until its close animation ends, then
   * lets them stop. Call it in the same update that closes the pane, so the
   * page or terminal never unmounts and remounts.
   */
  function holdCodePaneWhileClosing(key) {
    if (!key || !showingCodePane || !codePanesRef.current[key]) return;
    closingCodePaneTimerRef.current?.();
    setClosingCodePane({ key, pane: codePanesRef.current[key] });
    closingCodePaneTimerRef.current = scheduleMotionExit(() => {
      closingCodePaneTimerRef.current = null;
      setClosingCodePane(null);
    }, "--panel-close-dur");
  }

  function closeCodeInspector() {
    const key = paneKeyFor(selected);
    if (key) {
      holdCodePaneWhileClosing(key);
      setCodePanes((panes) => patchCodePane(panes, key, { inspectorOpen: false }));
    }
    closeInspector();
  }

  function toggleChangesInspector() {
    if (inspectorOpen && inspectorMode === "changes") {
      if (revealSqueezedPanel()) return;
      closeCodePaneTabView("changes");
      return;
    }
    openCodePane("changes");
  }

  function toggleCodePaneKind(kind, codebase = selected) {
    if (!isCodebase(codebase)) return;
    if (codebase.id !== selected?.id) openCodebase(codebase.id);
    if (inspectorOpen && codePaneTabKind(inspectorMode) === kind) {
      if (revealSqueezedPanel()) return;
      closeCodePaneTabView(inspectorMode);
      return;
    }
    openCodePaneKind(kind, codebase.id);
  }

  function toggleCodeTerminal(codebase = selected) {
    toggleCodePaneKind("terminal", codebase);
  }

  function toggleCodeBrowser(codebase = selected) {
    toggleCodePaneKind("browser", codebase);
  }

  toggleCodeFilesRef.current = () => toggleCodePaneKind("files");
  toggleCodeBrowserRef.current = toggleCodeBrowser;
  toggleCodeTerminalRef.current = toggleCodeTerminal;
  /**
   * Cmd+P always commits and pushes, whatever the header button is set to.
   * It reads a fresh status so it never acts on a stale or loading one, and
   * every press ends in a toast.
   */
  runCommitPushRef.current = async () => {
    if (!isCodebase(selected)) return;
    if (codeGitAction.kind) {
      flashNotice({ tone: "neutral", title: "Git is still working", detail: "Wait for the current action to finish." });
      return;
    }
    const result = await gitStatus({ path: selectedFolder });
    const plan = commitPushPlan(result);
    if (!plan.run) {
      flashNotice(plan.toast);
      return;
    }
    runCodeGitAction("commit-push", { status: result, rememberAction: false, showProgress: true });
  };

  function openWorkspaceProject(project, spaceId = "") {
    if (!project?.providerId || !project?.id) return;
    const key = `${project.providerId}:${project.id}`;
    setWorkspaceView({ kind: "project", providerId: project.providerId, projectId: project.id, databaseId: "", spaceId: spaceId || "" });
    setExpandedProjectKeys((current) => current.includes(key) ? current : [...current, key]);
    setExpandedThreadBotId(null);
    setRoutinesOpen(false);
    setInspectorOpen(false);
    setCommandPaletteOpen(false);
  }

  function toggleProjectExpanded(project) {
    const key = `${project.providerId}:${project.id}`;
    if (!key || key === ":") return;
    setExpandedProjectKeys((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  }

  function openProjectsWorkspace() {
    const catalog = workspaceProviderState.workspaces[0] || {};
    setWorkspaceView({ kind: "projects", providerId: catalog.providerId || "", projectId: "", databaseId: catalog.projectDatabase?.slug || catalog.projectDatabase?.id || "", spaceId: "" });
    setExpandedThreadBotId(null);
    setRoutinesOpen(false);
    setInspectorOpen(false);
    setCommandPaletteOpen(false);
  }

  function openCreateProject() {
    openProjectsWorkspace();
    setCreatingProject(true);
  }

  function openCreateInSpace(project, space) {
    if (!project || !space) return;
    openWorkspaceProject(project, space.id);
    setPendingSpaceCreateId(space.id);
  }

  function projectSpaceKey(project) {
    return `${project?.providerId || ""}:${project?.id || ""}`;
  }

  function upsertProjectSpacePin(project, space, patch = {}) {
    const key = projectSpaceKey(project);
    if (!key || key === ":") return;
    setPinnedProjectSpaces((current) => upsertProjectSpacePinState(current, key, space, patch));
  }

  function leaveSpaceIfFocused(project, spaceId, nextSpaceId = "") {
    if (workspaceView.kind !== "project") return;
    if (workspaceView.providerId !== project.providerId || workspaceView.projectId !== project.id) return;
    if (workspaceView.spaceId !== spaceId) return;
    openWorkspaceProject(project, nextSpaceId);
  }

  function leaveProjectIfFocused(project) {
    if (workspaceView.providerId !== project.providerId || workspaceView.projectId !== project.id) return;
    if (workspaceView.kind !== "project" && workspaceView.kind !== "database") return;
    openProjectsWorkspace();
  }

  function projectRecordIdentifier(project) {
    const catalog = workspaceProviderState.workspaces.find((workspace) => workspace.providerId === project?.providerId) || workspaceProviderState.workspaces[0] || null;
    return project?.database?.slug || project?.database?.id || catalog?.projectDatabase?.slug || catalog?.projectDatabase?.id || "";
  }

  async function loadProjectRecord(project) {
    const identifier = projectRecordIdentifier(project);
    if (!project?.providerId || !identifier || !project.id) throw new Error(`Could not find that ${projectSingular}.`);
    const payload = await getDatabaseRecord(project.providerId, identifier, project.id);
    const record = payload.openRecord?.record;
    if (!record?.id) throw new Error(`Could not open that ${projectSingular}.`);
    return { identifier, record };
  }

  function openProjectContextMenu(project, event) {
    event.preventDefault();
    setBotContextMenu(null);
    setSectionContextMenu(null);
    setSpaceContextMenu(null);
    setProjectContextMenu({ project, ...openContextMenuPoint(event) });
  }

  function openCodebaseContextMenu(codebase, event) {
    event.preventDefault();
    setBotContextMenu(null);
    setSectionContextMenu(null);
    setSpaceContextMenu(null);
    setProjectContextMenu(null);
    setCodebaseContextMenu({ codebaseId: codebase.id, ...openContextMenuPoint(event) });
  }

  function openCodeThreadMenu(codebase, thread, event) {
    event.preventDefault();
    setBotContextMenu(null);
    setSectionContextMenu(null);
    setSpaceContextMenu(null);
    setProjectContextMenu(null);
    setCodebaseContextMenu(null);
    setCodeThreadMenu({ codebaseId: codebase.id, threadId: thread.id, ...openContextMenuPoint(event) });
  }

  function submitThreadRename() {
    const draft = threadRenameDraft;
    if (!draft) return;
    updateBot(draft.botId, (current) => renameThread(current, draft.threadId, draft.name));
    setThreadRenameDraft(null);
  }

  function copyText(value) {
    navigator.clipboard?.writeText(value).catch(() => {});
    flashNotice({ tone: "success", title: "Copied", detail: value });
  }

  function beginRenameProject(project) {
    setProjectRenameDraft({ project, name: project.name || "", busy: false, error: "" });
  }

  function beginDeleteProject(project) {
    setProjectDeleteDraft({ project, busy: false, error: "" });
  }

  function archiveWorkspaceProject(project) {
    const key = projectSpaceKey(project);
    if (!key || key === ":") return;
    setArchivedProjectKeys((current) => current.includes(key) ? current : [...current, key]);
    leaveProjectIfFocused(project);
    startArchiveToast({
      title: project.name,
      label: `${projectSingular} archived`,
      projectKey: key,
    });
  }

  async function submitRenameProject() {
    const draft = projectRenameDraft;
    const title = draft?.name?.trim();
    if (!draft || !title) return;
    setProjectRenameDraft((current) => current ? { ...current, busy: true, error: "" } : current);
    try {
      const { identifier, record } = await loadProjectRecord(draft.project);
      await updateDatabaseRecord(draft.project.providerId, identifier, record.id, {
        title,
        data: record.data || {},
        revision: record.revision,
      });
      setWorkspaceProviderState((current) => ({
        ...current,
        projects: current.projects.map((item) => (
          item.id === draft.project.id && item.providerId === draft.project.providerId
            ? { ...item, name: title }
            : item
        )),
      }));
      setProjectRenameDraft(null);
      refreshWorkspaceProviders();
    } catch (caught) {
      setProjectRenameDraft((current) => current ? { ...current, busy: false, error: caught.message || "Could not rename that." } : current);
    }
  }

  async function confirmDeleteProject() {
    const draft = projectDeleteDraft;
    if (!draft) return;
    setProjectDeleteDraft((current) => current ? { ...current, busy: true, error: "" } : current);
    const key = projectSpaceKey(draft.project);
    try {
      const { identifier, record } = await loadProjectRecord(draft.project);
      await deleteDatabaseRecord(draft.project.providerId, identifier, record.id, record.revision);
      setProjectOrder((current) => current.filter((item) => item !== key));
      setArchivedProjectKeys((current) => current.filter((item) => item !== key));
      setPinnedProjectSpaces((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
      leaveProjectIfFocused(draft.project);
      setProjectDeleteDraft(null);
      refreshWorkspaceProviders();
    } catch (caught) {
      setProjectDeleteDraft((current) => current ? { ...current, busy: false, error: caught.message || "Could not delete that." } : current);
    }
  }

  function beginRenameSpace(project, space) {
    setSpaceRenameDraft({ project, space, name: space.title || "", busy: false, error: "" });
  }

  function beginSpaceAppearance(project, space) {
    setSpaceAppearanceDraft({ project, space, icon: space.icon || "", color: space.color || "" });
  }

  function beginDeleteSpace(project, space) {
    if (isPersistentProjectSpace(space)) return;
    setSpaceDeleteDraft({ project, space, busy: false, error: "" });
  }

  function submitRenameSpace() {
    const draft = spaceRenameDraft;
    const title = draft?.name?.trim();
    if (!draft || !title) return;
    upsertProjectSpacePin(draft.project, draft.space, { title });
    setSpaceRenameDraft(null);
  }

  function applySpaceAppearance({ icon, color }) {
    const draft = spaceAppearanceDraft;
    if (!draft) return;
    setSpaceAppearanceDraft((current) => current ? { ...current, icon, color } : current);
    upsertProjectSpacePin(draft.project, draft.space, { icon, color });
  }

  function archiveProjectSpace(project, space) {
    if (isPersistentProjectSpace(space)) return;
    upsertProjectSpacePin(project, space, { archived: true, hidden: false });
    leaveSpaceIfFocused(project, space.id);
    startArchiveToast({
      title: space.title,
      label: "Space archived",
      spaceKey: projectSpaceKey(project),
      spaceId: space.id,
    });
  }

  function confirmDeleteSpace() {
    const draft = spaceDeleteDraft;
    if (!draft || isPersistentProjectSpace(draft.space)) return;
    upsertProjectSpacePin(draft.project, draft.space, { hidden: true, archived: false });
    leaveSpaceIfFocused(draft.project, draft.space.id);
    setSpaceDeleteDraft(null);
  }

  function openSpaceContextMenu(project, space, event) {
    event.preventDefault();
    setBotContextMenu(null);
    setSectionContextMenu(null);
    setProjectContextMenu(null);
    setSpaceContextMenu({ project, space, ...openContextMenuPoint(event) });
  }

  function openWorkspaceDatabase(database, record = null, projectId = "") {
    const providerId = database?.providerId;
    const databaseId = database?.slug || database?.id;
    if (!providerId || !databaseId) return;
    setWorkspaceView({ kind: "database", providerId, projectId: projectId || "", databaseId, recordId: record?.id || "", spaceId: "" });
    setExpandedThreadBotId(null);
    setRoutinesOpen(false);
    setInspectorOpen(false);
    setCommandPaletteOpen(false);
  }

  function refreshWorkspaceProviders() {
    setWorkspaceProviderRevision((current) => current + 1);
  }

  function refreshWorkspaceProject(project) {
    if (!project?.providerId || !project?.id) return;
    const key = `${project.providerId}:${project.id}`;
    projectLoadsRef.current.delete(key);
    setWorkspaceProviderState((current) => ({
      ...current,
      projectDetails: Object.fromEntries(Object.entries(current.projectDetails).filter(([id]) => id !== key)),
      projectErrors: Object.fromEntries(Object.entries(current.projectErrors).filter(([id]) => id !== key)),
    }));
    setWorkspaceProviderRevision((current) => current + 1);
  }

  /**
   * `start_thread` from any run: open a fresh thread in a folder, or on Agent
   * when no folder is named, and run the instruction there. The thread is
   * parked when the target already has a live chat, so an open chat is never replaced.
   */
  function startRequestedThread(event) {
    // Older journaled events named Agent with mode "work" and a folder with mode "code".
    const folderId = event.mode === "work" ? "" : event.targetId;
    const target = folderId
      ? botsRef.current.find((bot) => bot.id === folderId && isCodebase(bot))
      : botsRef.current.find((bot) => isPrimaryAgent(bot)) || botsRef.current.find((bot) => isWorkConversation(bot));
    if (!target) {
      flashNotice({ tone: "error", title: "Thread not started", detail: folderId ? `${event.targetName || "That folder"} is no longer open in Outpost.` : "Outpost could not find the agent." });
      return;
    }
    // A reloaded renderer replays journaled events; the request id keeps that from starting a second thread.
    if (hasStartedThread(target, event.requestId)) return;
    const { message, messages } = threadStartMessages({ id: event.requestId, instruction: event.instruction, source: event.source });
    const seed = { threadId: makeId("thread"), messages, title: event.title, modelSettings: event.modelSettings };
    updateBot(target.id, (bot) => seedStartedThread(bot, seed));
    startMessageRun(startedThreadOrigin(target, seed), message, { appendUserMessage: false });
  }

  function beginWorkspaceWork(item) {
    const project = item?.project || workspaceProviderState.projects.find((candidate) => candidate.id === item?.projectId && candidate.providerId === item?.providerId);
    const agent = botsRef.current.find((bot) => bot.id === primaryAgent?.id) || primaryAgent;
    if (!item?.providerId || !agent) return;
    const sessionKey = workSessionKey(item);
    const current = workSessions[sessionKey];
    if (current && (current.status === "queued" || current.status === "working" || current.status === "needs-input")) {
      openWorkSession(item);
      return;
    }
    const binding = workspaceBinding({ providerId: item.providerId, project, item });
    const text = workSessionPrompt(item, project);
    const message = {
      id: makeId("work"),
      text,
      prompt: [text, workspaceBindingInstruction(binding)].filter(Boolean).join("\n\n"),
      time: "Now",
      mentions: [],
      capabilities: [],
      workspaceBinding: binding,
      workSessionKey: sessionKey,
    };
    const running = agent.status === "working" || agent.status === "needs-input";
    const queued = running || agent.messageQueue?.length > 0;
    setWorkSessions((sessions) => startWorkSession(sessions, item, { botId: agent.id, messageId: message.id, queued }));
    if (running) {
      updateBot(agent.id, (bot) => ({ ...bot, messageQueue: [...(bot.messageQueue || []), message] }));
      return;
    }
    if (queued) {
      updateBot(agent.id, (bot) => ({ ...bot, status: "idle", queuePaused: false, messageQueue: [...(bot.messageQueue || []), message] }));
      return;
    }
    startMessageRun(agent, message);
  }

  function openWorkSession(item) {
    const session = workSessions[workSessionKey(item)];
    const botId = session?.botId || primaryAgent?.id;
    if (!botId) return;
    selectBot(botId);
  }

  function openScreenInspector() {
    setInspectorMode("screen");
    setOpenCanvasId(null);
    setInspectorOpen(true);
  }

  function openSettingsInspector() {
    if (singleAgentSettings) {
      openAppSettings("agents");
      return;
    }
    setInspectorMode("settings");
    setEditingRoutineId(null);
    setOpenCanvasId(null);
    setInspectorOpen(true);
  }

  function toggleSettingsInspector() {
    if (inspectorOpen && inspectorMode === "settings") {
      closeInspector();
      return;
    }
    openSettingsInspector();
  }

  /**
   * A header toggle for a panel that is open but squeezed out by a narrow window
   * brings it back (letting the sidebar yield) instead of closing it.
   */
  function revealSqueezedPanel() {
    if (!panelSqueezedRef.current) return false;
    setResponsiveKeep("panel");
    return true;
  }

  function closeInspector() {
    setInspectorOpen(false);
    setOpenCanvasId(null);
    setCanvasFocus(false);
  }

  function openShellToday() {
    setAppSettingsOpen(false);
    openTodayWorkspace("pages");
  }

  /** Every Project (client) and its databases and folders, as a full page like Today. */
  function openShellProjects() {
    setAppSettingsOpen(false);
    openProjectsWorkspace();
  }

  function openShellRoutines() {
    setAppSettingsOpen(false);
    openRoutinesPage();
  }

  /** Plugins and Canvases are full workspace pages in either mode. */
  function openShellPage(kind) {
    setAppSettingsOpen(false);
    setCommandPaletteOpen(false);
    setRoutinesOpen(false);
    setEditingRoutineId(null);
    setInspectorOpen(false);
    setExpandedThreadBotId(null);
    setWorkspaceView({ kind, providerId: "", projectId: "", databaseId: "", spaceId: "" });
  }

  /** Opens a canvas full-page on the Canvases page, without switching to its chat. */
  function openCanvasFromPage(record) {
    if (!record?.message?.id) return;
    setCanvasFocus(false);
    setWorkspaceView({ kind: "canvases", providerId: "", projectId: "", databaseId: "", recordId: record.message.id, spaceId: "" });
  }

  /**
   * The Images page deleted (or, for Undo, restored) image files. Every chat
   * message that shows one keeps its place and reads "Image deleted".
   */
  function setImageReferencesDeleted(urls, deleted) {
    const set = new Set(urls);
    setBots((current) => current.map((bot) => setImagesDeleted(bot, set, deleted)));
    if (set.size && window.outpost?.updateArchiveImages) {
      window.outpost.updateArchiveImages({ urls: [...set], deleted }).catch(() => {});
    }
  }

  /** Opens the chat an image came from, live, parked, or archived, and scrolls to its message. */
  function openImageChat(use) {
    const bot = botsRef.current.find((candidate) => candidate.id === use?.botId);
    if (!bot) return;
    setImageJump({ botId: bot.id, messageId: use.messageId });
    if (use.state === "parked") {
      openParkedBotChat(bot.id, use.chatId).then(() => openPlace(bot.id));
      return;
    }
    if (use.state === "archived") void restoreBotChat(bot.id, use.chatId);
    openPlace(bot.id);
  }

  /** Deleting takes the public link down and archives Project Documents in main; this side forgets the card. */
  async function deleteCanvasRecord(record) {
    if (!record?.conversationId || !record.message?.id) return;
    const fileId = record.canvas?.kind === "canvas" ? record.canvas.file?.id : "";
    if (fileId) await deleteCanvas(fileId, record.canvas?.id || "").catch(() => {});
    forgetCanvas({ conversationId: record.conversationId, messageId: record.message.id, fileId });
  }

  /**
   * Removes a deleted canvas's card and every view of it. Agent events reach
   * this through a handler subscribed once, so it reads refs rather than state.
   */
  function forgetCanvas({ conversationId, messageId, fileId }) {
    if (messageId) updateBot(conversationId, (bot) => removeCanvasMessage(bot, messageId));
    if (messageId && openCanvasIdRef.current === messageId) {
      setOpenCanvasId(null);
      setCanvasFocus(false);
    }
    if (messageId) {
      const key = Object.keys(codePanesRef.current || {}).find((paneKey) => getCodePane(codePanesRef.current, paneKey).canvasId === messageId);
      if (key) {
        setCodePanes((panes) => patchCodePane(panes, key, { canvasId: "" }));
        setCanvasFocus(false);
      }
    }
    if (!fileId) return;
    const previousPlacement = canvasPlacementsRef.current[fileId] || null;
    setCanvasPublications((current) => {
      if (!current[fileId]) return current;
      const { [fileId]: _removed, ...rest } = current;
      return rest;
    });
    setCanvasPlacements((current) => {
      if (!(fileId in current)) return current;
      const { [fileId]: _removed, ...rest } = current;
      return rest;
    });
    canvasPlacementProjectsToRefresh(previousPlacement, null).forEach(refreshWorkspaceProject);
  }

  async function copyCanvasLink(url, fileId = "") {
    const href = String(url || "").trim();
    if (!href) return false;
    try {
      await navigator.clipboard.writeText(href);
    } catch {
      return false;
    }
    setCanvasLinkCopiedId(fileId);
    window.clearTimeout(canvasCopyTimerRef.current);
    canvasCopyTimerRef.current = window.setTimeout(() => setCanvasLinkCopiedId(""), 1500);
    return true;
  }

  async function runCanvasOperation(fileId, state, perform, fallback) {
    if (!fileId || canvasOperations[fileId]?.busy) return;
    setCanvasOperations((current) => ({ ...current, [fileId]: { state, busy: true } }));
    try {
      await perform();
      setCanvasOperations(({ [fileId]: finished, ...others }) => others);
    } catch (error) {
      setCanvasOperations((current) => ({ ...current, [fileId]: { state, error: error?.message || fallback } }));
    }
  }

  function placeCanvasInSelectedProject(canvas, project) {
    const fileId = canvas.file?.id || canvas.id;
    if (!project?.providerId || !project?.id) return;
    return runCanvasOperation(fileId, "placing", async () => {
      const previousPlacement = canvasPlacements[fileId] || null;
      const { placement } = await placeCanvasInProject(project.id, fileId, canvas.title);
      setCanvasPlacements((current) => ({ ...current, [fileId]: placement }));
      canvasPlacementProjectsToRefresh(previousPlacement, placement).forEach(refreshWorkspaceProject);
    }, "Adding to Project failed.");
  }

  /**
   * Queues a canvas button's prompt as a user message in the chat that owns the
   * canvas. The queue runner starts it now, or after the current run finishes.
   */
  function sendCanvasPrompt(action, canvas) {
    const prompt = String(action?.prompt || "").trim().slice(0, 8000);
    if (!prompt || Date.now() - lastCanvasSendAt < CANVAS_SEND_INTERVAL_MS) return;
    const ownerId = [canvas?.conversationId, openCanvasRecord?.conversationId].find((id) => id && botsRef.current.some((bot) => bot.id === id))
      || selected?.id;
    const owner = botsRef.current.find((bot) => bot.id === ownerId);
    if (!owner) return;
    lastCanvasSendAt = Date.now();
    const title = canvas?.title || openCanvasRecord?.canvas?.title || "canvas";
    const fileId = canvas?.id || canvas?.file?.id || "";
    const message = {
      id: makeId("queued"),
      text: prompt,
      prompt: canvas?.conversationId && !fileId
        ? `${prompt}\n\n(Sent from an inline canvas in this chat.)`
        : `${prompt}\n\n(Sent from the "${title}" canvas${fileId ? `, canvas id ${fileId}` : ""}.)`,
      time: "Now",
      attachments: [],
      images: [],
    };
    if (isGroupConversation(owner)) {
      dispatchGroupMessage(owner, message);
    } else {
      updateBot(owner.id, (bot) => ({
        ...bot,
        queuePaused: bot.status === "idle" ? false : bot.queuePaused,
        messageQueue: [...(bot.messageQueue || []), message],
      }));
    }
    if (pageCanvasId) selectBot(owner.id);
    else if (selected?.id !== owner.id) setSelectedId(owner.id);
  }

  function handleCanvasAction(action, canvas) {
    const type = String(action?.type || "").trim();
    if (type === "open-url" || type === "openUrl") {
      openExternal(action.href || action.url).catch(() => {});
      return;
    }
    if (type === "open-file" || type === "openFile") {
      openPath(action.path).catch(() => {});
      return;
    }
    if (type === "copy") {
      navigator.clipboard?.writeText(String(action.text || "")).catch(() => {});
      return;
    }
    if (type === "send") {
      sendCanvasPrompt(action, canvas);
      return;
    }
    if (type === "toggle-focus") {
      setCanvasFocus((current) => !current);
      return;
    }
    const prompt = String(action?.prompt || action?.userPrompt || "").trim();
    if (!prompt) return;
    if (!canvas?.conversationId && openCanvasRecord?.conversationId && botsRef.current.some((bot) => bot.id === openCanvasRecord.conversationId)) {
      composerDraftOwnerRef.current = openCanvasRecord.conversationId;
      if (pageCanvasId) selectBot(openCanvasRecord.conversationId);
      else setSelectedId(openCanvasRecord.conversationId);
    }
    setDraft(prompt);
    setComposerEntities([]);
    setComposerQuotes([]);
    requestAnimationFrame(() => {
      composerInputRef.current?.focus();
      composerInputRef.current?.setSelectionRange(prompt.length, prompt.length);
    });
  }

  function showCanvasInspector(message) {
    if (!message?.id || !message.canvas) return;
    if (isCodebase(selected)) {
      openCodePane("canvas", selected.id, { canvasId: message.id });
      setCanvasFocus(false);
      return;
    }
    setOpenCanvasId(message.id);
    setInspectorMode("canvas");
    setEditingRoutineId(null);
    setInspectorOpen(true);
  }

  function openCanvasInspector(message) {
    if (!message?.id || !message.canvas) return;
    if (isCodebase(selected)) {
      const pane = getCodePane(codePanesRef.current, paneThreadKey(selected.id));
      if (inspectorOpen && inspectorMode === "canvas" && pane.canvasId === message.id) {
        closeCodePaneTabView("canvas");
        return;
      }
      showCanvasInspector(message);
      return;
    }
    if (inspectorOpen && inspectorMode === "canvas" && openCanvasId === message.id) {
      closeInspector();
      return;
    }
    showCanvasInspector(message);
  }

  /** Opens a published Project canvas in the in-app inspector of the chat that made it. */
  function openProjectCanvas(projectRecord) {
    const found = findPublishedCanvasRecord(botsRef.current, projectRecord);
    if (!found) return;
    const conversation = botsRef.current.find((bot) => bot.id === found.conversationId);
    if (!conversation) return;
    selectBot(conversation.id);
    if (isCodebase(conversation)) {
      openCodePane("canvas", conversation.id, { canvasId: found.message.id });
      setCanvasFocus(false);
      return;
    }
    setOpenCanvasId(found.message.id);
    setInspectorMode("canvas");
    setEditingRoutineId(null);
    setInspectorOpen(true);
  }

  function isEmptyRoutineDraft(routine) {
    return Boolean(routine) && !routine.prompt.trim() && (!routine.name.trim() || routine.name === "New routine");
  }

  function closeRoutineEditor() {
    if (editingSchedule && isEmptyRoutineDraft(editingSchedule.routine)) deleteRoutine(editingSchedule.routine.id, editingSchedule.bot.id);
    else setEditingRoutineId(null);
  }

  function openContextMenuPoint(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    const keyboardInvoked = event.type === "keydown";
    return {
      x: keyboardInvoked ? rect.right - 18 : event.clientX,
      y: keyboardInvoked ? rect.top + 12 : event.clientY,
    };
  }

  function openBotContextMenu(bot, event) {
    event.preventDefault();
    setSectionContextMenu(null);
    setSpaceContextMenu(null);
    setProjectContextMenu(null);
    setBotContextMenu({ botId: bot.id, ...openContextMenuPoint(event) });
  }

  function openSectionContextMenu(section, event) {
    event.preventDefault();
    setBotContextMenu(null);
    setSpaceContextMenu(null);
    setProjectContextMenu(null);
    setSectionContextMenu({ sectionId: section.id, ...openContextMenuPoint(event) });
  }

  function assignBotSection(botId, sectionId) {
    setBots((current) => moveBotToSection(current, botId, sectionId));
  }

  function sidebarDropPlacement(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2 ? "before" : "after";
  }

  function orderedSidebarItems(kind) {
    return kind === "codebases" ? codebases : visibleWorkspaceProjects;
  }

  function orderedSidebarId(kind, item) {
    return kind === "projects" ? workspaceProjectOrderKey(item) : item?.id;
  }

  function orderedSidebarDropPlacement(event, rowSelector) {
    const row = rowSelector ? event.currentTarget.querySelector(rowSelector) : null;
    const rect = row?.getBoundingClientRect() || event.currentTarget.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2 ? "before" : "after";
  }

  function clearOrderedSidebarDragImage() {
    orderedSidebarDragImageRef.current?.remove();
    orderedSidebarDragImageRef.current = null;
  }

  function beginOrderedSidebarDrag(kind, item, event) {
    const nestedSelector = { codebases: ".codebase-threads", projects: ".workspace-project-spaces" }[kind];
    if (nestedSelector && event.target.closest(nestedSelector)) {
      event.preventDefault();
      return;
    }
    const id = orderedSidebarId(kind, item);
    if (!id || !event.dataTransfer) return;

    clearOrderedSidebarDragImage();
    const dragImage = document.createElement("div");
    dragImage.className = "sidebar-drag-ghost";
    const sourceIcon = {
      codebases: ".codebase-row__open > svg",
      projects: ".workspace-project-row__mark",
    }[kind];
    const sourceIconNode = sourceIcon ? event.currentTarget.querySelector(sourceIcon) : null;
    if (sourceIconNode) {
      const icon = sourceIconNode.cloneNode(true);
      icon.classList.add("sidebar-drag-ghost__icon");
      dragImage.append(icon);
    }
    const label = document.createElement("span");
    label.textContent = item?.name || "Item";
    dragImage.append(label);
    document.body.append(dragImage);
    orderedSidebarDragImageRef.current = dragImage;
    event.dataTransfer.setData("text/plain", id);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setDragImage(dragImage, 14, 14);
    orderedSidebarDragIdRef.current = id;
    setOrderedSidebarDrag({ kind, id, overId: null, placement: "end" });
  }

  function updateOrderedSidebarDrag(kind, overId, rowSelector, event) {
    if (!orderedSidebarDragIdRef.current || orderedSidebarDrag?.kind !== kind) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    const placement = overId ? orderedSidebarDropPlacement(event, rowSelector) : "end";
    setOrderedSidebarDrag((current) => {
      if (!current || current.overId === overId && current.placement === placement) return current;
      return { ...current, overId, placement };
    });
  }

  function dropOrderedSidebarItem(kind, overId, rowSelector, event) {
    if (!orderedSidebarDragIdRef.current || orderedSidebarDrag?.kind !== kind) return;
    event.preventDefault();
    event.stopPropagation();
    const draggedId = orderedSidebarDragIdRef.current;
    const placement = overId ? orderedSidebarDropPlacement(event, rowSelector) : "end";
    if (kind === "codebases") {
      setCodebaseOrder(reorderItemOrder(codebases, codebaseOrder, draggedId, overId, placement));
    } else {
      setProjectOrder(reorderItemOrder(orderedSidebarItems(kind), projectOrder, draggedId, overId, placement, (item) => orderedSidebarId(kind, item)));
    }
    orderedSidebarDragIdRef.current = "";
    clearOrderedSidebarDragImage();
    setOrderedSidebarDrag(null);
  }

  function endOrderedSidebarDrag() {
    orderedSidebarDragIdRef.current = "";
    clearOrderedSidebarDragImage();
    setOrderedSidebarDrag(null);
  }

  function orderedSidebarListDragProps(kind) {
    return {
      onDragOver: (event) => updateOrderedSidebarDrag(kind, null, "", event),
      onDrop: (event) => dropOrderedSidebarItem(kind, null, "", event),
    };
  }

  function sidebarDragAccepts(groupKey) {
    const dragged = bots.find((bot) => bot.id === sidebarDragIdRef.current);
    if (!dragged || groupKey == null) return false;
    const sourceGroup = sidebarBotGroupKey(dragged, sidebarSections);
    if (sourceGroup === TEAM_WORKROOM_GROUP_KEY || groupKey === TEAM_WORKROOM_GROUP_KEY) return sourceGroup === groupKey;
    if (sourceGroup === AGENT_LIST_GROUP_KEY || groupKey === AGENT_LIST_GROUP_KEY) return sourceGroup === groupKey;
    return groupKey !== TEAM_WORKROOM_GROUP_KEY;
  }

  function beginSidebarBotDrag(bot, event) {
    if (event.target.closest(".bot-threads")) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData("text/plain", bot.id);
    event.dataTransfer.effectAllowed = "move";
    sidebarDragIdRef.current = bot.id;
    suppressBotClickRef.current = false;
    setSidebarDrag({ id: bot.id, overId: null, overGroup: null, placement: "before" });
  }

  function updateSidebarBotDrag(overId, overGroup, event) {
    if (!sidebarDragIdRef.current || !sidebarDragAccepts(overGroup)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    const placement = overId ? sidebarDropPlacement(event) : "end";
    setSidebarDrag((current) => {
      if (!current) return current;
      if (current.overId === overId && current.overGroup === overGroup && current.placement === placement) return current;
      return { ...current, overId, overGroup, placement };
    });
  }

  function dropSidebarBot(overId, overGroup, event) {
    if (!sidebarDragIdRef.current || !sidebarDragAccepts(overGroup)) return;
    event.preventDefault();
    event.stopPropagation();
    const draggedId = sidebarDragIdRef.current;
    const placement = overId ? sidebarDropPlacement(event) : "end";
    setBots((current) => overId
      ? reorderSidebarBots(current, draggedId, overId, placement, { sections: sidebarSections })
      : appendBotToSidebarGroup(current, draggedId, overGroup, sidebarSections));
    suppressBotClickRef.current = true;
    sidebarDragIdRef.current = "";
    setSidebarDrag(null);
  }

  function endSidebarBotDrag() {
    if (sidebarDragIdRef.current) suppressBotClickRef.current = true;
    sidebarDragIdRef.current = "";
    setSidebarDrag(null);
  }

  function sidebarGroupDragProps(groupKey) {
    return {
      onDragOver: (event) => updateSidebarBotDrag(null, groupKey, event),
      onDrop: (event) => dropSidebarBot(null, groupKey, event),
    };
  }

  function toggleSectionCollapsed(sectionId) {
    const id = String(sectionId || "").trim();
    if (!id) return;
    setCollapsedSectionIds((current) => (
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    ));
  }

  function createSectionForBot(botId) {
    const section = createSidebarSection(sidebarSections);
    setSidebarSections((current) => [...current, section]);
    setBots((current) => moveBotToSection(current, botId, section.id));
    setCollapsedSectionIds((current) => current.filter((id) => id !== section.id));
    setEditingSectionId(section.id);
  }

  function commitSectionName(sectionId, name) {
    setSidebarSections((current) => renameSidebarSection(current, sectionId, name));
    setEditingSectionId(null);
  }

  function moveSection(sectionId, direction) {
    setSidebarSections((current) => moveSidebarSection(current, sectionId, direction));
  }

  function requestDeleteSection(sectionId) {
    setSectionDeleteCandidateId(sectionId);
  }

  function deleteSection() {
    const sectionId = sectionDeleteCandidateId;
    if (!sectionId) return;
    const applied = deleteSidebarSection(sidebarSectionsRef.current, botsRef.current, sectionId);
    setSidebarSections(applied.sections);
    setBots(applied.bots);
    setSectionDeleteCandidateId(null);
    setSectionContextMenu((current) => current?.sectionId === sectionId ? null : current);
    if (editingSectionId === sectionId) setEditingSectionId(null);
  }

  function openBotProfile(botId) {
    selectBot(botId);
    setInspectorMode("settings");
    setInspectorOpen(true);
  }

  function openBotComputer(botId) {
    selectBot(botId);
    setInspectorMode("screen");
    setInspectorOpen(true);
  }

  function openRoutine(botId, routineId) {
    const bot = botsRef.current.find((candidate) => candidate.id === botId);
    if (!bot || isGroupConversation(bot) || !routineItemsFor(bot).some((routine) => routine.id === routineId)) return;
    openShellRoutines();
    setEditingRoutineId(routineId);
  }

  function openCommandPalette() {
    setCommandPaletteOpen(true);
  }

  function openRoutinesPage() {
    setCommandPaletteOpen(false);
    setEditingRoutineId(null);
    setInspectorOpen(false);
    setWorkspaceView({ kind: "agent", providerId: "", projectId: "", databaseId: "", spaceId: "" });
    setExpandedThreadBotId(null);
    setRoutinesOpen(true);
  }

  function abandonConversationRun(bot) {
    if (bot?.runId) {
      abandonedRunIds.current.add(bot.runId);
      runMap.current.delete(bot.runId);
      runMessageMap.current.delete(bot.runId);
      handoffResponseRef.current.delete(bot.runId);
    }
    if (bot?.id) {
      queueDispatchingRef.current.delete(bot.id);
      groupQueueDispatchingRef.current.delete(bot.id);
    }
  }

  async function stopRunById(runId, reason = "run stopped") {
    if (!runId) return;
    try {
      const page = reason === "browser stop button" ? `${paneKeyFor(selected)}|${inspectorMode}` : null;
      if (window.outpost) await window.outpost.stopBot(runId, reason, page ? browserPages[page]?.webContentsId : undefined);
      else {
        const client = computerConnection.configured ? browserComputer : browserAiProvider;
        await client.stop(runId, page ? agentBrowserTabsRef.current.get(page) : undefined);
      }
    } catch {
      // Archive anyway; abandoned run ids drop late events from the old thread.
    }
  }

  /** Stop on the inline browser's "Outpost is using this tab" pill: ends that run like the composer's Stop. */
  async function stopBrowserRun(runId) {
    const owner = botsRef.current.find((bot) => bot.runId === runId || (bot.previousChats || []).some((thread) => thread.runId === runId));
    await stopRunById(runId, "browser stop button");
    if (owner) updateBotForRun(owner.id, runId, (bot) => bot.runId === runId ? ({ ...bot, status: "idle", queuePaused: true, threadFinished: false, runId: null, thinking: "" }) : bot);
  }

  async function stopConversationRun(bot) {
    if (bot?.status === "working" && bot.runId) await stopRunById(bot.runId, "conversation archived or cleared");
    abandonConversationRun(bot);
  }

  /** Stop a run that is still streaming into a parked thread. */
  async function stopParkedThreadRun(botId, thread) {
    if (!thread?.runId || !isRunningStatus(thread.status)) return;
    if (thread.status === "working") await stopRunById(thread.runId, "parked thread stopped");
    abandonConversationRun({ id: botId, runId: thread.runId });
  }

  /** The provider and model a run in this conversation uses, including mode defaults. */
  function conversationRunModel(conversation) {
    const modeDefault = isCodebase(conversation)
      ? resolveCodeDefaultModel(preferencesRef.current, resolveWorkDefaultModel(aiConnection), composerModelGroups)
      : resolveWorkDefaultModel(aiConnection);
    return resolveConversationRunModel(conversation, modeDefault);
  }

  async function requestConversationTitle(conversationId, runId = null, completedThreadId = "") {
    if (!conversationId) return;
    const namingKey = runId ? `${conversationId}:${runId}` : conversationId;
    if (namingInFlightRef.current.has(namingKey)) return;
    const conversation = findConversationForRun(conversationId, runId);
    if (!conversation) return;
    // Reconsider an automatic title after each substantive request.
    const retitle = !conversationNeedsModelTitle(conversation) && conversationNeedsRetitle(conversation);
    if (!retitle && !conversationNeedsModelTitle(conversation)) return;
    namingInFlightRef.current.add(namingKey);
    const workspace = threadFolder(conversation);
    const runModel = conversationRunModel(conversation);
    const request = {
      // Keep replies, tool history and attachments out of the naming IPC.
      messages: conversation.messages.filter(({ author }) => author === "user" || author === "routine")
        .map(({ author, text, routine }) => ({ author, text, routine: routine && { name: routine.name } })),
      providerId: runModel.providerId || "",
      model: runModel.model || "",
      threadId: completedThreadId || conversation.threadId || "",
      workingDirectory: workspace && !workspace.startsWith("~") ? workspace : "",
      ...(retitle ? { currentTitle: conversation.chatTitle } : {}),
    };
    const turns = chatTitleRequestCount(conversation);
    try {
      const result = window.outpost
        ? await window.outpost.nameChat(request)
        : await browserAiProvider.nameChat(request);
      const title = String(result?.title || "").trim();
      if (retitle && (title || result?.kept)) {
        updateBotForRun(conversationId, runId, (bot) => (
          bot.chatTitleSource === "model" && bot.chatTitle === conversation.chatTitle
            && chatTitleRequestCount(bot) === turns
            ? { ...bot, chatTitle: title || bot.chatTitle, chatTitleTurns: turns }
            : bot
        ));
        return;
      }
      if (!title) return;
      updateBotForRun(conversationId, runId, (bot) => (
        conversationNeedsModelTitle(bot) && chatTitleRequestCount(bot) === turns ? { ...bot, chatTitle: title, chatTitleSource: "model", chatTitleTurns: turns } : bot
      ));
    } catch {
      // Keep the local fallback title if the naming run is unavailable.
    } finally {
      namingInFlightRef.current.delete(namingKey);
    }
  }

  /**
   * Switching threads parks the live chat with its run state intact. The run
   * keeps streaming into that parked thread (see `handleRunEvent`), and any
   * Browser or Terminal sessions stay mounted under their stable session ids.
   */
  function branchBotChat(messageId) {
    const bot = botsRef.current.find((candidate) => candidate.id === selectedId);
    if (!bot || isGroupConversation(bot)) return;
    const parkedId = makeId("branch");
    const nextBot = branchConversation(bot, messageId, { id: parkedId });
    if (nextBot === bot) return;
    updateBot(bot.id, () => nextBot);
    if (isCodebase(bot)) {
      const next = remapCodePaneOnPark(codePanesRef.current, bot.id, parkedId, currentCodeSessionScope());
      setCodePanes(next);
      restoreCodePaneInspector(getCodePane(next, paneThreadKey(bot.id)));
    }
    setExpandedThreadBotId(bot.id);
    focusComposer();
  }

  /** Loads the live thread's saved draft into the composer when that conversation is the one open. */
  function showComposerDraftIfOpen(botId) {
    if (composerDraftOwnerRef.current !== botId) return;
    const saved = readComposerDraft(composerDraftsRef.current, composerDraftKey(botId));
    setDraft(saved.text);
    setComposerEntities(saved.entities);
    setComposerQuotes(saved.quotes || []);
    setMentionToken(null);
  }

  async function clearBotChat(botId, { background = false } = {}) {
    const bot = botsRef.current.find((candidate) => candidate.id === botId);
    if (!bot || !hasLiveChat(bot)) return;
    const parkedId = makeId("thread");
    updateBot(botId, (current) => parkLiveChat(current, { id: parkedId }));
    composerDraftsRef.current = parkComposerDraft(composerDraftsRef.current, botId, parkedId);
    showComposerDraftIfOpen(botId);
    if (isCodebase(bot)) {
      const next = remapCodePaneOnPark(codePanesRef.current, botId, parkedId, currentCodeSessionScope());
      setCodePanes(next);
      if (!background) restoreCodePaneInspector(getCodePane(next, paneThreadKey(botId)));
    }
    if (background) return;
    setExpandedThreadBotId(null);
    focusComposer();
  }

  async function openParkedBotChat(botId, parkedId) {
    const bot = botsRef.current.find((candidate) => candidate.id === botId);
    if (!bot || !(bot.previousChats || []).some((item) => item.id === parkedId)) return;
    const outgoingId = makeId("thread");
    const hadLive = hasLiveChat(bot);
    updateBot(botId, (current) => openParkedChat(current, parkedId, { id: outgoingId }));
    composerDraftsRef.current = swapInComposerDraft(composerDraftsRef.current, botId, parkedId, hadLive ? outgoingId : "");
    if (isCodebase(bot)) {
      const next = remapCodePaneOnOpenParked(codePanesRef.current, botId, parkedId, hadLive ? outgoingId : "", currentCodeSessionScope());
      setCodePanes(next);
      restoreCodePaneInspector(getCodePane(next, paneThreadKey(botId)));
    }
    showComposerDraftIfOpen(botId);
    if (botId !== selectedId) selectBot(botId);
    setExpandedThreadBotId(botId);
    focusComposer();
  }

  function clearArchiveToastTimer() {
    if (archiveToastTimerRef.current) {
      clearInterval(archiveToastTimerRef.current);
      archiveToastTimerRef.current = null;
    }
  }

  function dismissArchiveToast() {
    clearArchiveToastTimer();
    setArchiveToast(null);
  }

  function startArchiveToast({ botId, archiveId, title, label, spaceKey, spaceId, projectKey, restoreLive }) {
    clearArchiveToastTimer();
    const startedAt = Date.now();
    setArchiveToast({ botId, archiveId, title, label, spaceKey, spaceId, projectKey, restoreLive, remainingMs: ARCHIVE_UNDO_MS });
    archiveToastTimerRef.current = setInterval(() => {
      const remainingMs = ARCHIVE_UNDO_MS - (Date.now() - startedAt);
      if (remainingMs <= 0) {
        dismissArchiveToast();
        return;
      }
      setArchiveToast((current) => current ? { ...current, remainingMs } : null);
    }, 100);
  }

  async function archiveParkedBotChat(botId, parkedId) {
    const bot = botsRef.current.find((candidate) => candidate.id === botId);
    if (!bot) return;
    if (parkedId === LIVE_THREAD_ID) {
      if (!hasLiveChat(bot)) return;
      const archiveId = makeId("thread");
      const title = parkedChatTitle(bot);
      const nextId = viewingAgentWorkspace && botId === selectedId
        ? threadAfterArchive(codebaseThreads(bot))
        : null;
      await stopConversationRun(bot);
      if (!await settleThreadBranch(botId, bot)) return;
      pendingOpenThreadRef.current = nextId ? { botId, threadId: nextId } : null;
      updateBot(botId, (current) => archiveLiveToArchives(current, { id: archiveId }));
      composerDraftsRef.current = moveComposerDraft(composerDraftsRef.current, composerDraftKey(botId), composerDraftKey(botId, archiveId));
      showComposerDraftIfOpen(botId);
      if (isCodebase(bot)) {
        const next = dropCodePaneForThread(codePanesRef.current, botId, LIVE_THREAD_ID, currentCodeSessionScope());
        setCodePanes(next);
        restoreCodePaneInspector(getCodePane(next, paneThreadKey(botId)));
      }
      startArchiveToast({ botId, archiveId, title, restoreLive: true });
      return;
    }
    const thread = (bot.previousChats || []).find((item) => item.id === parkedId);
    if (!thread) return;
    await stopParkedThreadRun(botId, thread);
    if (!await settleThreadBranch(botId, thread)) return;
    updateBot(botId, (current) => archiveParkedChat(current, parkedId));
    if (isCodebase(bot)) setCodePanes((panes) => dropCodePaneForThread(panes, botId, parkedId, currentCodeSessionScope()));
    startArchiveToast({ botId, archiveId: parkedId, title: parkedChatTitle(thread) });
  }

  /**
   * Shift+Cmd+A: archive the open thread through the same path as the Close
   * button, which opens the thread below it so several can be cleared in a row.
   * The Archive toast keeps Undo. A working run is never archived from the keyboard.
   */
  async function archiveCurrentThread() {
    const bot = botsRef.current.find((candidate) => candidate.id === selectedId);
    if (!viewingAgentWorkspace || !bot || isGroupConversation(bot) || !hasLiveChat(bot)) return;
    if (isRunningStatus(bot.status)) {
      flashNotice({ tone: "neutral", title: "This thread is still working", detail: "Stop the run before closing it." });
      return;
    }
    await archiveParkedBotChat(bot.id, LIVE_THREAD_ID);
  }

  function snoozeThread(place, thread, until) {
    updateBot(place.id, (current) => setThreadSnooze(current, thread.id, until));
    setCollapsedSectionIds((ids) => ids.includes(CODE_SNOOZED_COLLAPSE_ID)
      ? ids.filter((id) => id !== CODE_SNOOZED_COLLAPSE_ID) : ids);
    // Park the live thread with its draft and panes intact. In-flight runs continue there.
    if (thread.current) clearBotChat(place.id, { background: place.id !== selectedId || !viewingAgentWorkspace });
  }

  function wakeThread(placeId, thread) {
    if (thread.current) updateBot(placeId, (current) => setThreadSnooze(current, thread.id, null));
    openFolderThread(placeId, thread);
  }

  function pinParkedBotChat(botId, threadId) {
    updateBot(botId, (current) => togglePinnedChat(current, threadId));
  }

  /**
   * Moves a thread to another folder or to Agent. Its draft follows it, and a
   * thread that was open stays open in its new place.
   */
  function moveThreadToPlace(sourceId, threadId, targetId) {
    const source = botsRef.current.find((bot) => bot.id === sourceId);
    const target = botsRef.current.find((bot) => bot.id === targetId);
    const movedId = threadId === LIVE_THREAD_ID ? makeId("thread") : threadId;
    const result = moveThreadBetween(source, target, threadId, { id: movedId });
    if (!result) {
      const thread = threadId === LIVE_THREAD_ID ? source : (source?.previousChats || []).find((item) => item.id === threadId);
      const worktree = threadWorktree(thread);
      flashNotice(worktree
        ? { tone: "neutral", title: `This thread is on ${worktree.branch}`, detail: `Merge it into ${worktree.base} or discard the branch before moving it.` }
        : { tone: "neutral", title: "This thread is still working", detail: "Stop the run before moving it." });
      return;
    }
    const wasOpen = threadId === LIVE_THREAD_ID && viewingAgentWorkspace && selectedId === sourceId;
    setBots((current) => current.map((bot) => (
      bot.id === sourceId ? result.source : bot.id === targetId ? result.target : bot
    )));
    composerDraftsRef.current = moveComposerDraft(composerDraftsRef.current, composerDraftKey(sourceId, threadId), composerDraftKey(targetId, movedId));
    if (isCodebase(source)) setCodePanes((panes) => dropCodePaneForThread(panes, sourceId, threadId, currentCodeSessionScope()));
    if (wasOpen) {
      showComposerDraftIfOpen(sourceId);
      pendingOpenThreadRef.current = { botId: targetId, threadId: movedId, moved: true };
      return;
    }
    flashNotice({ tone: "neutral", title: `Moved to ${isCodebase(target) ? target.name : "Agent"}`, detail: parkedChatTitle(result.target.previousChats[0]) });
  }

  async function loadArchivedChatFor(botId, archiveId) {
    const bot = botsRef.current.find((candidate) => candidate.id === botId);
    const entry = (bot?.chatArchives || []).find((archive) => archive.id === archiveId);
    if (!entry) return null;
    if (!isArchiveSummary(entry)) return entry;
    if (!window.outpost?.loadArchive) return entry;
    try {
      const loaded = await window.outpost.loadArchive({ botId, archiveId });
      return loaded && typeof loaded === "object" ? loaded : null;
    } catch {
      return null;
    }
  }

  async function unarchiveBotChat(botId, archiveId) {
    const loaded = await loadArchivedChatFor(botId, archiveId);
    if (!loaded) return;
    updateBot(botId, (current) => unarchiveToPreviousChats(current, archiveId, { archive: loaded }));
  }

  async function undoArchiveToast() {
    const toast = archiveToast;
    if (!toast) return;
    if (toast.projectKey) {
      setArchivedProjectKeys((current) => current.filter((key) => key !== toast.projectKey));
      dismissArchiveToast();
      return;
    }
    if (toast.spaceKey) {
      setPinnedProjectSpaces((current) => {
        const existing = current[toast.spaceKey] || [];
        return {
          ...current,
          [toast.spaceKey]: existing.map((item) => item.id === toast.spaceId ? { ...item, archived: false } : item),
        };
      });
      dismissArchiveToast();
      return;
    }
    const loaded = await loadArchivedChatFor(toast.botId, toast.archiveId);
    if (!loaded) {
      dismissArchiveToast();
      return;
    }
    updateBot(toast.botId, (current) => (
      toast.restoreLive
        ? restoreArchivedChat(current, toast.archiveId, { archive: loaded })
        : unarchiveToPreviousChats(current, toast.archiveId, { archive: loaded })
    ));
    if (toast.restoreLive) {
      composerDraftsRef.current = swapInComposerDraft(composerDraftsRef.current, toast.botId, toast.archiveId);
      showComposerDraftIfOpen(toast.botId);
    }
    setExpandedThreadBotId(toast.botId);
    dismissArchiveToast();
  }

  async function restoreBotChat(botId, archiveId) {
    const bot = botsRef.current.find((candidate) => candidate.id === botId);
    if (!bot || !(bot.chatArchives || []).some((archive) => archive.id === archiveId)) return;
    const loaded = await loadArchivedChatFor(botId, archiveId);
    if (!loaded) return;
    const latestBot = botsRef.current.find((candidate) => candidate.id === botId);
    if (!latestBot || !(latestBot.chatArchives || []).some((archive) => archive.id === archiveId)) return;
    const outgoingId = makeId("thread");
    const hadLive = hasLiveChat(latestBot);
    updateBot(botId, (current) => restoreArchivedChat(current, archiveId, { id: outgoingId, archive: loaded }));
    composerDraftsRef.current = swapInComposerDraft(composerDraftsRef.current, botId, archiveId, hadLive ? outgoingId : "");
    showComposerDraftIfOpen(botId);
    if (isCodebase(latestBot)) {
      const scope = currentCodeSessionScope();
      if (scope === "codebase") {
        restoreCodePaneInspector(getCodePane(codePanesRef.current, paneThreadKey(botId)));
      } else {
        const next = hadLive
          ? remapCodePaneOnPark(codePanesRef.current, botId, outgoingId, scope)
          : codePanesRef.current;
        setCodePanes(dropCodePane(next, paneThreadKey(botId)));
        restoreCodePaneInspector(emptyCodePane());
      }
    }
    focusComposer();
  }

  function copyBotId(botId) {
    const bot = botsRef.current.find((candidate) => candidate.id === botId);
    if (!bot) return;
    const value = bot.threadId || bot.id;
    const copyTarget = document.createElement("textarea");
    copyTarget.value = value;
    copyTarget.setAttribute("readonly", "");
    copyTarget.style.position = "fixed";
    copyTarget.style.opacity = "0";
    document.body.appendChild(copyTarget);
    copyTarget.select();
    document.execCommand("copy");
    copyTarget.remove();
    navigator.clipboard?.writeText(value).catch(() => {});
  }

  function requestDeleteBot(botId) {
    if (isPrimaryAgent(botsRef.current.find((bot) => bot.id === botId))) return;
    setDeleteState({ busy: false, error: "" });
    setDeleteCandidateId(botId);
  }

  function cleanupDeletedTeammate(targetId, nextBots, nextSelectedId) {
    const ids = new Set((Array.isArray(targetId) ? targetId : [targetId]).filter(Boolean));
    setCodePanes((panes) => dropCodebasePanes(panes, ids));
    setBots(nextBots);
    setApprovals((current) => current.filter((approval) => !ids.has(approval.botId)));
    if (ids.has(selectedId) || !nextBots.some((conversation) => conversation.id === selectedId)) {
      setSelectedId(nextSelectedId);
      setInspectorOpen(false);
      setPreviewOpen(false);
    }
    setComposerEntities((current) => current.filter((entity) => !ids.has(entity.id)));
    runMap.current.forEach((botId, runId) => {
      if (ids.has(botId)) {
        runMap.current.delete(runId);
        runMessageMap.current.delete(runId);
        handoffResponseRef.current.delete(runId);
      }
    });
    ids.forEach((id) => queueDispatchingRef.current.delete(id));
  }

  async function stopTeammateRun(target) {
    if (target.status === "working" && target.runId) {
      const stopped = window.outpost
        ? await window.outpost.stopBot(target.runId, "teammate run stopped")
        : computerConnection.configured
          ? await browserComputer.stop(target.runId)
          : await browserAiProvider.stop(target.runId);
      if (stopped === false) throw new Error("The active run could not be stopped.");
    }
    abandonConversationRun(target);
  }

  async function deleteBot() {
    const target = botsRef.current.find((bot) => bot.id === deleteCandidateId);
    if (!target) return;
    if (isPrimaryAgent(target)) {
      setDeleteState({ busy: false, error: "Outpost's primary agent cannot be deleted." });
      return;
    }
    setDeleteState({ busy: true, error: "" });
    try {
      await stopTeammateRun(target);
      await Promise.all(runningParkedThreads(target).map((thread) => stopParkedThreadRun(target.id, thread)));
      const applied = applyTeammateDelete(botsRef.current, target.id, selectedId);
      if (!applied.deleted) throw new Error("This teammate could not be deleted.");
      cleanupDeletedTeammate(target.id, applied.bots, applied.selectedId);
      setDeleteCandidateId(null);
      setDeleteState({ busy: false, error: "" });
    } catch (error) {
      setDeleteState({ busy: false, error: error.message || `Could not delete this ${isGroupConversation(target) ? "project" : "teammate"}.` });
    }
  }

  function handoffForPermission(message) {
    if (!message?.handoffId) return null;
    const source = botsRef.current.find((bot) => (bot.messages || []).some((item) => item.id === message.handoffId));
    return source?.messages.find((item) => item.id === message.handoffId)?.handoff || null;
  }

  function resolveHostedPermissionMessage(conversation, message, resolved) {
    if (!(conversation.messages || []).some((item) => item.id === message.id)) return conversation;
    return {
      ...conversation,
      messages: message.livePermission
        ? conversation.messages.filter((item) => item.id !== message.id)
        : conversation.messages.map((item) => item.id === message.id ? resolved : item),
    };
  }

  function answerLivePermission(runId, allowed, remember = false, permissionId = "") {
    if (window.outpost?.answerPermission) return window.outpost.answerPermission({ runId, allowed, remember, permissionId });
    return browserAiProvider.answerPermission({ runId, allowed, remember, permissionId });
  }

  /** Saves an "Always allow" answer: every grant the approved call needed, each listed in Settings. */
  function saveStandingPermission(message, allowed, remember) {
    const grants = message.permission?.standing ? message.permission.grants || [] : [];
    if (!allowed || remember !== PERMISSION_ALLOW_ALWAYS || !grants.length) return;
    updatePreference("toolGrants", grants.reduce((saved, grant) => addToolGrant(saved, grant), preferencesRef.current.toolGrants));
  }

  function resolveChoicePrompt(message, { status, answer, choiceKey } = {}) {
    if (message?.author !== "choice" || message.choiceStatus !== "pending") return;
    const hostId = permissionHostId(message, selectedId);
    const askingBotId = message.botId || hostId;
    const resolved = resolveChoicePromptMessage(message, { status, answer, choiceKey });
    const delegated = Boolean(message.handoffId && hostId && hostId !== askingBotId);
    if (!hostId) return;

    if (message.livePermission) {
      const allowed = permissionAllowedFromChoice({ status, answer });
      const remember = permissionRememberFromChoice({ status, answer });
      saveStandingPermission(message, allowed, remember);
      answerLivePermission(message.runId, allowed, remember, message.permission?.permissionId);
      updateBot(hostId, (conversation) => resolveHostedPermissionMessage(conversation, message, resolved));
      if (delegated && askingBotId !== hostId) {
        updateBot(askingBotId, (bot) => resolveHostedPermissionMessage(bot, message, resolved));
      }
      return;
    }

    if (status === "dismissed") {
      if (message.groupChatId && message.groupTask) {
        const group = botsRef.current.find((candidate) => candidate.id === message.groupChatId);
        const stream = group?.messages?.find((item) => item.id === `group-stream-${message.runId}`);
        if (stream?.text) groupResponseRef.current.set(message.runId, stream.text);
        updateBot(message.groupChatId, (conversation) => ({
          ...resolveHostedPermissionMessage(conversation, message, resolved),
          status: conversation.id === hostId ? "idle" : conversation.status,
        }));
        if (hostId !== message.groupChatId) {
          updateBot(hostId, (bot) => ({
            ...resolveHostedPermissionMessage(bot, message, resolved),
            status: "idle",
            queuePaused: false,
            threadFinished: !(bot.messageQueue?.length),
          }));
        }
        finishGroupTask(message.groupTask, askingBotId, "", message.runId);
        const handoff = handoffForPermission(message);
        if (handoff) updateHandoffSource(handoff, "failed", "Prompt dismissed by user");
        return;
      }
      updateBot(hostId, (bot) => ({
        ...bot,
        status: "idle",
        queuePaused: false,
        threadFinished: !(bot.messageQueue?.length),
        messages: bot.messages.map((item) => item.id === message.id ? resolved : item),
      }));
      if (delegated) {
        updateBot(askingBotId, (bot) => ({ ...bot, status: "idle", queuePaused: false, threadFinished: !(bot.messageQueue?.length) }));
        const handoff = handoffForPermission(message);
        if (handoff) updateHandoffSource(handoff, "failed", "Prompt dismissed by user");
      }
      return;
    }

    const relay = buildChoicePromptRelay({
      promptId: message.id,
      question: message.text,
      answer,
      choiceKey,
    });
    if (message.groupChatId && message.groupTask) {
      updateBot(message.groupChatId, (group) => ({
        ...resolveHostedPermissionMessage(group, message, resolved),
        status: "working",
        queuePaused: false,
        threadFinished: false,
      }));
      if (hostId !== message.groupChatId) {
        updateBot(hostId, (bot) => ({
          ...resolveHostedPermissionMessage(bot, message, resolved),
          status: "idle",
          queuePaused: false,
          threadFinished: false,
        }));
      }
      updateBot(askingBotId, (bot) => ({
        ...bot,
        queuePaused: false,
        messageQueue: [{
          ...message.groupTask,
          id: relay.id,
          internalRelay: true,
          text: "",
          prompt: relay.prompt,
        }, ...(bot.messageQueue || [])],
      }));
      const handoff = handoffForPermission(message);
      if (handoff) updateHandoffSource(handoff, "running");
      return;
    }
    updateBot(hostId, (bot) => {
      const next = {
        ...bot,
        status: "idle",
        threadFinished: false,
        messages: bot.messages.map((item) => item.id === message.id ? resolved : item),
      };
      return delegated ? next : withChoicePromptOutcome(next, relay);
    });
    if (delegated) {
      updateBot(askingBotId, (bot) => withChoicePromptOutcome({
        ...bot,
        status: "idle",
        queuePaused: false,
        threadFinished: false,
      }, relay));
      const handoff = handoffForPermission(message);
      if (handoff) updateHandoffSource(handoff, "running");
    }
  }

  async function refreshAgentPluginCatalog() {
    try {
      const status = await agentPlugins.listAgentPlugins();
      const plugins = Array.isArray(status?.plugins) ? status.plugins : [];
      setAgentPluginCatalog(plugins);
      return plugins;
    } catch {
      return agentPluginCatalog;
    }
  }

  function mcpInstallFields(message) {
    const fields = [];
    if (message.needsCommand || (message.transport === "stdio" && !message.command)) {
      fields.push({
        name: "command",
        label: `${message.displayName || message.name} command`,
        hint: "Local executable, such as a venv python.",
        placeholder: "/path/to/python",
        value: message.command || "",
      });
      fields.push({
        name: "args",
        label: "Arguments",
        hint: "Optional. Example: -m marketing_tool.mcp_server",
        placeholder: "-m package.mcp_server",
        value: Array.isArray(message.args) ? message.args.join(" ") : (message.args || ""),
      });
    } else if (message.needsUrl) {
      fields.push({
        name: "url",
        type: "url",
        label: `${message.displayName || message.name} server`,
        hint: "Paste the MCP server URL.",
        placeholder: "https://",
      });
    }
    if (message.needsApiKey && !message.needsOauth) {
      fields.push({
        name: "apiKey",
        type: "password",
        label: `${message.displayName || message.name} API key`,
        hint: message.apiKeyHint || "Stored securely, never shown in chat.",
        placeholder: `Paste your ${message.displayName || message.name} API key`,
      });
    }
    return fields;
  }

  /** Saves the value straight to the vault; the conversation keeps only the name, env var, and hosts. */
  async function resolveSecretRequest(message, status, fields = {}) {
    if (message?.author !== "secret-request" || message.secretStatus !== "pending") return;
    const hostId = permissionHostId(message, selectedId);
    const askingBotId = message.requestedByBotId || hostId;
    if (!hostId) return;
    let saved = null;
    if (status === "saved") {
      const value = String(fields.value || "").trim();
      if (!value) {
        setSecretRequestError({ messageId: message.id, text: `Paste the ${message.secretName} value.` });
        return;
      }
      setSecretRequestBusyId(message.id);
      setSecretRequestError(null);
      try {
        saved = await saveSecret({
          name: message.secretName,
          value,
          env: String(fields.env ?? message.secretEnv ?? "").trim(),
          hosts: parseHostList(fields.hosts ?? (message.secretHosts || []).join(",")),
          description: message.text,
        });
      } catch (error) {
        setSecretRequestError({ messageId: message.id, text: error.message });
        return;
      } finally {
        setSecretRequestBusyId(null);
      }
    }
    setSecretRequestError(null);
    const relay = buildSecretRequestRelay({ messageId: message.id, name: message.secretName, saved, declined: status !== "saved" });
    const resolution = { messageId: message.id, status: status === "saved" ? "saved" : "declined", saved };
    if (hostId === askingBotId) {
      updateBot(hostId, (bot) => withSecretRequestOutcome({
        ...applySecretRequestResolution(bot, resolution),
        status: "idle",
        threadFinished: false,
      }, relay));
      return;
    }
    updateBot(hostId, (bot) => ({ ...applySecretRequestResolution(bot, resolution), status: "idle", threadFinished: !(bot.messageQueue?.length) }));
    updateBot(askingBotId, (bot) => withSecretRequestOutcome({ ...bot, status: "idle", queuePaused: false, threadFinished: false }, relay));
  }

  async function resolveMcpInstallRequest(message, status, fields = {}) {
    if (message?.author !== "mcp-install" || message.installStatus !== "pending") return;
    const hostId = permissionHostId(message, selectedId);
    const conversationId = hostId;
    const askingBotId = message.requestedByBotId || hostId;
    const delegated = Boolean(message.handoffId && hostId && hostId !== askingBotId);
    if (!conversationId) return;

    if (status !== "approved") {
      mcpAuthorizeTicketRef.current += 1;
      mcpAuthorizeControllerRef.current?.abort();
      mcpAuthorizeControllerRef.current = null;
      setMcpInstallBusyId(null);
      if (message.groupChatId && message.groupTask) {
        const group = botsRef.current.find((candidate) => candidate.id === message.groupChatId);
        const stream = group?.messages?.find((item) => item.id === `group-stream-${message.runId}`);
        if (stream?.text) groupResponseRef.current.set(message.runId, stream.text);
        updateBot(message.groupChatId, (conversation) => applyMcpInstallResolution(conversation, { messageId: message.id, status: "cancelled" }));
        if (hostId !== message.groupChatId) {
          updateBot(hostId, (bot) => ({
            ...applyMcpInstallResolution(bot, { messageId: message.id, status: "cancelled" }),
            status: "idle",
            queuePaused: false,
            threadFinished: !(bot.messageQueue?.length),
          }));
        }
        finishGroupTask(message.groupTask, askingBotId, "", message.runId);
        const handoff = handoffForPermission(message);
        if (handoff) updateHandoffSource(handoff, "failed", "Connector request skipped");
        setMcpInstallError(null);
        return;
      }
      const relay = buildMcpInstallOutcomeRelay({
        confirmationId: message.id,
        displayName: message.displayName,
        name: message.name,
        mcpId: message.mcpId,
        approved: false,
        mode: message.mode,
        needsOauth: message.needsOauth,
      });
      updateBot(conversationId, (bot) => {
        const next = { ...applyMcpInstallResolution(bot, { messageId: message.id, status: "cancelled" }), status: "idle", threadFinished: !(bot.messageQueue?.length) };
        return delegated ? next : withMcpInstallOutcome(next, relay);
      });
      if (delegated) {
        updateBot(askingBotId, (bot) => withMcpInstallOutcome({
          ...bot,
          status: "idle",
          queuePaused: false,
          threadFinished: false,
        }, relay));
        const handoff = handoffForPermission(message);
        if (handoff) updateHandoffSource(handoff, "running");
      }
      setMcpInstallError(null);
      return;
    }

    const url = String(fields.url || message.url || "").trim();
    const command = String(fields.command || message.command || "").trim();
    const args = String(fields.args || "").trim()
      ? String(fields.args).trim().split(/\s+/).filter(Boolean)
      : (Array.isArray(message.args) ? message.args : []);
    const cwd = String(fields.cwd || message.cwd || "").trim();
    const stdio = message.transport === "stdio" || Boolean(command);
    const apiKey = String(fields.apiKey || "").trim();
    if (message.needsCommand && !command) {
      setMcpInstallError({ messageId: message.id, text: "Enter the local MCP command." });
      return;
    }
    if (message.needsUrl && !url && !command) {
      setMcpInstallError({ messageId: message.id, text: "Paste the MCP server URL." });
      return;
    }
    if (message.needsApiKey && !message.needsOauth && !apiKey) {
      setMcpInstallError({ messageId: message.id, text: `Paste the ${message.displayName || message.name} API key.` });
      return;
    }

    setMcpInstallBusyId(message.id);
    setMcpInstallError(null);
    const ticket = ++mcpAuthorizeTicketRef.current;
    const controller = new AbortController();
    mcpAuthorizeControllerRef.current = controller;
    try {
      let nextCatalog = agentPluginCatalog;
      if (message.needsOauth) {
        nextCatalog = (await agentPlugins.authorizeMcpConnector({
          id: message.mcpId,
          name: message.name,
          displayName: message.displayName,
          url,
        }, { signal: controller.signal }))?.plugins || await refreshAgentPluginCatalog();
        setAgentPluginCatalog(Array.isArray(nextCatalog) ? nextCatalog : agentPluginCatalog);
      } else if (!message.found || url || command) {
        nextCatalog = (await agentPlugins.configureConnector({
          id: message.mcpId,
          name: message.name,
          displayName: message.displayName,
          url: stdio ? "" : url,
          command: stdio ? command : "",
          args: stdio ? args : [],
          cwd: stdio ? cwd : "",
          transport: stdio ? "stdio" : undefined,
          apiKey,
        }))?.plugins || await refreshAgentPluginCatalog();
        setAgentPluginCatalog(Array.isArray(nextCatalog) ? nextCatalog : agentPluginCatalog);
      } else {
        nextCatalog = await refreshAgentPluginCatalog();
      }
      const catalogIds = catalogMcpEntries(nextCatalog).map((item) => item.id);
      const access = setTeammateMcpAllowed(
        botsRef.current.find((bot) => bot.id === askingBotId) || {},
        message.mcpId,
        true,
        catalogIds,
      );
      updateBot(askingBotId, (bot) => ({ ...bot, ...access }));
      const relay = buildMcpInstallOutcomeRelay({
        confirmationId: message.id,
        displayName: message.displayName,
        name: message.name,
        mcpId: message.mcpId,
        approved: true,
        mode: message.mode,
        needsOauth: message.needsOauth,
      });
      if (message.groupChatId && message.groupTask) {
        updateBot(message.groupChatId, (group) => ({
          ...applyMcpInstallResolution(group, { messageId: message.id, status: "approved" }),
          status: "working",
          queuePaused: false,
          threadFinished: false,
        }));
        if (hostId !== message.groupChatId) {
          updateBot(hostId, (bot) => ({
            ...applyMcpInstallResolution(bot, { messageId: message.id, status: "approved" }),
            status: "idle",
            queuePaused: false,
            threadFinished: false,
          }));
        }
        updateBot(askingBotId, (bot) => ({
          ...bot,
          ...access,
          queuePaused: false,
          messageQueue: [{
            ...message.groupTask,
            id: relay.id,
            internalRelay: true,
            text: "",
            prompt: relay.prompt,
            capabilities: relay.capabilities,
          }, ...(bot.messageQueue || [])],
        }));
        const handoff = handoffForPermission(message);
        if (handoff) updateHandoffSource(handoff, "running");
      } else if (delegated) {
        updateBot(conversationId, (bot) => ({
          ...applyMcpInstallResolution(bot, { messageId: message.id, status: "approved" }),
          status: "idle",
          queuePaused: false,
          threadFinished: false,
        }));
        updateBot(askingBotId, (bot) => withMcpInstallOutcome({
          ...bot,
          ...access,
          status: "idle",
          queuePaused: false,
          threadFinished: false,
        }, relay));
        const handoff = handoffForPermission(message);
        if (handoff) updateHandoffSource(handoff, "running");
      } else {
        updateBot(conversationId, (bot) => withMcpInstallOutcome({
          ...applyMcpInstallResolution({ ...bot, ...access }, { messageId: message.id, status: "approved" }),
          status: "idle",
          threadFinished: false,
        }, relay));
      }
      if (ticket !== mcpAuthorizeTicketRef.current) return;
      setMcpInstallBusyId(null);
      mcpAuthorizeControllerRef.current = null;
    } catch (error) {
      if (ticket !== mcpAuthorizeTicketRef.current || error?.name === "AbortError") {
        setMcpInstallBusyId(null);
        return;
      }
      setMcpInstallBusyId(null);
      mcpAuthorizeControllerRef.current = null;
      setMcpInstallError({ messageId: message.id, text: error.message || "Could not add that connector." });
    }
  }

  async function resolveTeammateDeleteRequest(message, status) {
    if (message?.author !== "teammate-delete" || message.deleteStatus !== "pending") return;
    const requestedByBotId = message.requestedByBotId;
    if (status !== "approved") {
      setBots((current) => current.map((bot) => {
        if (bot.id !== requestedByBotId) return bot;
        return withTeammateDeleteOutcome(
          applyTeammateDeleteResolution([bot], { messageId: message.id, requestedByBotId, status: "cancelled" })[0],
          { confirmationId: message.id, teammateName: message.teammateName, approved: false },
        );
      }));
      setTeammateDeleteError(null);
      return;
    }

    const target = botsRef.current.find((bot) => bot.id === message.teammateId);
    if (!target) {
      setBots((current) => applyTeammateDeleteResolution(current, {
        messageId: message.id,
        requestedByBotId,
        status: "missing",
      }));
      return;
    }

    if (isPrimaryAgent(target)) {
      setBots((current) => applyTeammateDeleteResolution(current, {
        messageId: message.id,
        requestedByBotId,
        status: "cancelled",
      }));
      setTeammateDeleteError({ messageId: message.id, text: "Outpost's primary agent cannot be deleted." });
      return;
    }

    setTeammateDeleteBusyId(message.id);
    setTeammateDeleteError(null);
    try {
      await stopTeammateRun(target);
      const applied = applyTeammateDelete(botsRef.current, target.id, selectedId);
      if (!applied.deleted) throw new Error("This teammate could not be deleted.");
      const resolved = applyTeammateDeleteResolution(applied.bots, {
        messageId: message.id,
        requestedByBotId,
        status: "approved",
      }).map((bot) => bot.id === requestedByBotId
        ? withTeammateDeleteOutcome(bot, { confirmationId: message.id, teammateName: message.teammateName, approved: true })
        : bot);
      cleanupDeletedTeammate(target.id, resolved, applied.selectedId);
      setTeammateDeleteBusyId(null);
    } catch (error) {
      setTeammateDeleteBusyId(null);
      setTeammateDeleteError({ messageId: message.id, text: error.message || "Could not delete this teammate." });
    }
  }

  async function resolveSkillDeleteRequest(message, status) {
    if (message?.author !== "skill-delete" || message.deleteStatus !== "pending") return;
    const requestedByBotId = message.requestedByBotId;
    if (status !== "approved") {
      setBots((current) => applySkillDeleteResolution(current, {
        messageId: message.id,
        requestedByBotId,
        status: "cancelled",
      }).map((bot) => bot.id === requestedByBotId
        ? withSkillDeleteOutcome(bot, { confirmationId: message.id, skillName: message.skillName, approved: false })
        : bot));
      setSkillDeleteError(null);
      return;
    }

    setSkillDeleteBusyId(message.id);
    setSkillDeleteError(null);
    try {
      const result = await agentPlugins.deleteAgentSkill({
        providerId: message.providerId,
        skillId: message.skillId,
        revision: message.revision,
      });
      const removedKeys = new Set(result.deleted?.keys || [result.deleted?.id, result.deleted?.skillId, result.deleted?.name].filter(Boolean));
      setBots((current) => applySkillDeleteResolution(current, {
        messageId: message.id,
        requestedByBotId,
        status: "approved",
      }).map((bot) => {
        const resolved = bot.id === requestedByBotId
          ? withSkillDeleteOutcome(bot, { confirmationId: message.id, skillName: message.skillName, approved: true })
          : bot;
        if (!Array.isArray(resolved.allowedSkillIds)) return resolved;
        return { ...resolved, allowedSkillIds: resolved.allowedSkillIds.filter((id) => !removedKeys.has(id)) };
      }));
      setAgentPluginCatalog(Array.isArray(result.plugins) ? result.plugins : []);
      setComposerEntities((current) => current.filter((entity) => entity.kind !== "skill" || !removedKeys.has(entity.id)));
      setComposerInvocations((current) => current.filter((item) => item.type !== "skill" || !removedKeys.has(item.id)));
      setSkillDeleteBusyId(null);
    } catch (error) {
      setSkillDeleteBusyId(null);
      setSkillDeleteError({ messageId: message.id, text: error.message || "Could not delete this skill." });
    }
  }

  /**
   * New schedules from the Schedules page belong to the primary agent. A starter fills the name,
   * instruction, and timing.
   */
  async function addRoutine(starter = null) {
    const owner = primaryAgent || bots.find((bot) => isWorkConversation(bot));
    if (!owner) return;
    setRoutineLimitNotice("");
    const blank = createRoutineRecord({ id: makeId("routine"), name: starter?.name, prompt: starter?.prompt });
    const routine = starter?.schedule ? updateRoutine(blank, { schedule: { ...blank.schedule, ...starter.schedule } }) : blank;
    updateBot(owner.id, (bot) => ({
      ...bot,
      routines: [...routineItemsFor(bot), routine],
    }));
    setEditingRoutineId(routine.id);
  }

  function changeRoutine(botId, routineId, changes) {
    if (!botId) return;
    updateBot(botId, (bot) => ({
      ...bot,
      routines: routineItemsFor(bot).map((routine) => routine.id === routineId ? updateRoutine(routine, changes) : routine),
    }));
  }

  /**
   * Move a schedule to where its Belongs to choice says it runs: Work, Work
   * for a Project, or a codebase (directly or as a Project's linked codebase).
   */
  async function changeRoutineOwner(botId, routineId, value, { runInCodebaseId = "" } = {}) {
    const from = botsRef.current.find((bot) => bot.id === botId);
    const routine = routineItemsFor(from).find((item) => item.id === routineId);
    if (!routine) return;
    const target = resolveRoutineOwner(value, {
      workOwnerId: primaryAgent?.id || "",
      projects: workspaceProviderState.projects,
      codebases: codebaseList(botsRef.current),
      runInCodebaseId,
    });
    if (!target) return;
    const destination = botsRef.current.find((bot) => bot.id === target.ownerId);
    if (routine.tracking) {
      const scope = (owner, item) => routineProject(owner, item)?.id || (routineOwnerKind(owner) === "codebase" ? owner.id : null);
      if (scope(from, routine) !== scope(destination, target) && !await suspendTracking([routine])) return;
    }
    moveRoutine(from.id, routineId, target.ownerId, { project: target.project });
  }

  /** Move a schedule to another owner, or update it in place on the same one, keeping its id and run history. */
  function moveRoutine(fromId, routineId, toId, changes) {
    setBots((current) => moveRoutineBetweenOwners(current, { fromId, toId, routineId, changes }));
  }

  /** Link a codebase to one Project, or clear the link with null. */
  /** A folder linked to a Project runs bound to it, so the agent can read and update that client's databases. */
  function codebaseProjectBinding(bot) {
    const link = isCodebase(bot) ? normalizeProjectLink(bot.projectLink) : null;
    return link ? workspaceBinding({ providerId: link.providerId, project: projectLinkRecord(link) }) : null;
  }

  /** Opens one of a folder's threads: a parked one comes back live, the live one just clears its unread mark. */
  /**
   * Switching threads or folders swaps the side panel to that thread's tabs, or closes it.
   * That is navigation, not the user opening or closing the panel, so it happens without the slide.
   * The class outlasts the panel transition, because a parked thread reopens a beat later.
   */
  function snapPanelForSwitch() {
    if (panelSnapTimerRef.current) clearTimeout(panelSnapTimerRef.current);
    setPanelSnap(true);
    panelSnapTimerRef.current = setTimeout(() => {
      panelSnapTimerRef.current = null;
      setPanelSnap(false);
    }, PANEL_SNAP_MS);
  }

  function openFolderThread(codebaseId, thread) {
    snapPanelForSwitch();
    setHeldUnreadPlaceId(thread.unread && !thread.pinned ? codebaseId : null);
    if (!thread.current) {
      openParkedBotChat(codebaseId, thread.id).then(() => openPlace(codebaseId));
      return;
    }
    openPlace(codebaseId);
  }

  /** The newest threads across a Project's folders, for its page. Empty new chats are left out. */
  function projectThreads(project, limit = 6) {
    const now = new Date();
    return projectFolders(project)
      .flatMap((folder) => codebaseThreads(folder, now, selected?.id || null).map((thread) => ({ ...thread, folderId: folder.id, folderName: folder.name })))
      .filter((thread) => thread.timestamp > 0)
      .sort((left, right) => right.timestamp - left.timestamp)
      .slice(0, limit);
  }

  /** The folders linked to a Project, for its row on the Projects page and its Folders section. */
  function projectFolders(project) {
    const link = normalizeProjectLink(project);
    return link ? codebases.filter((codebase) => sameProject(normalizeProjectLink(codebase.projectLink), link)) : [];
  }

  // Only link to a matching schedule message still on this device.
  function resolveDataRun(runId) {
    if (!runId) return null;
    const matches = (thread) => thread.messages?.some((item) => item.author === "routine" && item.runId === runId);
    for (const bot of botsRef.current) {
      if (matches(bot)) return () => openPlace(bot.id);
      const parked = bot.previousChats?.find(matches);
      if (parked) return () => openParkedBotChat(bot.id, parked.id).then(() => openPlace(bot.id));
    }
    return null;
  }

  async function suspendTracking(routines) {
    try {
      await Promise.all(routines.map(({ id }) => window.outpost.projectData({ action: "suspend", routine: id })));
      return true;
    } catch (error) {
      window.alert("Could not change Projects. Check tracking in Schedules. " + error.message);
      return false;
    }
  }

  async function linkCodebaseProject(codebaseId, project) {
    const folder = botsRef.current.find((bot) => bot.id === codebaseId);
    const tracked = routineItemsFor(folder).filter((routine) => routine.tracking);
    if (tracked.length && folder.projectLink?.id !== project?.id && !await suspendTracking(tracked)) return;
    updateBot(codebaseId, (bot) => ({ ...bot, projectLink: normalizeProjectLink(project) }));
  }

  async function deleteRoutine(routineId, botId = selected?.id) {
    if (!botId) return;
    setRoutineLimitNotice("");
    const routine = routineItemsFor(botsRef.current.find((bot) => bot.id === botId))
      .find((item) => item.id === routineId);
    if (routine?.tracking) {
      try {
        const { profile } = await window.outpost.projectData({ action: "profile", routine: routineId });
        if (profile) await window.outpost.projectData({ action: "remove", routine: routineId, body: { revision: profile.revision } });
      } catch (error) {
        setRoutineLimitNotice(error.message);
        return;
      }
    }
    updateBot(botId, (bot) => ({
      ...bot,
      routines: routineItemsFor(bot).filter((routine) => routine.id !== routineId),
    }));
    setEditingRoutineId((current) => current === routineId ? null : current);
  }

  function dispatchRoutine(botId, routine, tick, { test = false, triggerEvent = null } = {}) {
    const bot = botsRef.current.find((candidate) => candidate.id === botId);
    if (!bot || isGroupConversation(bot)) {
      if (triggerEvent) settleTriggerEvent(triggerEvent.id, "failed", "The routine for this trigger is gone.");
      return;
    }
    if (!test && !triggerEvent && routineItemsFor(bot).find((item) => item.id === routine.id)?.completedAt) return;
    const project = routineProject(bot, routine);
    const binding = project && routineOwnerKind(bot) !== "codebase"
      ? workspaceBinding({ providerId: project.providerId, project: projectLinkRecord(project) })
      : null;
    const { message, seed } = scheduledThreadRun(bot, routine, {
      id: makeId("routine-run"),
      threadId: makeId("thread"),
      tick,
      test,
      project,
      triggerEvent,
      binding,
      bindingInstruction: workspaceBindingInstruction(binding),
    });
    // Each run gets its own thread, parked when the owner already has a live
    // chat, so a schedule never posts into the thread the user has open.
    updateBot(botId, (current) => seedStartedThread({
      ...current,
      routines: routineItemsFor(current).map((item) => !test && !triggerEvent && item.id === routine.id ? markRoutineDispatched(item, tick) : item),
    }, seed));
    startMessageRun(startedThreadOrigin(bot, seed), message, { appendUserMessage: false });
  }

  routineDispatcherRef.current = dispatchRoutine;

  function settleTriggerEvent() {}

  function testRunRoutine(botId, routine) {
    if (!botId || !routine?.prompt?.trim()) return;
    dispatchRoutine(botId, routine, new Date(), { test: true });
    setEditingRoutineId(null);
  }

  async function injectLiveRun(message, mode, conversation = selected) {
    const conversationId = conversation?.id;
    const targetRunId = conversation?.runId;
    const streamPrefix = isGroupConversation(conversation) ? "group-stream" : "stream";
    if (!conversationId || !targetRunId) return false;
    const payload = { runId: targetRunId, prompt: message.prompt || message.text, images: message.images };
    try {
      const result = window.outpost
        ? await window.outpost[mode === "steer" ? "steerBot" : "followUpBot"](payload)
        : await browserAiProvider[mode === "steer" ? "steer" : "followUp"](payload);
      if (!result?.ok) return false;
      updateBotForRun(conversationId, targetRunId, (bot) => {
        const userMessage = { id: message.id || makeId("user"), runId: targetRunId, author: "user", ...userMessageFields(message) };
        // Pi delivers a steer only after the current turn's tools finish. Until
        // it reports delivery, the prompt waits at the end of the thread and
        // the run keeps streaming above it.
        if (result.deferred && mode === "steer" && bot.runId === targetRunId) {
          return { ...bot, messages: [...bot.messages, { ...userMessage, steerPending: true, steerMessage: message }] };
        }
        // A work transcript splits at the steer: what the run already showed
        // stays above the prompt, and the rest of the run streams below it.
        const steered = bot.runId === targetRunId ? steerWorkTranscript(bot, targetRunId, userMessage) : null;
        if (steered) return steered;
        const streamId = `${streamPrefix}-${targetRunId}`;
        const streamIndex = bot.runId === targetRunId ? bot.messages.findIndex((item) => item?.id === streamId) : -1;
        // Nothing is visible yet, or the stream is a plain group reply, so the
        // prompt sits above the run message. Without a stream message, use the
        // activity stack's run anchor instead of appending after the thinking
        // and tool history.
        const activityIndex = activityStackInsertIndex(bot.messages, targetRunId, true);
        const insertIndex = streamIndex >= 0 ? streamIndex : activityIndex;
        const messages = insertIndex < bot.messages.length
          ? [...bot.messages.slice(0, insertIndex), userMessage, ...bot.messages.slice(insertIndex)]
          : [...bot.messages, userMessage];
        return { ...bot, messages };
      });
      return true;
    } catch {
      return false;
    }
  }

  function submitSpeedPreview(prompt, speedMode = selectedSpeed) {
    const result = speedPreview.onSubmit({ text: prompt, ...selectedRunModel, reasoningEffort: selectedEffort, speedMode });
    setComposerModelError(result?.error || "");
    if (result?.error) return;
    updateBot(selected.id, (bot) => ({ ...bot, speedMode }));
    setDraft("");
  }

  /** Send while dictating finishes the dictation, so a message never leaves without its last words. */
  function submitComposer(event) {
    if (dictation.get().phase === "idle") return submitMessage(event);
    event.preventDefault();
    return dictation.finish();
  }

  async function submitMessage(event, { modifier = false } = {}) {
    event?.preventDefault();
    const prompt = draftStoreRef.current.get().trim();
    if (!selected || !prompt || findPendingChoice(selected.messages) || findPendingMcpInstall(selected.messages) || findPendingSecretRequest(selected.messages)) return;
    if (speedPreview) {
      submitSpeedPreview(prompt);
      return;
    }
    // Resolve the live thread fresh: `selected` may be a stale render and threads share the
    // conversation id, so status checks and the run must use the committed state.
    const liveSelected = botsRef.current.find((candidate) => candidate.id === selected.id) || selected;
    const command = parseGoalCommand(prompt, selectedRunModel.providerId === "openai-codex");
    const commandError = goalCommandError(command, selectedRunModel.providerId, selectedCatalogModel);
    if (commandError) {
      flashNotice({ tone: "error", title: commandError });
      return;
    }
    const message = consumeComposerMessage(prompt);
    focusComposer();
    if (isGroupConversation(liveSelected)) {
      dispatchGroupMessage(liveSelected, message);
      focusComposer();
      return;
    }
    if (message.mentions?.length) {
      await startMessageRun(liveSelected, message);
      focusComposer();
      return;
    }
    // Settings > Models picks whether Enter queues or steers a working run; Cmd+Enter does the other.
    const goalControl = ["show", "clear", "pause", "resume"].includes(command?.kind);
    if ((goalControl && liveSelected.status === "working" && liveSelected.runId)
      || shouldSteerWorkingRun({ mode: preferences.workingSend, modifier, conversation: liveSelected })) {
      await steerWorkingRun(liveSelected, message);
      focusComposer();
      return;
    }
    if (liveSelected.status === "working" || liveSelected.status === "needs-input") {
      updateBot(liveSelected.id, (bot) => ({ ...bot, messageQueue: [...(bot.messageQueue || []), message] }));
      focusComposer();
      return;
    }
    if (liveSelected.messageQueue?.length) {
      updateBot(liveSelected.id, (bot) => ({ ...bot, status: "idle", queuePaused: false, messageQueue: [...bot.messageQueue, message] }));
      focusComposer();
      return;
    }
    await startMessageRun(liveSelected, message);
    focusComposer();
  }

  function startGroupTurn(group, message, { consumeQueued = false } = {}) {
    const snapshot = botsRef.current;
    const participants = orderedGroupParticipants(group, snapshot, message.mentions || []);
    if (!participants.length) return;
    const turnId = makeId("group-turn");
    const firstParticipant = participants[0];
    const firstTask = createGroupTaskMessage({
      group,
      originalMessage: message,
      participant: firstParticipant,
      participants,
      replies: [],
      sequenceIndex: 0,
      turnId,
    });

    setBots((current) => {
      const withGroup = current.some((candidate) => candidate.id === group.id) ? current : [...current, group];
      const latestGroup = withGroup.find((candidate) => candidate.id === group.id);
      if (!latestGroup) return current;
      if (latestGroup.groupTurn || latestGroup.status === "working" || latestGroup.status === "needs-input") {
        if (consumeQueued) return current;
        return current.map((conversation) => conversation.id === group.id ? {
          ...conversation,
          messageQueue: (conversation.messageQueue || []).some((queued) => queued.id === message.id)
            ? conversation.messageQueue
            : [...(conversation.messageQueue || []), message],
        } : conversation);
      }
      return withGroup.map((conversation) => {
        if (conversation.id === group.id) {
          const queuedIndex = consumeQueued ? (conversation.messageQueue || []).findIndex((queued) => queued.id === message.id) : -1;
          const messageQueue = queuedIndex >= 0
            ? [...conversation.messageQueue.slice(0, queuedIndex), ...conversation.messageQueue.slice(queuedIndex + 1)]
            : (conversation.messageQueue || []);
          return {
            ...conversation,
            status: "working",
            responseComplete: false,
            threadFinished: false,
            messageQueue,
            pendingGroupTaskIds: [firstTask.groupTaskId],
            groupTurn: {
              id: turnId,
              originalMessage: message,
              participantIds: participants.map((participant) => participant.id),
              remainingParticipantIds: participants.slice(1).map((participant) => participant.id),
              replies: [],
              activeParticipantId: firstParticipant.id,
              activeTask: firstTask,
              activePhase: "open",
              followUpsUsed: 0,
              historyMessages: group.messages.slice(-12),
            },
            messages: stampNewMessages(conversation.messages, [...conversation.messages, {
              id: `user-${message.id}`,
              author: "user",
              ...userMessageFields(message),
            }]),
          };
        }
        if (conversation.id === firstParticipant.id) return {
          ...conversation,
          queuePaused: false,
          messageQueue: [...(conversation.messageQueue || []), firstTask],
        };
        return conversation;
      });
    });
  }

  function dispatchGroupMessage(group, message) {
    const latestGroup = botsRef.current.find((candidate) => candidate.id === group.id) || group;
    if (latestGroup.groupTurn || latestGroup.status === "working" || latestGroup.status === "needs-input" || latestGroup.pendingGroupTaskIds?.length || latestGroup.messageQueue?.length) {
      updateBot(group.id, (conversation) => ({
        ...conversation,
        messageQueue: [...(conversation.messageQueue || []), message],
      }));
      return;
    }
    startGroupTurn(latestGroup, message);
  }

  function consumeComposerMessage(prompt) {
    const draft = draftStoreRef.current.get();
    const sentAttachments = attachments;
    const sentQuotes = normalizeChatQuotes(composerQuotes);
    const sentInvocations = composerInvocations;
    const leadingTrim = draft.length - draft.trimStart().length;
    const serialized = serializeComposerEntities(composerEntities, prompt, leadingTrim);
    const mentions = serialized.mentions;
    const capabilities = filterCapabilitiesForMcpAccess(filterCapabilitiesForSkillAccess(serialized.capabilities, agentPluginCatalog, selectedSkillAccess), agentPluginCatalog, selectedMcpAccess);
    setDraft("");
    setComposerEntities([]);
    setComposerQuotes([]);
    setMentionToken(null);
    setAttachments([]);
    setComposerInvocations([]);
    return {
      id: makeId("queued"),
      text: prompt,
      prompt: userMessagePrompt({
        text: prompt,
        mentions,
        capabilities,
        attachments: sentAttachments,
        quotes: sentQuotes,
        invocations: sentInvocations,
        planMode: preferences.planMode,
      }),
      time: "Now",
      mentions,
      capabilities,
      attachments: sentAttachments,
      quotes: sentQuotes,
      images: attachmentImages(sentAttachments),
    };
  }

  function selectComposerSuggestion(item) {
    if (item.kind === "bot") return;
    if (item.kind === "command") {
      const prefix = item.name + " ";
      const rest = draftStoreRef.current.get().slice(mentionToken.end).trimStart();
      const delta = prefix.length + rest.length - draftStoreRef.current.get().length;
      setComposerEntities((current) => shiftComposerEntities(current, mentionToken.end, delta));
      setDraft(prefix + rest);
      setMentionToken(null);
      setMentionActiveIndex(0);
      requestAnimationFrame(() => {
        composerInputRef.current?.focus();
        composerInputRef.current?.setSelectionRange(prefix.length, prefix.length);
      });
      return;
    }
    const entity = { key: makeId("chip"), kind: item.kind, id: item.id, name: item.name, skillId: item.skillId, pluginName: item.pluginName, skillNames: item.skillNames };
    const next = insertComposerEntity(draftStoreRef.current.get(), composerEntities, mentionToken, entity);
    setDraft(next.draft);
    setComposerEntities(next.entities);
    setMentionToken(null);
    setMentionActiveIndex(0);
    requestAnimationFrame(() => {
      composerInputRef.current?.focus();
      composerInputRef.current?.setSelectionRange(0, 0);
    });
  }

  function removeComposerEntity(key) {
    setComposerEntities((current) => current.filter((entity) => entity.key !== key));
    requestAnimationFrame(() => {
      composerInputRef.current?.focus();
      const end = draftStoreRef.current.get().length;
      composerInputRef.current?.setSelectionRange(end, end);
    });
  }

  function handleComposerSegmentChange(start, end, event, afterEntity = false) {
    const draft = draftStoreRef.current.get();
    const value = event.target.value;
    const nextDraft = `${draft.slice(0, start)}${value}${draft.slice(end)}`;
    const delta = value.length - (end - start);
    setDraft(nextDraft);
    setComposerEntities((current) => shiftComposerEntities(current, end, delta, { afterEntity }));
    const caret = start + (event.target.selectionStart ?? value.length);
    const nextToken = mentionTokenAtCaret(nextDraft, caret) || skillTokenAtCaret(nextDraft, caret);
    setMentionToken((current) => (current === nextToken ? current : nextToken));
    setMentionActiveIndex((current) => (current === 0 ? current : 0));
  }

  function handleComposerChange(event) {
    const value = event.target.value;
    setDraft(value);
    const caret = event.target.selectionStart ?? value.length;
    const nextToken = mentionTokenAtCaret(value, caret) || skillTokenAtCaret(value, caret);
    setMentionToken((current) => (current === nextToken ? current : nextToken));
    setMentionActiveIndex((current) => (current === 0 ? current : 0));
  }

  /** The composer field with the cursor and where it is in the draft, or the end of the draft when none has it. */
  function composerCaret() {
    const active = document.activeElement;
    const typing = Number.isInteger(active?.selectionStart) && active.closest(".composer") && active.closest(".composer") === composerInputRef.current?.closest(".composer");
    const input = typing ? active : composerInputRef.current;
    const base = Number(input?.dataset.segmentStart || 0);
    const length = draftStoreRef.current.get().length;
    return { input, base, start: typing ? base + active.selectionStart : length, end: typing ? base + active.selectionEnd : length };
  }

  function insertDictatedText(text, place) {
    const draft = draftStoreRef.current.get();
    const { input, base, start, end } = place?.draft === draft ? place : composerCaret();
    const next = insertDictation(draft, start, end, text);
    setDraft(next.value);
    setComposerEntities((current) => shiftComposerEntities(current, end, next.value.length - draft.length, { afterEntity: Boolean(input?.previousElementSibling) }));
    requestAnimationFrame(() => {
      input?.focus({ preventScroll: true });
      input?.setSelectionRange(next.caret - base, next.caret - base);
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) input?.animate([{ transform: "translateY(-24px)" }, { transform: "none" }], { duration: 240, easing: "cubic-bezier(.22, 1, .36, 1)" });
    });
  }

  function handleComposerKeyDown(event) {
    const draft = draftStoreRef.current.get();
    const composerSuggestion = currentComposerSuggestion(draft);
    if (mentionToken && composerSuggestions.length) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const direction = event.key === "ArrowDown" ? 1 : -1;
        setMentionActiveIndex((current) => (current + direction + composerSuggestions.length) % composerSuggestions.length);
        return;
      }
      const suggestion = composerSuggestions[mentionActiveIndex] || composerSuggestions[0];
      const exactCommand = suggestion.kind === "command" && draft.trim().toLowerCase() === "/goal";
      if ((event.key === "Enter" && !exactCommand) || event.key === "Tab") {
        event.preventDefault();
        selectComposerSuggestion(suggestion);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setMentionToken(null);
        return;
      }
    }
    const replyKey = composerHasEntities || attachments.length ? 0 : replyKeyNumber(event, draft);
    const replyButton = replyKey ? liveReplyButton(conversationRef.current, replyKey) : null;
    if (replyButton) {
      event.preventDefault();
      replyButton.click();
      return;
    }
    const plainKey = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey;
    if (composerSuggestion && plainKey && (event.key === "Tab" || event.key === "ArrowRight")) {
      event.preventDefault();
      const input = event.currentTarget;
      setDraft(composerSuggestion);
      requestAnimationFrame(() => input.setSelectionRange?.(composerSuggestion.length, composerSuggestion.length));
      return;
    }
    if (event.key === "Backspace" && composerHasEntities && event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === 0) {
      const start = Number(event.currentTarget.dataset.segmentStart || 0);
      const previous = [...composerEntities].sort((left, right) => left.offset - right.offset).findLast((entity) => entity.offset === start)
        || [...composerEntities].sort((left, right) => left.offset - right.offset).at(-1);
      if (previous && start === previous.offset) {
        event.preventDefault();
        removeComposerEntity(previous.key);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitMessage(event, { modifier: event.metaKey || event.ctrlKey });
    }
  }

  function queueMentionHandoff(sourceBot, message, mention) {
    const target = mention || message.mentions?.[0];
    const dispatchKey = target ? `${message.id}:${target.id}` : message.id;
    if (!target || dispatchedHandoffsRef.current.has(dispatchKey)) return null;
    const targetBot = botsRef.current.find((candidate) => candidate.id === target.id && candidate.id !== sourceBot.id);
    if (!targetBot) return null;

    dispatchedHandoffsRef.current.add(dispatchKey);
    const handoffId = `handoff-${message.id}-${targetBot.id}`;
    const delegatedMessage = buildDelegatedMessage({ sourceBot, targetBot, message, handoffId });
    const intent = delegatedMessage.handoff.intent || classifyMentionIntent(message.text, target, message);
    const transcript = [{
      id: `${handoffId}-task`,
      fromId: sourceBot.id,
      fromName: sourceBot.name,
      text: delegatedMessage.text,
    }];
    const job = {
      intent,
      handoffId,
      sourceBotId: sourceBot.id,
      sourceBotName: sourceBot.name,
      sourceMessageId: message.id,
      targetBotId: targetBot.id,
      targetBotName: targetBot.name,
      delegatedTask: delegatedMessage.handoff.delegatedTask,
      sourceRequest: delegatedMessage.handoff.sourceRequest,
    };

    updateBot(sourceBot.id, (bot) => ({
      ...bot,
      messages: bot.messages.some((item) => item.id === handoffId)
        ? bot.messages
        : [...bot.messages, {
            id: handoffId,
            author: "handoff",
            text: handoffStatusText(targetBot.name, "queued"),
            time: "Now",
            targetBotId: targetBot.id,
            targetBotName: targetBot.name,
            sourceMessageId: message.id,
            handoffStatus: "queued",
            handoff: { ...delegatedMessage.handoff, transcript },
          }],
    }));
    return job;
  }

  function queueMentionHandoffs(sourceBot, message) {
    const unique = [...new Map(handoffMentions(message).map((item) => [item.id, item])).values()];
    return unique.map((mention) => queueMentionHandoff(sourceBot, message, mention)).filter(Boolean);
  }

  /**
   * Gives the thread that owns `runId` its own branch and worktree, and returns
   * it. A folder that cannot have one (not a git repository, no commits, a
   * detached HEAD) keeps the thread in the shared folder and says so once. A
   * cloud thread needs the branch, so it gets `{ error }` instead.
   */
  async function startThreadBranch(botId, runId, thread, message) {
    // Read before the wait: the folder's choice can change for its next thread while this branch is made.
    const inCloud = (botsRef.current.find((candidate) => candidate.id === botId) || thread).runOn === "cloud";
    if (inCloud) setCloudStarts((current) => new Set(current).add(runId));
    updateBot(botId, (current) => updateRunThread(current, runId, (owner) => ({ ...owner, thinking: "Starting a branch for this thread…" })));
    let result;
    try {
      result = await createThreadWorktree({ path: thread.workspace, title: threadBranchTitle(thread, message) });
    } catch (error) {
      result = { ok: false, error: error.message || "" };
    }
    if (inCloud) setCloudStarts((current) => new Set([...current].filter((id) => id !== runId)));
    if (!result?.ok && inCloud) return { error: result?.code === "NOT_A_REPO" ? "Cloud threads need a Git folder. Set this folder up with Git, or choose Local below." : `Could not start this cloud thread. ${result?.error || ""}`.trim() };
    if (!result?.ok) {
      if (result?.code !== "NOT_A_REPO") flashNotice({ tone: "error", title: "Could not start a branch for this thread", detail: `${result?.error || ""} It is working in the shared folder.`.trim() });
      return null;
    }
    const worktree = { path: result.path, root: result.root, repo: result.repo, branch: result.branch, base: result.base, ...(inCloud ? { cloud: true } : {}) };
    updateBot(botId, (current) => updateRunThread(current, runId, (owner) => ({ ...owner, worktree, gitBranch: worktree.branch })));
    return worktree;
  }

  async function startMessageRun(bot, message, { appendUserMessage = true } = {}) {
    if (ISOLATED_PREVIEW_FIXTURE || !bot || !message) return;
    if (teamworkEnabled && message.mentions?.length && !message.handoff && !message.internalRelay && !message.groupChatId) {
      updateBotForOrigin(bot.id, bot, (current) => {
        const userMessage = {
          id: `user-${message.id}`,
          author: "user",
          ...userMessageFields(message),
        };
        const messages = appendUserMessage ? [...current.messages, userMessage] : current.messages;
        return withFallbackChatTitle({
          ...current,
          responseComplete: false,
          threadFinished: false,
          messages,
        }, messages);
      });
      const mentionJobs = queueMentionHandoffs(bot, message);
      await startMessageRun(bot, {
        ...message,
        mentions: [],
        mentionJobs,
        mentionHandoff: true,
        prompt: mentionJobs.length ? buildSourceMentionPrompt(bot, message, mentionJobs) : message.prompt,
      }, { appendUserMessage: false });
      return;
    }
    const skillAccess = runSkillAccess(bot);
    const mcpAccess = {
      ...runMcpAccess(bot),
      skippedMcpIds: skippedMcpIdsForRun(bot.messages, message),
    };
    const selectedCapabilities = filterCapabilitiesForMcpAccess(
      filterCapabilitiesForSkillAccess(message.capabilities || [], agentPluginCatalog, skillAccess),
      agentPluginCatalog,
      mcpAccess,
    );
    const capabilities = resolveRunMcpCapabilities(selectedCapabilities, agentPluginCatalog, mcpAccess);
    const runPrompt = [message.prompt, boundMcpInstruction(capabilities, selectedCapabilities)].filter(Boolean).join("\n\n");
    const runId = makeId("run");
    const userMessageId = makeId("user");
    runMap.current.set(runId, bot.id);
    runMessageMap.current.set(runId, message);
    updateBotForOrigin(bot.id, bot, (current) => {
      const userMessage = message.routine
        ? { id: userMessageId, runId, author: "routine", text: message.routine.name || message.text, time: message.time || "Now", routineId: message.routine.id, test: Boolean(message.test) }
        : message.handoff
          ? { id: userMessageId, runId, author: "delegation", text: message.text, time: message.time || "Now", handoff: message.handoff }
          : { id: userMessageId, runId, author: "user", ...userMessageFields(message) };
      const seededEvent = Boolean(message.routineEventId) && current.messages.some((item) => item.id === message.routineEventId);
      const shouldAddUserMessage = appendUserMessage || (message.routine && !seededEvent);
      const messages = seededEvent
        ? current.messages.map((item) => item.id === message.routineEventId ? { ...item, runId } : item)
        : shouldAddUserMessage ? [...current.messages, userMessage] : current.messages;
      return withFallbackChatTitle({
        ...current,
        status: "working",
        queuePaused: false,
        responseComplete: false,
        threadFinished: false,
        runId,
        activityRunId: runId,
        activityRuntime: "tools",
        modelFallback: message.modelOverride ? modelFallbackForRun(null, {
          runId,
          from: conversationRunModel(current),
          to: message.modelOverride,
          resetsAt: current.modelFallback?.resetsAt,
        }) : null,
        activities: [],
        messages: runShowsWorkTranscript(message) ? [...messages, createWorkMessage(runId)] : messages,
        thinking: "Orienting to the task…",
        thoughts: [],
      }, messages);
    });

    if (message.handoff) updateHandoffSource(message.handoff, "running");

    if (MENTION_FIXTURE) {
      const priorGroupReply = message.groupPreviousReplies?.at(-1);
      const reply = message.groupChatId
        ? priorGroupReply
          ? `@${priorGroupReply.participantName}, I’ll build on that by splitting the work by specialty and keeping one shared context.`
          : `We can solve the same problem together instead of making you switch chats. I’m ${bot.name}, and I’ll take the part that fits my specialty.`
        : message.internalRelay
        ? message.relay?.response || "The teammate completed the delegated request."
        : message.handoff
          ? /\bjoke\b/i.test(message.handoff.delegatedTask || message.text)
            ? "Why did the developer go broke? Because they used up all their cache."
            : "I’m doing well—what can I help with?"
          : message.mentionJobs?.length
            ? [
                "TO_TEAMMATE:",
                message.mentionJobs.some((job) => job.intent === "tell")
                  ? "Why the campaign dumped the landing page: too many clicks, not enough commitment."
                  : `The user asked what you're up to. Give ${bot.name} a short status: what you're working on, what's waiting, and anything they should know.`,
                "TO_USER:",
                message.mentionJobs.some((job) => job.intent === "tell")
                  ? "Sent. I’ll keep this thread for the user."
                  : "Asking them now. I’ll pass it along when they reply.",
              ].join("\n")
          : "I’ve asked the tagged teammate and will bring their answer back here.";
      const delay = message.internalRelay ? 420 : message.handoff ? 760 : 480;
      setTimeout(() => handleBotEvent({ runId, botId: bot.id, type: "agent.message", text: reply }), delay);
      setTimeout(() => handleBotEvent({ runId, botId: bot.id, type: "agent.completed" }), delay + 140);
      setTimeout(() => handleBotEvent({ runId, botId: bot.id, type: "run.completed", threadId: bot.threadId }), delay + 220);
      return;
    }

    // Bind the request to the thread that started this run. Threads share a
    // conversation id, so the latest live chat may already be a different
    // thread if the user switched while this run was starting.
    const latest = botsRef.current.find((candidate) => candidate.id === bot.id) || bot;
    let requestBot = conversationForStartedRun(latest, runId, bot);
    if (shouldStartThreadOnBranch(latest, requestBot, { runId, message })) {
      const worktree = await startThreadBranch(bot.id, runId, requestBot, message);
      // A thread meant for the cloud must not quietly run on the Mac instead.
      if (worktree?.error) {
        handleBotEvent({ runId, botId: bot.id, type: "run.failed", error: worktree.error });
        return;
      }
      if (worktree) requestBot = { ...requestBot, worktree, gitBranch: worktree.branch };
      // Stop pressed while the branch was being set up: the thread keeps its branch for the next message.
      const owner = findConversationForRun(bot.id, runId);
      if (owner && owner.runId !== runId) {
        runMap.current.delete(runId);
        runMessageMap.current.delete(runId);
        return;
      }
    }
    const runModel = conversationRunModel(requestBot);
    // A thread seeded with this prompt already shows it; the prompt itself is sent below.
    const requestMessages = requestBot.messages.filter((item) => item?.id !== `user-${message.id}`);
    // Only a reply the user is waiting on in this chat gets a suggested next message.
    const suggestReply = !message.handoff && !message.groupChatId && !message.mentionJobs?.length
      && !message.internalRelay && !message.scheduledRun && !message.routine;
    const workspaceFields = {
      ...(parseGoalCommand(message.text) ? { commandText: message.text } : {}),
      botId: requestBot.id,
      botName: requestBot.name,
      botRole: requestBot.role,
      browserScope: getCodePane(codePanesRef.current, paneKeyFor(requestBot)).sessionId || requestBot.id,
      // React may still be batching the first message. Use its allocated ID even then,
      // so the first run and later runs share tabs and script globals only within this chat.
      browserSandbox: requestBot.messages?.[0]?.id || userMessageId,
      conversationId: message.groupChatId || requestBot.id,
      branchOrigin: requestBot.branchOrigin || null,
      rewind: message.rewind || null,
      // Sent from Outpost's side panel in Chrome: the run does its browser work in the user's Chrome.
      chromePanel: Boolean(message.chromePanel),
      canvases: workspaceCanvasCatalog(botsRef.current),
      // "Continue with <fallback>" runs once on that model; the thread keeps its own.
      model: message.modelOverride?.model || runModel.model,
      providerId: message.modelOverride?.providerId || runModel.providerId,
      modelFallbacks: normalizeModelFallbacks(preferences.modelFallbacks),
      // A thread in a folder names that folder; every run gets the same tools either way.
      codebase: isCodebase(requestBot) ? { id: requestBot.id, name: requestBot.name, worktree: threadWorktree(requestBot) } : null,
      teammates: botsRef.current.filter((item) => isWorkConversation(item)).map((item) => ({
        id: item.id,
        name: item.name,
        title: item.title || "",
        role: item.role || "",
        color: item.color,
        shape: item.shape,
        notifications: Boolean(item.notifications),
        model: item.model || "",
        providerId: item.providerId || "",
        skillsEnabled: item.skillsEnabled !== false,
        allowedSkillIds: Array.isArray(item.allowedSkillIds) ? item.allowedSkillIds : null,
        mcpEnabled: item.mcpEnabled !== false,
        allowedMcpIds: teammateMcpAccess(item).allowedMcpIds,
        sectionId: item.sectionId || "",
        routines: routineItemsFor(item).map((routine) => ({
          id: routine.id,
          name: routine.name,
          prompt: routine.prompt,
          enabled: routine.enabled !== false,
          schedule: routine.schedule,
          cron: routine.cron,
          createdAt: routine.createdAt,
          lastRunAt: routine.lastRunAt,
          ...(routine.completedAt ? { completedAt: routine.completedAt } : {}),
          // Without these the agent's tools saw every agent routine as having no Project, category, or trigger.
          project: routine.project,
          category: routine.category,
          tracking: routine.tracking,
          allowGitWrites: routine.allowGitWrites,
          trigger: routine.trigger,
        })),
      })),
      codebases: codebaseList(botsRef.current).map((item) => ({
        id: item.id,
        name: item.name,
        workspace: item.workspace,
        folderColor: item.folderColor,
        projectLink: normalizeProjectLink(item.projectLink),
        routines: routineItemsFor(item),
      })),
      folderGroups: folderGroupsRef.current,
      projects: workspaceProjectsRef.current.map((project) => normalizeProjectLink(project)).filter(Boolean),
      sections: sidebarSectionsRef.current,
      defaultNotifications: preferences.notifyCompleted,
      teamworkEnabled: false,
      skillAccess,
      mcpAccess,
      workspaceBinding: message.workspaceBinding || codebaseProjectBinding(requestBot),
      scheduledRun: message.scheduledRun || null,
    };

    if (window.outpost) {
      try {
        const result = await window.outpost.runBot({
          runId,
          ...workspaceFields,
          prompt: runPrompt,
          messages: requestMessages,
          threadId: requestBot.threadId,
          workingDirectory: requestBot.workspace.startsWith("~") ? undefined : threadFolder(requestBot),
          permissionMode: message.scheduledRun ? TOOL_MODE_FULL : normalizeToolMode(preferences.toolMode),
          toolRules: preferences.toolRules,
          toolGrants: toolGrantKeys(preferences.toolGrants),
          imageProvider: preferences.imageProvider,
          openRouterImageModel: preferences.openRouterImageModel,
          shellSandbox: preferences.shellSandbox === true,
          reasoningEffort: requestBot.reasoningEffort || preferences.reasoningEffort,
          speedMode: requestBot.speedMode || preferences.speedMode,
          promptSuggestions: suggestReply ? preferences.promptSuggestions : "off",
          capabilities,
          images: message.images || [],
        });
        if (result?.threadId) updateBotForRun(bot.id, runId, (current) => ({ ...current, threadId: result.threadId }));
      } catch (error) {
        handleBotEvent({ runId, botId: bot.id, type: "run.failed", error: error.message || "Agent run failed." });
      }
      return;
    }

    try {
      await browserAiProvider.run({
        runId,
        ...workspaceFields,
        prompt: runPrompt,
        messages: requestMessages,
        threadId: requestBot.threadId,
        permissionMode: message.scheduledRun ? TOOL_MODE_FULL : normalizeToolMode(preferences.toolMode),
        toolRules: preferences.toolRules,
        toolGrants: toolGrantKeys(preferences.toolGrants),
        shellSandbox: preferences.shellSandbox === true,
        reasoningEffort: requestBot.reasoningEffort || preferences.reasoningEffort,
        speedMode: requestBot.speedMode || preferences.speedMode,
        capabilities,
        images: message.images || [],
      }, handleBotEvent);
    } catch (error) {
      handleBotEvent({ runId, botId: bot.id, type: "run.failed", error: error.message || "Agent run failed." });
    }
  }

  function continueLimitedRun(message) {
    if (!selected || !message.retryMessage) return;
    const botId = selected.id;
    const continuation = {
      ...message.retryMessage,
      id: makeId("continue"),
      prompt: `Continue the previous task from the computer's current state. Do not restart work that is already complete.\n\nOriginal request:\n${message.retryMessage.prompt}`,
    };
    updateBot(botId, (bot) => ({
      ...bot,
      status: "idle",
      queuePaused: false,
      messages: bot.messages.filter((item) => item.id !== message.id),
    }));
    setTimeout(() => {
      const latestBot = botsRef.current.find((bot) => bot.id === botId);
      if (latestBot) startMessageRun({ ...latestBot, status: "idle", runId: null }, continuation, { appendUserMessage: false });
    }, 0);
  }

  function retryWithStandardSpeed(message) {
    if (!selected || !message.retryMessage || isRunningStatus(selected.status)) return;
    const botId = selected.id;
    const origin = { ...selected, speedMode: "standard" };
    const retry = {
      ...message.retryMessage,
      id: makeId("retry-standard"),
      prompt: `Continue the original request using the current state. Check what already completed and do not repeat finished work.\n\nOriginal request:\n${message.retryMessage.prompt || message.retryMessage.text}`,
    };
    updateBot(botId, (bot) => ({ ...bot, speedMode: "standard", queuePaused: false, messages: bot.messages.map((item) => item.id === message.id ? { ...item, recovery: null, retryMessage: null } : item) }));
    setTimeout(() => {
      const latest = botsRef.current.find((bot) => bot.id === botId);
      if (latest) startMessageRun({ ...conversationForStartedRun(latest, null, origin), speedMode: "standard" }, retry, { appendUserMessage: false });
    }, 0);
  }

  /** "Continue with <fallback>": picks the stopped request up on the fallback model for this one run. */
  function continueWithFallback(message) {
    if (!selected) return;
    const continuation = usageLimitContinuation(message.retryMessage, message.fallback, makeId("continue"));
    if (!continuation) return;
    const botId = selected.id;
    updateBot(botId, (bot) => ({
      ...bot,
      status: "idle",
      queuePaused: false,
      messages: bot.messages.map((item) => item.id === message.id ? { ...item, recovery: null, retryMessage: null } : item),
    }));
    setTimeout(() => {
      const latestBot = botsRef.current.find((bot) => bot.id === botId);
      if (latestBot) startMessageRun({ ...latestBot, status: "idle", runId: null }, continuation, { appendUserMessage: false });
    }, 0);
  }

  /**
   * Opens the editor on the latest message. A working run stops first, as
   * Claude Code's Esc does, and the editor opens once the run has settled so
   * its file checkpoint is in place.
   */
  async function startEditingMessage(messageId) {
    const live = selected && (botsRef.current.find((candidate) => candidate.id === selected.id) || selected);
    if (!live || lastEditableUserMessageId(live) !== messageId) return;
    if (isRunningStatus(live.status) && live.runId) {
      const settled = waitForRunToSettle(live.runId);
      await stopRun();
      await settled;
    }
    setEditingMessageId(messageId);
  }

  /** Replaces the latest user message and everything after it, then sends the edit. */
  async function sendEditedMessage(messageId, text, { restoreFiles = false } = {}) {
    const live = selected && (botsRef.current.find((candidate) => candidate.id === selected.id) || selected);
    const edit = live && rewindForEdit(live, messageId, text, { id: makeId("edited"), planMode: preferences.planMode });
    setEditingMessageId(null);
    if (!edit) return;
    if (restoreFiles && isCodebase(live)) {
      const result = await restoreCheckpoint({ path: threadFolder(live), checkpoints: replacedFileCheckpoints(live, messageId) });
      if (result?.ok === false) {
        flashNotice({ tone: "error", title: "Could not undo the reply's file changes", detail: result.error || "" });
      } else if (result?.skipped?.length) {
        const count = result.skipped.length;
        flashNotice({ tone: "neutral", title: `Kept ${count === 1 ? "1 file" : `${count} files`} you changed after the reply`, detail: result.skipped.map((entry) => entry.path).slice(0, 3).join(", ") });
      }
    }
    updateBot(live.id, (bot) => ({ ...bot, messages: edit.conversation.messages, threadId: null }));
    await startMessageRun({ ...edit.conversation, status: "idle", runId: null }, edit.message);
    focusComposer();
  }

  function showMessageVersion(messageId, target) {
    if (!selected) return;
    setEditingMessageId(null);
    updateBot(selected.id, (bot) => switchMessageVersion(bot, messageId, target));
  }

  function stopLimitedRun(messageId) {
    if (!selected) return;
    updateBot(selected.id, (bot) => ({
      ...bot,
      status: "idle",
      queuePaused: true,
      messages: bot.messages.map((message) => message.id === messageId
        ? { ...message, recovery: null, retryMessage: null }
        : message),
    }));
  }

  runStarterRef.current = startMessageRun;

  function removeQueuedMessage(messageId) {
    if (!selected) return;
    updateBot(selected.id, (bot) => removeFromQueue(bot, messageId));
  }

  function clearQueuedMessages() {
    if (!selected) return;
    updateBot(selected.id, clearVisibleQueue);
  }

  function saveQueuedMessageText(messageId, text) {
    if (!selected) return;
    updateBot(selected.id, (bot) => editInQueue(bot, messageId, text));
  }

  function moveQueuedMessageToFront(messageId) {
    if (!selected) return;
    updateBot(selected.id, (bot) => moveToQueueFront(bot, messageId));
  }

  async function sendQueuedMessageNow(messageId) {
    if (!selected || findPendingChoice(selected.messages) || findPendingMcpInstall(selected.messages) || findPendingSecretRequest(selected.messages)) return;
    const message = selected.messageQueue?.find((item) => item.id === messageId);
    if (!message) return;
    removeQueuedMessage(messageId);
    if (selected.status === "working" && selected.runId) {
      await steerWorkingRun(selected, message);
      return;
    }
    await startMessageRun({ ...selected, status: "idle", runId: null }, message);
  }

  /**
   * Steers a working run with a message. When the provider cannot take it live
   * (no steering support, or the run is already wrapping up), the message goes
   * to the front of the queue marked `steered` and sends on its own as soon as
   * the current response ends, even if that response failed.
   */
  async function steerWorkingRun(conversation, message) {
    if (await injectLiveRun(message, "steer", conversation)) return;
    updateBotForRun(conversation.id, conversation.runId, (bot) => ({
      ...bot,
      messageQueue: [{ ...message, steered: true }, ...(bot.messageQueue || []).filter((item) => item.id !== message.id)],
    }));
  }

  /** Clear on the activity line sends `/goal clear` the way the composer would: into the working run, or as a new message. */
  async function clearSelectedGoal() {
    if (!selected) return;
    const message = { id: makeId("queued"), text: "/goal clear", prompt: "/goal clear", time: "Now", attachments: [], images: [] };
    if (selected.runId && isRunningStatus(selected.status)) {
      await steerWorkingRun(selected, message);
      return;
    }
    await startMessageRun({ ...selected, status: "idle", runId: null }, message);
  }

  function dismissSelectedGoal(mode) {
    if (!selected) return;
    updateBot(selected.id, (bot) => {
      if (mode !== "Persistent") return { ...bot, messages: dismissGoal(bot.messages) };
      const reply = bot.messages.findLast((message) => message.work);
      return { ...bot, messages: bot.messages.map((message) => message === reply ? { ...message, markerDismissed: true } : message) };
    });
  }

  /** Resolves after React commits the next workspace change, so botsRef reads it. */
  function afterNextBotsCommit() {
    return new Promise((resolve) => {
      remoteCommitWaitersRef.current.push(resolve);
      setTimeout(resolve, 500);
    });
  }

  /**
   * Brings a parked thread back as its place's live thread without changing
   * what the desktop has selected, for phone actions that need the live
   * thread's queue or prompts.
   */
  async function openParkedThreadForRemote(botId, parkedId) {
    const bot = botsRef.current.find((candidate) => candidate.id === botId);
    if (!bot || !(bot.previousChats || []).some((item) => item.id === parkedId)) throw new Error("That chat is no longer on this Mac.");
    const outgoingId = makeId("thread");
    const hadLive = hasLiveChat(bot);
    updateBot(botId, (current) => openParkedChat(current, parkedId, { id: outgoingId }));
    composerDraftsRef.current = swapInComposerDraft(composerDraftsRef.current, botId, parkedId, hadLive ? outgoingId : "");
    if (isCodebase(bot)) {
      const next = remapCodePaneOnOpenParked(codePanesRef.current, botId, parkedId, hadLive ? outgoingId : "", currentCodeSessionScope());
      setCodePanes(next);
      if (botId === selectedId) restoreCodePaneInspector(getCodePane(next, paneThreadKey(botId)));
    }
    showComposerDraftIfOpen(botId);
    await afterNextBotsCommit();
  }

  function remoteThreadLocation(key) {
    const target = parseRemoteThreadKey(key);
    const place = target && botsRef.current.find((bot) => bot.id === target.placeId && (isPrimaryAgent(bot) || isCodebase(bot)));
    if (!place) throw new Error("That chat is no longer on this Mac.");
    const parked = target.threadId === LIVE_THREAD_ID || target.threadId === NEW_THREAD_ID
      ? null
      : (place.previousChats || []).find((thread) => thread.id === target.threadId);
    if (!parked && target.threadId !== LIVE_THREAD_ID && target.threadId !== NEW_THREAD_ID) throw new Error("That chat is no longer on this Mac.");
    return { place, threadId: target.threadId, parked, liveKey: remoteThreadKey(place.id, LIVE_THREAD_ID) };
  }

  /** A phone message, sent the way the composer sends: start a run, or queue behind the one working. */
  async function sendRemoteMessage({ key, text, photo, clientMessageId, providerId, model, effort, speed, modifier, context, deviceId }) {
    const prompt = String(text || "").trim();
    if (!prompt) throw new Error("Type a message first.");
    if (prompt.length > 50_000) throw new Error("That message is too long.");
    const seen = clientMessageId && remoteMessageKeysRef.current.get(clientMessageId);
    if (seen) return { key: seen, duplicate: true };
    const { place, threadId, parked, liveKey } = remoteThreadLocation(key);
    // The Chrome side panel adds the tab it was opened on; the run sees it, the chat shows only what was typed.
    const extra = String(context || "").trim().slice(0, 4000);
    if (photo && (typeof photo !== "string" || photo.length > 410000 || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(photo))) throw new Error("Choose a smaller JPEG.");
    const photos = photo ? [designCommentAttachment({id:makeId("attachment"),name:"iPhone.jpg",mimeType:"image/jpeg",dataUrl:photo})] : [];
    const message = { id: makeId("queued"), text: prompt, prompt: extra ? `${prompt}\n\n${extra}` : prompt, time: "Now", mentions: [], capabilities: [], attachments: photos, images: attachmentImages(photos), ...(deviceId === "chrome" ? { chromePanel: true } : {}) };
    const remember = (sentKey, extra = {}) => {
      if (clientMessageId) {
        remoteMessageKeysRef.current.set(clientMessageId, sentKey);
        if (remoteMessageKeysRef.current.size > 200) remoteMessageKeysRef.current.delete(remoteMessageKeysRef.current.keys().next().value);
      }
      return { key: sentKey, ...extra };
    };
    // The run shows the message and goes to working before its first await; the
    // whole turn can outlast the phone's request timeout, so answer once it starts.
    const beginRun = (bot) => {
      void startMessageRun(bot, message).catch((error) => console.error("Phone message run failed", error));
    };
    // The composer's Enter and Cmd+Enter. A phone build that predates steering sends no modifier and always queues.
    const steers = (conversation) => modifier !== undefined && shouldSteerWorkingRun({ mode: preferences.workingSend, modifier: Boolean(modifier), conversation });
    const modelFields = remoteModelFields({ providerId, model, effort, speed });
    if (threadId === NEW_THREAD_ID) {
      if (hasLiveChat(botsRef.current.find((bot) => bot.id === place.id))) {
        await clearBotChat(place.id);
        await afterNextBotsCommit();
      }
      // A new chat starts on the model the phone picked; the run reads it from the thread.
      if (Object.keys(modelFields).length) updateBot(place.id, (bot) => ({ ...bot, ...modelFields }));
      beginRun({ ...(botsRef.current.find((bot) => bot.id === place.id) || place), ...modelFields });
      return remember(liveKey);
    }
    if (parked) {
      const busy = isRunningStatus(parked.status) || parked.messageQueue?.length || findPendingChoice(parked.messages) || findPendingMcpInstall(parked.messages) || findPendingSecretRequest(parked.messages);
      if (!busy) {
        beginRun(projectParkedThread(place, parked));
        return remember(key);
      }
      // A parked run takes a steer where it is; the thread only moves to queue behind it.
      if (steers(parked) && !isQueueLocked(parked)) {
        await steerWorkingRun(projectParkedThread(place, parked), message);
        return remember(key, { steered: true });
      }
      // Only the live thread has a queue that sends after the current run.
      await openParkedThreadForRemote(place.id, parked.id);
    }
    const live = botsRef.current.find((bot) => bot.id === place.id);
    if (isQueueLocked(live)) throw new Error(REMOTE_QUEUE_LOCKED);
    if (steers(live)) {
      await steerWorkingRun(live, message);
      return remember(liveKey, { steered: true });
    }
    if (live.status === "working" || live.status === "needs-input") {
      updateBot(place.id, (bot) => ({ ...bot, messageQueue: [...(bot.messageQueue || []), message] }));
      return remember(liveKey, { queued: true });
    }
    if (live.messageQueue?.length) {
      updateBot(place.id, (bot) => ({ ...bot, status: "idle", queuePaused: false, messageQueue: [...bot.messageQueue, message] }));
      return remember(liveKey, { queued: true });
    }
    beginRun(live);
    return remember(liveKey);
  }

  async function stopRemoteRun({ key }) {
    const { place, threadId, parked } = remoteThreadLocation(key);
    const thread = threadId === LIVE_THREAD_ID ? botsRef.current.find((bot) => bot.id === place.id) : parked;
    const runId = thread?.status === "working" ? thread.runId : null;
    if (!runId) return { stopped: false };
    await stopRunById(runId, "phone stop button");
    updateBotForRun(place.id, runId, (bot) => bot.runId === runId ? ({ ...bot, status: "idle", queuePaused: true, threadFinished: false, runId: null, thinking: "" }) : bot);
    return { stopped: true };
  }

  /** Answers an approval or question from the phone with the same outcome as the in-chat buttons. */
  async function answerRemotePrompt({ key, messageId, choiceIndex, text, dismiss = false }) {
    const { place, threadId, parked, liveKey } = remoteThreadLocation(key);
    const thread = threadId === LIVE_THREAD_ID ? botsRef.current.find((bot) => bot.id === place.id) : parked;
    const message = (thread?.messages || []).find((item) => item.id === messageId);
    if (!message || message.author !== "choice" || message.choiceStatus !== "pending") throw new Error("That question was already answered.");
    const index = Number(choiceIndex);
    const custom = String(text || "").trim();
    const picked = Number.isInteger(index) && message.choices?.[index] ? { answer: message.choices[index], choiceKey: choiceLetter(index) } : null;
    if (!dismiss && !picked && !(custom && message.allowCustom)) throw new Error("Choose one of the options.");
    const answer = dismiss ? { status: "dismissed" } : { status: "answered", ...(picked || { answer: custom }) };
    if (message.livePermission) {
      // A live permission holds its run open; answer it in place, even in a parked thread.
      const allowed = permissionAllowedFromChoice(answer);
      const remember = permissionRememberFromChoice(answer);
      saveStandingPermission(message, allowed, remember);
      answerLivePermission(message.runId, allowed, remember, message.permission?.permissionId);
      const resolved = resolveChoicePromptMessage(message, answer);
      updateBotForRun(place.id, message.runId, (conversation) => resolveHostedPermissionMessage(conversation, message, resolved));
      return { key };
    }
    if (parked) await openParkedThreadForRemote(place.id, parked.id);
    const live = botsRef.current.find((bot) => bot.id === place.id);
    const current = (live?.messages || []).find((item) => item.id === messageId) || message;
    resolveChoicePrompt(current, answer);
    return { key: liveKey };
  }

  /** Model, provider, and effort fields from a phone command, validated against the catalog. */
  function remoteModelFields({ providerId, model, effort, speed } = {}) {
    const fields = {};
    if (providerId && model) {
      const known = composerModelGroups.find((group) => group.id === providerId)?.models.some((option) => option.value === model);
      if (!known) throw new Error("That model isn't available on this Mac.");
      Object.assign(fields, { providerId, model });
    }
    if (effort) {
      if (!MODEL_EFFORTS.some((option) => option.value === effort)) throw new Error("Unknown effort.");
      fields.reasoningEffort = effort;
    }
    if (speed) {
      if (!MODEL_SPEEDS.some((option) => option.value === speed)) throw new Error("Unknown speed.");
      fields.speedMode = speed;
    }
    return fields;
  }

  /** Sets a thread's model or effort, live or parked, the way the composer's picker does. */
  function updateRemoteThreadSettings({ key, ...settings }) {
    const { place, threadId, parked } = remoteThreadLocation(key);
    const fields = remoteModelFields(settings);
    if (!Object.keys(fields).length) return { key };
    if (parked) {
      updateBot(place.id, (bot) => ({ ...bot, previousChats: (bot.previousChats || []).map((thread) => thread.id === parked.id ? { ...thread, ...fields } : thread) }));
    } else if (threadId === LIVE_THREAD_ID) {
      updateBot(place.id, (bot) => ({ ...bot, ...fields }));
    }
    return { key };
  }

  /**
   * The phone's press-and-hold menu on a sidebar thread: the outcomes of the
   * desktop's right-click menu, without changing what the desktop has open.
   */
  async function runRemoteThreadAction(command) {
    if (command.type === "thread.reopen") return reopenRemoteThread(command);
    if (command.type === "thread.show") return showRemoteThread(command);
    const { place, threadId } = remoteThreadLocation(command.key);
    const row = codebaseThreads(place, new Date(), null, { includeSnoozed: true }).find((thread) => thread.id === threadId);
    if (!row) throw new Error("That chat is no longer on this Mac.");
    if (command.type === "thread.rename") {
      updateBot(place.id, (current) => renameThread(current, threadId, String(command.name || "").slice(0, 200)));
    } else if (command.type === "thread.pin") {
      if (Boolean(command.pinned) !== row.pinned) updateBot(place.id, (current) => togglePinnedChat(current, threadId));
    } else if (command.type === "thread.unread") {
      updateBot(place.id, (current) => setThreadUnread(current, threadId, Boolean(command.unread)));
    } else if (command.type === "thread.wake") {
      updateBot(place.id, (current) => setThreadSnooze(current, threadId, null));
    } else if (command.type === "thread.close") {
      await archiveParkedBotChat(place.id, threadId);
    } else if (command.type === "thread.move") {
      const target = botsRef.current.find((bot) => bot.id === command.placeId && (isPrimaryAgent(bot) || isCodebase(bot)));
      if (!target || target.id === place.id) throw new Error("That folder isn't open in Outpost.");
      if (row.working || row.awaiting) throw new Error("Stop the run before moving this chat.");
      moveThreadToPlace(place.id, threadId, target.id);
    }
    return { key: command.key };
  }

  /** The Chrome side panel's Open in Outpost: selects the chat's place and the chat, then brings Outpost forward. */
  function showRemoteThread({ key }) {
    const { place, threadId } = remoteThreadLocation(key);
    setAppSettingsOpen(false);
    setCommandPaletteOpen(false);
    if (isCodebase(place)) openCodebase(place.id);
    else selectBot(place.id);
    if (threadId !== LIVE_THREAD_ID && threadId !== NEW_THREAD_ID) openParkedBotChat(place.id, threadId);
    void window.outpost?.focusMainWindow?.();
    return { key };
  }

  /** Moves a closed chat back among the open threads, as Reopen in the desktop's Done list does. */
  async function reopenRemoteThread({ key }) {
    const target = parseRemoteThreadKey(key);
    const place = target && botsRef.current.find((bot) => bot.id === target.placeId && (isPrimaryAgent(bot) || isCodebase(bot)));
    if (!place || !(place.chatArchives || []).some((thread) => thread.id === target.threadId)) throw new Error("That chat is no longer on this Mac.");
    const loaded = await loadArchivedChatFor(place.id, target.threadId);
    if (!loaded) throw new Error("That chat is no longer on this Mac.");
    updateBot(place.id, (current) => unarchiveToPreviousChats(current, target.threadId, { archive: loaded }));
    return { key };
  }

  /** Sets how actions are approved, as the composer's permissions picker does. The mode is Mac-wide. */
  function setRemoteToolMode({ mode }) {
    if (![TOOL_MODE_REQUEST, TOOL_MODE_REVIEW, TOOL_MODE_FULL].includes(mode)) throw new Error("Unknown permission mode.");
    updatePreference("toolMode", mode);
    return { mode };
  }

  /** The folder a phone's code command names; only folders open in Outpost qualify. */
  function remoteCodebase(placeId) {
    const codebase = botsRef.current.find((bot) => bot.id === placeId);
    if (!isCodebase(codebase) || !codebase.workspace) throw new Error("That folder isn't open in Outpost.");
    return codebase;
  }

  /** The Run picker's entries for a folder, read fresh like the picker does when it opens. */
  async function remoteRunEntries(codebase) {
    const read = (file) => readCodeFile({ path: codebase.workspace, file }).then((result) => (result?.ok ? result.contents || "" : "")).catch(() => "");
    const [packageJson, composerJson] = await Promise.all([read("package.json"), read("composer.json")]);
    const pane = getCodePane(codePanesRef.current, paneThreadKey(codebase.id));
    const running = Object.values(pane.terminalRuns || {}).map((run) => run.presetId);
    return runPickerEntries(codebase.commandPresets, packageJson, running, "", codebase.recentCommands, composerJson);
  }

  /**
   * Runs a Run picker entry from the phone. The folder on screen runs it the
   * way the desktop picker does; any other folder gets the Terminal tab in its
   * own pane without changing what the desktop shows.
   */
  async function runRemoteCodeCommand({ placeId, commandId }) {
    const codebase = remoteCodebase(placeId);
    const entry = (await remoteRunEntries(codebase)).flatMap((group) => group.entries).find((candidate) => candidate.id === commandId);
    if (!entry || entry.source === "typed") throw new Error("That command isn't available in this folder anymore.");
    if (selected?.id === codebase.id) {
      runCommandPreset(entry, codebase.id);
      return { started: true };
    }
    updateBot(codebase.id, (bot) => ({ ...bot, recentCommands: recordRecentCommand(bot.recentCommands, entry.command) }));
    const key = paneThreadKey(codebase.id);
    const pane = getCodePane(codePanesRef.current, key);
    const existing = codePaneTerminalForPreset(pane, entry.id);
    const tab = existing || newCodePaneTabId(pane.tabs, "terminal");
    setCodePanes((panes) => patchCodePane(panes, key, (current) => ({
      tabs: openCodePaneTab(current.tabs, tab),
      inspectorOpen: true,
      activeTab: tab,
      terminalRuns: {
        ...current.terminalRuns,
        [tab]: existing
          ? { ...current.terminalRuns[tab], command: entry.command, pending: true }
          : { presetId: entry.id, label: commandPresetLabel(entry), command: entry.command, pending: true },
      },
    })));
    return { started: true };
  }

  /** An image a thread's reply shows, read from the chat's folder like the desktop thread does, then shrunk for the phone. */
  async function remoteThreadImage({ key, src }) {
    const { place, threadId, parked } = remoteThreadLocation(key);
    const thread = threadId === LIVE_THREAD_ID ? place : parked;
    if (!threadMentionsImage(thread, src)) throw new Error("That image isn't in this chat.");
    const localPath = localImagePath(src);
    const fileRoot = typeof place.workspace === "string" && !place.workspace.startsWith("~") ? place.workspace : "";
    if (!localPath || !(fileRoot || localPath.startsWith("/"))) throw new Error("That image isn't on this Mac.");
    const result = await readCodeImage({ path: fileRoot, file: localPath });
    if (!result?.ok || !result.dataUrl) throw new Error(result?.error || "Could not read that image.");
    return phoneSizedImage(result.dataUrl);
  }

  // Use a distinct command so an older Mac can never interpret a selection as commit-all.
  async function runRemoteGitAction({ placeId, action, message = "", review }) {
    const path = remoteCodebase(placeId).workspace;
    const read = file => gitDiff({path,file:file.path,untracked:file.untracked});
    const status = await gitStatus({ path });
    const files = await verifyReview(status,review,read);
    const selectedFiles = status.files.filter(file => files.includes(file.path));
    const plan = remoteGitPlan(action, { ...status, files: selectedFiles });
    let committed = null;
    try {
      if (plan.files.length) {
        const text = String(message || "").trim().slice(0, 500) || await nameCodebaseCommit(path, selectedFiles);
        await verifyReview(await gitStatus({path}),review,read);
        const result = await gitCommit({ path, message: text, files: plan.files });
        if (!result?.ok) throw new Error(result?.error || "Commit failed.");
        committed = { hash: result.hash, message: text };
      }
      if (!plan.push) return { committed, pushedTo: "" };
      const current=await gitStatus({path});
      if(!current.ok || current.branch.name!==review.branch || current.lastCommit?.hash!==(committed?.hash||review.head))throw new Error("The branch changed. Check the latest commit before pushing.");
      const pushed = await gitPush({ path });
      if (!pushed?.ok) throw new Error(committed ? `Committed ${committed.hash}, but the push failed: ${pushed?.error || "unknown error"}` : pushed?.error || "Push failed.");
      return { committed, pushedTo: pushed.upstream || "" };
    } finally {
      if (selected?.id === placeId) void liveGit.refresh({ silent: true });
    }
  }

  async function handleRemoteCommand(command = {}) {
    if (command.lineage && command.key) {
      const {place,parked}=remoteThreadLocation(command.key);
      if ((parked||place).messages?.find(m=>m?.id)?.id !== command.lineage) throw new Error("This chat moved. Reopen it before continuing.");
    }
    if (command.type === "phone.workspace") return phoneWorkspace(command,beginWorkspaceWork,refreshWorkspaceProviders);
    if (command.type === "thread.canvas") {
      const {place,parked}=remoteThreadLocation(command.key);
      const canvas=(parked||place).messages?.find(m=>m.id===command.messageId && m.author==="canvas")?.canvas;
      const id=canvas?.file?.id || canvas?.id;
      if (!id) throw new Error("This canvas is no longer in the chat.");
      const result=await window.outpost.phoneCanvas({id,page:command.page});
      return {...await phoneSizedImage(result.src,{maxChars:550000}),pages:result.pages,summary:String(canvas.summary||"").slice(0,1000),warning:result.warning};
    }
    if (command.type === "code.git") throw new Error("Update Outpost on your phone before committing.");
    if (command.type === "code.reviewed") return runRemoteGitAction(command);
    if (command.type === "code.review") {
      const path=remoteCodebase(command.placeId).workspace;
      return reviewedDiff(await gitStatus({path}),command.file,file=>gitDiff({path,file:file.path,untracked:file.untracked}));
    }
    if (command.type === "thread.image") return remoteThreadImage(command);
    if (command.type === "code.status") return remoteGitStatus(await gitStatus({ path: remoteCodebase(command.placeId).workspace }));
    if (command.type === "code.diff") return remoteGitDiff(await gitDiff({ path: remoteCodebase(command.placeId).workspace, file: String(command.file || ""), untracked: Boolean(command.untracked) }));
    if (command.type === "code.commands") return { groups: remoteCommandGroups(await remoteRunEntries(remoteCodebase(command.placeId))) };
    if (command.type === "code.run") return runRemoteCodeCommand(command);
    if (command.type === "permissions.set") return setRemoteToolMode(command);
    if (command.type === "thread.settings") return updateRemoteThreadSettings(command);
    if (["thread.rename", "thread.pin", "thread.unread", "thread.close", "thread.reopen", "thread.move", "thread.show", "thread.wake"].includes(command.type)) return runRemoteThreadAction(command);
    if (command.type === "thread.runOn") {
      return runRemoteRunPlaceCommand(command, {
        locate: remoteThreadLocation,
        readPlace: (placeId) => botsRef.current.find((bot) => bot.id === placeId),
        updatePlace: updateBot,
        committed: afterNextBotsCommit,
        cloudAvailable,
        ignoredFiles: cloudIgnoredFiles,
        deleteMachine: deleteCloudMachine,
        onLateError: (error) => flashNotice({ tone: "error", title: "Could not move this thread to your Mac", detail: error.message }),
      });
    }
    if (command.type === "message.send") return sendRemoteMessage(command);
    if (String(command.type).startsWith("queue.")) {
      return runRemoteQueueCommand(command, {
        locate: remoteThreadLocation,
        liveThread: (placeId) => botsRef.current.find((bot) => bot.id === placeId),
        updateThread: updateBot,
        openParked: openParkedThreadForRemote,
        steer: steerWorkingRun,
        // The turn can outlast the phone's request timeout, so answer once it starts.
        startRun: (conversation, message) => void startMessageRun(conversation, message).catch((error) => console.error("Phone queued message run failed", error)),
        holds: remoteQueueHoldsRef.current,
      });
    }
    if (command.type === "run.stop") return stopRemoteRun(command);
    if (command.type === "prompt.answer") return answerRemotePrompt(command);
    if (command.type === "thread.older") return remoteOlderMessages(botsRef.current, command.key, command.before);
    throw new Error("Update Outpost on your Mac to do that from your phone.");
  }

  async function addComposerFiles(fileList) {
    if (pendingDecision) return;
    const readable = await readComposerFiles(fileList, { makeId, limit: COMPOSER_ATTACHMENT_LIMIT });
    if (!readable.length) return;
    setAttachments((current) => [...current, ...readable].slice(0, COMPOSER_ATTACHMENT_LIMIT));
  }

  async function addAttachments(event) {
    await addComposerFiles(event.target.files);
    event.target.value = "";
  }

  function handleComposerDragOver(event) {
    if (pendingDecision || !composerHasDraggedFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setComposerDropActive(true);
  }

  function handleComposerDragLeave(event) {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    setComposerDropActive(false);
  }

  async function handleComposerDrop(event) {
    event.preventDefault();
    setComposerDropActive(false);
    await addComposerFiles(composerTransferFiles(event.dataTransfer));
  }

  function handleComposerPaste(event) {
    const files = composerTransferFiles(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    addComposerFiles(files);
  }

  async function stopRun() {
    const conversationId = selected?.id;
    const runId = selected?.runId;
    if (!conversationId || !runId) return;
    if (window.outpost) await window.outpost.stopBot(runId, "stop button");
    else if (computerConnection.configured) await browserComputer.stop(runId).catch(() => {});
    else await browserAiProvider.stop(runId).catch(() => {});
    updateBotForRun(conversationId, runId, (bot) => bot.runId === runId ? ({ ...bot, status: "idle", queuePaused: true, threadFinished: false, runId: null, thinking: "" }) : bot);
  }

  async function chooseWorkspace() {
    if (!selected || !window.outpost) return;
    const path = await window.outpost.chooseWorkspace();
    if (path) updateBot(selected.id, (bot) => ({ ...bot, workspace: path }));
  }

  async function saveComputerConnection(event) {
    event?.preventDefault();
    setComputerConfigState({ saving: true, error: "" });
    try {
      const payload = { enabled: true };
      const status = window.outpost
        ? await window.outpost.configureComputer(payload)
        : await browserComputer.configure(payload);
      setComputerConnection(status);
      setSharedComputer((current) => sharedComputerFromConnection(status, current));
      setComputerConfigState({ saving: false, error: "" });
      return status;
    } catch (error) {
      try {
        const savedStatus = window.outpost
          ? await window.outpost.computerStatus()
          : await browserComputer.status();
        setComputerConnection(savedStatus);
        setSharedComputer((current) => sharedComputerFromConnection(savedStatus, current));
      } catch {
        // Keep the connect action available if saved status cannot be read back yet.
      }
      setComputerConfigState({ saving: false, error: error.message || "Could not connect Browser Use." });
      return false;
    }
  }

  async function disconnectComputer() {
    const status = window.outpost
      ? await window.outpost.disconnectComputer()
      : await browserComputer.disconnect();
    setComputerConnection(status);
    setSharedComputer(sharedComputerFromConnection(status));
  }

  /**
   * The This Mac setup panel reads live driver state; when a step finishes,
   * the saved connection can flip to configured (driver installed) without a
   * separate Connect, so keep the app-level connection in step with it.
   */
  const applyComputerSetupStatus = useCallback((status) => {
    if (!status || typeof status !== "object") return;
    const { setup, ...connection } = status;
    setComputerConnection((current) => (
      current.configured === connection.configured && current.enabled === connection.enabled && current.driverInstalled === connection.driverInstalled
        ? current
        : { ...current, ...connection }
    ));
  }, []);

  function changeAiProvider(providerId) {
    setAiProviderDraft(providerId);
    setAiApiKey("");
    setAiConfigState({ saving: false, error: "" });
  }

  async function connectAiProvider(event, options = {}) {
    event?.preventDefault();
    const providerId = options.providerId || aiProviderDraft;
    setAiProviderDraft(providerId);
    const makeDefault = options.makeDefault !== false;
    const apiKey = String(options.apiKey ?? aiApiKey).trim();
    setAiConfigState({ saving: true, error: "", action: "connecting", providerId });
    try {
      const status = window.outpost
        ? await window.outpost.configureAiProvider({ providerId, apiKey, makeDefault })
        : await browserAiProvider.configure(providerId, apiKey, { makeDefault });
      setAiConnection(status);
      setAiProviderDraft(makeDefault ? status.providerId : providerId);
      setAiApiKey("");
      setAiConfigState({ saving: false, error: "" });
      if (status.providerId === "fireworks" || status.savedProviderIds?.includes("fireworks")) {
        await refreshAgentPluginCatalog();
      }
      return status;
    } catch (error) {
      setAiConfigState({ saving: false, error: error.message || "Could not connect this AI provider.", providerId });
      return false;
    }
  }

  async function signOutAiProvider(providerId = aiProviderDraft) {
    setAiConfigState({ saving: true, error: "", action: "signing-out", providerId });
    try {
      const status = window.outpost
        ? await window.outpost.signOutAiProvider({ providerId })
        : await browserAiProvider.signOut(providerId);
      setAiConnection(status);
      setAiProviderDraft(providerId);
      setAiApiKey("");
      setAiConfigState({ saving: false, error: "" });
      return status;
    } catch (error) {
      setAiConfigState({ saving: false, error: error.message || "Could not sign out of this AI provider.", providerId });
      return false;
    }
  }

  async function selectAiModel(providerOrModel, selectedModel) {
    const providerId = selectedModel ? providerOrModel : aiConnection.providerId;
    const model = selectedModel || providerOrModel;
    setAiConfigState({ saving: true, error: "" });
    try {
      const status = window.outpost
        ? await window.outpost.selectAiModel({ providerId, model })
        : await browserAiProvider.selectModel(model, providerId);
      setAiConnection(status);
      setAiConfigState({ saving: false, error: "" });
      return status;
    } catch (error) {
      setAiConfigState({ saving: false, error: error.message || "Could not select this model." });
      return false;
    }
  }

  async function selectWorkDefaultModel(providerId, model) {
    await selectAiModel(providerId, model);
  }

  async function selectComputerHandoffModel(model) {
    setAiConfigState({ saving: true, error: "" });
    try {
      const status = window.outpost
        ? await window.outpost.selectComputerHandoffModel({ model })
        : await browserAiProvider.selectHandoffModel(model);
      setAiConnection(status);
      setAiConfigState({ saving: false, error: "" });
    } catch (error) {
      setAiConfigState({ saving: false, error: error.message || "Could not update the computer agent." });
    }
  }

  async function selectComposerModel(providerId, model) {
    if (selected && !isGroupConversation(selected)) {
      updateBot(selected.id, (bot) => ({ ...bot, providerId, model, modelFallback: null }));
      setComposerModelError("");
      return;
    }
    const previousConnection = aiConnection;
    const nextGroup = composerModelGroups.find((group) => group.id === providerId);
    const nextModel = nextGroup?.models.find((option) => option.value === model);
    if (!nextGroup || !nextModel) return;
    setComposerModelError("");
    setAiConfigState({ saving: true, error: "" });
    setAiConnection((current) => ({
      ...current,
      providerId,
      providerLabel: nextGroup.label,
      model,
      modelLabel: nextModel.label,
      models: nextGroup.models,
    }));
    try {
      const status = window.outpost
        ? await window.outpost.selectAiModel({ providerId, model })
        : await browserAiProvider.selectModel(model, providerId);
      setAiConnection(status);
      setAiProviderDraft(status.providerId);
      setAiConfigState({ saving: false, error: "" });
    } catch (error) {
      const message = error.message || "Could not select this provider and model.";
      setAiConnection(previousConnection);
      setComposerModelError(message);
      setAiConfigState({ saving: false, error: message });
    }
  }

  async function refreshFireworksUsage() {
    setFireworksUsageState((current) => ({ ...current, loading: true, error: "" }));
    try {
      const { startTime, endTime } = fireworksUsageBounds(fireworksUsagePeriod, fireworksUsageDates);
      const data = window.outpost
        ? await window.outpost.fireworksUsage({ startTime, endTime })
        : await browserAiProvider.fireworksUsage(startTime, endTime);
      setFireworksUsageState({ loading: false, error: "", data });
    } catch (error) {
      setFireworksUsageState((current) => ({ ...current, loading: false, error: error.message || "Could not load Fireworks usage." }));
    }
  }

  async function refreshCodexUsage() {
    setCodexUsageState((current) => ({ ...current, loading: true, error: "" }));
    try {
      const data = window.outpost
        ? await window.outpost.codexUsage()
        : await browserAiProvider.codexUsage();
      setCodexUsageState({ loading: false, error: "", data });
    } catch (error) {
      setCodexUsageState((current) => ({ ...current, loading: false, error: error.message || "Could not load Codex usage." }));
    }
  }

  async function refreshOpenRouterUsage() {
    setOpenRouterUsageState((current) => ({ ...current, loading: true, error: "" }));
    try {
      const data = window.outpost
        ? await window.outpost.openRouterUsage()
        : await browserAiProvider.openRouterUsage();
      setOpenRouterUsageState({ loading: false, error: "", data });
    } catch (error) {
      setOpenRouterUsageState((current) => ({ ...current, loading: false, error: error.message || "Could not load OpenRouter usage." }));
    }
  }

  async function refreshClaudeCodeUsage() {
    setClaudeCodeUsageState((current) => ({ ...current, loading: true, error: "" }));
    try {
      const data = window.outpost
        ? await window.outpost.claudeCodeUsage()
        : await browserAiProvider.claudeCodeUsage();
      setClaudeCodeUsageState({ loading: false, error: "", data });
    } catch (error) {
      setClaudeCodeUsageState((current) => ({ ...current, loading: false, error: error.message || "Could not load Claude Code usage." }));
    }
  }

  function preferredUsageSource() {
    const saved = aiConnection.savedProviderIds || [];
    if (aiConnection.providerId === "claude-code" && aiConnection.claudeCode?.signedIn) return "claude-code";
    if (["google-antigravity", "grok-build", "openrouter"].includes(aiConnection.providerId) && saved.includes(aiConnection.providerId)) return aiConnection.providerId;
    return aiConnection.providerId === "fireworks" && saved.includes("fireworks") ? "fireworks" : "openai-codex";
  }

  function openAppSettings(section = "agents") {
    setAppSettingsSection(section);
    if (section === "usage") setUsageSource(preferredUsageSource());
    setAppSettingsOpen(true);
  }

  function openUsageSettings(source) {
    openAppSettings("usage");
    if (source) setUsageSource(source);
  }

  function closeAppSettings() {
    setAppSettingsOpen(false);
  }

  function changeAppSettingsSection(section) {
    setAppSettingsSection(section);
    if (section === "usage") setUsageSource(preferredUsageSource());
  }

  function toggleFavoriteModelPreference(providerId, model) {
    setPreferences((current) => ({
      ...current,
      favoriteModels: toggleFavoriteModel(current.favoriteModels, providerId, model),
    }));
  }

  function moveFavoriteModelPreference(providerId, model, direction, visibleKeys) {
    setPreferences((current) => ({
      ...current,
      favoriteModels: moveFavoriteModel(current.favoriteModels, providerId, model, direction, visibleKeys),
    }));
  }

  function toggleFallbackModelPreference(providerId, model) {
    setPreferences((current) => {
      const fallbacks = normalizeModelFallbacks(current.modelFallbacks);
      const existing = fallbacks.findIndex((entry) => entry.providerId === providerId && entry.model === model);
      const next = existing >= 0
        ? fallbacks.filter((_, index) => index !== existing)
        : normalizeModelFallbacks([...fallbacks, { providerId, model }]);
      return { ...current, modelFallbacks: next };
    });
  }

  function updatePreference(key, value) {
    const patch = key && typeof key === "object" ? { ...key } : { [key]: value };
    if (Object.prototype.hasOwnProperty.call(patch, "codeSessionScope")) {
      const nextScope = normalizeCodeSessionScope(patch.codeSessionScope);
      const currentScope = currentCodeSessionScope();
      patch.codeSessionScope = nextScope;
      if (nextScope !== currentScope) {
        const codebaseIds = botsRef.current.filter((bot) => isCodebase(bot)).map((bot) => bot.id);
        setCodePanes((panes) => {
          const next = migrateCodePaneScope(panes, codebaseIds, currentScope, nextScope);
          const selectedCodebase = botsRef.current.find((bot) => bot.id === selectedId);
          if (isCodebase(selectedCodebase)) {
            restoreCodePaneInspector(getCodePane(next, codePaneThreadKey(selectedCodebase.id, LIVE_THREAD_ID, nextScope)));
          }
          return next;
        });
      }
    }
    setPreferences((current) => ({ ...current, ...patch }));
  }

  function rememberBrowserUrl(url) {
    // A sign-in's callback carries a one-time code and is no page to come back to.
    if (isLoopbackOAuthCallback(url)) return;
    setPreferences((current) => {
      const browserRecentUrls = rememberCodeBrowserUrl(current.browserRecentUrls, url);
      if (
        browserRecentUrls.length === (current.browserRecentUrls || []).length
        && browserRecentUrls.every((item, index) => item === current.browserRecentUrls[index])
      ) {
        return current;
      }
      return { ...current, browserRecentUrls };
    });
  }

  function paneWidth(node, fallback = 0) {
    const width = node?.getBoundingClientRect().width;
    return width > 0 ? width : fallback;
  }

  function columnWidthKey(column) {
    if (column === "sidebar") return "sidebar";
    return inspectorOpen && WIDE_INSPECTOR_MODES.has(codePaneTabKind(inspectorMode)) ? "canvasInspector" : "inspector";
  }

  function setColumnWidth(key, width) {
    setPreferences((current) => ({
      ...current,
      columnWidths: { ...(current.columnWidths || {}), [key]: width },
    }));
  }

  function resetColumnWidth(key) {
    setLiveColumnWidths(null);
    setPreferences((current) => ({
      ...current,
      columnWidths: clearColumnWidth(current.columnWidths, key),
    }));
  }

  function beginColumnDrag(column, startX) {
    const key = columnWidthKey(column);
    const startWidth = column === "sidebar" ? paneWidth(sidebarRef.current) : paneWidth(inspectorRef.current);
    columnDragRef.current = { key, column, startX, startWidth };
    setResizingColumn(column);
  }

  function moveColumnDrag(clientX, startX) {
    const drag = columnDragRef.current;
    if (!drag) return;
    if (drag.column === "sidebar") {
      const collapsed = sidebarCollapsesFromPointer({ startWidth: drag.startWidth, startX, clientX });
      if (collapsed !== Boolean(drag.collapsed)) setSidebarHidden(collapsed);
      if (collapsed) {
        columnDragRef.current = { ...drag, collapsed: true, width: undefined };
        setLiveColumnWidths(null);
        return;
      }
      columnDragRef.current = { ...drag, collapsed: false };
    }
    const inspectorVisible = inspectorOpen && selected && !routinesOpen && !appSettingsOpen && workspaceView.kind === "agent";
    const otherFixed = drag.column === "sidebar"
      ? (inspectorVisible ? paneWidth(inspectorRef.current) : 0)
      : (sidebarCollapsed ? 0 : paneWidth(sidebarRef.current));
    const next = columnWidthFromPointer({
      startWidth: drag.startWidth,
      startX,
      clientX,
      direction: drag.column === "sidebar" ? 1 : -1,
      column: drag.column === "sidebar" ? "sidebar" : "inspector",
      canvas: inspectorOpen && WIDE_INSPECTOR_MODES.has(codePaneTabKind(inspectorMode)),
      viewportWidth,
      otherFixed,
    });
    columnDragRef.current = { ...columnDragRef.current, width: next };
    setLiveColumnWidths({ ...(preferences.columnWidths || {}), [drag.key]: next });
  }

  function endColumnDrag() {
    const drag = columnDragRef.current;
    columnDragRef.current = null;
    setResizingColumn("");
    if (drag && Number.isFinite(drag.width)) {
      setLiveColumnWidths(null);
      setColumnWidth(drag.key, drag.width);
      return;
    }
    setLiveColumnWidths(null);
  }

  function resolveApproval(id, status) {
    setApprovals((items) => items.map((item) => item.id === id ? { ...item, status } : item));
    const approval = approvals.find((item) => item.id === id);
    if (approval) {
      updateBot(approval.botId, (bot) => ({
        ...bot,
        messages: [...bot.messages, { id: makeId("approval"), author: "system", text: status === "approved" ? `Approved · ${approval.title}` : `Held · ${approval.title}`, time: "Now" }],
      }));
    }
  }

  function renderSidebarBot(bot) {
    const project = isGroupConversation(bot);
    const unread = conversationHasUnread(bot, viewingAgentWorkspace ? selected?.id : null);
    const activeStatus = !project && conversationHasRunningThread(bot);
    const sidebarStatus = !project ? conversationSidebarStatus(bot, bots) : null;
    const lastMessageTime = !project && !unread && !activeStatus && sidebarLastMessageTime(bot);
    const threads = sidebarThreadList(bot);
    const expanded = expandedThreadBotId === bot.id && threads.length > 0;
    const groupKey = sidebarBotGroupKey(bot, sidebarSections);
    const dragging = sidebarDrag?.id === bot.id;
    const dropBefore = sidebarDrag?.overId === bot.id && sidebarDrag.placement === "before";
    const dropAfter = sidebarDrag?.overId === bot.id && sidebarDrag.placement === "after";
    return (
      <div
        className={`bot-item${expanded ? " is-expanded" : ""}${dragging ? " is-dragging" : ""}${dropBefore ? " is-drop-before" : ""}${dropAfter ? " is-drop-after" : ""}`}
        key={bot.id}
        draggable
        onDragStart={(event) => beginSidebarBotDrag(bot, event)}
        onDragOver={(event) => updateSidebarBotDrag(bot.id, groupKey, event)}
        onDrop={(event) => dropSidebarBot(bot.id, groupKey, event)}
        onDragEnd={endSidebarBotDrag}
      >
        <button
          className={`bot-row${project ? " is-project" : ""}${viewingAgentWorkspace && bot.id === selected?.id ? " is-selected" : ""}${dragging ? " is-dragging" : ""}`}
          onClick={() => {
            if (suppressBotClickRef.current) {
              suppressBotClickRef.current = false;
              return;
            }
            selectBot(bot.id, { fromSidebar: true });
          }}
          onContextMenu={(event) => openBotContextMenu(bot, event)}
          onKeyDown={(event) => {
            if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) openBotContextMenu(bot, event);
          }}
          aria-grabbed={dragging}
          aria-haspopup="menu"
          aria-expanded={expanded}
          role="listitem"
        >
          <ConversationAvatar conversation={bot} size="sm" />
          <span className="bot-row__copy">
            <span className="bot-row__topline">
              <strong>{bot.name}</strong>
              {lastMessageTime && <span className="bot-row__time">{lastMessageTime}</span>}
              {sidebarStatus && (
                <span
                  className={`bot-row__status is-${sidebarStatus.tone}`}
                  title={sidebarStatus.label}
                  aria-label={sidebarStatus.label}
                />
              )}
            </span>
          </span>
          {unread && <span className="bot-row__unread" aria-label="Unread messages" />}
        </button>
        {expanded && (
          <div className="bot-threads" id={`bot-threads-${bot.id}`} role="list" aria-label={`Previous conversations with ${bot.name}`}>
            {threads.map((thread) => (
              <div className={`bot-thread${thread.current ? " is-current" : ""}${thread.pinned ? " is-pinned" : ""}`} key={thread.id} role="listitem">
                <button
                  type="button"
                  className="bot-thread__open"
                  aria-current={thread.current ? "page" : undefined}
                  onClick={() => {
                    if (!thread.current) openParkedBotChat(bot.id, thread.id);
                  }}
                >
                  <span>{parkedChatTitle(thread)}</span>
                  {thread.current && <span className="bot-thread__badge">Active</span>}
                </button>
                <button
                  type="button"
                  className="bot-thread__pin"
                  aria-label={thread.pinned ? `Unpin ${parkedChatTitle(thread)}` : `Pin ${parkedChatTitle(thread)}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    pinParkedBotChat(bot.id, thread.id);
                  }}
                >
                  <PushPin size={14} weight={thread.pinned ? "fill" : "regular"} />
                </button>
                <button
                  type="button"
                  className="bot-thread__archive"
                  aria-label={`Close ${parkedChatTitle(thread)}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    archiveParkedBotChat(bot.id, thread.id);
                  }}
                >
                  <Check size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  /** A Code thread's model by its display name, falling back to the Code default when the thread has none. */
  function codeThreadModelLabel(thread, owner = null) {
    const { providerId, model } = resolveConversationRunModel(thread, owner && !isCodebase(owner) ? workDefaultModel : codeDefaultModel);
    if (!model) return "";
    const group = composerModelGroups.find((item) => item.id === providerId);
    const option = group?.models.find((item) => item.value === model || item.id === model);
    return option?.name || option?.label || model;
  }

  /** Live Browser and Terminal for the codebase, then how many threads are running and waiting on the user. */
  function renderCodebaseMarks(codebase, { working = 0, waiting = 0 } = {}, scope = "") {
    const codebaseLiveBrowser = codebaseHasLiveBrowser(codePanes, codebase.id, codeSessionScope);
    const codebaseLiveTerminal = codebaseHasLiveTerminal(codePanes, codebase.id, codeSessionScope);
    if (!codebaseLiveBrowser && !codebaseLiveTerminal && !working && !waiting) return null;
    return (
      <span className="codebase-row__live-meta">
        {codebaseLiveBrowser ? <span className="codebase-row__live is-live" aria-label="Browser open"><Globe size={12} /></span> : null}
        {codebaseLiveTerminal ? <span className="codebase-row__live is-live" aria-label="Terminal open"><TerminalWindow size={12} /></span> : null}
        {working ? <MotionMatrix variant="orbit" className="codebase-thread__working codebase-row__working" role="status" aria-label={`${working} working${scope}`} /> : null}
        {waiting ? <span className="codebase-row__waiting" aria-label={`${waiting} waiting on you${scope}`}>{waiting}</span> : null}
      </span>
    );
  }

  /** A place's name with its open thread count right after it, small and muted: Outpost (4). */
  function renderPlaceName(place) {
    const name = <span className="codebase-row__name">{isCodebase(place) ? place.name : "Agent"}</span>;
    const open = liveCodebases.summaries[place.id]?.open || 0;
    if (!open) return name;
    return (
      <span className="codebase-row__title">
        {name}
        <span className="codebase-row__count" aria-label={`${open} open ${open === 1 ? "thread" : "threads"}`}>{openThreadCountLabel(open)}</span>
      </span>
    );
  }

  /** A one-line codebase. Clicking it switches the sidebar to that codebase. */
  function renderCodebaseRow(codebase, { menu = false } = {}) {
    const current = codebase.id === currentPlace?.id;
    const agentPlace = !isCodebase(codebase);
    const pinnedCodebase = (preferences.pinnedCodebaseIds || []).includes(codebase.id);
    return (
      <div
        className={`codebase-tree${menu ? "" : " codebase-tree--jump"}`}
        key={codebase.id}
        role="listitem"
        draggable={menu && !agentPlace && codebaseGroups.length > 0 ? true : undefined}
        onDragStart={menu && !agentPlace ? (event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData(FOLDER_DRAG_TYPE, codebase.id);
        } : undefined}
        onDragEnd={menu && !agentPlace ? () => setFolderDropGroupId(null) : undefined}
      >
        <div
          className="codebase-row codebase-row--flat"
          onContextMenu={agentPlace ? undefined : (event) => openCodebaseContextMenu(codebase, event)}
        >
          <button
            type="button"
            className="codebase-row__open"
            onClick={() => switchCodebase(codebase.id)}
            aria-current={menu && current ? "true" : undefined}
            title={agentPlace ? "Chats with no folder" : codebase.workspace}
          >
            {agentPlace ? <AgentIcon size={14} aria-hidden="true" /> : <Folder size={14} weight="fill" color={runningFolderColor(codebase)} aria-hidden="true" />}
            {renderPlaceName(codebase)}
            {renderCodebaseMarks(codebase, liveCodebases.summaries[codebase.id])}
            {menu && placeShortcutLabel(placeKeyboardOrder(), codebase.id) ? <kbd className="codebase-row__shortcut" aria-hidden="true">{placeShortcutLabel(placeKeyboardOrder(), codebase.id)}</kbd> : null}
          </button>
          <div className="codebase-row__actions">
            {menu && !agentPlace && (
              <button
                type="button"
                className={`codebase-row__pin${pinnedCodebase ? " is-pinned" : ""}`}
                onClick={() => toggleCodebasePin(codebase.id)}
                aria-label={pinnedCodebase ? `Unpin ${codebase.name}` : `Pin ${codebase.name}`}
                aria-pressed={pinnedCodebase}
                title={pinnedCodebase ? "Unpin" : "Pin to top"}
              >
                <PushPin size={14} weight={pinnedCodebase ? "fill" : "regular"} />
              </button>
            )}
            <button
              type="button"
              className="codebase-row__new"
              onClick={() => startCodebaseThread(codebase.id)}
              aria-label={`New thread in ${codebase.name}`}
              title="New thread"
            >
              <NotePencil size={14} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  /** Running threads have their own rows at the foot of the sidebar. */
  // Rows keep one ref, so a new App render does not redraw rows whose thread is unchanged.
  threadRowActionsRef.current = { openMenu: openCodeThreadMenu, open: openFolderThread, pin: pinParkedBotChat, snooze: snoozeThread, done: archiveParkedBotChat };

  function renderCodebaseThreads(codebase) {
    const codebaseOpen = viewingAgentWorkspace && selected?.id === codebase.id;
    const threads = codebaseThreads(codebase, new Date(), readExemptId, { holdOpenUnread: codebaseOpen && heldUnreadPlaceId === codebase.id }).filter((thread) => !thread.working);
    // An empty chat is not a thread yet, so it gets a stand-in row until its first message.
    const newChatOpen = codebaseOpen && !hasLiveChat(codebase);
    if (!threads.length && !newChatOpen) return null;
    return (
      <CodebaseThreadGroup key={codebase.id} className="codebase-threads" role="group" aria-label={`${codebase.name} threads`}>
        {newChatOpen ? (
          <div key={`${codebase.id}:new-chat`} className="codebase-thread is-detailed is-selected" role="listitem">
            <button type="button" className="codebase-thread__open" onClick={focusComposer} aria-current="page" title="New chat">
              <span className="codebase-thread__line">
                <span className="codebase-thread__title">New chat</span>
              </span>
            </button>
          </div>
        ) : null}
        {threads.map((thread, position) => {
          const modelLabel = codeThreadModelLabel(thread, codebase);
          return (
            <CodebaseThreadRow
              key={`${codebase.id}:${thread.id}`}
              placeId={codebase.id}
              thread={thread}
              index={position + Number(newChatOpen)}
              codebaseOpen={codebaseOpen}
              modelLabel={modelLabel}
              actions={threadRowActionsRef}
            />
          );
        })}
      </CodebaseThreadGroup>
    );
  }

  function renderLiveCodebaseSection(id, label, items, open, toggleId) {
    if (!items.length) return null;
    return (
      <section className={`bot-section${open ? "" : " is-collapsed"}`} aria-label={label}>
        <button
          type="button"
          className={`bot-section__title codebase-live-heading${open ? "" : " is-collapsed"}`}
          aria-expanded={open}
          onClick={() => toggleSectionCollapsed(toggleId)}
        >
          <span>{label}{open ? null : <span className="codebase-live-heading__count"> {items.length}</span>}</span>
          {open ? <CaretDown size={12} weight="bold" /> : <CaretRight size={12} weight="bold" />}
        </button>
        {open && items.map((codebase) => renderCodebaseRow(codebase))}
      </section>
    );
  }

  /**
   * Done, pinned to the bottom of the sidebar: the threads marked done in this place, newest
   * first, folded until opened. A row opens its thread; Reopen puts it back in the thread list.
   */
  function renderDoneSection(place) {
    const archives = place?.chatArchives || [];
    const open = collapsedSectionIds.includes(CODE_DONE_OPEN_ID);
    const done = open ? archivedChatHistory(archives) : [];
    const count = open ? done.length : archives.reduce((total, archive) => total + (archive?.id ? 1 : 0), 0);
    return (
      <ShelfSection label="Done" count={count} open={open} onToggle={() => toggleSectionCollapsed(CODE_DONE_OPEN_ID)}>
        {open && done.map((item) => (
          <div key={`${place.id}:done:${item.id}`} className="codebase-thread is-detailed is-done" role="listitem">
            <button type="button" className="codebase-thread__open" onClick={() => restoreBotChat(place.id, item.id)} title={item.title}>
              <span className="codebase-thread__line">
                <span className="codebase-thread__title">{item.title}</span>
                {item.cloud ? <CloudMark /> : null}
              </span>
            </button>
            <div className="codebase-thread__actions">
              <button
                type="button"
                className="codebase-thread__archive"
                aria-label={`Reopen ${item.title}`}
                title="Reopen"
                onClick={(event) => {
                  event.stopPropagation();
                  void unarchiveBotChat(place.id, item.id);
                }}
              >
                <ArrowCounterClockwise size={14} />
              </button>
            </div>
          </div>
        ))}
      </ShelfSection>
    );
  }

  function renderThreadShelf(place) {
    const { runningThreads, snoozed } = liveCodebases;
    const runningOpen = !collapsedSectionIds.includes(CODE_RUNNING_COLLAPSE_ID);
    const snoozedOpen = !collapsedSectionIds.includes(CODE_SNOOZED_COLLAPSE_ID);
    return (
      <ThreadShelfMotion count={runningThreads.length} open={hydrated && runningOpen} placeId={place.id}>
        <ShelfSection label="Running" count={runningThreads.length} open={runningOpen} onToggle={() => toggleSectionCollapsed(CODE_RUNNING_COLLAPSE_ID)}>
          {runningOpen && runningThreads.map(({ place: owner, thread }) => (
            <ShelfThread key={JSON.stringify([owner.id, thread.id])} place={owner} thread={thread}
              selected={viewingAgentWorkspace && selected?.id === owner.id && thread.current}
              onOpen={openFolderThread} onMenu={openCodeThreadMenu} onSnooze={snoozeThread} />
          ))}
        </ShelfSection>
        {snoozed.length > 0 && (
          <ShelfSection label="Snoozed" count={snoozed.length} open={snoozedOpen} onToggle={() => toggleSectionCollapsed(CODE_SNOOZED_COLLAPSE_ID)}>
            {snoozedOpen && snoozed.map(({ place: owner, thread }) => (
              <ShelfThread key={JSON.stringify([owner.id, thread.id])} place={owner} thread={thread} onOpen={wakeThread} />
            ))}
          </ShelfSection>
        )}
        {renderDoneSection(place)}
      </ThreadShelfMotion>
    );
  }

  /** The picker's headed lists. Row hints show the Cmd+number that opens a folder, wherever it is listed. */
  function codebasePickerSections() {
    return folderPickerSections(placeShortcutOrder(codebases), {
      groups: codebaseGroups,
      assignments: codebaseGroupAssignments,
      pinnedIds: preferences.pinnedCodebaseIds,
      query: codebasePickerQuery,
    });
  }

  function changeFolderGroups(change) {
    const next = change(folderGroupsRef.current);
    folderGroupsRef.current = next;
    setCodebaseGroups(next.groups);
    setCodebaseGroupAssignments(next.assignments);
  }

  /** "" goes back to the automatic color. */
  function setFolderColor(codebaseId, color) {
    updateBot(codebaseId, (bot) => ({ ...bot, folderColor: normalizeFolderColor(color) }));
  }

  function moveFolderToGroup(codebaseId, groupId) {
    if (!botsRef.current.some((bot) => bot.id === codebaseId && isCodebase(bot))) return;
    changeFolderGroups(({ groups, assignments }) => {
      const next = { ...assignments };
      if (groupId) next[codebaseId] = groupId;
      else delete next[codebaseId];
      return { groups, assignments: next };
    });
  }

  /** Adds a group, unfolded and with its name ready to type over, in the open picker. */
  function createFolderGroup(codebaseId = "") {
    const id = makeId("folder-group");
    changeFolderGroups(({ groups, assignments }) => ({
      groups: [...groups, { id, name: newGroupName(groups) }],
      assignments: codebaseId ? { ...assignments, [codebaseId]: id } : assignments,
    }));
    setCollapsedSectionIds((current) => [...current, folderSectionOpenId(`group-${id}`)]);
    setCodebasePickerQuery("");
    setCodebasePickerOpen(true);
    setEditingFolderGroupId(id);
  }

  function renameFolderGroup(groupId, name) {
    const next = normalizeGroupName(name);
    if (next) changeFolderGroups(({ groups, assignments }) => ({ groups: groups.map((group) => (group.id === groupId ? { ...group, name: next } : group)), assignments }));
  }

  /** Its folders stay open and list under No group. */
  function deleteFolderGroup(groupId) {
    changeFolderGroups(({ groups, assignments }) => ({
      groups: groups.filter((group) => group.id !== groupId),
      assignments: Object.fromEntries(Object.entries(assignments).filter(([, id]) => id !== groupId)),
    }));
    setCollapsedSectionIds((current) => current.filter((id) => id !== folderSectionOpenId(`group-${groupId}`)));
  }

  function openFolderGroupMenu(group, event) {
    event.preventDefault();
    setCodebaseContextMenu(null);
    setFolderGroupMenu({ groupId: group.id, ...openContextMenuPoint(event) });
  }

  function folderColorMenuItems(codebase) {
    const chosen = normalizeFolderColor(codebase.folderColor);
    return [
      ...FOLDER_COLORS.map((color) => ({ id: `color-${color.id}`, label: color.name, icon: (color.id === chosen ? FOLDER_COLOR_CHECKS : FOLDER_COLOR_DOTS)[color.id], onSelect: () => setFolderColor(codebase.id, color.id) })),
      { id: "color-automatic", label: "Automatic", icon: chosen ? MenuIconSpace : Check, separatorBefore: true, onSelect: () => setFolderColor(codebase.id, "") },
    ];
  }

  function folderGroupMenuItems(codebase) {
    const current = codebaseGroupAssignments[codebase.id] || "";
    return [
      ...codebaseGroups.map((group) => ({ id: `group-${group.id}`, label: group.name, checked: group.id === current, onSelect: () => moveFolderToGroup(codebase.id, group.id) })),
      {
        id: "new-group",
        label: "New group…",
        icon: Plus,
        pinned: true,
        queryLabel: (name) => `New group “${name}”`,
        onSelect: (name = "") => {
          if (!normalizeGroupName(name)) createFolderGroup(codebase.id);
          else changeFolderGroups((state) => applyGroupChanges(state, { folders: [{ codebaseId: codebase.id, group: name }] }, () => makeId("folder-group")));
        },
      },
      ...(current ? [{ id: "no-group", label: "Remove from group", icon: FolderSimpleMinus, pinned: true, onSelect: () => moveFolderToGroup(codebase.id, "") }] : []),
    ];
  }

  function toggleCodebasePin(codebaseId) {
    updatePreference("pinnedCodebaseIds", togglePinnedCodebase(preferences.pinnedCodebaseIds, codebaseId));
  }

  /** Every folder, in the picker: pinned, recent, then the user's groups. Search, open a folder, or make a group. */
  function renderCodebaseMenu() {
    const searching = Boolean(codebasePickerQuery.trim());
    const sections = codebasePickerSections();
    const isFolded = (section) => Boolean(section.fold) && !collapsedSectionIds.includes(folderSectionOpenId(section.id));
    const agentMatches = primaryAgent && (!searching || "agent".includes(codebasePickerQuery.trim().toLowerCase()));
    const visible = new Set(sections.filter((section) => !isFolded(section)).flatMap((section) => section.folders));
    return (
      <>
        {agentMatches && (
          <div className="codebase-picker__list codebase-picker__list--agent bot-list--code" role="list" aria-label="Agent">
            {renderCodebaseRow(primaryAgent, { menu: true })}
          </div>
        )}
        {sections.map((section, index) => {
          const folded = isFolded(section);
          const group = section.group?.id ? section.group : null;
          // A fold must not hide that a folder is waiting; one listed above already says so.
          const waiting = folded ? section.folders.reduce((total, folder) => total + (visible.has(folder) ? 0 : liveCodebases.summaries[folder.id]?.waiting || 0), 0) : 0;
          return (
            <section
              key={section.id}
              className={`codebase-picker__section${section.group && folderDropGroupId === section.group.id ? " is-drop" : ""}`}
              {...(section.group ? folderGroupDropProps(section.group.id) : {})}
            >
              <div className="codebase-picker__heading" onContextMenu={group ? (event) => openFolderGroupMenu(group, event) : undefined}>
                {group && editingFolderGroupId === group.id ? (
                  <FolderGroupNameField name={group.name} onRename={(name) => renameFolderGroup(group.id, name)} onDone={() => setEditingFolderGroupId(null)} />
                ) : section.fold ? (
                  <button type="button" className="codebase-picker__fold" aria-expanded={!folded} onClick={() => toggleSectionCollapsed(folderSectionOpenId(section.id))}>
                    <span className="codebase-picker__fold-name">{section.title}</span>
                    {folded ? <span className="codebase-picker__tally">{section.folders.length}</span> : null}
                    {folded ? <CaretRight size={10} weight="bold" aria-hidden="true" /> : <CaretDown size={10} weight="bold" aria-hidden="true" />}
                    {waiting ? <span className="codebase-row__waiting" aria-label={`${waiting} waiting on you`}>{waiting}</span> : null}
                  </button>
                ) : <span>{section.title}</span>}
                {index === 0 && (
                  <span className="bot-list__heading-actions">
                    <button type="button" className="bot-list__heading-create" aria-label="New group" title="New group" onClick={() => createFolderGroup()}>
                      <Plus size={14} />
                    </button>
                    <button type="button" className="bot-list__heading-create" aria-label="Open folder" title="Open folder" onClick={openCodebaseFolder}>
                      <FolderOpen size={14} />
                    </button>
                  </span>
                )}
              </div>
              {!folded && (
                <div className="codebase-picker__list bot-list--code" role="list" aria-label={section.title}>
                  {section.folders.map((codebase) => renderCodebaseRow(codebase, { menu: true }))}
                  {!section.folders.length && (searching ? !agentMatches : group) ? <div className="codebase-picker__empty">{group ? "Drag a folder here" : "No folder matches"}</div> : null}
                </div>
              )}
            </section>
          );
        })}
      </>
    );
  }

  /** Drop a folder row on a group, folded or open, to move it there. */
  function folderGroupDropProps(groupId) {
    if (!codebaseGroups.length) return {};
    const carriesFolder = (event) => event.dataTransfer.types.includes(FOLDER_DRAG_TYPE);
    return {
      onDragOver: (event) => {
        if (!carriesFolder(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        if (folderDropGroupId !== groupId) setFolderDropGroupId(groupId);
      },
      onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFolderDropGroupId(null); },
      onDrop: (event) => {
        if (!carriesFolder(event)) return;
        event.preventDefault();
        setFolderDropGroupId(null);
        moveFolderToGroup(event.dataTransfer.getData(FOLDER_DRAG_TYPE), groupId);
      },
    };
  }

  const selectedCodePaneKey = paneKeyFor(selected);
  const selectedCodePane = getCodePane(codePanes, selectedCodePaneKey);
  const paneTabs = visibleCodePaneTabs(selectedCodePane.tabs, selectedCodePane.activeTab || inspectorMode);
  // Each tab a run is using wears that run's color on its dot, matching the cursor and banner inside.
  const paneAgentWaiting = Boolean(selected && awaitingUserInput(selected));
  const paneAgentStates = Object.fromEntries(paneTabs.filter((tab) => browserAgentRuns[`${selectedCodePaneKey}|${tab}`]).map((tab) => [tab, paneAgentWaiting ? "waiting" : browserAgentCurrent[`${selectedCodePaneKey}|${tab}`] ? "acting" : "held"]));
  const paneAgentRunClasses = useAgentRunTabClasses(Object.fromEntries(paneTabs.map((tab) => [tab, browserAgentRuns[`${selectedCodePaneKey}|${tab}`] || ""])));
  const codePaneOwnsInspector = Boolean(selectedCodePaneKey) && paneHostsTab(inspectorMode, { codebase: isCodebase(selected) });
  const showingCodePane = inspectorOpen && codePaneOwnsInspector;
  /** Entering a Work chat brings back its open browser pane, or clears a codebase's pane tab. */
  useEffect(() => {
    if (!isWorkConversation(selected)) return;
    const pane = getCodePane(codePanesRef.current, selectedCodePaneKey);
    if (pane.inspectorOpen && pane.tabs.length) restoreCodePaneInspector(pane);
    else if (isCodePaneTab(inspectorMode)) setInspectorOpen(false);
  }, [selectedCodePaneKey]);
  const inspectorVisible = inspectorOpen && selected && !routinesOpen && !appSettingsOpen && workspaceView.kind === "agent";
  const inspectorShown = inspectorVisible;
  const codeSessionsShowing = showingCodePane;
  // A folder's details float over its chat, and step aside while the side panel narrows it.
  const chatDetailsShown = Boolean(chatDetailsOpen && isCodebase(selected) && !inspectorVisible);
  // Run shows only when the folder has something to run (in the details card, or in the header while the card is hidden), so read its scripts when a folder opens.
  const selectedCodebaseWorkspace = selectedFolder;
  useEffect(() => {
    if (selectedCodebaseWorkspace) refreshCommandScripts(selected);
  }, [selectedCodebaseWorkspace]);
  const selectedCommandScripts = isCodebase(selected) && commandScripts.workspace === selectedFolder ? commandScripts : { packageJson: "", composerJson: "" };
  const selectedGoal = selected ? currentGoal(selected.messages) : null;
  const markerReply = selected?.messages?.findLast((message) => message.work);
  const markerWork = markerReply && !markerReply.markerDismissed && (!selected.runId || markerReply.runId === selected.runId) ? markerReply.work : null;
  const { packageJson: runPackageJson, composerJson: runComposerJson } = selectedCommandScripts;
  const selectedCanRun = useMemo(
    () => isCodebase(selected) && codebaseCanRun({ presets: selected.commandPresets, recent: selected.recentCommands, packageJson: runPackageJson, composerJson: runComposerJson }),
    [isCodebase(selected), selected?.commandPresets, selected?.recentCommands, runPackageJson, runComposerJson],
  );
  function selectedRunMenu(variant) {
    return (
      <CodeRunMenu
        variant={variant}
        presets={selected.commandPresets}
        recent={selected.recentCommands}
        packageJson={selectedCommandScripts.packageJson}
        composerJson={selectedCommandScripts.composerJson}
        runningPresetIds={Object.values(selectedCodePane.terminalRuns).map((run) => run.presetId)}
        onOpen={() => refreshCommandScripts(selected)}
        onRun={(entry) => runCommandPreset(entry, selected.id)}
        onSave={(entry) => changeCommandPresets({ type: "add", command: entry.command }, selected.id)}
        onRemove={(entry) => changeCommandPresets({ type: "remove", id: entry.id }, selected.id)}
      />
    );
  }
  const selectedProject = selectedProjectLink ? visibleWorkspaceProjects.find((project) => sameProject(normalizeProjectLink(project), selectedProjectLink)) || null : null;
  const selectedProjectSpaces = selectedProject
    ? mergeProjectSpaces(
      projectSpaces(workspaceProviderState.projectDetails[selectedProjectKey], workspaceProviderState.workspaces.find((workspace) => workspace.providerId === selectedProject.providerId) || workspaceProviderState.workspaces[0] || null),
      pinnedProjectSpaces[selectedProjectKey] || [],
    )
    : [];
  // Opening the panel, or switching what it shows, makes it the column to keep.
  useEffect(() => {
    if (inspectorOpen) setResponsiveKeep("panel");
  }, [inspectorOpen, inspectorMode]);
  const codeBrowserOpen = showingCodePane && codePaneTabKind(inspectorMode) === "browser";
  const codeTerminalOpen = showingCodePane && codePaneTabKind(inspectorMode) === "terminal";
  const codeChangesOpen = showingCodePane && inspectorMode === "changes";
  const gitToast = codeGitAction.kind
    ? codeGitAction.progress || null
    : codeGitAction.toast || gitActionToast(preferences.codeGitAction, codeGitAction);
  const liveCodeSessions = mountedCodePaneSessions(panesWithClosingPane(codePanes, closingCodePane), browserAgentRuns, agentBrowserTabsRef.current);
  liveCodeSessionsRef.current = liveCodeSessions;

  function renderCanvasControls(canvas, inline = false) {
    if (canvas?.kind !== "canvas" || !(canvas.file?.id || canvas.id)) return null;
    const fileId = canvas.file?.id || canvas.id;
    const operation = canvasOperations[fileId];
    const placing = operation?.state === "placing";
    if (inline && !canvasPlacements[fileId]) return null;
    return (
      <CanvasProjectControl
        key={fileId}
        fileId={CANVAS_FIXTURE ? null : fileId}
        title={canvas.title}
        isPublished={true}
        placement={canvasPlacements[fileId]}
        setPlacements={setCanvasPlacements}
        projects={workspaceProviderState.projects}
        state={placing ? (operation.error ? "error" : "placing") : "idle"}
        error={placing ? operation.error : ""}
        disabled={!placing && operation?.busy}
        onSelectProject={(project) => placeCanvasInSelectedProject(canvas, project)}
      />
    );
  }

  /**
   * Browser and Terminal pages are keyed by the pane's stable session id, not
   * its thread key. Parking or reopening a thread remaps the key; the session
   * id (and so the mounted webview and PTY) stays the same.
   */
  async function sendBrowserDesignComment(codebase, { url, comments, screenshots = [] }) {
    const items = Array.isArray(comments) ? comments.filter((item) => item && (item.comment?.trim() || item.selection)) : [];
    if (!codebase || items.length === 0) return;
    const attachments = screenshots.map((screenshot) => designCommentAttachment({ ...screenshot, id: makeId("attachment") })).filter(Boolean);
    items.forEach((item, index) => {
      for (const image of attachmentImages(item.images)) {
        attachments.push({ ...image, id: makeId("attachment"), name: `Comment ${index + 1} - ${image.name}` });
      }
    });
    const text = items.map((item, index) => `${item.comment?.trim() || "Comment on the page"}${item.images?.length ? `\nReference images for Comment ${index + 1}: ${item.images.map(image => `Comment ${index + 1} - ${image.name}`).join(", ")}` : ""}`).join("\n\n");
    const message = {
      id: makeId("queued"),
      text,
      prompt: `${text}\n\n${buildDesignCommentPrompt({ url, comments: items, hasScreenshot: attachments.length > 0 })}`,
      time: "Now",
      attachments,
      images: attachmentImages(attachments),
    };
    const latest = botsRef.current.find((candidate) => candidate.id === codebase.id) || codebase;
    // Acceptance into the queue completes the send. The browser must not keep
    // its annotations open while the agent runs the task.
    updateBot(latest.id, (bot) => ({
      ...bot,
      queuePaused: bot.status === "idle" ? false : bot.queuePaused,
      messageQueue: [...(bot.messageQueue || []), message],
    }));
  }

  /**
   * The question the chat is waiting on, for the bar across the top of a page the run is
   * using: its first answer as a button, and a way back to the full question in the chat.
   */
  function pageNeedsYou(owner) {
    const choice = owner ? findPendingChoice(owner.messages) : null;
    if (!choice || choice.livePermission || !(choice.choices || []).length) return null;
    const message = choice.hostConversationId ? choice : { ...choice, hostConversationId: owner.id };
    const first = choice.choices[0];
    return {
      id: choice.id,
      question: choicePromptQuestion(choice),
      action: first,
      onAction: () => resolveChoicePrompt(message, { status: "answered", answer: first, choiceKey: choiceLetter(0) }),
      onAnswerInChat: () => {
        if (owner.id !== selectedId) selectBot(owner.id);
        requestAnimationFrame(() => {
          const card = document.querySelector(".composer-choice");
          card?.scrollIntoView({ block: "nearest", behavior: "smooth" });
          card?.querySelector("button, [tabindex]")?.focus({ preventScroll: true });
        });
      },
    };
  }

  function renderCodeSessionPage(session, { selected: isSelectedThread, visible }) {
    const sessionOwner = bots.find((bot) => bot.id === session.codebaseId);
    if (!isCodebase(sessionOwner) && !(isWorkConversation(sessionOwner) && session.kind === "browser")) return null;
    // A pane that belongs to one thread follows that thread onto its own branch.
    const sessionFolder = isCodebase(sessionOwner) ? threadFolderById(sessionOwner, session.threadId) : "";
    const sessionCodebase = sessionFolder && sessionFolder !== sessionOwner.workspace ? { ...sessionOwner, workspace: sessionFolder } : sessionOwner;
    const active = Boolean(visible && isSelectedThread && inspectorMode === session.tab);
    const tabDomId = codePaneTabDomId(session.tab);
    const pageId = `code-pane-${tabDomId}-${session.sessionId.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    if (session.kind === "browser") {
      return (
        <div
          key={`${session.sessionId}:${session.tab}`}
          id={isSelectedThread ? `code-pane-${tabDomId}` : pageId}
          role="tabpanel"
          aria-labelledby={isSelectedThread ? `code-pane-tab-${tabDomId}` : undefined}
          data-code-pane-tab={session.tab}
          data-code-pane-key={session.key}
          className={`code-pane__page code-pane__page--browser${active ? " is-active" : " is-inactive"}${!active && browserAgentRuns[`${session.key}|${session.tab}`] ? " is-agent-painting" : ""}`}
          inert={active ? undefined : true}
          aria-hidden={!active}
        >
          <CodeBrowserPanel
            browserScope={session.sessionId}
            codebase={sessionCodebase?.workspace || ""}
            agentRequestId={agentBrowserTabsRef.current.get(`${session.key}|${session.tab}`) || ""}
            agentTabId={agentBrowserTabsRef.current.get(`${session.key}|${session.tab}`) || ""}
            url={session.pane.browserUrls[session.tab] || ""}
            recentUrls={preferences.browserRecentUrls}
            active={active}
            onUrlChange={(url) => setCodePanes((panes) => patchCodePane(panes, session.key, (pane) => codePaneBrowserUrlPatch(pane, session.tab, url)))}
            onVisit={rememberBrowserUrl}
            onLocation={(location) => setBrowserLocations((current) => {
              const id = `${session.key}|${session.tab}`;
              return current[id] === location ? current : { ...current, [id]: location };
            })}
            onOpenExternal={(href) => openExternal(href).catch(() => {})}
            onDesignComment={(payload) => sendBrowserDesignComment(sessionCodebase, payload)}
            onManageExtensions={() => openAppSettings("extensions")}
            onStopAgent={stopBrowserRun}
            agentWaiting={Boolean(sessionOwner && awaitingUserInput(sessionOwner))}
            needsYou={pageNeedsYou(sessionOwner)}
            onAgentDone={() => sendReplyButtonStable("Done")}
            onAgentUse={(runId, current) => {
              const id = `${session.key}|${session.tab}`;
              setBrowserAgentCurrent((state) => {
                const now = Boolean(runId && current);
                if (Boolean(state[id]) === now) return state;
                const next = { ...state };
                if (now) next[id] = true;
                else delete next[id];
                return next;
              });
              setBrowserAgentRuns((current) => {
                if ((current[id] || "") === runId) return current;
                const next = { ...current };
                if (runId) next[id] = runId;
                else delete next[id];
                return next;
              });
            }}
            onClose={() => closeAgentBrowserTab(session.key, session.tab)}
            onOpenTab={(url) => openBrowserTabInPane(session.key, session.tab, url)}
            onPageState={(page) => setBrowserPages((current) => {
              const id = `${session.key}|${session.tab}`;
              if (!page && !current[id]) return current;
              const next = { ...current };
              if (page) next[id] = page;
              else delete next[id];
              return next;
            })}
            searchEngine={preferences.browserSearchEngine}
          />
        </div>
      );
    }
    return (
      <div
        key={`${session.sessionId}:${session.tab}`}
        id={isSelectedThread ? `code-pane-${tabDomId}` : pageId}
        role="tabpanel"
        aria-labelledby={isSelectedThread ? `code-pane-tab-${tabDomId}` : undefined}
        data-code-pane-tab={session.tab}
        className={`code-pane__page code-pane__page--terminal${active ? " is-active" : " is-inactive"}`}
        inert={active ? undefined : true}
        aria-hidden={!active}
      >
        <CodeTerminalPanel
          codebase={sessionCodebase}
          sessionId={session.tabSessionId}
          homeDirectory={homeDirectory}
          active={active}
          startupCommand={session.pane.terminalRuns[session.tab]?.pending ? session.pane.terminalRuns[session.tab].command : ""}
          onStartupCommandSent={() => setCodePanes((panes) => patchCodePane(panes, session.key, (pane) => (
            pane.terminalRuns[session.tab]
              ? { terminalRuns: { ...pane.terminalRuns, [session.tab]: { ...pane.terminalRuns[session.tab], pending: false } } }
              : {}
          )))}
          onOpenLink={(href, event) => {
            openTerminalLink(href, event, {
              openInApp: (url) => openCodeBrowserUrl(url, session.codebaseId),
              openExternally: (url) => { openExternal(url).catch(() => {}); },
            });
          }}
        />
      </div>
    );
  }
  /**
   * The sidebar's own content: the folder picker, its threads, and the
   * Needs you and Running sections, as the sidebar column renders them.
   */
  function renderSidebarNav() {
    return (
      <>
          {currentPlace ? (
            <CodebasePicker
              codebase={currentPlace}
              icon={isCodebase(currentPlace) ? Folder : AgentIcon}
              iconColor={isCodebase(currentPlace) ? runningFolderColor(currentPlace) : undefined}
              name={renderPlaceName(currentPlace)}
              marks={renderCodebaseMarks(currentPlace, { working: liveCodebases.workingCount, waiting: liveCodebases.waitingCount }, " elsewhere")}
              open={codebasePickerOpen}
              onOpenChange={setCodebasePickerOpen}
              popupGroupId={codebasePickerPopupGroupId}
              query={codebasePickerQuery}
              onQueryChange={setCodebasePickerQuery}
              onSubmitQuery={() => {
                const match = codebasePickerSections().find((section) => section.folders.length && !section.fold)?.folders[0];
                if (match) switchCodebase(match.id);
                else if (primaryAgent && "agent".includes(codebasePickerQuery.trim().toLowerCase())) switchCodebase(primaryAgent.id);
              }}
              onContextMenu={isCodebase(currentPlace) ? (event) => openCodebaseContextMenu(currentPlace, event) : undefined}
            >
              {renderCodebaseMenu()}
            </CodebasePicker>
          ) : null}
          <div className="bot-list bot-list--code" role="list">
            {currentPlace ? <>
              {renderCodebaseThreads(currentPlace)}
              {renderLiveCodebaseSection("needs", "Needs you", liveCodebases.waiting, !collapsedSectionIds.includes(CODE_NEEDS_YOU_COLLAPSE_ID), CODE_NEEDS_YOU_COLLAPSE_ID)}
            </> : hydrated ? (
              <div className="sidebar-empty sidebar-empty--codebases">
                <span>No folders yet</span>
                <Button variant="ghost" onClick={openCodebaseFolder}>Open a folder</Button>
              </div>
            ) : null}
          </div>
          {currentPlace && renderThreadShelf(currentPlace)}
      </>
    );
  }

  const storedColumnWidths = { ...(preferences.columnWidths || {}), ...(liveColumnWidths || {}) };
  // The panel's width follows its last mode while it closes, so the session stage and tab strip keep their size as the column shrinks.
  const wideInspectorMode = WIDE_INSPECTOR_MODES.has(codePaneTabKind(inspectorMode));
  const inspectorWidthKey = wideInspectorMode ? "canvasInspector" : "inspector";
  const canvasInspector = inspectorOpen && wideInspectorMode;
  const projectsPageOpen = workspaceView.kind === "projects" || workspaceView.kind === "project" || (workspaceView.kind === "database" && Boolean(workspaceView.projectId));
  const sidebarCollapsed = sidebarHidden;
  // The open width stays set while the sidebar is hidden, so it lays out at that width and its column clips it as it animates.
  const sidebarOpenWidth = Number.isFinite(storedColumnWidths.sidebar)
    ? clampColumnWidth(storedColumnWidths.sidebar, {
      column: "sidebar",
      viewportWidth,
      otherFixed: inspectorShown ? paneWidth(inspectorRef.current, storedColumnWidths[inspectorWidthKey]) : 0,
    })
    : null;
  const appliedSidebarWidth = !sidebarCollapsed ? sidebarOpenWidth : null;
  const inspectorOpenWidth = !canvasFocus && Number.isFinite(storedColumnWidths[inspectorWidthKey])
    ? clampColumnWidth(storedColumnWidths[inspectorWidthKey], {
      column: "inspector",
      canvas: wideInspectorMode,
      viewportWidth,
      otherFixed: sidebarCollapsed ? 0 : paneWidth(sidebarRef.current, storedColumnWidths.sidebar),
    })
    : null;
  const appliedInspectorWidth = inspectorShown ? inspectorOpenWidth : null;
  const shellCompact = viewportWidth + SHELL_FRAME_INSET <= COMPACT_LAYOUT_WIDTH;
  const responsiveLayout = responsiveCollapse({
    available: viewportWidth,
    sidebar: !sidebarCollapsed && !canvasFocus ? (appliedSidebarWidth ?? defaultColumnWidth("sidebar")) : 0,
    panel: inspectorShown && !canvasFocus ? (appliedInspectorWidth ?? defaultColumnWidth("inspector", { canvas: canvasInspector, compact: shellCompact })) : 0,
    keep: responsiveKeep,
  });
  const sidebarSqueezed = responsiveLayout.hideSidebar;
  const panelSqueezed = responsiveLayout.hidePanel;
  panelSqueezedRef.current = panelSqueezed;
  const windowNavigation = {
    canGoBack: stepNavigation(navigationHistory, -1, navigationLocationAvailable) !== null,
    canGoForward: stepNavigation(navigationHistory, 1, navigationLocationAvailable) !== null,
    back: () => stepWindowNavigation(-1),
    forward: () => stepWindowNavigation(1),
  };
  const shellPageActive = appSettingsOpen ? ""
    : routinesOpen ? "routines"
      : SHELL_PAGE_KINDS.has(workspaceView.kind) || workspaceView.kind === "today" ? workspaceView.kind
        : projectsPageOpen ? "projects"
          : "";
  const shellPages = [
    { id: "today", label: "Today", Icon: CalendarBlank, onSelect: openShellToday },
    { id: "log", label: "Log", Icon: Notebook, onSelect: () => openShellPage("log") },
    { id: "routines", label: "Schedules", Icon: ClockCounterClockwise, onSelect: openShellRoutines },
    { id: "projects", label: "Projects", Icon: Briefcase, onSelect: openShellProjects },
    { id: "canvases", label: "Canvases", Icon: Stack, onSelect: () => openShellPage("canvases") },
    { id: "images", label: "Images", Icon: Images, onSelect: () => openShellPage("images") },
    { id: "plugins", label: "Plugins", Icon: PuzzlePiece, onSelect: () => openShellPage("plugins") },
  ].map((item) => ({ ...item, active: shellPageActive === item.id }));
  const todayDue = todayPriorityItems(workspaceProviderState.today.items, workspaceProviderState.today.sources?.[0]?.date?.iso).length;

  const shellStyle = {
    ...(appliedSidebarWidth != null && !sidebarSqueezed ? { "--sidebar-width": `${appliedSidebarWidth}px` } : null),
    ...(sidebarOpenWidth != null ? { "--sidebar-open-width": `${sidebarOpenWidth}px` } : null),
    ...(inspectorOpenWidth != null ? { "--inspector-width": `${inspectorOpenWidth}px` } : null),
  };

  const setupScreen = (needsSetup || setupDeparting) ? (
    <OutpostSetup
      departing={setupDeparting}
      aiConnection={aiConnection}
      aiProviderDraft={aiProviderDraft}
      aiApiKey={aiApiKey}
      aiConfigState={aiConfigState}
      onAiProviderChange={changeAiProvider}
      onAiApiKeyChange={setAiApiKey}
      onAiConnect={connectAiProvider}
      onAiModelChange={selectAiModel}
      onAiRefreshProviders={refreshAiProviders}
      computerConnection={computerConnection}
      computerConfigState={computerConfigState}
      onComputerConnect={saveComputerConnection}
      onComputerDisconnect={disconnectComputer}
      preferences={preferences}
      onPreferenceChange={updatePreference}
      onDepart={() => setSetupDeparting(true)}
      onComplete={(answers) => {
        setPreferences((current) => ({
          ...current,
          setup: completeSetup(outpostAccount.account, answers),
        }));
        setSetupDeparting(false);
      }}
    />
  ) : null;

  return (
    <>
    {(!needsSetup || setupDeparting) ? (
    <div
      className={`outpost-shell${inspectorShown ? " has-inspector" : ""}${wideInspectorMode ? " has-canvas-inspector" : ""}${codeMode ? " is-code-mode" : ""}${appSettingsOpen ? " is-settings" : ""}${sidebarCollapsed || sidebarSqueezed ? " is-sidebar-hidden" : ""}${panelSqueezed ? " is-panel-squeezed" : ""}${canvasFocus ? " is-canvas-focus" : ""}${resizingColumn ? " is-resizing" : ""}${windowResizing ? " is-window-resizing" : ""}${panelSnap ? " is-panel-snap" : ""}${setupDeparting ? " is-arriving" : ""}`}
      style={shellStyle}
      inert={!hydrated || needsTerms || undefined}
      aria-busy={!hydrated || undefined}
    >
      {/* The handle stays mounted while its own drag collapses the sidebar, so the drag can reopen it. */}
      {(!sidebarCollapsed || resizingColumn === "sidebar") && !sidebarSqueezed && !canvasFocus && (
        <ColumnResizeHandle
          className={`column-resize--sidebar${resizingColumn === "sidebar" ? " is-active" : ""}`}
          label="Resize sidebar. Double-click to reset."
          onDragStart={(startX) => beginColumnDrag("sidebar", startX)}
          onDrag={moveColumnDrag}
          onDragEnd={endColumnDrag}
          onReset={() => resetColumnWidth("sidebar")}
        />
      )}
      {inspectorShown && !panelSqueezed && !canvasFocus && (
        <ColumnResizeHandle
          className={`column-resize--inspector${resizingColumn === "inspector" ? " is-active" : ""}`}
          label="Resize inspector. Double-click to reset."
          onDragStart={(startX) => beginColumnDrag("inspector", startX)}
          onDrag={moveColumnDrag}
          onDragEnd={endColumnDrag}
          onReset={() => resetColumnWidth(inspectorWidthKey)}
        />
      )}
      <div className="shell-titlebar">
        <div className="shell-titlebar__nav">
          <WindowNavControls
            navigation={windowNavigation}
            sidebarToggle={{
              hidden: sidebarHidden || sidebarSqueezed,
              onHide: () => setSidebarHidden(true),
              onShow: () => {
                setSidebarHidden(false);
                // Always keep the sidebar: a hidden sidebar counts as zero width, so it is never "squeezed" yet,
                // and with the panel kept it would be squeezed out again on the next render.
                setResponsiveKeep("sidebar");
              },
            }}
            search={{ ref: searchTriggerRef, open: commandPaletteOpen, onOpen: openCommandPalette }}
            onNewChat={startNewChat}
          />
        </div>
        <div className="shell-titlebar__slot" ref={setShellTitlebarSlot} />
        <div className="shell-titlebar__pane-slot" ref={setShellPaneTitlebarSlot} />
      </div>
      <aside className="sidebar" ref={sidebarRef}>
        {appSettingsOpen ? (
          <AppSettingsNav section={appSettingsSection} onSectionChange={changeAppSettingsSection} onClose={closeAppSettings} />
        ) : (
        <>
        <SidebarPages pages={shellPages} layout={preferences.sidebarPages} onLayoutChange={(layout) => updatePreference("sidebarPages", layout)} waiting={logCount} due={todayDue} />
        {renderSidebarNav()}
        <MotionPresence exitToken="--dropdown-close-dur">{contextCodeThread && <ContextMenu
          label={`${contextCodeThread.title} menu`}
          point={codeThreadMenu}
          onRequestClose={() => setCodeThreadMenu(null)}
          items={[
            { id: "rename", label: "Rename…", icon: PencilSimple, onSelect: () => setThreadRenameDraft({ botId: contextThreadCodebase.id, threadId: contextCodeThread.id, name: contextCodeThread.title }) },
            { id: "pin", label: contextCodeThread.pinned ? "Unpin" : "Pin", icon: PushPin, onSelect: () => pinParkedBotChat(contextThreadCodebase.id, contextCodeThread.id) },
            ...(sidebarPlaces.length > 1 ? [{
              id: "move-to",
              label: "Move to",
              icon: Folder,
              disabled: contextCodeThread.working || contextCodeThread.awaiting,
              submenu: sidebarPlaces.filter((place) => place.id !== contextThreadCodebase.id).map((place) => ({
                id: `move-${place.id}`,
                label: isCodebase(place) ? place.name : "Agent",
                icon: isCodebase(place) ? Folder : AgentIcon,
                onSelect: () => moveThreadToPlace(contextThreadCodebase.id, contextCodeThread.id, place.id),
              })),
            }] : []),
            {
              id: "unread",
              label: contextCodeThread.unread ? "Mark as read" : "Mark as unread",
              icon: EnvelopeSimple,
              disabled: !lastUnreadMessageId(contextCodeThreadMessages),
              onSelect: () => updateBot(contextThreadCodebase.id, (current) => setThreadUnread(current, contextCodeThread.id, !contextCodeThread.unread)),
            },
            ...(contextCodeThread.branch ? [{ id: "copy-branch", label: "Copy branch name", icon: GitBranch, onSelect: () => copyText(contextCodeThread.branch) }] : []),
            {
              id: "archive",
              label: "Mark as done",
              icon: Check,
              separatorBefore: true,
              hint: contextCodeThread.current && viewingAgentWorkspace && selected?.id === contextThreadCodebase.id ? "⇧⌘D" : undefined,
              onSelect: () => (contextCodeThread.current && viewingAgentWorkspace && selected?.id === contextThreadCodebase.id
                ? archiveCurrentThread()
                : archiveParkedBotChat(contextThreadCodebase.id, contextCodeThread.id)),
            },
          ]}
        />}</MotionPresence>
        <MotionPresence exitToken="--dropdown-close-dur">{contextCodebase && <ContextMenu
          label={`${contextCodebase.name} menu`}
          point={codebaseContextMenu}
          onRequestClose={() => setCodebaseContextMenu(null)}
          groupId={codebasePickerPopupGroupId}
          items={[
            { id: "new-thread", label: "New thread", icon: NotePencil, onSelect: () => { setCodebasePickerOpen(false); void startCodebaseThread(contextCodebase.id); } },
            { id: "pin", label: (preferences.pinnedCodebaseIds || []).includes(contextCodebase.id) ? "Unpin" : "Pin to top", icon: PushPin, onSelect: () => toggleCodebasePin(contextCodebase.id) },
            { id: "color", label: "Color", icon: Palette, submenu: folderColorMenuItems(contextCodebase) },
            { id: "group", label: "Move to group", icon: FolderSimplePlus, searchLabel: "Find a group", submenu: folderGroupMenuItems(contextCodebase) },
            { id: "branch-threads", label: contextCodebase.branchThreads === true ? "Stop branching every thread" : "Branch every new thread", icon: GitBranch, onSelect: () => updateBot(contextCodebase.id, (bot) => ({ ...bot, branchThreads: bot.branchThreads !== true })) },
            { id: "changes", label: "View changes", icon: GitDiff, onSelect: () => { setCodebasePickerOpen(false); openCodebase(contextCodebase.id); openCodePane("changes", contextCodebase.id); } },
            { id: "browser", label: "Browser", icon: Globe, onSelect: () => { setCodebasePickerOpen(false); openCodebase(contextCodebase.id); openCodePaneKind("browser", contextCodebase.id); } },
            { id: "terminal", label: "Terminal", icon: TerminalWindow, onSelect: () => { setCodebasePickerOpen(false); openCodebase(contextCodebase.id); openCodePaneKind("terminal", contextCodebase.id); } },
            ...(localApps.length ? [{ id: "open-in", label: "Open in", icon: ArrowSquareOut, submenu: openInMenuItems(contextCodebase.workspace) }] : []),
            { id: "copy-path", label: "Copy path", icon: CopySimple, onSelect: () => navigator.clipboard?.writeText(contextCodebase.workspace).catch(() => {}) },
            { id: "change-folder", label: "Change folder…", icon: FolderOpen, onSelect: () => { setCodebasePickerOpen(false); void changeCodebaseFolderFromPicker(contextCodebase.id); } },
            ...(projectLinkMenuItems(contextCodebase).length ? [{ id: "project", label: "Project", icon: Folder, searchLabel: `Find a ${projectSingular}`, submenu: projectLinkMenuItems(contextCodebase) }] : []),
            { id: "remove", label: "Remove codebase", icon: Trash, danger: true, separatorBefore: true, onSelect: () => removeCodebase(contextCodebase.id) },
          ]}
        />}</MotionPresence>
        <MotionPresence exitToken="--dropdown-close-dur">{folderGroupMenu && <ContextMenu
          label="Group menu"
          point={folderGroupMenu}
          onRequestClose={() => setFolderGroupMenu(null)}
          groupId={codebasePickerPopupGroupId}
          items={[
            { id: "rename-group", label: "Rename…", icon: PencilSimple, onSelect: () => setEditingFolderGroupId(folderGroupMenu.groupId) },
            { id: "delete-group", label: "Delete group", icon: Trash, danger: true, separatorBefore: true, onSelect: () => deleteFolderGroup(folderGroupMenu.groupId) },
          ]}
        />}</MotionPresence>
        <MotionPresence exitToken="--dropdown-close-dur">{contextBot && <ContextMenu
          label={`${contextBot.name} menu`}
          point={botContextMenu}
          onRequestClose={() => setBotContextMenu(null)}
          items={[
            ...(!isGroupConversation(contextBot) ? [
              { id: "profile", label: "Edit profile", icon: PencilSimple, onSelect: () => openBotProfile(contextBot.id) },
              {
                id: "move-to",
                label: "Move to",
                icon: Folder,
                submenu: [
                  ...sidebarSections.map((section) => ({
                    id: `section-${section.id}`,
                    label: section.name,
                    icon: contextBot.sectionId === section.id ? Check : Folder,
                    onSelect: () => assignBotSection(contextBot.id, section.id),
                  })),
                  {
                    id: "unassigned",
                    label: "Unassigned",
                    icon: !contextBot.sectionId ? Check : Folder,
                    separatorBefore: sidebarSections.length > 0,
                    onSelect: () => assignBotSection(contextBot.id, UNASSIGNED_SECTION_ID),
                  },
                  { id: "new-section", label: "New section", icon: FolderPlus, separatorBefore: true, onSelect: () => createSectionForBot(contextBot.id) },
                ],
              },
            ] : []),
            {
              id: "unread",
              label: conversationHasUnread(contextBot, viewingAgentWorkspace ? selected?.id : null) ? "Mark as read" : "Mark as unread",
              icon: EnvelopeSimple,
              disabled: !canMarkConversationUnread(contextBot),
              onSelect: () => updateBot(contextBot.id, (bot) => (
                conversationHasUnread(bot, viewingAgentWorkspace ? selected?.id : null) ? markConversationRead(bot) : markConversationUnread(bot)
              )),
            },
            { id: "clear-chat", label: "Clear chat", icon: Eraser, disabled: !hasLiveChat(contextBot), onSelect: () => clearBotChat(contextBot.id) },
            ...(contextBot.previousChats || []).slice(0, 3).map((thread, index) => ({
              id: `restore-${thread.id}`,
              label: `Restore · ${formatArchiveLabel(thread)}`,
              icon: ClockCounterClockwise,
              separatorBefore: index === 0,
              onSelect: () => openParkedBotChat(contextBot.id, thread.id),
            })),
            { id: "copy-id", label: contextBot.threadId ? "Copy conversation ID" : "Copy teammate ID", icon: CopySimple, separatorBefore: true, onSelect: () => copyBotId(contextBot.id) },
            ...(!isPrimaryAgent(contextBot) ? [{ id: "delete", label: "Delete teammate", icon: Trash, danger: true, separatorBefore: true, onSelect: () => requestDeleteBot(contextBot.id) }] : []),
          ]}
        />}</MotionPresence>
        <MotionPresence exitToken="--dropdown-close-dur">{projectContextMenu && <ContextMenu
          label={`${projectContextMenu.project.name} menu`}
          point={projectContextMenu}
          onRequestClose={() => setProjectContextMenu(null)}
          items={[
            { id: "rename", label: "Rename", icon: PencilSimple, onSelect: () => beginRenameProject(projectContextMenu.project) },
            { id: "archive", label: "Archive", icon: Archive, onSelect: () => archiveWorkspaceProject(projectContextMenu.project) },
            { id: "delete", label: "Delete", icon: Trash, danger: true, separatorBefore: true, onSelect: () => beginDeleteProject(projectContextMenu.project) },
          ]}
        />}</MotionPresence>
        <MotionPresence exitToken="--dropdown-close-dur">{spaceContextMenu && <ContextMenu
          label={`${spaceContextMenu.space.title} menu`}
          point={spaceContextMenu}
          onRequestClose={() => setSpaceContextMenu(null)}
          items={[
            ...(spaceContextMenu.space.kind !== "canvases" ? [
              { id: "create", label: "Create new item", icon: Plus, onSelect: () => openCreateInSpace(spaceContextMenu.project, spaceContextMenu.space) },
            ] : []),
            { id: "rename", label: "Rename", icon: PencilSimple, onSelect: () => beginRenameSpace(spaceContextMenu.project, spaceContextMenu.space) },
            { id: "appearance", label: "Color and icon", icon: Palette, onSelect: () => beginSpaceAppearance(spaceContextMenu.project, spaceContextMenu.space) },
            ...(!isPersistentProjectSpace(spaceContextMenu.space) ? [
              { id: "archive", label: "Archive", icon: Archive, onSelect: () => archiveProjectSpace(spaceContextMenu.project, spaceContextMenu.space) },
              { id: "delete", label: "Delete", icon: Trash, danger: true, separatorBefore: true, onSelect: () => beginDeleteSpace(spaceContextMenu.project, spaceContextMenu.space) },
            ] : []),
          ]}
        />}</MotionPresence>
        <MotionPresence exitToken="--dropdown-close-dur">{contextSection && <ContextMenu
          label={`${contextSection.name} menu`}
          point={sectionContextMenu}
          onRequestClose={() => setSectionContextMenu(null)}
          items={[
            { id: "rename", label: "Rename", icon: PencilSimple, onSelect: () => setEditingSectionId(contextSection.id) },
            { id: "move-up", label: "Move up", icon: ArrowUp, disabled: sidebarSections[0]?.id === contextSection.id, onSelect: () => moveSection(contextSection.id, "up") },
            { id: "move-down", label: "Move down", icon: ArrowDown, disabled: sidebarSections.at(-1)?.id === contextSection.id, onSelect: () => moveSection(contextSection.id, "down") },
            { id: "delete", label: "Delete", icon: Trash, danger: true, separatorBefore: true, onSelect: () => requestDeleteSection(contextSection.id) },
          ]}
        />}</MotionPresence>
        </>
        )}
        <SidebarFoot
          codebase={codeMode ? selectedFolder : ""}
          update={appUpdate}
          onInstallUpdate={() => window.outpost?.installUpdate?.()}
          settingsOpen={appSettingsOpen}
          onOpenSettings={() => openAppSettings()}
        />
      </aside>

      <ShellTitlebarSlot.Provider value={shellTitlebarSlot}>
      <main className={`workspace${selected || routinesOpen || appSettingsOpen || workspaceView.kind !== "agent" ? "" : " is-empty"}`}>
        <CommandPalette
          open={commandPaletteOpen}
          projects={visibleWorkspaceProjects}
          databases={workspaceDatabases}
          routines={workspaceRoutines}
          onClose={() => setCommandPaletteOpen(false)}
          onOpenAgent={() => primaryAgent && selectBot(primaryAgent.id)}
          onOpenProject={openWorkspaceProject}
          pages={[...shellPages, { id: "settings", label: "Settings", Icon: GearSix, onSelect: () => openAppSettings() }]}
          onOpenDatabase={openWorkspaceDatabase}
          onOpenRoutine={openRoutine}
        />
        {documentsPreview ? documentsPreview.content : appSettingsOpen ? (
          <AppSettingsPane
            onOpenInBrowser={openUrlInOutpostBrowser}
            section={appSettingsSection}
            onSectionChange={changeAppSettingsSection}
            onClose={closeAppSettings}
            connection={computerConnection}
            configState={computerConfigState}
            onConnect={saveComputerConnection}
            onDisconnect={disconnectComputer}
            preferences={preferences}
            onPreferenceChange={updatePreference}
            mcpServers={teammateMcpCatalog}
            workspaceConnected={workspaceProviderState.providers.some((provider) => provider.connected)}
            aiConnection={aiConnection}
            aiProviderDraft={aiProviderDraft}
            aiApiKey={aiApiKey}
            aiConfigState={aiConfigState}
            onAiProviderChange={changeAiProvider}
            onAiApiKeyChange={setAiApiKey}
            onAiConnect={connectAiProvider}
            onAiSignOut={signOutAiProvider}
            onAiModelChange={selectWorkDefaultModel}
            onAiRefreshProviders={refreshAiProviders}
            onUpdateClaudeCode={updateClaudeCode}
            fireworksUsagePeriod={fireworksUsagePeriod}
            onFireworksUsagePeriodChange={setFireworksUsagePeriod}
            fireworksUsageDates={fireworksUsageDates}
            onFireworksUsageDatesChange={setFireworksUsageDates}
            fireworksUsageState={fireworksUsageState}
            onRefreshFireworksUsage={refreshFireworksUsage}
            usageSource={usageSource}
            onUsageSourceChange={setUsageSource}
            codexUsageState={codexUsageState}
            onRefreshCodexUsage={refreshCodexUsage}
            openRouterUsageState={openRouterUsageState}
            onRefreshOpenRouterUsage={refreshOpenRouterUsage}
            claudeCodeUsageState={claudeCodeUsageState}
            onRefreshClaudeCodeUsage={refreshClaudeCodeUsage}
          />
        ) : routinesOpen ? (
          <RoutinesPage
            resolveDataRun={resolveDataRun}
            trackingAvailable={workspaceProviderState.workspaces.some((workspace) => workspace.projectDataSupported)}
            groups={workspaceRoutineGroups}
            editing={editingSchedule}
            onAddRoutine={addRoutine}
            notice={routineLimitNotice}
            startsByTimer={!DEVELOPMENT_BUILD}
            onOpenRoutine={(botId, routineId) => setEditingRoutineId(routineId)}
            onCloseRoutine={closeRoutineEditor}
            onChangeRoutine={changeRoutine}
            onChangeRoutineOwner={changeRoutineOwner}
            projects={visibleWorkspaceProjects}
            codebases={codebases}
            onDeleteRoutine={(botId, routineId) => deleteRoutine(routineId, botId)}
            onTestRunRoutine={testRunRoutine}
          />
        ) : workspaceView.kind === "plugins" ? (
          <PluginsPage onTryPlugin={tryPlugin} />
        ) : workspaceView.kind === "canvases" ? (
          <CanvasesPage
            conversations={bots}
            query={canvasLibraryQuery}
            onQueryChange={setCanvasLibraryQuery}
            onOpen={openCanvasFromPage}
            onDelete={deleteCanvasRecord}
            publications={canvasPublications}
            record={pageCanvasId ? openCanvasRecord : null}
            controls={pageCanvasId ? renderCanvasControls(openCanvas) : null}
            onBack={() => openShellPage("canvases")}
            onCanvasAction={handleCanvasAction}
          />
        ) : workspaceView.kind === "log" ? (
          <WorkLog bots={bots} onOpenChat={openImageChat} />
        ) : workspaceView.kind === "images" ? (
          <ImagesLibrary bots={bots} onSetDeleted={setImageReferencesDeleted} onOpenChat={openImageChat} />
        ) : workspaceView.kind === "today" ? (
          <TodayWorkspace
            state={workspaceProviderState}
            onRefresh={refreshWorkspaceProviders}
            onOpenProject={openWorkspaceProject}
            onRun={teammateConversations.length ? beginWorkspaceWork : null}
            sessions={workSessions}
            onOpenSession={openWorkSession}
            agentName={primaryAgent?.name || "Outpost"}
          />
        ) : workspaceView.kind === "project" ? (
          <ProjectWorkspace resolveDataRun={resolveDataRun}
            state={workspaceProviderState}
            project={selectedWorkspaceProject || { id: workspaceView.projectId, providerId: workspaceView.providerId, name: "Project" }}
            catalog={workspaceProviderState.workspaces.find((workspace) => workspace.providerId === (selectedWorkspaceProject?.providerId || workspaceView.providerId)) || workspaceProviderState.workspaces[0] || null}
            spaceId={workspaceView.spaceId || ""}
            pinnedSpaces={pinnedProjectSpaces[`${selectedWorkspaceProject?.providerId || workspaceView.providerId}:${selectedWorkspaceProject?.id || workspaceView.projectId}`] || []}
            onRefresh={refreshWorkspaceProject}
            onOpenProject={openWorkspaceProject}
            onOpenCanvas={openProjectCanvas}
            onRun={teammateConversations.length ? beginWorkspaceWork : null}
            sessions={workSessions}
            onOpenSession={openWorkSession}
            agentName={primaryAgent?.name || "Outpost"}
            startCreatingSpaceId={pendingSpaceCreateId}
            onStartCreatingConsumed={() => setPendingSpaceCreateId("")}
            folders={projectFolders(selectedWorkspaceProject || { id: workspaceView.projectId, providerId: workspaceView.providerId })}
            unlinkedFolders={codebases.filter((codebase) => !normalizeProjectLink(codebase.projectLink))}
            onOpenFolder={(codebaseId) => openCodebase(codebaseId)}
            onLinkFolder={(codebaseId) => linkCodebaseProject(codebaseId, selectedWorkspaceProject || { id: workspaceView.projectId, providerId: workspaceView.providerId })}
            onUnlinkFolder={(codebaseId) => linkCodebaseProject(codebaseId, null)}
            threads={projectThreads(selectedWorkspaceProject || { id: workspaceView.projectId, providerId: workspaceView.providerId })}
            onOpenThread={(thread) => openFolderThread(thread.folderId, thread)}
          />
        ) : workspaceView.kind === "projects" ? (
          <ProjectsWorkspace
            state={{ ...workspaceProviderState, projects: visibleWorkspaceProjects }}
            catalog={workspaceProviderState.workspaces.find((workspace) => workspace.providerId === workspaceView.providerId) || workspaceProviderState.workspaces[0] || null}
            onRefresh={refreshWorkspaceProviders}
            onOpenProject={openWorkspaceProject}
            onProjectContextMenu={openProjectContextMenu}
            foldersFor={projectFolders}
            startCreating={creatingProject}
            onCreatingChange={setCreatingProject}
          />
        ) : workspaceView.kind === "database" ? (
          <DatabaseWorkspace
            providerId={workspaceView.providerId}
            databaseId={workspaceView.databaseId}
            recordId={workspaceView.recordId}
            databases={workspaceDatabases}
            onBack={() => {
              if (workspaceView.projectId) {
                const project = workspaceProviderState.projects.find((item) => item.providerId === workspaceView.providerId && item.id === workspaceView.projectId);
                if (project) {
                  openWorkspaceProject(project);
                  return;
                }
              }
              openProjectsWorkspace();
            }}
            onBackLabel={workspaceView.projectId
              ? `Back to ${workspaceProviderState.projects.find((item) => item.id === workspaceView.projectId)?.name || "Project"}`
              : "Back to Projects"}
            backTitle={workspaceView.projectId
              ? workspaceProviderState.projects.find((item) => item.id === workspaceView.projectId)?.name || "Project"
              : "Projects"}
            projectId={workspaceView.projectId || ""}
            onRun={teammateConversations.length ? beginWorkspaceWork : null}
            onRefreshCatalog={refreshWorkspaceProviders}
          />
        ) : selected ? <>
        <AppHeader className="workspace-header is-solid">
          
          <div className="workspace-header__identity">
            {isGroupConversation(selected) ? (
              <>
                <ConversationAvatar conversation={selected} size="sm" />
                <strong>{selected.name}</strong>
              </>
            ) : (
              <ChatHistoryMenu
                title={currentChatTitle(selected, selected.name)}
                threads={sidebarThreadList(selected)}
                archives={selected.chatArchives || []}
                decorateThreads={(items) => withLivePaneFlags(items, isCodebase(selected) ? codePanes : {}, selected.id, codeSessionScope)}
                newChatDisabled={!hasLiveChat(selected)}
                onNewChat={() => clearBotChat(selected.id)}
                onOpenThread={(threadId) => openParkedBotChat(selected.id, threadId)}
                onRestoreArchive={(archiveId) => restoreBotChat(selected.id, archiveId)}
              />
            )}
          </div>
          {!(inspectorOpen && inspectorMode === "screen") && <div className="workspace-header__actions">
            <DelegatedInputPill items={delegatedNotices} />
            {isGroupConversation(selected) && <button
              className="icon-button"
              onClick={() => clearBotChat(selected.id)}
              disabled={!hasLiveChat(selected)}
              aria-label="New chat"
              title="New chat"
            ><NotePencil size={16} /></button>}
            {/* With the details card hidden, its Run a command row moves to the header, left of Thread actions. */}
            {selectedCanRun && !chatDetailsShown && selectedRunMenu("header")}
            {threadMenuItems().length > 0 && (
              <PopupMenu
                label="Thread actions"
                portal
                placement="bottom-end"
                items={threadMenuItems()}
                trigger={(props) => (
                  <button {...props} type="button" className="icon-button workspace-header__thread-menu" aria-label="Thread actions" title="Thread actions"><DotsThree size={16} weight="bold" /></button>
                )}
              />
            )}
            {isCodebase(selected) ? (
              <>
              <button
                type="button"
                className={`icon-button workspace-header__details${chatDetailsShown ? " is-active" : ""}`}
                onClick={() => {
                  if (inspectorVisible) {
                    setInspectorOpen(false);
                    setChatDetailsOpen(true);
                  } else setChatDetailsOpen(!chatDetailsOpen);
                }}
                aria-pressed={chatDetailsShown}
                aria-label={chatDetailsShown ? "Hide details" : "Show details"}
                title={chatDetailsShown ? "Hide details" : "Show details"}
              ><ListDashes size={16} /></button>
              </>
            ) : <>
            {!isGroupConversation(selected) && !singleAgentSettings && (
              <button
                className={`icon-button${inspectorOpen && inspectorMode === "settings" ? " is-active" : ""}`}
                onClick={toggleSettingsInspector}
                aria-label={inspectorOpen && inspectorMode === "settings" ? `Close ${selected.name} settings` : `Open ${selected.name} settings`}
                title="Settings"
              ><GearSix size={16} /></button>
            )}
            </>}
            {/* The side panel's tab bar has its own +, so the header's folds away while the panel shows.
                It stays mounted and collapses in step with the panel, so nothing beside it jumps. */}
            {!isGroupConversation(selected) && (() => {
              const headerLaunchHidden = Boolean(inspectorVisible && !panelSqueezed);
              return (
                <span className={`workspace-header__launch${headerLaunchHidden ? " is-hidden" : ""}`} inert={headerLaunchHidden || undefined} aria-hidden={headerLaunchHidden || undefined}>
                  <span className="workspace-header__divider" aria-hidden="true" />
                  <PopupMenu
                    label="Open a tool"
                    portal
                    placement="bottom-end"
                    surfaceClassName="code-pane-menu__surface"
                    items={paneToolMenuItems()}
                    trigger={(props) => (
                      <button
                        {...props}
                        type="button"
                        className="icon-button workspace-header__new-tab"
                        aria-label="New tab"
                        title="New tab"
                      ><Plus size={16} /></button>
                    )}
                  />
                </span>
              );
            })()}
          </div>}
        </AppHeader>
        <MotionPresence exitToken="--dropdown-close-dur">{chatDetailsShown && (
          <ChatDetailsCard
            folder={selected}
            branch={liveGitBranch}
            changeStats={changeStats}
            project={selectedProject}
            spaces={selectedProjectSpaces}
            loading={Boolean(workspaceProviderState.loadingProjects?.[selectedProjectKey])}
            siblings={codebases.filter((codebase) => codebase.id !== selected.id && sameProject(normalizeProjectLink(codebase.projectLink), selectedProjectLink))}
            onOpenChanges={() => openCodePane("changes")}
            onOpenProject={() => openSpaceTab(selectedProject)}
            onOpenSpace={(space) => openSpaceTab(selectedProject, space)}
            onOpenFolder={(codebaseId) => openCodebase(codebaseId)}
            projectMenuItems={projectLinkMenuItems(selected)}
            projectSearchLabel={`Find a ${projectSingular}`}
            run={selectedCanRun ? selectedRunMenu("details") : null}
          />
        )}</MotionPresence>

        <section ref={conversationRef} className={`conversation${isGroupConversation(selected) ? " is-group" : ""}${isCodebase(selected) ? " has-git-strip" : ""}${!hasLiveChat(selected) ? " is-empty-chat" : ""}${visibleSelectedQueue.length ? " has-queue" : ""}${pendingDecision ? " has-choice" : ""}${pendingDecisionFields.length ? " has-choice-fields" : ""}`} role="log" aria-label={`Conversation with ${selected.name}`} aria-live="polite" tabIndex={0} onWheel={readOnInteraction} onPointerDown={readOnInteraction} onKeyDown={readOnInteraction}>
          {!hasLiveChat(selected) && (
            <div className="conversation-empty">
              <div className="conversation-empty__avatar is-mark">
                <DomeMark working />
              </div>
              {isCodebase(selected) ? <>
                <h1>What are we building in {selected.name}?</h1>
                <p className="conversation-empty__path" title={selected.workspace}>{shortenCodebasePath(selected.workspace, homeDirectory)}</p>
              </> : <h1>Hi, how can I help you today?</h1>}
            </div>
          )}
          <WorkCanvasContext.Provider value={renderInlineCanvas}>
          <VirtualConversation key={conversationScrollKey(selected)} messages={conversationMessages} identity={conversationScrollKey(selected)} scrollerRef={conversationRef} turnsRef={conversationTurnsRef} controllerRef={virtualConversationRef} lastUserMessageId={lastUserMessageId} footer={!activityInFooter && activityInsertIndex === 0 ? (
            <ActivityStack
              key={`${selected.id}-${selected.activityRunId || selected.runId || "idle"}`}
              readingKey={`activity:${conversationScrollKey(selected)}:${selected.activityRunId || selected.runId || "idle"}`}
              activities={selected.activities}
              progress={workingProgress}
              working={showWorkingHeading}
              workingLabel={workingHeadingLabel}
              workingText={workingHeadingText}
            />
          ) : null}>
            {(message, index) => (
            <Fragment key={message.id}>
              {message.id === unreadDividerId && (
                <div className="unread-split" role="separator" aria-label="New messages">
                  <span className="unread-split__rule" />
                  <span className="unread-split__label">NEW</span>
                  <span className="unread-split__rule" />
                </div>
              )}
              <div data-turn-start={message.id === lastUserMessageId ? "" : undefined} data-thread-rail-id={message.id}>
              {message.author === "handoff" ? (
            <HandoffSourceMessage
              message={message}
              targetBot={bots.find((bot) => bot.id === message.targetBotId) || { name: message.targetBotName, color: COLORS[1], shape: "round" }}
              onOpen={(item) => openHandoffPeek(item, { sourceBotId: selected.id, targetBotId: item.targetBotId })}
            />
          ) : message.author === "handoff-batch" ? (
            <HandoffBatchMessage
              messages={message.handoffs}
              onOpen={(item) => openHandoffPeek(item, { sourceBotId: selected.id, targetBotId: item.targetBotId })}
            />
          ) : message.author === "routine" ? (
            <RoutineEventMessage
              message={message}
              working={selected.status === "working" && message.runId === selected.runId}
              onStop={stopRun}
            />
          ) : message.author === "goal" ? (
            <GoalEventMessage message={message} />
          ) : message.author === "thread-start" ? (
            <InlineEvent label="Started from" value={message.text} className="thread-start-event" kind="thread-start" />
          ) : message.author === "run-interrupted" ? (
            <InlineEvent label={message.text || RESTART_INTERRUPTED_TEXT} className="run-interrupted-event" kind="run-interrupted" />
          ) : message.author === "model-fallback" ? (
            <ModelFallbackNotice message={message} />
          ) : message.author === "speed-fallback" ? (
            <InlineEvent label="Used" value="Standard speed" kind="fallback-used" detailsLabel="Speed fallback details"><p>{message.text}</p></InlineEvent>
          ) : message.author === "skill-save" ? (
            <SkillSaveEvent message={message} />
          ) : message.author === "learning-proposal" ? (
            message.proposal?.status === "pending" ? null : (
              <LearningProposalEvent proposal={message.proposal} />
            )
          ) : message.author === "delegation" ? (
            <HandoffInboundMessage
              message={message}
              sourceBot={bots.find((bot) => bot.id === message.handoff?.sourceBotId) || { name: message.handoff?.sourceBotName, color: COLORS[0], shape: "round" }}
              onOpen={(item) => openHandoffPeek(item, { sourceBotId: item.handoff?.sourceBotId, targetBotId: selected.id })}
            />
          ) : message.author === "teammate-delete" ? (
            message.deleteStatus === "pending" ? (
              <article className="message message--teammate-delete">
                <DecisionWindow
                  title={teammateDeletePermissionCopy(message.teammateName).title}
                  onDismiss={() => resolveTeammateDeleteRequest(message, "cancelled")}
                  dismissLabel={teammateDeletePermissionCopy(message.teammateName).keepLabel}
                  busy={teammateDeleteBusyId === message.id}
                  error={teammateDeleteError?.messageId === message.id ? teammateDeleteError.text : ""}
                  options={[
                    {
                      key: "A",
                      label: teammateDeletePermissionCopy(message.teammateName).approveLabel,
                      busyLabel: "Deleting…",
                      danger: true,
                      onClick: () => resolveTeammateDeleteRequest(message, "approved"),
                    },
                    {
                      key: "B",
                      label: teammateDeletePermissionCopy(message.teammateName).keepLabel,
                      onClick: () => resolveTeammateDeleteRequest(message, "cancelled"),
                    },
                  ]}
                />
              </article>
            ) : (
              <article className="message message--teammate-delete is-resolved">
                <div className="message__bubble">{message.text}</div>
              </article>
            )
          ) : message.author === "skill-delete" ? (
            message.deleteStatus === "pending" ? (
              <article className="message message--teammate-delete">
                <DecisionWindow
                  title={skillDeletePermissionCopy(message.skillName).title}
                  onDismiss={() => resolveSkillDeleteRequest(message, "cancelled")}
                  dismissLabel={skillDeletePermissionCopy(message.skillName).keepLabel}
                  busy={skillDeleteBusyId === message.id}
                  error={skillDeleteError?.messageId === message.id ? skillDeleteError.text : ""}
                  options={[
                    {
                      key: "A",
                      label: skillDeletePermissionCopy(message.skillName).approveLabel,
                      busyLabel: "Deleting…",
                      danger: true,
                      onClick: () => resolveSkillDeleteRequest(message, "approved"),
                    },
                    {
                      key: "B",
                      label: skillDeletePermissionCopy(message.skillName).keepLabel,
                      onClick: () => resolveSkillDeleteRequest(message, "cancelled"),
                    },
                  ]}
                />
              </article>
            ) : (
              <article className="message message--teammate-delete is-resolved">
                <div className="message__bubble">{message.text}</div>
              </article>
            )
          ) : message.author === "secret-request" ? (
            message.secretStatus === "pending" ? null : (
              <article className="message message--secret-request is-resolved">
                <div className="message__bubble">{message.text}</div>
              </article>
            )
          ) : message.author === "mcp-install" ? (
            message.installStatus === "pending" ? null : (
              <article className="message message--mcp-install is-resolved">
                <div className="message__bubble">{message.text}</div>
              </article>
            )
          ) : message.author === "canvas" ? (
            renderInlineCanvas(message.id)
          ) : message.author === "choice" ? (
            message.choiceStatus === "pending" ? null : message.choiceStatus === "dismissed" ? (
              <ChoiceDismissedEvent />
            ) : (
              <ChoiceAnswered message={message} />
            )
          ) : (
            <article className={`message message--${message.author}${message.author === "bot" && (message.work || /(?:```|~~~)[ \t]*canvas\b/i.test(message.text || "") || /^\|.+\|$/m.test(message.text || "")) ? " has-wide-content" : ""}${isGroupConversation(selected) && message.botId ? " message--group-participant" : ""}${message.steerPending ? " is-steer-pending" : ""}${message.id === replySentMessageId ? " is-reply-sent" : ""}`}>
              {isGroupConversation(selected) && message.botId && <div className="message__author">
                <strong>{message.botName || bots.find((bot) => bot.id === message.botId)?.name || "Teammate"}</strong>
              </div>}
              {message.author === "user" && message.workspaceBinding?.display ? <WorkspaceBindingCard binding={message.workspaceBinding} /> : null}
              {message.author === "user" ? <>{editingUserMessageId !== message.id && <ChatQuotes quotes={message.quotes} />}<MessageAttachments files={message.attachments} /></> : null}
              {editingUserMessageId === message.id ? (
                <UserMessageEditor
                  message={message}
                  codeFiles={isCodebase(selected) && selected.messages.slice(selected.messages.findIndex((entry) => entry.id === message.id) + 1).some((entry) => entry.work)
                    ? { path: selectedFolder, checkpoints: replacedFileCheckpoints(selected, message.id) }
                    : null}
                  onCancel={() => setEditingMessageId(null)}
                  onSend={(text, options) => sendEditedMessage(message.id, text, options)}
                />
              ) : <div className="message__bubble" data-chat-quote-source={["bot", "user"].includes(message.author) ? message.id : undefined} data-chat-quote-author={message.author}><MessageFileRootContext.Provider value={messageFileRoot}><MessageCodeActionsContext.Provider value={messageCodeActions}><InlineCanvasActionContext.Provider value={handleInlineCanvasAction}><InlineCanvasLiveContext.Provider value={message.work?.status === "working"}><MessageReplyContext.Provider value={message.author === "bot" && index >= lastTurnIndex ? (isRunningStatus(selected.status) ? replyButtonsWaiting : replyButtonsEnabled) : replyButtonsAnswered}>
                {message.work ? <WorkTranscript key={`${message.id}:${message.work.startedAt}`} message={message} active={selected.runId === message.runId && ["working", "needs-input"].includes(selected.status)} bots={bots} onOpenCodeFile={isCodebase(selected) ? openChatCodeFileStable : undefined} onOpenLink={openChatLinkStable} onContinue={!isRunningStatus(selected.status) && index >= lastTurnIndex ? continueSelectedRunStable : undefined} />
                  : <MessageText message={message} bots={bots} onOpenCodeFile={isCodebase(selected) ? openChatCodeFileStable : undefined} onOpenLink={openChatLinkStable} />}
              </MessageReplyContext.Provider></InlineCanvasLiveContext.Provider></InlineCanvasActionContext.Provider></MessageCodeActionsContext.Provider></MessageFileRootContext.Provider></div>}
              {message.author === "error" && message.recovery === "run-limit" && <div className="message__recovery-actions">
                <Button size="sm" onClick={() => continueLimitedRun(message)}>Continue</Button>
                <Button size="sm" onClick={() => stopLimitedRun(message.id)}>Stop</Button>
              </div>}
              {message.author === "error" && message.recovery === "speed-unavailable" && <div className="message__recovery-actions">
                <Button size="sm" disabled={isRunningStatus(selected.status)} onClick={() => retryWithStandardSpeed(message)}>Retry with Standard</Button>
              </div>}
              {message.author === "error" && message.recovery === "usage-limit" && message.fallback && <div className="message__recovery-actions">
                <Button size="sm" onClick={() => continueWithFallback(message)}>Continue with {message.fallback.label}</Button>
                <Button size="sm" onClick={() => stopLimitedRun(message.id)}>Stop</Button>
              </div>}
              {activityInFooter && index === activityInsertIndex ? (
                <ActivityStack
                  key={`${selected.id}-${selected.activityRunId || selected.runId || "idle"}`}
                  readingKey={`activity:${conversationScrollKey(selected)}:${selected.activityRunId || selected.runId || "idle"}`}
                  placement="footer"
                  activities={selected.activities}
                  progress={workingProgress}
                  working={showWorkingHeading}
                  workingLabel={workingHeadingLabel}
                  workingText={workingHeadingText}
                >
                  {showWorkingHeading ? undefined : (lead) => <BotMessageFooter message={message} leading={lead} trailing={message.goal ? <GoalFooterNote goal={message.goal} /> : null} fileRoot={messageFileRoot} onBranch={!isGroupConversation(selected) && canBranchFromMessage(selected, message) ? () => branchBotChat(message.id) : undefined} />}
                </ActivityStack>
              ) : showsBotReplyFooter(message) && (!message.work || workFinalText(message) || ["failed", "stopped"].includes(message.work.status)) && !(showWorkingHeading && isRunReply(message, runId)) ? (
                <BotMessageFooter message={message} trailing={message.goal ? <GoalFooterNote goal={message.goal} /> : null} fileRoot={messageFileRoot} onBranch={!isGroupConversation(selected) && canBranchFromMessage(selected, message) ? () => branchBotChat(message.id) : undefined} />
              ) : null}
              {message.author === "user" && editingUserMessageId !== message.id && <span className="message__meta">
                {messageVersions(message) && <MessageVersionNav {...messageVersions(message)} disabled={isRunningStatus(selected.status)} onSelect={(target) => showMessageVersion(message.id, target)} />}
                {lastEditableMessageId === message.id && <button type="button" className="icon-button message__edit" onClick={() => startEditingMessage(message.id)} aria-label={isRunningStatus(selected.status) ? "Stop and edit message" : "Edit message"} title={isRunningStatus(selected.status) ? "Stop and edit" : "Edit message"}><PencilSimple size={14} aria-hidden="true" /></button>}
                <span className="message__time">{message.steerPending ? "Steering after the current step" : message.time}</span>
              </span>}
            </article>
          )}
              {!activityInFooter && index + 1 === activityInsertIndex && (
                <ActivityStack
                  key={`${selected.id}-${selected.activityRunId || selected.runId || "idle"}`}
                  readingKey={`activity:${conversationScrollKey(selected)}:${selected.activityRunId || selected.runId || "idle"}`}
                  activities={selected.activities}
                  progress={workingProgress}
                  working={showWorkingHeading}
                  workingLabel={workingHeadingLabel}
                  workingText={workingHeadingText}
                />
              )}
          {selected.branchOrigin?.branchMessageId === message.id && <ConversationBranchNotice origin={selected.branchOrigin} source={selectedBranchSource} code={isCodebase(selected)} onOpenSource={() => {
            if (selectedBranchSource?.archived) restoreBotChat(selected.id, selectedBranchSource.id);
            else if (selectedBranchSource) openParkedBotChat(selected.id, selectedBranchSource.id);
          }} />}
              </div>
            </Fragment>
          )}
          </VirtualConversation>
          </WorkCanvasContext.Provider>
          <ChatSelectionAction key={conversationScrollKey(selected)} rootRef={conversationRef} onAdd={addChatQuote} disabled={Boolean(pendingDecision)} />

          <div ref={replySpaceRef} className="conversation__reply-space" aria-hidden="true" />
          {pendingForSelected.map((approval) => (
            <article key={approval.id} className="inline-review-card">
              <div className="inline-review-card__heading"><span><ShieldCheck size={16} weight="fill" />Ready for your review</span><span>Nothing sent</span></div>
              <strong>{approval.title}</strong>
              <p>{approval.detail}</p>
              <div className="inline-review-card__actions"><Button onClick={() => resolveApproval(approval.id, "held")}>Hold</Button><Button variant="primary" onClick={() => resolveApproval(approval.id, "approved")}>Approve</Button></div>
            </article>
          ))}
        </section>
        <ConversationThreadRail scrollerRef={conversationRef} exchanges={threadRailItems} controllerRef={virtualConversationRef} onNavigate={conversationViewport.jumpToMessage} />
        <ConversationFind key={conversationScrollKey(selected)} messages={conversationMessages} onNavigate={conversationViewport.jumpToMessage} scrollerRef={conversationRef} />
        <ConversationOverflowProbe scrollerRef={conversationRef} />

        <div className="composer-dock" onPointerDownCapture={readOnInteraction} onKeyDownCapture={readOnInteraction}>
          <div className="composer-tabs">
            <ComposerRunMarker
              draftStore={draftStoreRef.current}
              providerId={selectedRunModel.providerId}
              model={selectedCatalogModel}
              goal={selectedGoal}
              work={markerWork}
              working={selected.status === "working"}
              waiting={selected.status === "needs-input" || Boolean(pendingDecision)}
              onClear={clearSelectedGoal}
              onDismiss={dismissSelectedGoal}
            />
            {isCodebase(selected) && (
              <div className="code-git-strip" role="group" aria-label="Git">
                <CodeGitButton
                  variant="strip"
                  path={selectedFolder}
                  status={liveGit.status}
                  changeStats={changeStats}
                  changesOpen={codeChangesOpen}
                  actionId={preferences.codeGitAction}
                  busy={Boolean(codeGitAction.kind)}
                  busyText={codeGitAction.kind === "merge-check" ? "Checking the cloud machine…" : codeGitAction.kind === "merge" ? `Merging into ${selectedWorktree?.base || "base"}…` : codeGitAction.kind === "discard-branch" ? "Discarding branch…" : ""}
                  worktree={selectedWorktree}
                  worktreeStatus={selectedBranchStatus}
                  onMerge={mergeSelectedBranch}
                  onDiscardBranch={discardSelectedBranch}
                  error={codeGitAction.error}
                  notice={codeGitAction.notice}
                  onToggleChanges={toggleChangesInspector}
                  onRun={runCodeGitAction}
                  onBranchChanged={() => liveGit.refresh({ silent: true })}
                  runKeyshortcuts="Meta+P"
                />
              </div>
            )}
          </div>
          {conversationViewport.away && <button type="button" className="conversation__jump" onClick={conversationViewport.jumpToLatest}>{conversationViewport.hasNewContent ? "New content · Jump to latest ↓" : "Jump to latest ↓"}</button>}
          {pendingChoice && !pendingChoice.livePermission ? (
            <DecisionWindow
              docked
              confirmPick
              label={pendingChoice.askingBotName ? `Question from ${pendingChoice.askingBotName}` : "Question from Outpost"}
              title={pendingChoice.text}
              onDismiss={() => resolveChoicePrompt(pendingChoice, { status: "dismissed" })}
              allowCustom={pendingChoice.allowCustom !== false}
              onCustomSubmit={(value) => resolveChoicePrompt(pendingChoice, { status: "answered", answer: value })}
              options={(pendingChoice.choices || []).map((choice, index) => ({
                key: choiceLetter(index),
                label: choice,
                onClick: () => resolveChoicePrompt(pendingChoice, { status: "answered", answer: choice, choiceKey: choiceLetter(index) }),
              }))}
            >
              {pendingChoice.detail ? <pre className="decision-window__detail">{pendingChoice.detail}</pre> : null}
            </DecisionWindow>
          ) : pendingSecretRequest ? (
            <DecisionWindow
              docked
              label={pendingSecretRequest.askingBotName ? `Secret request from ${pendingSecretRequest.askingBotName}` : "Secret request"}
              title={pendingSecretRequest.text}
              onDismiss={() => resolveSecretRequest(pendingSecretRequest, "declined")}
              dismissLabel="Decline"
              busy={secretRequestBusyId === pendingSecretRequest.id}
              error={secretRequestError?.messageId === pendingSecretRequest.id ? secretRequestError.text : ""}
              fields={secretRequestFields(pendingSecretRequest)}
              options={[
                {
                  key: "A",
                  label: pendingSecretRequest.replacing ? "Replace securely" : "Save securely",
                  busyLabel: "Saving…",
                  onClick: (fields) => resolveSecretRequest(pendingSecretRequest, "saved", fields),
                },
                {
                  key: "B",
                  label: "Decline",
                  onClick: () => resolveSecretRequest(pendingSecretRequest, "declined"),
                },
              ]}
            >
              {pendingSecretRequest.secretUrl ? (
                <p className="decision-window__hint">
                  <a href={pendingSecretRequest.secretUrl} target="_blank" rel="noreferrer">Get the key</a>
                </p>
              ) : null}
            </DecisionWindow>
          ) : pendingMcpInstall ? (
            <DecisionWindow
              docked
              label={pendingMcpInstall.askingBotName ? `Request from ${pendingMcpInstall.askingBotName}` : "MCP connector request"}
              title={mcpInstallPermissionCopy(pendingMcpInstall).title}
              onDismiss={() => resolveMcpInstallRequest(pendingMcpInstall, "cancelled")}
              dismissLabel={mcpInstallPermissionCopy(pendingMcpInstall).skipLabel}
              busy={mcpInstallBusyId === pendingMcpInstall.id}
              cancelable={pendingMcpInstall.needsOauth}
              error={mcpInstallError?.messageId === pendingMcpInstall.id ? mcpInstallError.text : ""}
              fields={pendingDecisionFields}
              options={[
                {
                  key: "A",
                  label: mcpInstallPermissionCopy(pendingMcpInstall).approveLabel,
                  busyLabel: pendingMcpInstall.needsOauth ? "Waiting for sign-in…" : "Adding…",
                  onClick: (fields) => resolveMcpInstallRequest(pendingMcpInstall, "approved", fields),
                },
                {
                  key: "B",
                  label: mcpInstallPermissionCopy(pendingMcpInstall).skipLabel,
                  cancelable: pendingMcpInstall.needsOauth,
                  onClick: () => resolveMcpInstallRequest(pendingMcpInstall, "cancelled"),
                },
              ]}
            />
          ) : pendingLearningProposal ? (
            <DecisionWindow
              docked
              label="Skill update confirmation"
              title={pendingLearningProposal.proposal.skill?.name ? (
                <>
                  Update{" "}
                  {pendingLearningProposal.proposal.skill.plugin ? (
                    <><span className="decision-window__crumb">{pendingLearningProposal.proposal.skill.plugin}</span><span className="decision-window__crumb-separator" aria-hidden="true">/</span></>
                  ) : null}
                  {pendingLearningProposal.proposal.skill.name}
                </>
              ) : "Skill update"}
              dismissible={false}
              busy={learningReviewBusyId === pendingLearningProposal.proposal.id}
              error={learningReviewError?.proposalId === pendingLearningProposal.proposal.id ? learningReviewError.text : ""}
              options={[
                {
                  key: "A",
                  label: "Update skill",
                  busyLabel: "Updating…",
                  onClick: () => resolveLearningProposal(pendingLearningProposal, "approve"),
                },
                {
                  key: "B",
                  label: "Don’t update",
                  onClick: () => resolveLearningProposal(pendingLearningProposal, "reject"),
                },
              ]}
            >
              <LearningProposalReview proposal={pendingLearningProposal.proposal} />
            </DecisionWindow>
          ) : null}
        <ComposerQueue
          items={visibleSelectedQueue}
          working={selected.status === "working"}
          paused={Boolean(selected.queuePaused)}
          locked={Boolean(pendingDecision)}
          onRemove={removeQueuedMessage}
          onSendNow={sendQueuedMessageNow}
          onSaveEdit={saveQueuedMessageText}
          onEditingChange={setEditingQueuedMessageId}
          onMoveToFront={moveQueuedMessageToFront}
          onClear={clearQueuedMessages}
        />
        {pendingChoice?.livePermission ? (
          <PermissionPrompt
            prompt={pendingChoice}
            onAnswer={(answer) => resolveChoicePrompt(pendingChoice, { status: "answered", answer })}
          />
        ) : <form
          className={`composer${pendingDecision ? " is-awaiting-choice" : ""}${composerDropActive ? " is-drop-target" : ""}`}
          onSubmit={submitComposer}
          onDragEnter={handleComposerDragOver}
          onDragOver={handleComposerDragOver}
          onDragLeave={handleComposerDragLeave}
          onDrop={handleComposerDrop}
          onPaste={handleComposerPaste}
        >
          {composerDropActive && <div className="composer__drop-hint">Drop files to attach</div>}
          {(attachments.length > 0 || composerInvocations.length > 0 || preferences.planMode) && <div className="composer__attachments" aria-label="Attached context">
            {attachments.map((file) => (
              <span key={file.id} className={file.kind === "image" ? "is-image" : undefined}>
                {file.kind === "image" && file.dataUrl ? <img src={file.dataUrl} alt="" /> : null}
                <span className="composer__attachment-name" title={file.name}>{file.name}</span>
                <button type="button" onClick={() => setAttachments((current) => current.filter((item) => item.id !== file.id))} aria-label={`Remove ${file.name}`}><X size={12} /></button>
              </span>
            ))}
            {composerInvocations.map((item) => <span key={item.id}><span className="composer__attachment-name" title={item.label}>{item.label}</span><button type="button" onClick={() => setComposerInvocations((current) => current.filter((entry) => entry.id !== item.id))} aria-label={`Remove ${item.label}`}><X size={12} /></button></span>)}
            {preferences.planMode && <span>Plan mode<button type="button" onClick={() => updatePreference("planMode", false)} aria-label="Turn off Plan mode"><X size={12} /></button></span>}
          </div>}
          <ChatQuotes quotes={composerQuotes} disabled={Boolean(pendingDecision)} onRemove={(quote) => setComposerQuotes((current) => current.filter((item) => chatQuoteKey(item) !== chatQuoteKey(quote)))} />
          <div className="composer__input-wrap">
            <MotionPresence exitToken="--dropdown-close-dur">{mentionToken && composerSuggestions.length > 0 && <ComposerMentionPicker
              sections={composerSuggestionSections}
              activeIndex={mentionActiveIndex}
              onSelect={selectComposerSuggestion}
              onClose={() => setMentionToken(null)}
              label={mentionToken.trigger === "/" ? "Choose a command or skill" : "Tag a plugin or MCP"}
            />}</MotionPresence>
            <ComposerInputArea
              draftStore={draftStoreRef.current}
              composerHasEntities={composerHasEntities}
              composerEntities={composerEntities}
              bots={bots}
              selected={selected}
              composerInputRef={composerInputRef}
              onSegmentChange={handleComposerSegmentChange}
              onChange={handleComposerChange}
              onKeyDown={handleComposerKeyDown}
              onBlur={() => setTimeout(() => setMentionToken(null), 120)}
              onRemoveEntity={removeComposerEntity}
              pendingChoice={pendingChoice}
              pendingMcpInstall={pendingMcpInstall}
              pendingSecretRequest={pendingSecretRequest}
              pendingLearningProposal={pendingLearningProposal}
              pendingDecision={pendingDecision}
              mentionOpen={Boolean(mentionToken && composerSuggestions.length)}
              promptSuggestion={promptSuggestion}
              promptSuggestionsMode={preferences.promptSuggestions}
              suggestionBlocked={suggestionBlocked}
            />
            <ComposerDictation draftStore={draftStoreRef.current} caret={composerCaret} onInsert={insertDictatedText} disabled={Boolean(pendingDecision)} />
          </div>
          <div className="composer__toolbar">
            <div className="composer__left-controls">
              <input ref={attachmentInputRef} className="composer__file-input" type="file" multiple accept={COMPOSER_FILE_ACCEPT} onChange={addAttachments} hidden aria-hidden="true" tabIndex={-1} />
              <ComposerAddMenu
                onFiles={() => attachmentInputRef.current?.click()}
              />
            </div>
            <ComposerSendControls
              draftStore={draftStoreRef.current}
              selected={selected}
              workingSendMode={preferences.workingSend}
              composerModelError={composerModelError}
              speedPreview={speedPreview}
              onSubmitSpeedPreview={submitSpeedPreview}
              onStopRun={stopRun}
              pendingChoice={pendingChoice}
              pendingMcpInstall={pendingMcpInstall}
              pendingSecretRequest={pendingSecretRequest}
              pendingLearningProposal={pendingLearningProposal}
              pendingDecision={pendingDecision}
            />
          </div>
        </form>}
          {/* Run location on the left, model, permissions and usage on the right. */}
          <div className="composer-below">
            <div className="composer-below__start">
              {isCodebase(selected) && (runPlace.cloud || cloudAvailable) && (
                <ComposerRunOnPicker cloud={runPlace.cloud} disabled={!runPlace.canChange} lockedToLocal={!selectedWorktree && !runPlace.canChange && !runPlace.cloud} onChange={moveSelectedThread} />
              )}
            </div>
            <div className="composer-below__end">
              <ComposerModelPicker
                providerId={selectedRunModel.providerId}
                providerLabel={composerModelGroups.find((group) => group.id === selectedRunModel.providerId)?.label || aiConnection.providerLabel}
                value={selectedRunModel.model}
                groups={composerModelGroups}
                favoriteModels={preferences.favoriteModels}
                onToggleFavorite={toggleFavoriteModelPreference}
                modelMenuActions={{
                  agentDefault: workDefaultModel,
                  folderDefault: listedModeModel({ providerId: preferences.codeProviderId, model: preferences.codeModel }, composerModelGroups),
                  fallbacks: preferences.modelFallbacks,
                  onMoveFavorite: moveFavoriteModelPreference,
                  onSetAgentDefault: selectAiModel,
                  onSetFolderDefault: (providerId, model) => updatePreference({ codeProviderId: providerId, codeModel: model }),
                  onToggleFallback: toggleFallbackModelPreference,
                }}
                effort={selectedEffort}
                speed={selectedSpeed}
                speedAvailability={speedPreview?.availability || selectedCatalogModel?.speedAvailability}
                onModelChange={selectComposerModel}
                onEffortChange={(value) => {
                  if (selected && !isGroupConversation(selected)) {
                    updateBot(selected.id, (bot) => ({ ...bot, reasoningEffort: value }));
                    return;
                  }
                  updatePreference("reasoningEffort", value);
                }}
                onSpeedChange={(value) => {
                  if (selected && !isGroupConversation(selected)) {
                    updateBot(selected.id, (bot) => ({ ...bot, speedMode: value }));
                    return;
                  }
                  updatePreference("speedMode", value);
                }}
                disabled={!hasConnectedAiProvider(aiConnection) || aiConfigState.saving || selected.status === "working"}
              />
              <ComposerPermissionsPicker
                value={preferences.toolMode}
                onChange={(value) => updatePreference("toolMode", normalizeToolMode(value))}
              />
              <ComposerUsageCheck usage={composerUsage} providers={usageProviders} refreshKey={usageRefreshKey} onOpenDetails={openUsageSettings} />
            </div>
          </div>
        </div>
        </> : <section className="workspace-empty" aria-label={hydrated ? "Empty workspace" : "Loading workspace"} aria-busy={!hydrated || undefined}>
          {hydrated && codeMode && (
            <div className="workspace-empty__code">
              <span><FolderOpen size={24} /></span>
              <h1>{codebases.length ? "Pick a codebase" : "Open a codebase"}</h1>
              <p>{codebases.length ? "Choose a codebase in the sidebar or open another folder to start a coding thread." : "Open a project folder to start coding threads, review the diff, and commit from Outpost."}</p>
              <Button variant="primary" onClick={openCodebaseFolder}><FolderOpen size={16} weight="bold" />Open folder</Button>
              {codebases.length > 0 && (
                <div className="workspace-empty__codebases" role="list" aria-label="Recent codebases">
                  {codebases.slice(0, 6).map((codebase) => (
                    <button type="button" key={codebase.id} className="workspace-empty__codebase" role="listitem" onClick={() => openCodebase(codebase.id)} title={codebase.workspace}>
                      <strong>{codebase.name}</strong>
                      <span>{shortenCodebasePath(codebase.workspace, homeDirectory)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {hydrated && !codeMode && (
            <><span><ChatDots size={24} /></span><h1>No conversation selected</h1><p>Open Agent from the sidebar to start a live thread.</p></>
          )}
        </section>}
        {handoffPeek && (
          <HandoffPeek
            open
            sourceBot={bots.find((bot) => bot.id === handoffPeek.sourceBotId)}
            targetBot={bots.find((bot) => bot.id === handoffPeek.targetBotId)}
            bots={bots}
            messages={handoffPeekMessages(handoffPeek)}
            onClose={() => setHandoffPeek(null)}
          />
        )}
      </main>
      </ShellTitlebarSlot.Provider>

      <ShellPaneTitlebarSlot.Provider value={shellPaneTitlebarSlot}>
      <MotionPresence exitToken="--panel-close-dur">{inspectorShown && (
        <MotionSurface as="aside" variant="panel" className="inspector" ref={inspectorRef}>
          {codePaneOwnsInspector ? <>
            <AppHeader className="inspector__topbar inspector__topbar--code">
              <CodePaneTabs tabs={paneTabs} active={inspectorMode} urls={browserTabLocations(selectedCodePane.browserUrls, browserLocations, selectedCodePaneKey)} paths={selectedCodePane.filePaths} terminalRuns={selectedCodePane.terminalRuns} spaces={selectedCodePane.spaces} agentTabs={paneTabs.filter((tab) => browserAgentRuns[`${selectedCodePaneKey}|${tab}`])} agentStates={paneAgentStates} agentRunClasses={paneAgentRunClasses} pages={Object.fromEntries(paneTabs.filter((tab) => browserPages[`${selectedCodePaneKey}|${tab}`]).map((tab) => [tab, browserPages[`${selectedCodePaneKey}|${tab}`]]))} onToggleMute={(tab) => { const page = browserPages[`${selectedCodePaneKey}|${tab}`]; if (page?.webContentsId) window.outpost?.setBrowserMuted?.({ webContentsId: page.webContentsId, muted: !page.muted })?.catch?.(() => {}); }} onSelect={(tab) => openCodePane(tab)} onClose={closeCodePaneTabView} addItems={paneToolMenuItems()} onReorder={reorderCodePaneTabs} groups={selectedCodePane.browserGroups} onGroup={changeBrowserGroup} key={selectedCodePaneKey} />
              <button className="icon-button inspector__panel-toggle is-active" onClick={closeCodeInspector} aria-pressed="true" aria-label="Hide side panel" title="Hide side panel"><SidebarSimple size={18} mirrored /></button>
            </AppHeader>
            <div className="inspector__content inspector__content--code">
              {paneTabs.includes("canvas") && (
                <div
                  id="code-pane-canvas"
                  role="tabpanel"
                  aria-labelledby="code-pane-tab-canvas"
                  className={`code-pane__page code-pane__page--canvas${selectedCodePane.canvasId ? " has-toolbar" : ""}${inspectorMode === "canvas" ? " is-active" : " is-inactive"}`}
                  inert={inspectorMode !== "canvas" || undefined}
                  aria-hidden={inspectorMode !== "canvas"}
                >
                  {selectedCodePane.canvasId && openCanvas ? <>
                    <div className="canvas-pane__toolbar">
                      <button className="icon-button" onClick={() => openCodePane("canvas", selected.id, { canvasId: "" })} aria-label="Back to canvases"><ArrowLeft size={18} /></button>
                      <strong title={openCanvas.title || "Canvas"}>{openCanvas.title || "Canvas"}</strong>
                      <div>
                        {renderCanvasControls(openCanvas)}
                        <button
                          className="icon-button"
                          onClick={() => setCanvasFocus((current) => !current)}
                          aria-label={canvasFocus ? "Exit full screen" : "Full screen"}
                          title={canvasFocus ? "Exit full screen" : "Full screen"}
                        >
                          {canvasFocus ? <ArrowsInSimple size={16} /> : <ArrowsOutSimple size={16} />}
                        </button>
                      </div>
                    </div>
                    <div key={`canvas-content:${selectedCodePane.canvasId}`} className="canvas-pane__body inspector__content--canvas">
                      {inspectorMode === "canvas" && <CanvasInspector key={selectedCodePane.canvasId} canvas={openCanvas} onCanvasAction={handleCanvasAction} markupTools={canvasFocus} />}
                    </div>
                  </> : (
                    <div key="canvas-library" className="canvas-pane__body inspector__content--canvas-library">
                      <CanvasLibrary
                        conversations={bots}
                        conversationId={selected.id}
                        query={canvasLibraryQuery}
                        onQueryChange={setCanvasLibraryQuery}
                        onOpen={showCanvasInspector}
                        onDelete={deleteCanvasRecord}
                        publications={canvasPublications}
                      />
                    </div>
                  )}
                </div>
              )}
              {paneTabs.includes("changes") && (
                <div
                  id="code-pane-changes"
                  role="tabpanel"
                  aria-labelledby="code-pane-tab-changes"
                  className={`code-pane__page code-pane__page--changes${inspectorMode === "changes" ? " is-active" : " is-inactive"}`}
                  inert={inspectorMode !== "changes" || undefined}
                  aria-hidden={inspectorMode !== "changes"}
                >
                  <CodeChangesPanel codebase={selectedPlace} busy={selected.status === "working"} git={liveGit} focusFile={codeFocusFile?.tab === "changes" ? codeFocusFile : null} />
                </div>
              )}
              {codePaneTabsOfKind(paneTabs, "launcher").map((tab) => (
                <div
                  key={`${selectedCodePaneKey}:${tab}`}
                  id={`code-pane-${codePaneTabDomId(tab)}`}
                  role="tabpanel"
                  aria-labelledby={`code-pane-tab-${codePaneTabDomId(tab)}`}
                  className={`code-pane__page code-pane__page--launcher${inspectorMode === tab ? " is-active" : " is-inactive"}`}
                  inert={inspectorMode !== tab || undefined}
                  aria-hidden={inspectorMode !== tab}
                >
                  <CodePaneLauncher
                    tools={isCodebase(selected) ? ["changes", "terminal", "files", "browser", "canvas"] : ["browser"]}
                    project={isCodebase(selected) ? selectedProject : null}
                    spaces={isCodebase(selected) ? selectedProjectSpaces : []}
                    projects={isCodebase(selected) ? [] : visibleWorkspaceProjects}
                    recentUrls={preferences.browserRecentUrls || []}
                    onPickTool={(kind) => pickLauncherTool(tab, kind)}
                    onPickSpace={(space) => openSpaceTab(selectedProject, space, { replace: tab })}
                    onPickProject={(project) => openSpaceTab(project, null, { replace: tab })}
                    onPickUrl={(url) => pickLauncherTool(tab, "browser", url)}
                  />
                </div>
              ))}
              {codePaneTabsOfKind(paneTabs, "space").map((tab) => {
                const space = selectedCodePane.spaces[tab];
                if (!space) return null;
                const project = workspaceProviderState.projects.find((item) => item.providerId === space.providerId && item.id === space.projectId)
                  || { providerId: space.providerId, id: space.projectId, name: space.title || "Project" };
                const projectKey = `${space.providerId}:${space.projectId}`;
                return (
                  <div
                    key={`${selectedCodePaneKey}:${tab}`}
                    id={`code-pane-${codePaneTabDomId(tab)}`}
                    role="tabpanel"
                    aria-labelledby={`code-pane-tab-${codePaneTabDomId(tab)}`}
                    className={`code-pane__page code-pane__page--space${inspectorMode === tab ? " is-active" : " is-inactive"}`}
                    inert={inspectorMode !== tab || undefined}
                    aria-hidden={inspectorMode !== tab}
                  >
                    <div className="workspace code-pane__workspace">
                      <ProjectWorkspace resolveDataRun={resolveDataRun}
                        state={workspaceProviderState}
                        project={project}
                        catalog={workspaceProviderState.workspaces.find((workspace) => workspace.providerId === space.providerId) || workspaceProviderState.workspaces[0] || null}
                        spaceId={space.spaceId}
                        pinnedSpaces={pinnedProjectSpaces[projectKey] || []}
                        onRefresh={refreshWorkspaceProject}
                        onOpenProject={(target) => openSpaceTab(target, null, { replace: tab })}
                        onOpenCanvas={openProjectCanvas}
                        onRun={teammateConversations.length ? beginWorkspaceWork : null}
                        sessions={workSessions}
                        onOpenSession={openWorkSession}
                        agentName={primaryAgent?.name || "Outpost"}
                      />
                    </div>
                  </div>
                );
              })}
              {/* Sorted by id, not strip order, so dragging tabs never reshuffles the editors. */}
              {codePaneTabsOfKind(paneTabs, "files").sort().map((tab) => (
                <div
                  key={`${selectedCodePaneKey}:${tab}`}
                  id={`code-pane-${codePaneTabDomId(tab)}`}
                  role="tabpanel"
                  aria-labelledby={`code-pane-tab-${codePaneTabDomId(tab)}`}
                  className={`code-pane__page code-pane__page--changes${inspectorMode === tab ? " is-active" : " is-inactive"}`}
                  inert={inspectorMode !== tab || undefined}
                  aria-hidden={inspectorMode !== tab}
                >
                  <CodeChangesPanel
                    mode="files"
                    codebase={selectedPlace}
                    busy={selected.status === "working"}
                    git={liveGit}
                    focusFile={codeFocusFile?.tab === tab ? codeFocusFile : null}
                    onActivePathChange={(filePath) => setCodePanes((panes) => patchCodePane(panes, selectedCodePaneKey, (pane) => (
                      (pane.filePaths[tab] || "") === filePath ? {} : { filePaths: { ...pane.filePaths, [tab]: filePath } }
                    )))}
                  />
                </div>
              ))}
            </div>
          </> : inspectorMode === "canvas" && openCanvasId ? <>
            <AppHeader className="inspector__topbar">
              <button className="icon-button" onClick={() => { setOpenCanvasId(null); setCanvasFocus(false); }} aria-label="Back to canvases"><ArrowLeft size={18} /></button>
              <strong title={openCanvas?.title || "Canvas"}>{openCanvas?.title || "Canvas"}</strong>
              <div>
                {renderCanvasControls(openCanvas)}
                <button
                  className="icon-button"
                  onClick={() => setCanvasFocus((current) => !current)}
                  aria-label={canvasFocus ? "Exit full screen" : "Full screen"}
                  title={canvasFocus ? "Exit full screen" : "Full screen"}
                >
                  {canvasFocus ? <ArrowsInSimple size={16} /> : <ArrowsOutSimple size={16} />}
                </button>
                <button className="icon-button" onClick={closeInspector} aria-label="Close canvas"><X size={18} /></button>
              </div>
            </AppHeader>
            <div key={`canvas-content:${openCanvasId}`} className="inspector__content inspector__content--canvas">
              <CanvasInspector key={openCanvasId} canvas={openCanvas} onCanvasAction={handleCanvasAction} markupTools={canvasFocus} />
            </div>
          </> : inspectorMode === "canvas" ? <>
            <AppHeader className="inspector__topbar">
              <strong>Canvases</strong>
              <button className="icon-button" onClick={closeInspector} aria-label="Close canvases"><X size={18} /></button>
            </AppHeader>
            <div key="canvas-library" className="inspector__content inspector__content--canvas-library">
              <CanvasLibrary
                conversations={bots}
                conversationId={selected.id}
                query={canvasLibraryQuery}
                onQueryChange={setCanvasLibraryQuery}
                onOpen={showCanvasInspector}
                onDelete={deleteCanvasRecord}
                publications={canvasPublications}
              />
            </div>
          </> : inspectorMode === "screen" ? <>
            <AppHeader className="inspector__topbar inspector__topbar--screen">
              <span />
              <div><button className="icon-button" onClick={() => setInspectorOpen(false)} aria-label="Close bot screen"><X size={18} /></button></div>
            </AppHeader>
            <div className="screen-inspector__content">
              <div className="bot-screen-stage">
                <button className={`bot-screen-preview${computerViewAvailable ? " can-open" : " is-empty"}`} disabled={!computerViewAvailable} onClick={() => setPreviewOpen(true)} aria-label={computerViewAvailable ? `Open ${selected.name} screen preview` : `${selected.name} computer not connected`}>
                  <ComputerSurface bot={selected} providerConfigured={computerConnection.configured} />
                  {computerViewAvailable && <span className="bot-screen-preview__open"><ArrowsOutSimple size={16} weight="bold" />Open</span>}
                </button>
              </div>
              {computerCaption && <p className={`bot-screen-preview__caption${selected.computer?.error ? " is-error" : ""}`}>{computerCaption}</p>}
            </div>
          </> : <>
            <AppHeader className="inspector__topbar">
              <span />
              <strong>Settings</strong>
              <button className="icon-button" onClick={() => setInspectorOpen(false)} aria-label="Close settings"><X size={18} /></button>
            </AppHeader>

            <div className="inspector__content">
                <MotionTabs className="settings-tabs" role="tablist" aria-label="Settings">
                  <button type="button" role="tab" id="settings-tab-defaults" aria-controls="settings-panel-defaults" aria-selected={settingsTab === "defaults"} className={settingsTab === "defaults" ? "is-selected" : ""} onClick={() => setSettingsTab("defaults")}>General</button>
                  <button type="button" role="tab" id="settings-tab-skills" aria-controls="settings-panel-skills" aria-selected={settingsTab === "skills"} className={settingsTab === "skills" ? "is-selected" : ""} onClick={() => setSettingsTab("skills")}>Skills</button>
                  <button type="button" role="tab" id="settings-tab-mcp" aria-controls="settings-panel-mcp" aria-selected={settingsTab === "mcp"} className={settingsTab === "mcp" ? "is-selected" : ""} onClick={() => setSettingsTab("mcp")}>MCP</button>
                </MotionTabs>
              {settingsTab === "defaults" ? (
                <div className="settings-defaults" id="settings-panel-defaults" role="tabpanel" aria-labelledby="settings-tab-defaults">
                  <Field label="Name" className="settings-field"><Input kind="short" value={selected.name} onChange={(event) => updateBot(selected.id, (bot) => ({ ...bot, name: event.target.value }))} /></Field>
                  <Field label="Title (optional)" className="settings-field"><Input kind="short" value={selected.title || ""} onChange={(event) => updateBot(selected.id, (bot) => ({ ...bot, title: event.target.value }))} /></Field>
                  <Field label="Description" className="settings-field"><Input kind="long" value={selected.role} onChange={(event) => updateBot(selected.id, (bot) => ({ ...bot, role: event.target.value }))} rows={6} /></Field>
                  <div className="settings-field">
                    <CustomSelect
                      label="Model"
                      value={selected.model ? `${selected.providerId || selectedRunModel.providerId}:${selected.model}` : ""}
                      options={teammateModelOptions}
                      onChange={(value) => {
                        if (!value) {
                          updateBot(selected.id, (bot) => ({ ...bot, model: "", providerId: "" }));
                          return;
                        }
                        const separator = value.indexOf(":");
                        const providerId = value.slice(0, separator);
                        const model = value.slice(separator + 1);
                        const supportsFast = Boolean(composerModelGroups
                          .find((group) => group.id === providerId)
                          ?.models?.some((item) => item.value === model && item.supportsFast));
                        updateBot(selected.id, (bot) => ({
                          ...bot,
                          providerId,
                          model,
                          ...(!supportsFast && bot.speedMode === "fast" ? { speedMode: "" } : {}),
                        }));
                      }}
                    />
                    <CustomSelect
                      label="Effort"
                      value={selected.reasoningEffort || ""}
                      options={teammateEffortOptions}
                      onChange={(value) => updateBot(selected.id, (bot) => ({ ...bot, reasoningEffort: value }))}
                    />
                    {selectedSupportsFast ? (
                      <CustomSelect
                        label="Speed"
                        value={selected.speedMode || ""}
                        options={teammateSpeedOptions}
                        onChange={(value) => updateBot(selected.id, (bot) => ({ ...bot, speedMode: value }))}
                      />
                    ) : null}
                  </div>
                  <section className="settings-archives" aria-label="Closed chats">
                    <SectionHeading>Closed chats</SectionHeading>
                    <p className="settings-archives__note">Closed chats and the images made in them are deleted after 30 days.</p>
                    <div className="settings-archives__items">
                      {(selected.chatArchives || []).length === 0 ? (
                        <div className="settings-archives__empty">No closed chats</div>
                      ) : selected.chatArchives.map((archive) => (
                        <div className="settings-archives__row" key={archive.id}>
                          <span>
                            <strong>{archive.preview || "Empty chat"}</strong>
                            <small>{formatArchiveDate(archive.archivedAt) || "Closed"}</small>
                          </span>
                          <button type="button" onClick={() => restoreBotChat(selected.id, archive.id)}>Reopen</button>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              ) : settingsTab === "skills" ? (
                <div className="settings-skills" id="settings-panel-skills" role="tabpanel" aria-labelledby="settings-tab-skills">
                  <section className="notification-card">
                    <div><strong>Skills</strong><span>{selected.skillsEnabled !== false ? "Only enabled skills" : "No skill access"}</span></div>
                    <MotionToggle
                      className={`toggle${selected.skillsEnabled !== false ? " is-on" : ""}`}
                      onClick={() => updateBot(selected.id, (bot) => ({ ...bot, skillsEnabled: bot.skillsEnabled === false }))}
                      aria-label="Toggle skills"
                      aria-pressed={selected.skillsEnabled !== false}
                    ><span /></MotionToggle>
                  </section>
                  {selected.skillsEnabled !== false && (
                    <div className="settings-skill-list" role="group" aria-label="Allowed skills">
                      {teammateSkillCatalog.length > 0 && (
                        <div className="settings-skill-list__toolbar">
                          <SectionHeading
                            action={(
                              <Button
                                variant="text"
                                className="settings-skill-list__all"
                                onClick={() => updateBot(selected.id, (bot) => ({
                                  ...bot,
                                  ...setAllTeammateSkillsAllowed(
                                    bot,
                                    !teammateSkillCatalog.every((skill) => teammateAllowsSkill(bot, skill.keys)),
                                    teammateSkillCatalog.map((item) => item.id),
                                  ),
                                }))}
                              >{allTeammateSkillsAllowed ? "Disable all" : "Enable all"}</Button>
                            )}
                          >Search</SectionHeading>
                          <label className="settings-skill-list__search">
                            <Input
                              kind="search"
                              value={skillListQuery}
                              onChange={(event) => setSkillListQuery(event.target.value)}
                              placeholder="Name or source"
                              aria-label="Search skills"
                            />
                          </label>
                        </div>
                      )}
                      <div className="settings-skill-list__items">
                        {visibleTeammateSkills.length ? visibleTeammateSkills.map((skill) => {
                          const allowed = teammateAllowsSkill(selected, skill.keys);
                          return (
                            <div className="permission-row" key={skill.id}>
                              <span><span><strong>{skill.name}</strong><small>{skill.sourceLabel}</small></span></span>
                              <MotionToggle
                                className={`toggle${allowed ? " is-on" : ""}`}
                                onClick={() => updateBot(selected.id, (bot) => ({
                                  ...bot,
                                  ...setTeammateSkillAllowed(bot, skill.id, !allowed, teammateSkillCatalog.map((item) => item.id)),
                                }))}
                                aria-label={`${allowed ? "Disable" : "Enable"} ${skill.name}`}
                                aria-pressed={allowed}
                              ><span /></MotionToggle>
                            </div>
                          );
                        }) : <p className="settings-skill-list__empty">{teammateSkillCatalog.length ? "No matching skills" : "No skills available. Add them in Plugins."}</p>}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="settings-skills" id="settings-panel-mcp" role="tabpanel" aria-labelledby="settings-tab-mcp">
                  <section className="notification-card">
                    <div><strong>MCP</strong><span>{selected.mcpEnabled !== false ? "Only enabled MCP servers" : "No MCP access"}</span></div>
                    <MotionToggle
                      className={`toggle${selected.mcpEnabled !== false ? " is-on" : ""}`}
                      onClick={() => updateBot(selected.id, (bot) => ({ ...bot, mcpEnabled: bot.mcpEnabled === false }))}
                      aria-label="Toggle MCP"
                      aria-pressed={selected.mcpEnabled !== false}
                    ><span /></MotionToggle>
                  </section>
                  {selected.mcpEnabled !== false && (
                    <div className="settings-skill-list" role="group" aria-label="Allowed MCP servers">
                      {teammateMcpCatalog.length > 0 && (
                        <div className="settings-skill-list__toolbar">
                          <SectionHeading
                            action={(
                              <Button
                                variant="text"
                                className="settings-skill-list__all"
                                onClick={() => updateBot(selected.id, (bot) => ({
                                  ...bot,
                                  ...setAllTeammateMcpsAllowed(
                                    bot,
                                    !teammateMcpCatalog.every((server) => teammateAllowsMcp(bot, server.keys)),
                                    teammateMcpCatalog.map((item) => item.id),
                                  ),
                                }))}
                              >{allTeammateMcpsAllowed ? "Disable all" : "Enable all"}</Button>
                            )}
                          >Search</SectionHeading>
                          <label className="settings-skill-list__search">
                            <Input
                              kind="search"
                              value={mcpListQuery}
                              onChange={(event) => setMcpListQuery(event.target.value)}
                              placeholder="Name or source"
                              aria-label="Search MCP servers"
                            />
                          </label>
                        </div>
                      )}
                      <div className="settings-skill-list__items">
                        {visibleTeammateMcps.length ? visibleTeammateMcps.map((server) => {
                          const allowed = teammateAllowsMcp(selected, server.keys);
                          return (
                            <div className="permission-row" key={server.id}>
                              <span><span><strong>{server.name}</strong><small>{server.sourceLabel}</small></span></span>
                              <MotionToggle
                                className={`toggle${allowed ? " is-on" : ""}`}
                                onClick={() => updateBot(selected.id, (bot) => ({
                                  ...bot,
                                  ...setTeammateMcpAllowed(bot, server.id, !allowed, teammateMcpCatalog.map((item) => item.id)),
                                }))}
                                aria-label={`${allowed ? "Disable" : "Enable"} ${server.name}`}
                                aria-pressed={allowed}
                              ><span /></MotionToggle>
                            </div>
                          );
                        }) : <p className="settings-skill-list__empty">{teammateMcpCatalog.length ? "No matching MCP servers" : "No MCP servers available. Connect them in Plugins."}</p>}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </>}
        </MotionSurface>
      )}</MotionPresence>
      </ShellPaneTitlebarSlot.Provider>

      {/*
        Every live Browser and Terminal session mounts here, once, for the
        whole app. The host sits over the inspector column while the Code
        inspector is showing and stays hidden (visibility, not display) the
        rest of the time, so switching threads or closing the inspector never
        moves a webview or PTY to a different parent and never reloads it.
        Keep the host mounted with no sessions: one that first mounts already
        showing skips its width transition and covers the inspector hairline
        until the column finishes opening.
      */}
      <div className={`code-sessions${codeSessionsShowing ? " is-showing" : ""}`} aria-hidden={codeSessionsShowing ? undefined : "true"}>
        <div className="code-sessions__stage">
          {liveCodeSessions.map((session) => renderCodeSessionPage(session, {
            selected: session.key === selectedCodePaneKey,
            visible: codeSessionsShowing || session.key === closingCodePane?.key,
          }))}
        </div>
      </div>

      <MotionPresence exitToken="--modal-close-dur">{threadRenameDraft && (
        <Popup open showTitle title="Rename thread" className="workspace-database-create" onClose={() => setThreadRenameDraft(null)}>
          <div className="workspace-database-popup__body">
            <Field label="Name">
              <Input
                kind="short"
                value={threadRenameDraft.name}
                onChange={(event) => setThreadRenameDraft((current) => current ? { ...current, name: event.target.value } : current)}
                onKeyDown={(event) => { if (event.key === "Enter") submitThreadRename(); }}
                placeholder="Leave blank for the automatic title"
                autoFocus
              />
            </Field>
          </div>
          <footer className="workspace-database-popup__footer">
            <Button onClick={() => setThreadRenameDraft(null)}>Cancel</Button>
            <Button variant="primary" onClick={submitThreadRename}>Save</Button>
          </footer>
        </Popup>
      )}</MotionPresence>

      <MotionPresence exitToken="--modal-close-dur">{projectRenameDraft && (
        <Popup
          open
          showTitle
          title="Rename"
          className="workspace-database-create"
          onClose={() => !projectRenameDraft.busy && setProjectRenameDraft(null)}
        >
          <div className="workspace-database-popup__body">
            <Field label="Name">
              <Input
                kind="short"
                value={projectRenameDraft.name}
                onChange={(event) => setProjectRenameDraft((current) => current ? { ...current, name: event.target.value } : current)}
                onKeyDown={(event) => { if (event.key === "Enter") submitRenameProject(); }}
                autoFocus
              />
            </Field>
            {projectRenameDraft.error ? <p className="workspace-database-error">{projectRenameDraft.error}</p> : null}
          </div>
          <footer className="workspace-database-popup__footer">
            <Button disabled={projectRenameDraft.busy} onClick={() => setProjectRenameDraft(null)}>Cancel</Button>
            <Button variant="primary" disabled={projectRenameDraft.busy || !projectRenameDraft.name.trim()} onClick={submitRenameProject}>
              Save
            </Button>
          </footer>
        </Popup>
      )}</MotionPresence>

      <MotionPresence exitToken="--modal-close-dur">{projectCreateDraft && (
        <Popup
          open
          showTitle
          title={`New ${projectSingular}`}
          className="workspace-database-create"
          onClose={() => !projectCreateDraft.busy && setProjectCreateDraft(null)}
        >
          <div className="workspace-database-popup__body">
            <Field label="Name">
              <Input
                kind="short"
                value={projectCreateDraft.name}
                onChange={(event) => setProjectCreateDraft((current) => current ? { ...current, name: event.target.value } : current)}
                onKeyDown={(event) => { if (event.key === "Enter") submitCreateProject(); }}
                autoFocus
              />
            </Field>
            {projectCreateDraft.error ? <p className="workspace-database-error">{projectCreateDraft.error}</p> : null}
          </div>
          <footer className="workspace-database-popup__footer">
            <Button disabled={projectCreateDraft.busy} onClick={() => setProjectCreateDraft(null)}>Cancel</Button>
            <Button variant="primary" disabled={projectCreateDraft.busy || !projectCreateDraft.name.trim()} onClick={submitCreateProject}>
              Create and link
            </Button>
          </footer>
        </Popup>
      )}</MotionPresence>

      <MotionPresence exitToken="--modal-close-dur">{projectDeleteDraft && (
        <MotionBackdrop className="modal-backdrop teammate-delete-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !projectDeleteDraft.busy) setProjectDeleteDraft(null);
        }}>
          <PopupSurface variant="modal" as="section" className="teammate-delete-dialog section-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-project-title">
            <div>
              <h2 id="delete-project-title">Delete {projectDeleteDraft.project.name}?</h2>
              <p>This removes the {projectSingular} from Outpost. Related Work, Documents, Canvases, and Forms stay.</p>
              {projectDeleteDraft.error ? <p className="teammate-delete-dialog__error">{projectDeleteDraft.error}</p> : null}
            </div>
            <div className="teammate-delete-dialog__actions">
              <Button disabled={projectDeleteDraft.busy} onClick={() => setProjectDeleteDraft(null)}>Cancel</Button>
              <Button variant="danger" disabled={projectDeleteDraft.busy} onClick={confirmDeleteProject}>Delete</Button>
            </div>
          </PopupSurface>
        </MotionBackdrop>
      )}</MotionPresence>

      <MotionPresence exitToken="--modal-close-dur">{spaceRenameDraft && (
        <Popup
          open
          showTitle
          title="Rename"
          className="workspace-database-create"
          onClose={() => !spaceRenameDraft.busy && setSpaceRenameDraft(null)}
        >
          <div className="workspace-database-popup__body">
            <Field label="Name">
              <Input
                kind="short"
                value={spaceRenameDraft.name}
                onChange={(event) => setSpaceRenameDraft((current) => current ? { ...current, name: event.target.value } : current)}
                onKeyDown={(event) => { if (event.key === "Enter") submitRenameSpace(); }}
                autoFocus
              />
            </Field>
            {spaceRenameDraft.error ? <p className="workspace-database-error">{spaceRenameDraft.error}</p> : null}
          </div>
          <footer className="workspace-database-popup__footer">
            <Button disabled={spaceRenameDraft.busy} onClick={() => setSpaceRenameDraft(null)}>Cancel</Button>
            <Button variant="primary" disabled={spaceRenameDraft.busy || !spaceRenameDraft.name.trim()} onClick={submitRenameSpace}>
              Save
            </Button>
          </footer>
        </Popup>
      )}</MotionPresence>

      <MotionPresence exitToken="--modal-close-dur">{spaceAppearanceDraft && (
        <Popup
          open
          showTitle
          title="Color and icon"
          className="workspace-database-create"
          onClose={() => setSpaceAppearanceDraft(null)}
        >
          <div className="workspace-database-popup__body">
            <SpaceAppearanceFields
              icon={spaceAppearanceDraft.icon}
              color={spaceAppearanceDraft.color}
              onChange={applySpaceAppearance}
            />
          </div>
          <footer className="workspace-database-popup__footer">
            <Button variant="primary" onClick={() => setSpaceAppearanceDraft(null)}>Done</Button>
          </footer>
        </Popup>
      )}</MotionPresence>

      <MotionPresence exitToken="--modal-close-dur">{cloudMergeWarning && <CloudMergeWarning {...cloudMergeWarning} />}</MotionPresence>

      <MotionPresence exitToken="--modal-close-dur">{spaceDeleteDraft && (
        <MotionBackdrop className="modal-backdrop teammate-delete-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !spaceDeleteDraft.busy) setSpaceDeleteDraft(null);
        }}>
          <PopupSurface variant="modal" as="section" className="teammate-delete-dialog section-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-space-title">
            <div>
              <h2 id="delete-space-title">Delete {spaceDeleteDraft.space.title}?</h2>
              <p>
                This removes it from this project. The database and its rows stay.
              </p>
              {spaceDeleteDraft.error ? <p className="teammate-delete-dialog__error">{spaceDeleteDraft.error}</p> : null}
            </div>
            <div className="teammate-delete-dialog__actions">
              <Button disabled={spaceDeleteDraft.busy} onClick={() => setSpaceDeleteDraft(null)}>Cancel</Button>
              <Button variant="danger" disabled={spaceDeleteDraft.busy} onClick={confirmDeleteSpace}>Delete</Button>
            </div>
          </PopupSurface>
        </MotionBackdrop>
      )}</MotionPresence>

      <MotionPresence exitToken="--modal-close-dur">{codebaseFolderPrompt.open && (
        <MotionBackdrop className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !codebaseFolderPrompt.saving) setCodebaseFolderPrompt({ open: false, path: "", error: "", saving: false }); }}>
          <MotionSurface as="form" variant="modal" className="create-modal" onSubmit={submitCodebaseFolder}>
            <div className="create-modal__header"><div><p className="eyebrow">{codebaseFolderPrompt.relinkId ? "Change folder" : "Open folder"}</p><h2>{codebaseFolderPrompt.relinkId ? "Enter the new folder path." : "Enter a project path."}</h2></div><button type="button" className="icon-button" onClick={() => setCodebaseFolderPrompt({ open: false, path: "", error: "", saving: false })} aria-label="Close"><X size={20} /></button></div>
            <Field label="Folder path"><Input kind="short" autoFocus value={codebaseFolderPrompt.path} onChange={(event) => setCodebaseFolderPrompt((current) => ({ ...current, path: event.target.value }))} placeholder="/Users/you/Projects/app" /></Field>
            {codebaseFolderPrompt.error ? <p className="create-modal__error" role="alert">{codebaseFolderPrompt.error}</p> : <p className="create-modal__hint">Use an absolute path to a folder on this computer.</p>}
            <div className="create-modal__actions"><Button type="button" onClick={() => setCodebaseFolderPrompt({ open: false, path: "", error: "", saving: false })}>Cancel</Button><Button variant="primary" type="submit" disabled={!codebaseFolderPrompt.path.trim() || codebaseFolderPrompt.saving}>{codebaseFolderPrompt.saving ? (codebaseFolderPrompt.relinkId ? "Changing…" : "Opening…") : (codebaseFolderPrompt.relinkId ? "Change folder" : "Open folder")}</Button></div>
          </MotionSurface>
        </MotionBackdrop>
      )}</MotionPresence>

      <MotionPresence exitToken="--modal-close-dur">{deleteCandidate && (
        <MotionBackdrop className="modal-backdrop teammate-delete-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !deleteState.busy) setDeleteCandidateId(null);
        }}>
          <PopupSurface variant="modal" as="section" className="teammate-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-teammate-title">
            <div>
              <h2 id="delete-teammate-title">Delete {deleteCandidate.name}?</h2>
              <p>This removes the teammate, its conversation, queued messages, and routines from Outpost.</p>
              {deleteState.error && <p className="teammate-delete-dialog__error" role="alert">{deleteState.error}</p>}
            </div>
            <div className="teammate-delete-dialog__actions">
              <Button disabled={deleteState.busy} onClick={() => setDeleteCandidateId(null)}>Cancel</Button>
              <Button variant="danger" disabled={deleteState.busy} onClick={deleteBot}>{deleteState.busy ? "Deleting…" : "Delete teammate"}</Button>
            </div>
          </PopupSurface>
        </MotionBackdrop>
      )}</MotionPresence>

      <MotionPresence exitToken="--modal-close-dur">{sectionDeleteCandidate && (
        <MotionBackdrop className="modal-backdrop teammate-delete-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setSectionDeleteCandidateId(null);
        }}>
          <PopupSurface variant="modal" as="section" className="teammate-delete-dialog section-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-section-title">
            <div>
              <h2 id="delete-section-title">Delete {sectionDeleteCandidate.name}?</h2>
              <p>This removes the section from the sidebar. Teammates move to Unassigned and are not deleted.</p>
            </div>
            <div className="teammate-delete-dialog__actions">
              <Button onClick={() => setSectionDeleteCandidateId(null)}>Cancel</Button>
              <Button variant="danger" onClick={deleteSection}>Delete section</Button>
            </div>
          </PopupSurface>
        </MotionBackdrop>
      )}</MotionPresence>

      <MotionPresence exitToken="--modal-close-dur">{previewOpen && selected && (
        <MotionBackdrop className="modal-backdrop preview-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreviewOpen(false); }}>
          <MotionSurface variant="fade" className="preview-modal" role="dialog" aria-modal="true" aria-label={`${selected.name} computer`}>
            <button className="icon-button preview-modal__close" onClick={() => setPreviewOpen(false)} aria-label="Close computer preview"><X size={20} /></button>
            <div className="preview-modal__screen"><ComputerSurface bot={selected} providerConfigured={computerConnection.configured} /></div>
          </MotionSurface>
        </MotionBackdrop>
      )}</MotionPresence>

      <MotionPresence exitToken="--toast-close">{noticeToast ? (
        <Toast tone={noticeToast.tone} title={noticeToast.title} detail={noticeToast.detail} />
      ) : gitToast ? (
        <Toast tone={gitToast.tone} title={gitToast.title} detail={gitToast.detail} onDismiss={gitToast.pending ? null : dismissGitToast}>
          {gitToast.pending && <CircleNotch size={16} className="is-spinning" aria-hidden="true" />}
        </Toast>
      ) : archiveToast ? (
        <ArchiveToast
          title={archiveToast.title}
          remainingMs={archiveToast.remainingMs}
          durationMs={ARCHIVE_UNDO_MS}
          label={archiveToast.label || "Chat closed"}
          onUndo={undoArchiveToast}
        />
      ) : activityToast ? (
        <Toast tone={activityToast.tone} title={activityToast.title} detail={activityToast.detail} onDismiss={dismissActivityToast}>
          {activityToast.target ? <Button variant="secondary" size="sm" onClick={openActivityToast}>Open</Button> : null}
        </Toast>
      ) : null}</MotionPresence>

    </div>
    ) : null}
    {setupScreen}
    <MotionPresence exitToken="--modal-close-dur">{needsTerms && (
      <TermsNotice onAgree={() => setPreferences((current) => ({ ...current, setup: agreeToTerms(current.setup) }))} />
    )}</MotionPresence>
    </>
  );
}
