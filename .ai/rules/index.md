# Project rules index

Before planning or editing, find every row whose globs match the paths you will touch and read those rule files. `desktop/tests/project-rules.test.mjs` fails when a row, a glob or a named file goes stale.

| Applies to | Rule file |
| --- | --- |
| `desktop/electron/ai/**` | .ai/rules/ai.md |
| `desktop/src/{CodeBrowserPanel.jsx,codeBrowser.js,Browser*.jsx,browser*.js,browser*.css,AgentUseOverlay.jsx,agentPill.js,AgentCursor.jsx,AgentScreen.jsx,agentCursorDesigns.jsx}` | .ai/rules/browser-pane.md |
| `desktop/{electron/canvases/**,electron/canvas-rename-migration.mjs,package.json,tests/macos-package.test.mjs}` | .ai/rules/canvases.md |
| `desktop/src/{App.jsx,WorkTranscript.jsx,workTranscript.js,ActivityStackView.jsx,progressJournal.js,assistantText.js,AgentRows.jsx}`, `desktop/src/{VirtualConversation.jsx,useConversationViewport.js,conversationScroll.js,ConversationThreadRail.jsx,chatReadingState.js,motionTiming.js}`, `desktop/src/{Message*.jsx,message*.js,markdown*.js}`, `desktop/electron/ai/**` | .ai/rules/chat.md |
| `desktop/electron/cloud/**`, `desktop/src/{CloudSettings.jsx,CloudMergeWarning.jsx,ComposerRunOnPicker.jsx,cloudClient.js,threadWorktrees.js}`, `desktop/tests/cloud-*.test.mjs`, `desktop/src/remoteRunPlace.js` | .ai/rules/cloud.md |
| `desktop/src/{App.jsx,Code*.jsx,code*.js}`, `desktop/electron/code/**`, `desktop/scripts/code-dev-plugin.mjs` | .ai/rules/code-pane.md |
| `desktop/src/{App.jsx,Composer*.jsx,composer*.js,MessageAttachments.jsx}` | .ai/rules/composer.md |
| `desktop/{electron/computers/**,package.json}`, `desktop/tests/{macos-package,cua-*}.test.mjs`, `desktop/src/{BrowserUseSettings.jsx,AppSettingsModal.jsx}` | .ai/rules/computers.md |
| `desktop/src/**` | .ai/rules/design.md |
| `desktop/electron/ai/**`, `desktop/scripts/orgo-dev-plugin.mjs`, `desktop/electron/main.mjs`, `desktop/tests/{ai-provider-service,model-preferences}.test.mjs` | .ai/rules/desktop-ai.md |
| `desktop/**` | .ai/rules/desktop.md |
| `desktop/electron/computers/**` | .ai/rules/electron-computers.md |
| `desktop/electron/**` | .ai/rules/electron.md |
| `desktop/src/**`, `desktop/electron/{workspace,ai}/**`, `desktop/tests/single-agent.test.mjs` | .ai/rules/no-teammates.md |
| `desktop/src/{onboarding.js,OutpostSetup.jsx,TermsNotice.jsx,SetupGalaxy.jsx,App.jsx}`, `desktop/tests/onboarding.test.mjs` | .ai/rules/onboarding.md |
| `desktop/electron/{ai,code}/**`, `desktop/src/{toolPolicyTable.js,permissionSettings.js,PermissionsSettings.jsx,PermissionPrompt.jsx,ComposerPermissionsPicker.jsx}`, `desktop/tests/{tool-policy,permission-flow,permission-prompt}.test.mjs` | .ai/rules/permissions.md |
| `desktop/src/{AppSettingsModal.jsx,PermissionsSettings.jsx,shortcutSearch.js}` | .ai/rules/settings.md |
| `desktop/src/{App.jsx,CodebasePicker.jsx,codebases.js,codebaseFolder.js,folderOrganization.js,runningFolderColor.js,ThreadShelf.jsx,ThreadShelfMotion.jsx,ThreadStatusMark.jsx,threadShelf.css,threadStatus.js,threadSnooze.js}`, `desktop/src/{ChatHistoryMenu.jsx,chatHistory.js,ChatDetailsCard.jsx,sidebarSections.js}` | .ai/rules/sidebar.md |
| `site/**` | .ai/rules/site.md |
| `desktop/src/{PluginsModal.jsx,pluginMcpTab.js,learningProposal.js,skillDelete.js,workspaceSkillCatalog.js}`, `desktop/electron/{plugins,learning,workspace}/**`, `desktop/electron/workspace-providers/workspace-skills.mjs` | .ai/rules/skills-plugins.md |
| `desktop/tests/*browser*.test.mjs` | .ai/rules/tests.md |
| `desktop/src/{App.jsx,chatArchive.js,runThreads.js,conversationBranch.js}`, `desktop/electron/ai/pi-session.mjs`, `desktop/tests/{thread-model-isolation,run-threads,pi-host}.test.mjs` | .ai/rules/thread-isolation.md |
| `desktop/electron/workspace-providers/**`, `desktop/src/{WorkspaceProviderViews.jsx,WorkspaceDatabases.jsx,FormBuilderPage.jsx,MarkdownDocumentPage.jsx,markdownDocument.js,todayWork.js,propertyTone.js,workspaceRecord.js,CanvasView.jsx}` | .ai/rules/workspace-data.md |
| `desktop/src/{App.jsx,workspaceStartup.js,workspace*.js}`, `desktop/electron/{workspace/**,preload.cjs,main.mjs}` | .ai/rules/workspace.md |
