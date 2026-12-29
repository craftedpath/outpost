import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { CHANGE_STATUS_LABELS, branchMenuItems, branchName, changeCountLabel, isOffDefaultBranch, changeStatsLabel, describeBranch, describeDiffStats, reconcileSelection, sameChangeFiles, sameGitStatus, selectedChangePaths } from "../src/codeChanges.js";
import { defaultExpandedDirs, deletedChangeFiles, folderContainsChanges, gitStatusByPath, joinCodePath, mergeExpandedDirs } from "../src/codeTree.js";

const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
const changeStyles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
const tabs = await readFile(new URL("../src/CodePaneTabs.jsx", import.meta.url), "utf8");
const popupMenu = await readFile(new URL("../src/PopupMenu.jsx", import.meta.url), "utf8");
const changesPanel = await readFile(new URL("../src/CodeChangesPanel.jsx", import.meta.url), "utf8");
const liveGitStatus = await readFile(new URL("../src/useLiveGitStatus.js", import.meta.url), "utf8");
const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
const plugin = await readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8");
const preload = await readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8");
const terminalPanel = await readFile(new URL("../src/CodeTerminalPanel.jsx", import.meta.url), "utf8");
const terminalSession = await readFile(new URL("../electron/code/terminal-session.mjs", import.meta.url), "utf8");

test("one sidebar holds Agent and every folder, with no Work and Code tabs", () => {
  assert.doesNotMatch(app, /sidebar-mode-tabs|aria-label="Workspace mode"/, "there are no Work and Code tabs");
  assert.doesNotMatch(app, /aria-keyshortcuts="Meta\+[12]"|switchAppModeRef\.current\?\.\(event\.key === "1"/, "⌘1 and ⌘2 no longer switch modes");
  assert.match(app, /const sidebarPlaces = useMemo\(\(\) => \[primaryAgent, \.\.\.codebases\]\.filter\(Boolean\), \[primaryAgent, codebases\]\);/, "Agent and every codebase are places");
  assert.match(app, /const currentPlace = sidebarPlaces\.find\(\(place\) => place\.id === selected\?\.id\) \|\| primaryAgent \|\| codebases\[0\] \|\| null;/, "the selected chat sets the place, falling back to Agent");
  assert.match(app, /key === "b"/, "⌘B toggles Browser");
  assert.match(app, /key === "t"/, "⌘T toggles Terminal");
  assert.match(app, /key === "p"/, "⌘P runs Commit & Push");
  assert.match(app, /runCodeGitAction\("commit-push", \{ status: result, rememberAction: false, showProgress: true \}\)/);
  assert.doesNotMatch(app, /sidebar-rail sidebar-today|sidebar-rail sidebar-routines|sidebar-rail sidebar-plugins/, "Today, Routines, and Plugins live in the sidebar's pages");
  assert.match(app, /function openShellToday\(\) \{\n    setAppSettingsOpen\(false\);\n    openTodayWorkspace\("pages"\);/, "Today opens without changing the sidebar's place");
  assert.match(app, /function openShellRoutines\(\) \{\n    setAppSettingsOpen\(false\);\n    openRoutinesPage\(\);/, "Routines opens without changing the sidebar's place");
  assert.doesNotMatch(app, /sidebar-rail sidebar-agent/, "Agent is in the picker, not a sidebar rail row");
  assert.doesNotMatch(app, /sidebar-new-menu/, "there is no New agent button");
  assert.match(app, /appMode: "work",/, "the run mode still persists through preferences, set by the selected chat");
});

test("Code mode shows one codebase's threads, with every codebase and Open folder in the picker", () => {
  assert.match(app, /<div className="bot-list bot-list--code" role="list">\s*\{currentPlace \? <>/);
  assert.match(app, /aria-label="Open folder" title="Open folder" onClick=\{openCodebaseFolder\}>\s*<FolderOpen size=\{14\} \/>/, "the folder icon in the picker opens a folder");
  assert.match(app, /aria-label=\{createLabel\}\s+title=\{createLabel\}/, "the create button has a tooltip");
  assert.match(app, /const threads = codebaseThreads\(codebase, new Date\(\), readExemptId, \{ holdOpenUnread: codebaseOpen && heldUnreadPlaceId === codebase\.id \}\)\.filter\(\(thread\) => !thread\.working\);/, "the thread opened while unread keeps its place while it stays open");
  assert.match(app, /setHeldUnreadPlaceId\(thread\.unread && !thread\.pinned \? codebaseId : null\);/, "opening a thread holds it only when it was unread");
  assert.match(app, /className=\{`codebase-thread is-detailed\$\{thread\.current && codebaseOpen \? " is-selected" : ""\}\$\{thread\.unread \? " is-unread" : ""\}\$\{thread\.pinned \? " is-pinned" : ""\}\$\{hasStatus \? " has-status" : ""\}`\}/);
  assert.match(app, /const rowState = threadRowState\(thread\);\s+const hasStatus = Boolean\(rowState\);\s+return \(\s+<ThreadStateRow\s+state=\{rowState\}/, "the row carries its state: working, waiting, failed or an unread result");
  assert.match(app, /<span className="codebase-thread__status">\s*<ThreadStatusMark state=\{rowState\} \/>\s*<\/span>/, "the status is the logo at work, or still with a badge");
  assert.match(app, /<span className="codebase-thread__line">\s*<span className="codebase-thread__title">\{thread\.title\}<\/span>\s*\{thread\.cloud \? <CloudMark \/> : null\}\s*<\/span>/, "the title line has no left status mark, only a cloud after a cloud thread's title");
  assert.match(app, /<div className="codebase-thread__actions">\s*\{hasStatus \? \(\s*<span className="codebase-thread__status">[\s\S]{0,200}className="codebase-thread__pin"/, "the status comes first, left of Pin and Done");
  assert.match(app, /<Check size=\{14\} \/>\s*<span>Done<\/span>/, "Mark as done reads as a check and the word Done");
  assert.match(styles, /\.codebase-thread__status \{[^}]*pointer-events: none;/, "clicking the status still opens the thread");
  assert.match(styles, /\.codebase-thread\.is-detailed:is\(:hover, :focus-within\) \.codebase-thread__status \{ width: 0; opacity: 0; \}/, "on hover Pin and Done slide over the status");
  assert.match(styles, /\.codebase-thread\.is-detailed:is\(:hover, :focus-within\) \.codebase-thread__actions \{[^}]*background: linear-gradient\(90deg, transparent, var\(--surface-hover\)/, "the actions fade over the end of the title instead of pushing it");
  assert.doesNotMatch(styles, /--thread-close: 56px/, "the title keeps its width on hover");
  assert.match(app, /title=\{\[thread\.title, thread\.branch, modelLabel, thread\.cloud && "Cloud"\]\.filter\(Boolean\)\.join\(" · "\)\}/, "rows are one line; the branch and model show in the tooltip");
  assert.doesNotMatch(app, /codebase-thread__detail/, "there is no second detail line");
  assert.match(app, /const modelLabel = codeThreadModelLabel\(thread, codebase\);/, "Agent threads label the Work default model, folders the Code default");
  assert.doesNotMatch(app, /codebase-thread__meta|codebase-thread__age/, "thread rows carry no age or per-thread live icons; the folder row shows live sessions");
  assert.match(styles, /\.codebase-thread\.is-detailed \.codebase-thread__actions \{ position: absolute; top: 5px; right: 6px; height: 22px;/, "status, Pin and Done sit top right, level with the title");
  assert.match(styles, /\.codebase-thread\.is-detailed \.codebase-thread__pin, \.codebase-thread\.is-detailed \.codebase-thread__archive \{ width: 0; overflow: hidden; transition: width /, "Pin and Close grow in from zero width, like a folder row's actions");
  assert.match(styles, /\.codebase-thread\.is-detailed\.is-pinned \.codebase-thread__pin,/, "a pinned row keeps its pin at rest");
  assert.match(styles, /\.codebase-thread__line \{[^}]*padding-right: calc\(var\(--thread-pin, 0px\) \+ var\(--thread-status, 0px\) \+ var\(--thread-close, 0px\)\); transition: padding-right /, "the title gives way in step, so the marks slide left");
  assert.doesNotMatch(styles, /\.codebase-thread__detail/);
  assert.match(styles, /\.codebase-thread\.is-unread \.codebase-thread__title \{ color: var\(--ink\); font-weight: var\(--weight-semibold\); \}/);
  assert.match(app, /const codebaseLiveBrowser = codebaseHasLiveBrowser\(codePanes, codebase.id, codeSessionScope\);/);
  assert.match(app, /const codebaseLiveTerminal = codebaseHasLiveTerminal\(codePanes, codebase.id, codeSessionScope\);/);
  assert.match(app, /codebaseLiveBrowser \? <span className="codebase-row__live is-live" aria-label="Browser open"><Globe size=\{12\} \/>/, "whole-codebase Browser shows on the folder row");
  assert.match(app, /codebaseLiveTerminal \? <span className="codebase-row__live is-live" aria-label="Terminal open"><TerminalWindow size=\{12\} \/>/, "whole-codebase Terminal shows on the folder row");
  assert.doesNotMatch(app, /codebase-row\$\{codebaseOpen \? " is-selected" : ""\}/, "selected styling belongs on threads, not the codebase folder");
  assert.match(app, /className="codebase-row__open"\s+onClick=\{\(\) => switchCodebase\(codebase\.id\)\}/, "clicking a codebase row switches the sidebar to it");
  assert.doesNotMatch(app, /toggleCodebaseCollapsed|collapsedCodebaseIds|codebase-row__toggle/, "codebase rows no longer expand in place");
  assert.doesNotMatch(styles, /\.codebase-row\.is-selected/, "codebase folders do not use selected fill");
  assert.doesNotMatch(styles, /\.codebase-row:focus-within\s*\{[^}]*background/, "clicking a codebase folder must not leave a focus fill");
  assert.match(styles, /\.codebase-thread:hover, \.codebase-thread:focus-within, \.codebase-thread\.is-selected/);
  assert.doesNotMatch(app, /codebase-row__unread|codebaseUnread/, "a codebase row shows a waiting count, never an unread dot");
  assert.match(app, /className="codebase-thread__pin"/);
  assert.match(app, /actions\.current\.pin\(placeId, thread\.id\)/);
  assert.match(app, /className="codebase-thread__archive"/);
  assert.match(app, /actions\.current\.done\(placeId, thread\.id\)/);
  assert.match(app, /threadRowActionsRef\.current = \{ openMenu: openCodeThreadMenu, open: openFolderThread, pin: pinParkedBotChat, snooze: snoozeThread, done: archiveParkedBotChat \};/, "a row reaches the newest handlers without being drawn again");
  assert.match(app, /const CodebaseThreadRow = memo\(/, "a streaming reply does not redraw the other rows");
  assert.match(app, /onClick=\{\(\) => startCodebaseThread\(codebase\.id\)\}/, "each codebase can start a new thread");
  assert.match(app, /const picked = await pickCodebaseFolder\(\);/, "Open folder uses Electron or the Vite folder picker");
  assert.match(app, /addCodebaseFromPath\(picked\.path\)/);
  assert.match(app, /codebaseFolderPrompt\.open/);
  assert.match(app, /\{ id: "remove", label: "Remove codebase", icon: Trash, danger: true/);
  const codeStart = app.indexOf('<div className="bot-list bot-list--code" role="list">');
  const workStart = app.indexOf('<MotionPresence exitToken="--dropdown-close-dur">{contextCodeThread', codeStart);
  assert.ok(codeStart > 0 && workStart > codeStart, "the sidebar list precedes the thread menu");
  assert.doesNotMatch(app.slice(codeStart, workStart), /PROJECTS_LIST_COLLAPSE_ID|renderSidebarBot/, "Projects and teammates never render in the sidebar");
  assert.doesNotMatch(app.slice(codeStart, workStart), /conversationSidebarStatus|sidebar-rail__status/, "place rows have no Work status dots");
  assert.match(app.slice(codeStart, workStart), /\{renderCodebaseThreads\(currentPlace\)\}/, "the sidebar lists only the current place's threads");
  assert.doesNotMatch(app.slice(codeStart, workStart), /codebases\.map|groupedCodebases/, "the full folder list lives in the picker, not the sidebar");
  const marksStart = app.indexOf("function renderCodebaseMarks(codebase,");
  const folderStart = app.indexOf('className="codebase-row codebase-row--flat"', app.indexOf("function renderCodebaseRow(codebase,"));
  const threadStart = app.indexOf("threads.map((thread, position)", folderStart);
  assert.ok(marksStart > 0 && folderStart > marksStart && threadStart > folderStart, "codebase rows render before thread rows");
  assert.match(app.slice(marksStart, folderStart), /codebase-row__live-meta/, "whole-codebase live sessions appear on the codebase row");
  assert.match(app.slice(folderStart, threadStart), /\{renderCodebaseMarks\(codebase, liveCodebases\.summaries\[codebase\.id\]\)\}/);
  assert.doesNotMatch(app.slice(marksStart, threadStart), /codebase-thread__live/, "thread live marks stay off the codebase row");
  assert.match(app.slice(folderStart, threadStart), /codebase-row__actions/, "the New thread button hides in a hover actions cluster like pin and archive");
  assert.match(styles, /\.sidebar-drag-ghost\s*\{/, "dragging shows a compact item preview");
  assert.match(styles, /\.codebase-row__actions\s*\{[^}]*width:\s*0/, "the New thread cluster takes no resting width so live icons sit flush right");
});

test("the sidebar holds one place and lists the others only while they are live", async () => {
  const picker = await readFile(new URL("../src/CodebasePicker.jsx", import.meta.url), "utf8");
  assert.match(app, /liveCodebaseSections\(sidebarPlaces, currentPlace\?\.id \|\| null, readExemptId\)/, "Agent counts toward Needs you and Running like any folder");
  assert.match(app, /\{currentPlace \? \(\s*<CodebasePicker\s+codebase=\{currentPlace\}\s+icon=\{isCodebase\(currentPlace\) \? Folder : AgentIcon\}\s+iconColor=\{isCodebase\(currentPlace\) \? runningFolderColor\(currentPlace\) : undefined\}/, "the picker sits above the thread list and shows the Agent mark for Agent");
  assert.match(app, /marks=\{renderCodebaseMarks\(currentPlace, \{ working: liveCodebases\.workingCount, waiting: liveCodebases\.waitingCount \}, " elsewhere"\)\}/, "the picker counts what is live in other places");
  assert.match(app, /renderLiveCodebaseSection\("needs", "Needs you", liveCodebases\.waiting, !collapsedSectionIds\.includes\(CODE_NEEDS_YOU_COLLAPSE_ID\), CODE_NEEDS_YOU_COLLAPSE_ID\)/, "Needs you starts open and remembers being closed");
  assert.match(app, /const runningOpen = !collapsedSectionIds\.includes\(CODE_RUNNING_COLLAPSE_ID\);/, "Running starts open like Needs you and remembers being closed");
  assert.match(app, /if \(!items\.length\) return null;/, "an empty section is not drawn");
  assert.match(app, /\{renderCodebaseRow\(primaryAgent, \{ menu: true \}\)\}/, "Agent leads the picker");
  assert.match(app, /return folderPickerSections\(placeShortcutOrder\(codebases\), \{\s+groups: codebaseGroups,\s+assignments: codebaseGroupAssignments,/, "pinned, recent, then the user's groups");
  assert.match(app, /weight="fill" color=\{runningFolderColor\(codebase\)\}/, "a folder wears the color it has in Running");
  assert.match(app, /const agentPlace = !isCodebase\(codebase\);/, "the Agent row has no pin or folder menu");
  assert.match(app, /function openPlace\(placeId\) \{\s+const place = botsRef\.current\.find\(\(bot\) => bot\.id === placeId\);\s+if \(isCodebase\(place\)\) openCodebase\(placeId\);\s+else if \(place\) selectBot\(placeId\);/);
  assert.doesNotMatch(app, /orderedSidebarListDragProps\("codebases"\)|beginOrderedSidebarDrag\("codebases"/, "recency sets the picker order: a folder drags onto a group, never to reorder");
  assert.match(app, /function renderCodebaseRow\(codebase, \{ menu = false \} = \{\}\)/);
  assert.match(app, /event\.type === "workspace\.folders\.organized" && event\.change/, "the agent's organize_folders changes the same groups and colors");
  assert.match(app, /folderGroups: folderGroupsRef\.current,/, "runs carry the groups so the agent can read them");
  assert.match(app, /codebaseGroups: normalizeCodebaseGroups\(saved\?\.codebaseGroups\),/, "saved groups are still read and written back, so nothing is lost");
  assert.match(picker, /<PopupSurface\s+className="codebase-picker__surface"/);
  assert.match(picker, /if \(!rootRef\.current\?\.contains\(event\.target\)\) onOpenChange\(false\);/);
  assert.match(picker, /if \(event\.key !== "Escape"\) return;\s+onOpenChange\(false\);/);
  assert.match(picker, /aria-label="Find a folder"/);
  assert.match(picker, /closest\?\.\(`\[data-popup-group="\$\{popupGroupId\}"\]`\)\) return;/, "clicking the folder's right-click menu keeps the picker open");
  assert.match(app, /popupGroupId=\{codebasePickerPopupGroupId\}/);
  assert.match(app, /onRequestClose=\{\(\) => setCodebaseContextMenu\(null\)\}\s+groupId=\{codebasePickerPopupGroupId\}/, "right-clicking a folder does not close the picker under its menu");
  assert.match(app, /if \(CODE_SIDEBAR_FIXTURE\) \{/, "previewable at /__qa/code-sidebar");
});

test("an empty chat shows a temporary New chat row in the Code sidebar", () => {
  assert.match(app, /const newChatOpen = codebaseOpen && !hasLiveChat\(codebase\);\s+if \(!threads\.length && !newChatOpen\) return null;/, "the row exists only while the open chat has no messages");
  assert.match(app, /\{newChatOpen \? \(\s+<div key=\{`\$\{codebase\.id\}:new-chat`\} className="codebase-thread is-detailed is-selected" role="listitem">\s+<button type="button" className="codebase-thread__open" onClick=\{focusComposer\} aria-current="page" title="New chat">/, "it is the selected row and clicking it returns to the composer");
  const start = app.indexOf("{newChatOpen ? (");
  const row = app.slice(start, app.indexOf("{threads.map((thread, position)", start));
  assert.match(row, /<span className="codebase-thread__line">\s+<span className="codebase-thread__title">New chat<\/span>/);
  assert.doesNotMatch(row, /codebase-thread__actions|onContextMenu|codebase-thread__detail/, "nothing to pin, close, or rename yet");
  assert.match(app, /index=\{position \+ Number\(newChatOpen\)\}/, "real threads rise in after it");
  assert.match(app, /entering\.current = new Set\(entering\.current \? keys\.filter\(\(key\) => entering\.current\.has\(key\)\) : keys\);/, "only rows present when the list first appears are marked to rise in");
  assert.match(app, /entering\.current\.has\(row\.key\) \? cloneElement\(row, \{ "data-entering": "" \}\) : row/);
  assert.match(app, /<CodebaseThreadGroup key=\{codebase\.id\} className="codebase-threads"/, "switching codebases starts a fresh entrance");
});

test("switching codebases animates the thread list and nothing else", () => {
  assert.match(app, /function switchCodebase\(codebaseId\) \{\s+setCodebasePickerOpen\(false\);\s+setCodebasePickerQuery\(""\);\s+const place = botsRef\.current\.find\(\(bot\) => bot\.id === codebaseId\);\s+const latest = mostRecentThread\([^\n]+\n\s+snapPanelForSwitch\(\);\s+if \(latest\) \{\s+openFolderThread\(codebaseId, latest\);\s+return;\s+\}\s+openPlace\(codebaseId\);\s+\}/);
  assert.doesNotMatch(app, /viewTransitionName|transitionName\(|runViewTransition/, "the picker, codebase rows, and section headings do not animate");
  assert.doesNotMatch(styles, /view-transition|codebase-row__glide|codebase-switch-(swap|enter|pop|leave)|is-pop/, "no glide, swap, fade, or badge pop");
  assert.match(app, /\{\.\.\.props\}\s+style=\{\{ "--thread-index": index \}\}/);
  assert.match(styles, /\.bot-list--code > \.codebase-threads > \.codebase-thread\[data-entering\] \{ animation: codebase-switch-rise var\(--stagger-dur\) var\(--stagger-ease\) backwards; animation-delay: calc\(min\(var\(--thread-index, 0\), 8\) \* var\(--stagger-stagger\)\); \}/);
  assert.match(styles, /@keyframes codebase-switch-rise \{ from \{ opacity: 0; transform: translateY\(var\(--stagger-distance\)\); \} \}/, "durations and distance come from the motion tokens, on transform and opacity only");
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{\s+\.bot-list--code > \.codebase-threads > \.codebase-thread\[data-entering\] \{ animation: none; \}/);
});

test("Search and New chat sit in the title band after Back and Forward, and the sidebar toggle comes first", () => {
  assert.match(app, /aria-label=\{sidebarToggle\.hidden \? "Show sidebar" : "Hide sidebar"\}>\s+<SidebarSimple size=\{18\} \/>\s+<\/button>\s+\) : null\}\s+<button [^\n]*aria-label="Back"[\s\S]{0,120}<\/button>\s+<button [^\n]*aria-label="Forward"[\s\S]{0,120}<\/button>\s+\{search \? \(\s+<button\s+ref=\{search\.ref\}[\s\S]{0,400}<MagnifyingGlass size=\{16\} \/>\s+<\/button>\s+\) : null\}\s+\{onNewChat \? \(\s+<button type="button" className="icon-button" onClick=\{onNewChat\} aria-label="New chat" aria-keyshortcuts="Meta\+N" title="New chat \(⌘N\)">/);
  assert.match(app, /search=\{\{ ref: searchTriggerRef, open: commandPaletteOpen, onOpen: openCommandPalette \}\}\s+onNewChat=\{startNewChat\}/);
  assert.match(app, /aria-keyshortcuts="Meta\+K"/, "⌘K still opens Search");
  assert.doesNotMatch(app, /sidebar-search-row|sidebar-new-chat/, "the sidebar no longer has its own Search row");
  assert.doesNotMatch(styles, /\.sidebar-search-row|\.sidebar-new-chat/);
  assert.match(app, /const targetId = newChatConversationId\(botsRef\.current, selectedId, appMode, preferencesRef\.current\.lastCodebaseId\);/, "New chat starts in the open conversation: the current codebase in Code, the agent in Work");
});

test("codebases are never Work teammates and their runs name the folder with open access", () => {
  assert.match(app, /const teammateConversations = useMemo\(\(\) => bots\.filter\(\(bot\) => isWorkConversation\(bot\)\), \[bots\]\);/);
  assert.match(app, /const listedCodebases = useMemo\(\(\) => codebaseList\(bots\), \[bots\]\);/);
  assert.match(app, /const codebases = useMemo\(\(\) => orderItemsById\(listedCodebases, codebaseOrder\), \[listedCodebases, codebaseOrder\]\);/);
  assert.match(app, /codebase: isCodebase\(requestBot\) \? \{ id: requestBot\.id, name: requestBot\.name, worktree: threadWorktree\(requestBot\) \} : null,/);
  assert.doesNotMatch(app, /mode: isCodebase\((?:bot|requestBot)\) \? "code" : "work",/, "runs carry the folder, not a mode");
  assert.match(app, /teammates: botsRef\.current\.filter\(\(item\) => isWorkConversation\(item\)\)/);
  assert.match(app, /const runSkillAccess = \(bot\) => \(isCodebase\(bot\) \|\| \(!teamworkEnabled && isPrimaryAgent\(bot\)\)/);
  assert.match(app, /const runMcpAccess = \(bot\) => \(isCodebase\(bot\) \|\| \(!teamworkEnabled && isPrimaryAgent\(bot\)\)/);
  assert.match(app, /\(codeMode \? isCodebase\(bot\) : !isCodebase\(bot\)\)/, "selection is scoped to the active mode");
  assert.match(app, /if \(target && isCodebase\(target\) !== \(normalizeAppMode\(preferencesRef\.current\.appMode\) === "code"\)\)/, "selecting a conversation switches to its mode");
});

test("codebase chats swap the Work header actions for a Changes panel", () => {
  assert.doesNotMatch(app, /workspace-header__browser|workspace-header__terminal/, "Browser and Terminal no longer have their own header icons");
  assert.doesNotMatch(app, /<CodePaneMenu/, "tools live in the + menus, not the …");
  const header = app.slice(app.indexOf('label="Thread actions"'), app.indexOf('className="icon-button workspace-header__new-tab"'));
  assert.ok(header.indexOf("workspace-header__details") > 0 && header.indexOf("workspace-header__divider") > header.indexOf("workspace-header__details"), "… menu, details, divider, then + for a new tab");
  assert.doesNotMatch(app, /workspace-header__panel/, "no header panel toggle: + opens the panel and its X closes it");
  assert.match(app, /className="icon-button workspace-header__new-tab"\s+aria-label="New tab"/, "the header + is a tools dropdown");
  assert.ok(app.indexOf('label="Thread actions"') < app.indexOf('<div className="code-git-strip"'), "the header holds the … menu; Git sits above the composer");
  assert.doesNotMatch(app, /workspace-header__changes\$\{/, "the Git button replaces the separate diff button");
  assert.match(app, /if \(key === "b"\) \{\s*event\.preventDefault\(\);\s*toggleCodeBrowserRef/, "⌘B still toggles Browser");
  assert.match(app, /if \(key === "t"\) \{\s*event\.preventDefault\(\);\s*toggleCodeTerminalRef/, "⌘T still toggles Terminal");
  assert.match(app, /if \(key === "f"\) \{\s*event\.preventDefault\(\);\s*toggleCodeFilesRef/, "⌘F toggles Files");
  assert.match(app, /toggleCodeFilesRef\.current = \(\) => toggleCodePaneKind\("files"\);/);
  assert.doesNotMatch(app, /workspace-header__canvases/, "Code header has no Canvases control");
  assert.match(app, /onToggleChanges=\{toggleChangesInspector\}/);
  assert.match(app, /const codePaneOwnsInspector = Boolean\(selectedCodePaneKey\) && paneHostsTab\(inspectorMode, \{ codebase: isCodebase\(selected\) \}\);/, "codebases and Work chats both render their pane, but Work chats only for Browser tabs");
  assert.match(app, /\{codePaneOwnsInspector \? <>/);
  assert.match(tabs, /canvas: \{ label: "Canvases"/);
  assert.match(app, /paneTabs.includes\("canvas"\)/);
  assert.match(app, /code-pane__page--canvas/);
  assert.match(app, /<CodePaneTabs tabs=\{paneTabs\} active=\{inspectorMode\} urls=\{browserTabLocations\(selectedCodePane\.browserUrls, browserLocations, selectedCodePaneKey\)\} paths=\{selectedCodePane\.filePaths\} terminalRuns=\{selectedCodePane\.terminalRuns\} spaces=\{selectedCodePane\.spaces\}[\s\S]*?addItems=\{paneToolMenuItems\(\)\}/, "the strip + drops the same tools menu, and database tabs get their names");
  assert.match(tabs, /className="code-pane-tabs__add"/, "a + sits right of the last tab");
  assert.ok(tabs.indexOf('className="code-pane-tabs__list"') < tabs.indexOf("</div>\n      {hasAdd && ("), "the + sits outside the scrolling tab list so overflow never hides it");
  assert.match(styles, /\.code-pane-tabs__list \{[^}]*overflow-x: auto/, "only the tabs scroll");
  assert.match(tabs, /<PopupMenu\s+label="Open a tool"[\s\S]{0,200}items=\{addItems\}/, "the strip + drops the tools menu");
  assert.match(tabs, /launcher: \{ label: "New tab", Icon: SquaresFour \}/);
  assert.match(app, /function addCodePaneTab\(kind, codebaseId = selected\?\.id\) \{[\s\S]{0,200}newCodePaneTabId\(pane\.tabs, kind\)/, "the + menu always starts a fresh tab");
  assert.match(tabs, /className="code-pane-tab__close"/, "tab close X is always in the tab chrome");
  assert.doesNotMatch(tabs, /hoveredTab|is-visible/, "tab close X is not hover-only");
  assert.match(app, /const remaining = closeCodePaneTab\(pane\.tabs, tab\);/, "closing a tab removes it from that thread's remembered pane");
  assert.match(app, /function closeCodeInspector\(\) \{\s*const key = paneKeyFor\(selected\);\s*if \(key\) \{\s*holdCodePaneWhileClosing\(key\);\s*setCodePanes\(\(panes\) => patchCodePane\(panes, key, \{ inspectorOpen: false \}\)\);/, "closing the pane X remembers tabs and unmounts that thread's sessions once the panel has closed");
  assert.match(app, /function closeInspector\(\) \{\s*setInspectorOpen\(false\);\s*setOpenCanvasId\(null\);\s*setCanvasFocus\(false\);\s*\}/);
  assert.match(app, /remapCodePaneOnPark\(codePanesRef\.current, botId, parkedId, currentCodeSessionScope\(\)\)/, "parking a live thread remaps its pane onto the snapshot id");
  assert.match(app, /remapCodePaneOnOpenParked\(codePanesRef\.current, botId, parkedId, hadLive \? outgoingId : "", currentCodeSessionScope\(\)\)/, "opening a parked thread remaps pane keys so live state follows the chat");
  assert.match(app, /setCodePanes\(\(panes\) => dropCodebasePanes\(panes, botsRef\.current\.filter\(isCodebase\)/, "leaving Code mode clears every codebase pane and stops its live sessions");
  assert.match(app, /const codeSessionsShowing = showingCodePane;/);
  assert.match(app, /className=\{`code-sessions\$\{codeSessionsShowing \? " is-showing" : ""\}`\}/, "every live Browser and Terminal mounts in one persistent host, shown or hidden in place");
  assert.doesNotMatch(app, /code-pane-parked/, "sessions no longer move between an inspector container and a parked container");
  assert.equal(app.match(/key=\{`\$\{session\.sessionId\}:\$\{session\.tab\}`\}/g)?.length, 2, "browser and terminal pages are keyed by the stable pane session id plus their tab, not the remappable thread key");
  assert.match(app, /sessionId=\{session\.tabSessionId\}/, "each PTY id derives from the pane session id so parking a thread does not kill the shell");
  assert.match(app, /browserScope=\{session\.sessionId\}/, "every browser tab in a pane shares the agent's browser scope");
  assert.doesNotMatch(app, /async function openParkedBotChat\(botId, parkedId\) \{[\s\S]{0,400}stopConversationRun\(bot\)/, "opening another thread must not stop the run on the current one");
  assert.doesNotMatch(app, /async function clearBotChat\(botId\) \{[\s\S]{0,400}stopConversationRun\(bot\)/, "starting a new chat parks the running thread instead of stopping it");
  assert.doesNotMatch(app, /async function restoreBotChat\(botId, archiveId\) \{[\s\S]{0,400}stopConversationRun\(bot\)/, "restoring an archived chat must not stop the live run");
  assert.match(app, /function handleRunEvent\(event, botId\) \{[\s\S]{0,600}const updateBot = \(conversationId, updater\) => updateBotForRun\(conversationId, runId, updater\);/, "run events write to the thread that owns the run, live or parked");
  assert.match(app, /useLiveGitStatus\(selectedFolder\)/);
  assert.match(app, /changeStats=\{changeStats\}/, "the Git button shows the +/- it is given");
  assert.doesNotMatch(app, /<GitDiff size=\{16\} \/><span>Changes<\/span>/, "the git header control is icon and +/- only");
  assert.match(app, /<CodeGitButton/);
  assert.match(app, /onRun=\{runCodeGitAction\}/);
  assert.match(app, /runKeyshortcuts="Meta\+P"/);
  assert.match(app, /actionId=\{preferences\.codeGitAction\}/);
  assert.match(app, /finishCodeGitAction\(\{\n        error: "",\n        notice: notes\.join\(" · "\) \|\| `\$\{action\.label\} finished`,/, "successful git writes finish into a toast");
  assert.match(app, /const message = error\.message \|\| "Git action failed\.";\n      finishCodeGitAction\(\{\n        error: message,\n        notice: notes\.join\(" · "\),/, "failed git writes finish into an error toast");
  assert.match(app, /gitActionToast\(preferences\.codeGitAction, codeGitAction\)/);
  assert.match(app, /<Toast tone=\{gitToast\.tone\} title=\{gitToast\.title\} detail=\{gitToast\.detail\} onDismiss=\{gitToast\.pending \? null : dismissGitToast\}>/);
  assert.match(app, /<CodeChangesPanel codebase=\{selectedPlace\} busy=\{selected\.status === "working"\} git=\{liveGit\} focusFile=\{codeFocusFile\?\.tab === "changes" \? codeFocusFile : null\} \/>/);
  assert.match(app, /onOpenCodeFile=\{isCodebase\(selected\) \? openChatCodeFileStable : undefined\}/);
  assert.match(app, /openCodePane\(tab\);\s*setCodeFocusFile\(\{ path: relative, at: Date\.now\(\), tab \}\)/);
  assert.match(changesPanel, /focusFile = null/);
  assert.match(changesPanel, /focusFile\?\.path, focusFile\?\.at/);
  assert.match(styles, /\.message__markdown button\.message__file-link/);
  assert.doesNotMatch(changesPanel, /code-changes__commit/, "git writes stay on the header split pill, not a Changes commit form");
  assert.doesNotMatch(changesPanel, /aria-label="Commit message"/);
  assert.doesNotMatch(styles, /\.code-changes__commit/);
  assert.doesNotMatch(changesPanel, /Include \$\{file\.path\} in the commit/);
  assert.match(changesPanel, /code-changes__tree/);
  assert.doesNotMatch(changesPanel, /code-changes__modes|setListMode|>All files</, "Changes and Files are separate tabs, not a toggle inside one panel");
  assert.match(changesPanel, /mode = "changes", onActivePathChange \}\) \{/, "the panel opens on git changes unless it is a Files tab");
  assert.match(changesPanel, /const listMode = mode === "files" \? "tree" : "changes";/);
  assert.match(changesPanel, /\{mode !== "files" && \(\s*<span className="code-changes__group">\s*<span className="code-changes__count">[\s\S]*?\{files\.length > 0 && \(\s*<button type="button" className="icon-button code-changes__action code-changes__discard"[\s\S]*?<\/span>\s*\)\}\s*\{mode !== "files" && <span className="code-changes__divider" aria-hidden="true" \/>\}\s*<button type="button" className="icon-button code-changes__action code-changes__refresh"/, "only Changes shows the count with Discard all beside it (hidden when clean), then a divider and Refresh at the edge");
  assert.match(changesPanel, /className="icon-button code-changes__action code-changes__file-discard" aria-label=\{`Discard changes to \$\{file\.path\}`\}[\s\S]*?setConfirmDiscardFile\(file\.path\)/, "each changed file has its own discard, which asks first");
  assert.match(changesPanel, /gitDiscardFile\(\{ path, file: filePath, confirmed: true \}\)/);
  assert.match(changeStyles, /\.code-changes__row > \.code-changes__action\.code-changes__file-discard \{[^}]*opacity: 0;/, "per-file discard is hidden until the row is hovered");
  assert.match(changesPanel, /className="icon-button code-changes__action code-changes__discard"[\s\S]*?>\s*<ArrowUUpLeft size=\{16\} aria-hidden="true" \/>\s*<span className="workspace-header__action-label" aria-hidden="true">Discard all changes<\/span>/, "Discard is an icon-only button with a hover label");
  assert.match(changesPanel, /<ArrowsClockwise size=\{16\} aria-hidden="true" \/>\s*<span className="workspace-header__action-label" aria-hidden="true">/, "Refresh has the same hover label");
  assert.doesNotMatch(changesPanel, /\/>\s*Discard changes\s*<\/button>/, "no visible wording on the button, only the hover label");
  assert.match(changeStyles, /\.code-changes__action \{ position: relative; width: 26px; height: 26px;/, "Discard and Refresh share one 26px icon button style");
  assert.match(changeStyles, /\.code-changes__action:disabled > svg \{ opacity: \.35; \}/, "disabled dims the icon, not the hover label");
  assert.match(changesPanel, /openFile\(filePath, \{ preferDiff: mode !== "files" \}\)/, "a focused file opens on its diff in Changes and in the editor in Files");
  assert.match(app, /codePaneTabsOfKind\(paneTabs, "files"\)\.sort\(\)\.map\(\(tab\) => \(/, "every Files tab mounts its own panel, in id order so drags never reshuffle editors");
  assert.match(app, /<CodeChangesPanel\s+mode="files"/);
  assert.match(app, /tool\("files", "Files", FolderOpen, \(\) => addCodePaneTab\("files"\)\)/, "Files opens from the + tools menu");
  assert.match(changesPanel, /collapsedByUserRef/, "collapsing a folder survives live git updates");
  assert.match(changesPanel, /mergeExpandedDirs\(current, wanted, collapsed\)/);
  assert.match(changesPanel, /code-changes__editor/);
  assert.match(changesPanel, /loadOpenFile\(activePath\)/, "the open file is not reread on every git status tick");
  assert.match(changesPanel, /\[activePath, activeDeleted, imageKind, loadOpenFile\]/);
  assert.match(changesPanel, /fileDoc\.loading && currentContents === ""/, "Opening does not replace an already loaded editor");
  assert.match(liveGitStatus, /sameGitStatus\(current\.status, next\.status\)/);
  assert.match(changesPanel, /listCodeDirectory/);
  assert.match(changesPanel, /writeCodeFile/);
  assert.doesNotMatch(changesPanel, /monaco|CodeMirror|codemirror/, "basic editing stays a textarea");
  assert.match(changesPanel, /overflow: "wrap"/, "git diffs wrap long lines");
  assert.doesNotMatch(changesPanel, /wrap="off"/, "the file editor wraps instead of scrolling sideways");
  assert.match(changesPanel, /<GitDiff size=\{28\}/);
  assert.match(changesPanel, /<strong>\{mode === "files" \? "Open a file" : "Review a file"\}<\/strong>/);
  assert.match(changesPanel, /Choose a changed file to review its diff or edit it\./);
  assert.match(changesPanel, /<FolderOpen size=\{28\}/, "an empty Files stage centers its own mark the same way");
  assert.match(styles, /\.code-changes__empty \{[^}]*justify-items: center; align-content: center/);
  assert.match(styles, /\.code-changes__empty strong \{[^}]*color: var\(--muted\); font-size: var\(--text-body\)/);
  assert.match(styles, /\.code-changes__split \{/);
  assert.match(styles, /\.code-changes__branch \{[^}]*border-bottom: 1px solid var\(--line\)/);
  assert.match(styles, /\.code-changes__count \{[^}]*color: var\(--quiet\)/);
  assert.match(styles, /\.code-changes__editor \{[^}]*overflow-wrap: anywhere/);
  assert.match(styles, /\.code-changes__diff \{[^}]*overflow-wrap: anywhere/);
  assert.match(styles, /\.workspace-header__change-stats \{/);
  assert.match(styles, /\.workspace-header__actions \.icon-button\[data-header-contrast="light"\] > svg/);
  assert.match(styles, /\.workspace-header__change-stats \.is-plus\[data-header-contrast\] \{ color: var\(--success\) !important; \}/);
  assert.match(styles, /\.app-toast \{ position: fixed; z-index: 80;/);
  assert.match(styles, /\.app-toast\.is-error \.app-toast__copy \{ color: var\(--danger\)/);
  assert.doesNotMatch(styles, /\.workspace-header__git \{[^}]*background: var\(--ink\)/, "the Git button is muted chrome, not a filled pill");
  assert.match(styles, /\.popup-surface\.code-git-menu \{/);
  assert.match(styles, /\.workspace-header__actions \.icon-button\.is-live::after/, "Browser and Terminal show a live mark when that tab is open, including the active one");
  assert.match(app, /<CodeBrowserPanel/);
  assert.match(app, /recentUrls=\{preferences\.browserRecentUrls\}/);
  assert.match(app, /onVisit=\{rememberBrowserUrl\}/);
  assert.match(app, /browserRecentUrls: \[\]/);
  assert.match(app, /browserRecentUrls: normalizeRecentCodeBrowserUrls\(rest\.browserRecentUrls\)/);
  assert.match(app, /code-pane__page--browser/);
  assert.match(app, /code-pane__page--terminal/);
  assert.match(app, /code-pane__page--changes/);
  assert.match(app, /<CodeTerminalPanel[\s\S]*onOpenLink=\{/);
  assert.match(app, /openCodeBrowserUrl\(url, session\.codebaseId\)/);
  assert.match(terminalPanel, /registerLinkProvider\(createTerminalLinkProvider/);
  assert.match(terminalPanel, /from "ghostty-web";/, "the Terminal tab runs on Ghostty's core, which has no linkHandler option");
  assert.match(terminalPanel, /cwd: codebase\.workspace/, "the in-app terminal opens in the selected codebase folder");
  assert.match(terminalSession, /cd -- \$\{posixShQuote\(folder\)\} && exec \$\{posixShQuote\(shell\)\} -i/, "login env cannot leave the PTY in \$HOME");
  assert.match(app, /label: "Browser"/);
  assert.match(app, /label: "Terminal"/);
  assert.doesNotMatch(app, /label: "Open Ghostty app"/, "Ghostty is one of the Open in apps");
  assert.match(styles, /\.code-terminal \{/);
  assert.match(styles, /\.code-pane-tabs \{/);
  assert.match(styles, /\.code-pane-tab\.is-active \{/);
  assert.match(styles, /\.code-pane-tab__close \{ display: inline-flex; align-items: center; justify-content: center; width: 24px;/);
  assert.doesNotMatch(styles, /\.code-pane-tab__close\.is-visible/, "the tab close X has no separate visible state");
  assert.match(styles, /\.code-pane-tab:hover > \.code-pane-tab__close, \.code-pane-tab:focus-within > \.code-pane-tab__close \{ opacity: 1; pointer-events: auto; \}/, "the X shows on hover or focus, over the label");
  assert.match(styles, /\.code-browser \{/);
  assert.match(styles, /\.code-browser__url \{/);
  assert.doesNotMatch(styles, /\.code-browser \{[^}]*height: 280px/, "the Code browser is a right inspector, not a bottom drawer");
  assert.doesNotMatch(styles, /\.code-terminal \{[^}]*height: 280px/, "the Code terminal is a right inspector tab, not a bottom drawer");
  assert.doesNotMatch(styles, /\.workspace\.has-code-terminal/, "Terminal no longer lifts the composer as a bottom drawer");
  assert.doesNotMatch(styles, /\.inspector:has\(> \.code-browser\)/, "Browser shares the inspector with Terminal and Changes instead of replacing the column");
  assert.match(styles, /\.workspace-header__action-label \{ position: absolute/);
  assert.match(styles, /\.workspace-header__actions \.icon-button\.workspace-header__browser:hover \.workspace-header__action-label/, "the Work-mode Browser launcher keeps its hover label");
  assert.match(styles, /\.workspace-header__actions \.icon-button\.workspace-header__git \{ width: auto/);
  assert.doesNotMatch(styles, /\.workspace-header__canvases/, "Code header has no Canvases control");
  assert.match(styles, /\.canvas-pane__toolbar > strong \{[^}]*text-overflow: ellipsis/);
  assert.match(app, /const WIDE_INSPECTOR_MODES = new Set\(\["canvas", "changes", "files", "browser", "terminal", "launcher", "space"\]\);/, "the Browser, Terminal, Files, Canvases, and Changes panels use the wide inspector column");
  assert.match(styles, /\.sidebar-mode-tabs \{/);
  assert.doesNotMatch(styles, /\.sidebar \{[^}]*--text-/, "Code sidebar uses the global type ladder");
  assert.match(styles, /\.codebase-thread \{/);
  assert.match(styles, /\.codebase-thread__archive \{/);
  assert.match(styles, /\.codebase-thread__pin/);
  assert.match(app, /pinParkedBotChat\(bot\.id, thread\.id\)/);
  assert.match(styles, /\.codebase-thread__open \{ display: grid; grid-template-columns: auto minmax\(0, 1fr\) auto; align-items: center; gap: 8px; min-width: 0; min-height: 28px; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; font-size: var\(--text-label\);/);
  assert.match(styles, /\.codebase-thread__meta \{ display: flex; align-items: center; justify-content: flex-end; gap: 5px;/);
  assert.match(styles, /\.codebase-row__live, \.codebase-thread__live \{ position: relative; display: grid; place-items: center; flex: none; width: 14px; height: 14px; color: var\(--muted\);/);
  assert.match(styles, /\.codebase-row__live\.is-live::after, \.codebase-thread__live\.is-live::after \{ content: ""; position: absolute; top: -1px; right: -1px; width: 4px; height: 4px; border-radius: 50%; background: var\(--success\);/);
  assert.match(styles, /\.codebase-thread__unread \{ width: 7px; height: 7px; flex: none; margin-right: 4px;/);
  assert.match(app, /<MotionMatrix variant="orbit" className="codebase-thread__working codebase-row__working" role="status"/, "a folder with running threads shows the dot grid");
  assert.match(styles, /\.codebase-thread__unread\.is-idle \{ background: var\(--line-strong\); \}/);
  assert.match(styles, /\.codebase-thread__actions \{ display: flex; align-items: center; justify-content: flex-end; gap: 1px; width: 0;/);
  assert.match(styles, /\.codebase-thread:hover \.codebase-thread__actions, \.codebase-thread:focus-within \.codebase-thread__actions \{ width: 45px;/);
  assert.doesNotMatch(styles, /\.codebase-thread:hover \.codebase-thread__age/, "age shifts left for icons instead of hiding");
  assert.match(styles, /\.code-changes__diff \{/);
  assert.match(app, /<div className="conversation-empty__avatar is-mark">\s*<DomeMark working \/>/, "empty chats use the logo, not a teammate face");
  assert.doesNotMatch(app, /<ChatHistoryMenu[\s\S]{0,180}avatar=/, "direct Work and Code headers are title-only");
  assert.match(app, /decorateThreads=\{\(items\) => withLivePaneFlags\(items, isCodebase\(selected\) \? codePanes : \{\}, selected\.id, codeSessionScope\)\}/, "Chat history thread rows receive the same live pane flags as the sidebar");
  assert.match(app, /className="conversation-empty__avatar is-mark"/);
  assert.match(styles, /\.conversation-empty__avatar\.is-mark \.dome-mark \{/);
});

test("the main process exposes git status, diff, commit, and push and checkpoints folder runs", () => {
  assert.match(main, /ipcMain\.handle\("outpost:name-commit"/);
  assert.match(preload, /nameCommit: \(request\) => ipcRenderer\.invoke\("outpost:name-commit"/);
  for (const channel of ["outpost:git-status", "outpost:git-diff", "outpost:git-commit", "outpost:git-push", "outpost:git-create-branch", "outpost:git-create-pr", "outpost:git-watch", "outpost:code-list", "outpost:code-read", "outpost:code-write", "outpost:answer-permission"]) {
    assert.match(main, new RegExp(`ipcMain\\.handle\\("${channel}"`), `${channel} is handled`);
    assert.match(preload, new RegExp(`ipcRenderer\\.invoke\\("${channel}"`), `${channel} is bridged`);
  }
  assert.match(preload, /onGitStatusChanged:/);
  assert.match(main, /outpost:git-status-changed/);
  assert.equal(
    (preload.match(/require\(/g) || []).length,
    1,
    "the sandboxed preload may only require electron; any other require throws and window.outpost never loads",
  );
  assert.match(preload, /--outpost-home-directory=/, "the home directory arrives through process.argv");
  assert.match(preload, /^\s+homeDirectory,$/m);
  assert.match(main, /additionalArguments: preloadArguments\(\),/, "main passes preload arguments to every window");
  assert.match(main, /return \[`--outpost-home-directory=\$\{app\.getPath\("home"\)\}`, /);
  assert.doesNotMatch(main, /isCodeRun|stripWorkspaceContextForCodeRun|codeRunWorkspaceSession/, "folder runs get the same workspace context and tools as every run");
  assert.match(main, /workspaceProviderRegistry\.agentContext\(request\.workspaceBinding, \{ upkeep: [^}]+\}\),/, "every run loads the workspace, including a linked Project's binding");
  assert.match(main, /const fileCheckpoint = isFolderRun\(request\) \? beginFileCheckpoint\(workingDirectory, runId\) : null;/, "only folder runs take file checkpoints");
  assert.doesNotMatch(main, /createCodeHarness/, "Pi builtins replace the local Fireworks code harness");
  assert.doesNotMatch(main, /combineToolRuntimes\(workspace, codeHarness, mcpRuntime\)/);
  assert.match(main, /includeBuiltins: false/, "learning review uses a no-builtin Pi session");
  assert.match(main, /runPiAgent\(/);
  assert.doesNotMatch(main, /if \(providerId === "cursor"\) return runCursorBot/);
  assert.doesNotMatch(plugin, /if \(aiConfig\.providerId === "cursor"\)/);
  assert.match(main, /webviewTag: true/, "the main window hosts an inline Code browser webview");
  assert.match(main, /ipcMain\.handle\("outpost:open-code-terminal"/);
  assert.match(preload, /openCodeTerminal: \(request\) => ipcRenderer\.invoke\("outpost:open-code-terminal"/);
  assert.match(main, /ipcMain\.handle\("outpost:terminal-start"/);
  assert.match(preload, /startCodeTerminal: \(request\) => ipcRenderer\.invoke\("outpost:terminal-start"/);
  assert.equal((preload.match(/require\(/g) || []).length, 1, "the sandboxed preload may only require electron; any other require throws and window.outpost never loads");
  assert.match(main, /function queueLearningReview\(win, request, finalResponse, runtime, skillUsage\) \{\s*if \(skillUsage\?\.learningHandled\(\)\) return;/, "folder runs respect deliberate no-update decisions as well as edits");
});

test("changes panel helpers describe branches, counts, and commit selections", () => {
  assert.equal(describeBranch({ branch: { name: "main", ahead: 2, behind: 0 } }), "main ↑2");
  assert.equal(describeBranch({ branch: { name: "feature", ahead: 0, behind: 3 } }), "feature ↓3");
  assert.equal(describeBranch({ branch: { detached: true } }), "detached HEAD");
  assert.equal(branchName({ branch: { name: "main", ahead: 2, behind: 1 } }), "main");
  assert.equal(branchName({ branch: { detached: true } }), "detached HEAD");
  assert.equal(branchName(null), "");
  assert.equal(branchName({ branch: {} }), "");
  assert.equal(isOffDefaultBranch({ branch: { name: "main" } }), false);
  assert.equal(isOffDefaultBranch({ branch: { name: "master" } }), false);
  assert.equal(isOffDefaultBranch({ branch: { name: "code-browser-history-dropdown" } }), true);
  assert.equal(isOffDefaultBranch({ branch: { detached: true } }), true);
  assert.equal(isOffDefaultBranch(null), false);
  const branches = [{ name: "feature" }, { name: "main" }];
  assert.deepEqual(branchMenuItems({ branches, current: "feature" }).map((row) => [row.name, row.current, row.disabled]), [["feature", true, true], ["main", false, false]]);
  const locked = branchMenuItems({ branches, current: "feature", dirty: true });
  assert.equal(locked[0].note, "Commit or discard changes to switch");
  assert.ok(locked.every((row) => row.disabled), "uncommitted work locks every row");
  assert.equal(changeCountLabel(0), "No changes");
  assert.equal(changeCountLabel(1), "1 change");
  assert.equal(changeCountLabel(4), "4 changes");
  assert.deepEqual(describeDiffStats({ insertions: 27006, deletions: 66 }), { insertions: 27006, deletions: 66 });
  assert.equal(describeDiffStats({ insertions: 0, deletions: 0 }), null);
  assert.equal(changeStatsLabel({ insertions: 27006, deletions: 66 }), "+27006 -66");
  assert.equal(CHANGE_STATUS_LABELS.untracked, "U");

  const files = [{ path: "a.js" }, { path: "b.js" }, { path: "c.js" }];
  const initial = reconcileSelection(files, new Set());
  assert.deepEqual([...initial], ["a.js", "b.js", "c.js"], "everything is checked the first time changes load");
  const kept = reconcileSelection([{ path: "a.js" }, { path: "d.js" }], new Set(["a.js", "b.js"]));
  assert.deepEqual([...kept], ["a.js"], "files that left the status are unchecked, new files stay unchecked");
  const same = new Set(["a.js"]);
  assert.equal(reconcileSelection([{ path: "a.js" }], same), same, "an unchanged selection returns the same Set");
  assert.deepEqual(selectedChangePaths(files, new Set(["c.js", "zzz.js"])), ["c.js"]);

  const status = {
    branch: { name: "main", ahead: 0, behind: 0 },
    files: [{ path: "a.js", status: "modified", untracked: false, staged: false, unstaged: true, conflicted: false, originalPath: "" }],
    insertions: 2,
    deletions: 1,
    lastCommit: { hash: "abc" },
  };
  assert.equal(sameChangeFiles(status.files, [{ ...status.files[0] }]), true);
  assert.equal(sameGitStatus(status, { ...status, files: [{ ...status.files[0] }] }), true, "identical git payloads reuse the current status");
  assert.equal(sameGitStatus(status, { ...status, insertions: 3 }), false);
});

test("the file viewer previews images, shows files in Finder, and has a row menu", () => {
  assert.match(changesPanel, /\{canRevealLocalPaths\(\) && \(\s*<button type="button" className="icon-button code-changes__action code-changes__finder" aria-label="Show in Finder" onClick=\{showInFinder\}>/, "Show in Finder sits by Refresh in the Electron app");
  assert.match(changesPanel, /revealLocalPath\(\{ path: codebaseFilePath\(path, activePath\), root: path \}\);\s*return;\s*\}\s*openPath\(path\)/, "it reveals the open file, or opens the folder when no file is open");
  assert.match(changesPanel, /readCodeImage\(\{ path, file: activePath \}\)/, "images load through the code host");
  assert.match(changesPanel, /: imageKind === "raster" \? "preview"/, "raster images always open in the preview");
  assert.match(changesPanel, /imageKind === "svg" && gitFile\?\.status !== "deleted"[\s\S]*?>Preview<\/button>/, "SVG files toggle between Preview and Edit");
  assert.match(changesPanel, /activeDeleted \|\| imageKind === "raster"\) \{\s*fileRequestRef\.current \+= 1;/, "raster images are not read as text");
  assert.match(changesPanel, /<strong>No preview for this file<\/strong>/, "other binary files offer Open instead of a dead end");
  assert.match(changesPanel, /inlineCodeMenuItems\(\{ text: absolute, target, root: path, editors \}\)/, "rows reuse the chat path menu");
  assert.match(changesPanel, /if \(gitMap\.get\(filePath\)\) items\.push\(\{ id: "discard", action: "discard", label: "Discard changes"/, "changed rows add Discard, which still confirms first");
  assert.equal(changesPanel.match(/onContextMenu=\{\(event\) => (onMenu|openRowMenu)\(event, (entry|file)\.path\)\}/g)?.length, 4, "files, folders, changed rows, and deleted rows all open the menu");
  assert.match(styles, /\.code-changes__preview-canvas \{[^}]*conic-gradient/, "transparent images sit on a checkerboard");
});

test("the Changes tree overlays git status and expands folders that contain changes", () => {
  assert.equal(joinCodePath(".", "README.md"), "README.md");
  assert.equal(joinCodePath("src", "App.jsx"), "src/App.jsx");
  const files = [
    { path: "src/App.jsx", status: "modified" },
    { path: "gone.js", status: "deleted" },
  ];
  assert.equal(gitStatusByPath(files).get("src/App.jsx").status, "modified");
  assert.equal(folderContainsChanges("src", files), true);
  assert.equal(folderContainsChanges("desktop", files), false);
  assert.deepEqual([...defaultExpandedDirs(files)], ["src"]);
  const alreadyOpen = new Set(["src"]);
  assert.equal(mergeExpandedDirs(alreadyOpen, defaultExpandedDirs(files), new Set()), alreadyOpen, "a later git refresh does not replace an unchanged expanded set");
  const collapsed = new Set(["src"]);
  assert.deepEqual([...mergeExpandedDirs(new Set(), defaultExpandedDirs(files), collapsed)], [], "folders the user closed stay closed");
  assert.deepEqual(
    [...mergeExpandedDirs(new Set(), defaultExpandedDirs([...files, { path: "apps/portal/index.ts", status: "modified" }]), collapsed)],
    ["apps", "apps/portal"],
    "new change folders still open unless the user closed them",
  );
  assert.deepEqual(deletedChangeFiles(files).map((file) => file.path), ["gone.js"]);
});

test("a working Code thread records its git branch only from its own folder's status", async () => {
  const hook = await readFile(new URL("../src/useLiveGitStatus.js", import.meta.url), "utf8");
  assert.match(hook, /const next = \{ \.\.\.applyGitResult\(result\), path: statusPath \};/, "git status names the folder it belongs to");
  assert.match(hook, /apply\(result, path\);/);
  assert.match(hook, /apply\(payload, path\);/);
  assert.match(app, /const liveGitBranch = isCodebase\(selected\) && liveGit\.path === selectedFolder \? liveGit\.status\?\.branch\?\.name \|\| "" : "";/, "a stale status from the previous codebase is ignored");
  assert.match(app, /if \(!liveGitBranch \|\| selected\?\.status !== "working" \|\| selected\.gitBranch === liveGitBranch\) return;/);
  assert.match(app, /bot\.status === "working" && bot\.gitBranch !== liveGitBranch \? \{ \.\.\.bot, gitBranch: liveGitBranch \} : bot/);
  assert.match(app, /const option = group\?\.models\.find\(\(item\) => item\.value === model \|\| item\.id === model\);\s*return option\?\.name \|\| option\?\.label \|\| model;/, "the model shows by its display name");
});

test("Work chats get a browser-only inline pane without a header Browser button", () => {
  assert.match(app, /function paneKeyFor\(bot\) \{\s*if \(isCodebase\(bot\)\) return paneThreadKey\(bot\.id\);\s*return isWorkConversation\(bot\) \? codePaneThreadKey\(bot\.id, LIVE_THREAD_ID, "codebase"\) : "";/);
  assert.match(app, /if \(!paneHostsTab\(tab, \{ codebase: isCodebase\(owner\) \}\)\) return;/, "Agent chats open only the tabs their pane hosts: Browser, launchers, and databases");
  assert.match(app, /browserScope: getCodePane\(codePanesRef\.current, paneKeyFor\(requestBot\)\)\.sessionId \|\| requestBot\.id/, "Work runs browse in their own pane");
  assert.doesNotMatch(app, /<BrowserControls|toggleWorkBrowser|function openCanvasLibrary|title="Canvases"/, "the Work chat header has no Browser or Canvases buttons");
  assert.match(app, /!isCodebase\(sessionOwner\) && !\(isWorkConversation\(sessionOwner\) && session\.kind === "browser"\)/);
});

test("browser panes survive inspector changes and switching between Agent and folders", async () => {
  const { dropCodebasePanes } = await import("../src/codePane.js");
  const panes = {
    "work-agent:codebase": { tabs: ["browser"], browserUrls: { browser: "https://httpbin.org/forms/post" } },
    "repo-1:codebase": { tabs: ["terminal"] },
  };
  assert.deepEqual(Object.keys(dropCodebasePanes(panes, ["repo-1"])), ["work-agent:codebase"]);
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(app, /setCodePanes\(\{\}\)/, "no path wipes every pane, including a Work chat's agent page");
  const effect = app.match(/useEffect\(\(\) => \{\n    if \(codeMode\) return;[\s\S]*?\}, \[codeMode, inspectorMode\]\);/)?.[0] || "";
  assert.doesNotMatch(effect, /dropCodebasePanes/, "opening Agent hides a folder's pane but keeps its sessions");
  assert.match(effect, /isWorkConversation\(selected\) && \(paneHostsTab\(inspectorMode, \{ codebase: false \}\) \|\| inspectorMode === "canvas"\)/, "an Agent chat's Browser, launcher, or database tab, or an open canvas, keeps the panel open");
});

test("switching back to Work opens the Work chat, not Today", () => {
  const body = app.slice(app.indexOf("  function switchAppMode(nextMode) {"), app.indexOf("  switchAppModeRef.current = switchAppMode;"));
  assert.ok(body.length > 0);
  assert.doesNotMatch(body, /kind: "today"/, "Today is its own rail page, so the mode switch never lands there");
  assert.match(body, /setWorkspaceView\(\{ kind: "agent", providerId: "", projectId: "", databaseId: "", spaceId: "" \}\);/);
});

test("a folder's chat shows a details card that steps aside for the side panel", async () => {
  const card = await readFile(new URL("../src/ChatDetailsCard.jsx", import.meta.url), "utf8");
  assert.match(app, /const chatDetailsShown = Boolean\(chatDetailsOpen && isCodebase\(selected\) && !inspectorVisible\);/, "the card shows only for folders and hides while the side panel narrows the chat");
  assert.match(app, /<ChatDetailsCard\s+folder=\{selected\}\s+branch=\{liveGitBranch\}\s+changeStats=\{changeStats\}\s+project=\{selectedProject\}\s+spaces=\{selectedProjectSpaces\}/);
  assert.match(app, /onOpenSpace=\{\(space\) => openSpaceTab\(selectedProject, space\)\}/, "a database opens from the card as a side-panel tab");
  assert.match(app, /projectMenuItems=\{projectLinkMenuItems\(selected\)\}/, "the card's menu only links, switches, or unlinks the Project");
  assert.doesNotMatch(app, /onMenu=\{\(event\) => openCodebaseContextMenu\(selected, event\)\}/, "the card no longer opens the full folder menu");
  assert.match(card, /\) : projectMenuItems\.length \? \(\s*<PopupMenu\s+label="Link a Project"/, "an unlinked folder links a Project from the card");
  assert.match(card, /\{project && projectMenuItems\.length \? \(\s*<PopupMenu\s+label="Project"/, "a linked folder's ... changes the Project");
  assert.match(app, /if \(selectedProjectKey\) keys\.add\(selectedProjectKey\);/, "the linked Project's databases load for the card");
  assert.match(app, /className=\{`icon-button workspace-header__details\$\{chatDetailsShown \? " is-active" : ""\}`\}/, "the header toggles the card");
  assert.match(app, /if \(inspectorVisible\) \{\s+setInspectorOpen\(false\);\s+setChatDetailsOpen\(true\);/, "asking for details while the panel is open closes the panel");
  assert.match(card, /<span>Changes<\/span>/);
  assert.match(card, /<span>Link a Project<\/span>/);
  assert.match(app, /id: "new-project",\s+label: `New \$\{projectSingular\}…`,\s+icon: Plus,\s+pinned: true,\s+queryLabel: [^\n]*\s+onSelect: \(name = ""\) => setProjectCreateDraft\(\{ codebaseId: codebase\.id, name,/, "the Project menu starts a new Project for this folder");
  assert.match(app, /const payload = await createDatabaseRecord\(target\.providerId, target\.identifier, \{\s+title,\s+data: requiredSelectDefaults\(target\.database\),/, "the new Project is a record in the Project database");
  assert.match(app, /const created = \{ id: record\.id, providerId: target\.providerId,[^\n]*\};\s*linkCodebaseProject\(draft\.codebaseId, created\);/, "creating a Project links the folder to it");
  assert.match(app, /title=\{`New \$\{projectSingular\}`\}[\s\S]{0,1200}Create and link/, "the name popup creates and links in one step");
  assert.doesNotMatch(styles, /\.chat-details ~ \.conversation/, "the card floats over the chat and never shifts it");
  assert.match(styles, /@container workspace \(min-width: 1011px\) \{\s+\.workspace > \.conversation\.has-git-strip \{\s+padding-left: max\(20px, min\(calc\(\(100% - var\(--content-width\)\) \/ 2\), calc\(100% - var\(--content-width\) - 266px\)\)\);\s+padding-right: max\(266px,/, "folder chats keep room for the card whether or not it shows, so toggling never moves the chat");
  assert.match(styles, /\.workspace > \.conversation\.has-git-strip ~ \.composer-dock \{\s+left: max\(20px,/, "the composer slides with the column");
  assert.doesNotMatch(styles, /:has\(> \.chat-details\)/, "layout never depends on whether the card is showing");
  assert.match(styles, /@container workspace \(max-width: 1010px\) \{\s+\.chat-details \{ opacity: 0; visibility: hidden;[^}]*\}\s+\.workspace-header__details \{ display: none; \}/, "once the column cannot move further, the card and its toggle hide");
  assert.match(app, /<MotionPresence exitToken="--dropdown-close-dur">\{chatDetailsShown && \(\s+<ChatDetailsCard/, "the card stays mounted for its exit animation");
  assert.match(card, /className=\{`chat-details \$\{open \? "is-open" : "is-closing"\}`\}/);
  assert.match(styles, /@starting-style \{\s+\.chat-details\.is-open \{ opacity: 0; transform: translateY\(-6px\) scale\(\.96\); \}/, "it blooms in from its corner");
  assert.match(styles, /\.chat-details\.is-closing \{ opacity: 0; transform: translateY\(-4px\) scale\(\.97\);/, "and reverses on the way out");
});

test("side-panel tabs open as an even split with the chat, and database tabs keep their header", () => {
  assert.match(app, /function widenPaneToHalf\(\) \{[\s\S]{0,400}const half = Math\.round\(\(viewportWidth - sidebar\) \/ 2\);[\s\S]{0,200}if \(inspectorVisible && paneWidth\(inspectorRef\.current, 0\) >= half - 4\) return;/, "half of the room beside the sidebar, unless the panel is already wider");
  assert.match(app, /if \(codePaneTabKind\(tab\) === "browser"\) widenPaneForBrowser\(\);\s+else widenPaneToHalf\(\);/, "every non-Browser tab opens at the split");
  assert.match(app, /const WIDE_INSPECTOR_MODES = new Set\(\[[^\]]*"launcher", "space"\]\);/, "launcher and database tabs use the wide panel width");
  assert.match(styles, /\.outpost-shell > \.inspector \.code-pane__workspace \{ --header-height: 54px; \}/, "the Project view keeps its header row inside the panel");
});

test("the side panel closes from a selected sidebar icon at the end of its tab bar", () => {
  assert.match(app, /<button className="icon-button inspector__panel-toggle is-active" onClick=\{closeCodeInspector\} aria-pressed="true" aria-label="Hide side panel" title="Hide side panel"><SidebarSimple size=\{18\} mirrored \/><\/button>/);
  assert.doesNotMatch(app, /aria-label="Close inspector"/, "no X for the side panel");
});

test("the header + folds away smoothly while the side panel shows, since the panel has its own", () => {
  assert.match(app, /const headerLaunchHidden = Boolean\(inspectorVisible && !panelSqueezed\);/);
  assert.match(app, /<span className=\{`workspace-header__launch\$\{headerLaunchHidden \? " is-hidden" : ""\}`\} inert=\{headerLaunchHidden \|\| undefined\}/, "stays mounted and collapses instead of popping out of the header");
  assert.match(styles, /\.workspace-header__launch \{[^}]*max-width: 48px;[^}]*transition: max-width var\(--panel-close-dur\) var\(--panel-ease\)/, "it widens back in with the panel's close timing");
  assert.match(styles, /\.workspace-header__launch\.is-hidden \{ max-width: 0; margin-left: -7px; opacity: 0;[^}]*var\(--panel-open-dur\)/, "and folds away, header gap included, with the panel's open timing");
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{\s+\.workspace-header__launch, \.workspace-header__launch\.is-hidden \{ transition: none; \}/);
});

test("both + buttons drop a menu of every tool instead of opening an empty tab", () => {
  assert.match(app, /function paneToolMenuItems\(\) \{/);
  assert.match(app, /tool\("terminal", "Terminal", TerminalWindow, \(\) => addCodePaneTab\("terminal"\)\)/, "Terminal, Files, and Browser open a fresh tab");
  assert.match(app, /tool\("changes", "Changes", GitDiff, \(\) => openCodePane\("changes"\)\)/, "Changes focuses its single tab");
  assert.match(app, /selectedProjectSpaces\.map\(\(space\) => tool\(`space:\$\{space\.id\}`, space\.title, [^\n]*\(\) => openSpaceTab\(selectedProject, space\)\)\)/, "the linked Project's databases follow the tools");
  assert.match(app, /visibleWorkspaceProjects\.map\(\(project\) => tool\(/, "Agent lists every Project");
  assert.match(app, /<PopupMenu\s+label="Open a tool"\s+portal\s+placement="bottom-end"[\s\S]{0,200}items=\{paneToolMenuItems\(\)\}/, "the header + is that menu");
  assert.doesNotMatch(app, /function openPaneLauncher/, "no + opens an empty launcher tab any more");
});

test("any tool opened while a launcher is showing replaces that launcher", () => {
  assert.match(app, /function activeLauncherTab\(key, opening = ""\) \{\s+if \(!inspectorOpen \|\| codePaneTabKind\(inspectorMode\) !== "launcher" \|\| inspectorMode === opening\) return "";/);
  assert.match(app, /const launcherTab = activeLauncherTab\(key, tab\);[\s\S]{0,200}tabs: launcherTab \? replaceCodePaneTab\(pane\.tabs, launcherTab, tab\) : openCodePaneTab\(pane\.tabs, tab\),/, "the … menu, shortcuts, and links swap the launcher too");
  assert.match(app, /replace = replace \|\| activeLauncherTab\(key\);/, "a database opened from the details card swaps it as well");
});

test("the header … menu acts on the open thread in folder and Agent chats", async () => {
  const items = app.slice(app.indexOf("function threadMenuItems()"), app.indexOf("function paneToolMenuItems()"));
  assert.match(items, /if \(!selected \|\| isGroupConversation\(selected\)\) return \[\];/, "group chats have no thread menu");
  assert.match(items, /if \(!live\) return folderItems;/, "a fresh folder chat still offers the folder actions");
  assert.match(items, /id: "rename"[\s\S]*id: "pin"[\s\S]*id: "fork"[\s\S]*id: "copy-branch"[\s\S]*id: "archive"/, "Rename, Pin, Fork, Copy branch name, then Close");
  assert.match(items, /setThreadRenameDraft\(\{ botId: selected\.id, threadId: LIVE_THREAD_ID, name: title \}\)/, "Rename uses the sidebar rename dialog");
  assert.match(items, /pinParkedBotChat\(selected\.id, LIVE_THREAD_ID\)/);
  assert.match(items, /\[\.\.\.\(selected\.messages \|\| \[\]\)\]\.reverse\(\)\.find\(\(message\) => canBranchFromMessage\(selected, message\)\)/, "Fork branches from the latest finished reply");
  assert.match(items, /disabled: !forkFrom/);
  assert.match(items, /separatorBefore: true, hint: "⇧⌘D", disabled: isRunningStatus\(selected\.status\), onSelect: \(\) => archiveCurrentThread\(\)/, "Close matches ⇧⌘D and waits for a run to stop");
  const menu = app.slice(app.indexOf('label="Thread actions"') - 200, app.indexOf('label="Thread actions"') + 400);
  assert.match(menu, /\{threadMenuItems\(\)\.length > 0 && \(/, "shown outside the folder-only branch, so Agent chats get it too");
  assert.match(menu, /items=\{threadMenuItems\(\)\}/);
  assert.ok(app.indexOf('label="Thread actions"') < app.indexOf("{isCodebase(selected) ? (\n              <>\n              <button"), "the … sits before the folder/Agent split");
  assert.match(items, /const folder = selectedFolder;/, "Open in is for folder chats, and opens the thread\'s own folder");
  assert.match(app, /onSelect: \(\) => openLocalPathWith\(\{ path: folderPath, editorId: localApp\.id \}\)/, "each app opens the folder itself");
  assert.match(items, /id: "open-in"[\s\S]*id: "copy-path"[\s\S]*id: "pin-folder"/, "folder actions moved up from the details card: Open in, Copy path, Pin folder");
  assert.match(items, /id: "copy-branch"[\s\S]*\.\.\.folderItems,[\s\S]*id: "archive"/, "folder actions sit between the thread actions and Close");
  assert.match(app, /\{ id: "open-in", label: "Open in", icon: ArrowSquareOut, submenu: openInMenuItems\(contextCodebase\.workspace\) \}/, "the sidebar folder menu uses the same Open in list instead of Ghostty and Reveal rows");
  assert.match(app, /listLocalEditors\(\)\.then\(\(apps\) => \{/, "the installed apps load once");
  assert.doesNotMatch(app, /QA_LOCAL_APPS/, "previews list the real installed apps, not samples");
  const host = await readFile(new URL("../src/codeHost.js", import.meta.url), "utf8");
  const devPlugin = await readFile(new URL("../scripts/code-dev-plugin.mjs", import.meta.url), "utf8");
  assert.match(host, /jsonRequest\("\/api\/code\/local-apps"/, "without Electron, the Vite dev server lists the apps");
  assert.match(host, /jsonRequest\("\/api\/code\/open-local-path-with"/);
  assert.match(devPlugin, /icon: await readAppIcon\(localApp\.appPath\)/, "the dev server sends each app's real icon");
  assert.match(app, /<img className="local-app-icon" src=\{localApp\.icon\}/, "apps show their own icons");
  assert.match(popupMenu, /item\.separatorBefore \? <div key=\{item\.id\} className="popup-menu__group">/, "menus honor separators");
  assert.match(popupMenu, /\{hint \? <kbd className="popup-menu__hint"/, "menus show shortcut hints");
  assert.match(popupMenu, /popup-menu__submenu-item\$\{ChildIcon \? " has-icon" : ""\}/, "submenu rows with icons keep the icon beside the label");
  assert.match(styles, /\.popup-menu__submenu \.popup-menu__submenu-item\.has-icon \{ grid-template-columns: 26px minmax\(0, 1fr\);/);
});

test("the details card's Project menu opens beside the card instead of over it", async () => {
  const card = await readFile(new URL("../src/ChatDetailsCard.jsx", import.meta.url), "utf8");
  assert.equal(card.match(/placement="left-start"/g)?.length, 2, "both the ... and Link a Project open to the side");
  assert.equal(card.match(/placement="left-start"\s+openOnHover/g)?.length, 2, "both open on hover");
  assert.match(styles, /\.chat-details > \.popup-menu \{ margin-top: 6px; padding-top: 6px; border-top: 1px solid var\(--line\); \}/, "the divider sits above Link a Project, not on it");
  assert.match(styles, /\.chat-details__link \{ color: var\(--muted\); \}/, "Link a Project is a full row with rounded corners, like the rows above it");
  assert.doesNotMatch(styles, /\.chat-details__link \{[^}]*border-radius: 0 0/);
  const popupMenu = await readFile(new URL("../src/PopupMenu.jsx", import.meta.url), "utf8");
  assert.match(popupMenu, /const hoverHandlers = openOnHover \? \{ onPointerEnter: hoverEnter, onPointerLeave: hoverLeave \} : \{\};/);
  assert.match(popupMenu, /hoverCloseTimer\.current = setTimeout\(\(\) => \{\s+setOpen\(false\);/, "it closes shortly after the pointer leaves the trigger and the menu");
  assert.match(popupMenu, /if \(!openedByHover\.current\) menuRef\.current\?\.querySelector/, "a hover-opened menu does not take focus");
  assert.match(popupMenu, /if \(open && openedByHover\.current\) \{/, "clicking a hover-opened menu keeps it open");
  const { smartPopupPosition } = await import("../src/popupPlacement.js");
  const row = { top: 120, bottom: 148, left: 1290, right: 1514, width: 224, height: 28 };
  const beside = smartPopupPosition(row, { width: 220, height: 150 }, { placement: "left-start", viewportWidth: 1526, viewportHeight: 900 });
  assert.equal(beside.left, `${1290 - 12 - 220}px`, "its right edge clears the card");
  assert.equal(beside.top, "116px", "top-aligned with the row");
  const flipped = smartPopupPosition({ ...row, left: 40, right: 264 }, { width: 220, height: 150 }, { placement: "left-start", viewportWidth: 1526, viewportHeight: 900 });
  assert.equal(flipped.left, `${264 + 12}px`, "flips right when the left has no room");
});

test("the Project menu is a searchable list with its actions pinned below", async () => {
  const { menuPickRows } = await import("../src/menuPickRows.js");
  const items = [
    { id: "a", label: "Envoy" },
    { id: "b", label: "Dibs" },
    { id: "c", label: "Yari", checked: true },
    { id: "new", label: "New Project…", pinned: true, queryLabel: (name) => `New Project “${name}”…` },
    { id: "unlink", label: "Unlink Project", pinned: true },
  ];
  const labels = (query) => {
    const { options, actions } = menuPickRows(items, query);
    return [options.map((row) => row.label), actions.map((row) => row.label)];
  };
  assert.deepEqual(labels(""), [["Yari", "Envoy", "Dibs"], ["New Project…", "Unlink Project"]], "the linked Project comes first, the rest keep their order");
  assert.deepEqual(labels(" DI "), [["Dibs"], ["New Project “DI”…"]], "searching drops Unlink and offers to create what was typed");
  assert.deepEqual(labels("zzz"), [[], ["New Project “zzz”…"]]);
  const card = await readFile(new URL("../src/ChatDetailsCard.jsx", import.meta.url), "utf8");
  const contextMenu = await readFile(new URL("../src/ContextMenu.jsx", import.meta.url), "utf8");
  assert.equal(card.match(/searchLabel=\{projectSearchLabel\}/g)?.length, 2, "both card menus search");
  assert.match(contextMenu, /submenu\.searchLabel\s+\? <MenuPickList/, "the folder's right-click Project submenu is the same list");
  assert.match(styles, /\.menu-pick__list \{ max-height: 238px;[^}]*overflow-y: auto;/, "a long list scrolls instead of filling the window");
});

test("Projects has its own page that lists each Project's folders and links more", async () => {
  const views = await readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8");
  assert.match(app, /\{ id: "routines", label: "Schedules",[^\n]*\n    \{ id: "projects", label: "Projects", Icon: Briefcase, onSelect: openShellProjects \},/, "Projects sits after Schedules in the sidebar pages");
  assert.match(app, /const projectsPageOpen = workspaceView\.kind === "projects" \|\| workspaceView\.kind === "project" \|\| \(workspaceView\.kind === "database" && Boolean\(workspaceView\.projectId\)\);/);
  assert.match(app, /: projectsPageOpen \? "projects"/, "the sidebar stays on Projects inside a Project and its databases");
  assert.match(app, /function openShellProjects\(\) \{\s+setAppSettingsOpen\(false\);\s+openProjectsWorkspace\(\);/);
  assert.match(app, /foldersFor=\{projectFolders\}/, "each Projects row names its folders");
  assert.match(app, /unlinkedFolders=\{codebases\.filter\(\(codebase\) => !normalizeProjectLink\(codebase\.projectLink\)\)\}/, "Link a folder offers only folders without a Project");
  assert.match(views, /<ProjectFolderNames folders=\{foldersFor\?\.\(project\) \|\| \[\]\} \/>/);
  assert.match(views, /\{folders && onOpenFolder \? \(\s+<ProjectFolders /, "only the full Project page shows Folders; side-panel tabs pass none");
  assert.match(views, /label="Link a folder"/);
  assert.match(views, /<Button \{\.\.\.props\} variant="text">\s+<Plus size=\{14\} \/> Link a folder/, "Link a folder is a text action in the heading, like New Project");
  assert.match(views, /<ProjectSectionHeading title="Folders" count=\{folders\.length\} action=\{linkMenu\} \/>/);
  assert.match(views, /<ProjectSectionHeading title="Recent threads"/, "Folders and Recent threads use the same large heading as the databases");
  assert.doesNotMatch(styles, /workspace-project-folders__link/, "no full-width Link a folder row");
  assert.match(styles, /\.workspace-project-folders__row:hover, \.workspace-project-folders__row:focus-visible \{ color: var\(--ink\); outline: none; \}/, "rows brighten their text on hover like Todo rows, with no fill");
  assert.match(app, /onUnlinkFolder=\{\(codebaseId\) => linkCodebaseProject\(codebaseId, null\)\}/, "a folder can be removed from the Project page");
  assert.match(views, /aria-label=\{`Remove \$\{folder\.name\} from this Project`\}/);
  assert.match(app, /function projectThreads\(project, limit = 6\)/, "the Project page lists the newest threads across its folders");
  assert.match(app, /\.filter\(\(thread\) => thread\.timestamp > 0\)\s+\.sort\(\(left, right\) => right\.timestamp - left\.timestamp\)/, "empty new chats are left out, newest first");
  assert.match(app, /onOpenThread=\{\(thread\) => openFolderThread\(thread\.folderId, thread\)\}/, "a thread opens the same way as from the sidebar");
  assert.match(app, /onClick=\{\(\) => actions\.current\.open\(placeId, thread\)\}/, "the sidebar uses the same opener");
  assert.match(views, /\{threads\.length && onOpenThread \? <ProjectThreads /);
});

test("Project lists do not repeat their heading as a column label", async () => {
  const views = await readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8");
  assert.match(views, /<WorkHeading column="title">\{named \? "" : labels\.title\}<\/WorkHeading>/, "the title column stays blank under a heading that names the database");
  assert.match(views, /\{named \? null : \(\s+<div className="workspace-document-row workspace-table-head"/, "documents drop the Document | Updated row");
  assert.equal(views.match(/^\s+named$/gm)?.length, 3, "Project modules and the Project's Todos list are named; Today, grouped by Project, is not");
  assert.match(styles, /\.workspace-provider-work \.workspace-table-head\.is-named \{ display: none; \}/, "a named head row hides where its other columns hide");
});

test("Project section headings have no # mark and more room between sections", async () => {
  const views = await readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(views, /workspace-provider-section__mark/, "headings read as plain names");
  assert.match(styles, /\.workspace-provider-section \{ margin-bottom: 44px; \}/);
  assert.match(styles, /\.workspace-provider-work \{[^}]*margin-bottom: 44px; \}/);
  assert.match(styles, /\.workspace-provider-documents \{ margin-bottom: 44px; \}/);
});

test("a Project overview's New lists every database it can add to", async () => {
  const views = await readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8");
  assert.match(views, /\{focused \|\| createTargets\.length < 2 \? \(\s+<Button disabled=\{!headerDatabase\} onClick=\{\(\) => beginCreate\(focused\)\}>/, "inside one database, or with only one, New stays a direct button");
  assert.match(views, /<PopupMenu\s+label="New"[\s\S]*?onSelect: \(\) => beginCreate\(target\),/, "the overview's New is a menu that creates in the picked database");
  assert.match(views, /\.\.\.nestedSpaces\.filter\(\(space\) => space\.kind === "database"\),/, "Canvases are not offered; they come from chats");
});


test("Done folds the place's done threads at the bottom of the sidebar", () => {
  assert.match(app, /<ShelfSection label="Running"[\s\S]*?<ShelfSection label="Snoozed"[\s\S]*?\{renderDoneSection\(place\)\}/, "The shelf shows Running, Snoozed, then Done");
  assert.match(app, /const done = open \? archivedChatHistory\(archives\) : \[\];/, "Done lists the place's done threads lazily when open");
  assert.match(app, /const CODE_DONE_OPEN_ID = "code-done-open";/, "Done starts folded");
  assert.match(app, /onClick=\{\(\) => restoreBotChat\(place\.id, item\.id\)\}/, "a Done row opens its thread");
  assert.match(app, /void unarchiveBotChat\(place\.id, item\.id\);/, "Reopen puts it back in the thread list");
  assert.match(app, /title=\{thread\.current \? "Mark as done \(⇧⌘D\)" : "Mark as done"\}/, "the row's check is labeled Mark as done");
  assert.doesNotMatch(app, /label: "Close",/, "menus call it Mark as done too");
});

test("Running and Snoozed rows lead with the title, and running rows rest on a fill", async () => {
  const shelf = await readFile(new URL("../src/ThreadShelf.jsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/threadShelf.css", import.meta.url), "utf8");
  assert.match(shelf, /<span className="thread-shelf__title">[\s\S]*?<ThreadStatusMark state="working" \/>[\s\S]*?<\/span>\s*<span className="thread-shelf__meta">/, "the title line comes before the folder and time");
  assert.match(shelf, /<span className="thread-shelf__time">\{startedAt \? formatElapsed/, "the timer is text only; the working mark sits on the title line");
  assert.match(css, /\.thread-shelf \.codebase-thread\.is-working:not\(:hover, :focus-within, \.is-selected, :has\(\.thread-snooze\[aria-expanded=true\]\)\) \{\s+--thread-row-ring: var\(--surface-1\);\s+background: var\(--surface-1\);/, "a running row's fill gives way to hover and selected");
  assert.match(css, /\.thread-shelf__rows:has\(> \.is-working\) \{ gap: 4px; \}/, "filled rows keep a gap so they do not merge");
});
