---
paths:
  - 'desktop/src/{PluginsModal.jsx,pluginMcpTab.js,learningProposal.js,skillDelete.js,workspaceSkillCatalog.js}'
  - 'desktop/electron/{plugins,learning,workspace}/**'
  - 'desktop/electron/workspace-providers/workspace-skills.mjs'
---

# Skills and plugins

## Discover plugins automatically
Do not expose or serve arbitrary local plugin-folder registration, enablement, or removal. Discover Agent Plugins automatically only from Outpost's supported standard directories and valid other-client caches; ignore any legacy agent-plugins.json roots.

## User-authored skills live in SQLite
Workspace skills in local SQLite are authoritative for skills the user or the agent wrote. Their page in Plugins offers Edit and Delete with no approval-status copy, and archiving one always asks in the in-chat DecisionWindow first. Bundled `.outpost` skills, plugin skills and external `.agents` skills are read-only.

## Save requested skill updates and confirm them in chat
Explicit user requests to update an existing user-authored Outpost skill authorize a direct save (`edit_skill` with `mode=apply`, or `create_skill` with `replace=true` for a full rewrite), including preferences and corrections. Preserve unrelated instructions; keep new shared procedures and inferred lessons in post-run review. Emit workspace.skill.updated only after the save succeeds and persist a compact checkmark notice with the skill name in the originating chat. Failed saves must never show a success notice.

## Open saved skill diffs from confirmation notices
Skill updated notices expand a keyboard-accessible inline diff on click; size their checkmark to the notice text with 1em. Capture the stored contents before and after saving and persist the pair through the mutation, run event, and chat message. Do not infer historical diffs from the latest skill; older notices or mismatched revision baselines explain that changes were not recorded. Approved learning proposals use their stored diff too; skipped/needs-review notices stay static.

## Plugins page
The Customize nav sits in the shell's inner sidebar column (`ShellSidebarSlot`) with Plugins, Skills, Composio and MCP, then every installed plugin. Plugins and Skills are separate sections, with no Composio/Yours/MCP tabs and no type filter.

A plugin page is one centered column: breadcrumb, logo, title with short description and Try now, long description, example prompts as cards that each open a new chat with the plugin chip attached, MCP servers, Skills, then Information. Copy comes from the manifest's optional `outpost` block. Older manifests can still supply `orbit`. Do not show capability tags or repeat a connection as an Apps row.

The MCP section lists every `kind === "mcp"` entry from `listAgentPlugins`, grouped by source with `src/pluginMcpTab.js`, with its runtime state (Connected, Ready, Sign-in required, Unavailable). `discoverFederatedPlugins` fills `mcps` through `pluginMcpCatalog`; never hard-code it empty. Load plugin status on open even when Composio is showing, so the MCP count is right.

## MCP tools carry policy metadata
Each tool from `createMcpToolRuntime` keeps `policy: { source, server, serverId, remoteName, title, annotations, workspaceProvider }`. The tool policy uses MCP annotations (`readOnlyHint`, `destructiveHint`) as the default for user-added servers, falls back to verbs in the remote tool name, and treats unknown tools as external. Tool routers such as Composio are judged by the action slugs in their arguments, and multi-action tools by a known verb in their `action` or `operation` argument, since an annotation must describe the tool's worst action. `workspaceProvider` is true only for the managed OrbitOS workspace server; its non-destructive writes count as Outpost workspace changes, not external actions. Annotations are server hints, so user `toolRules` by tool or server always win. Approval flags for Cua foreground and downloads are redeemed by Pi `toolCallId` from `createToolApprovals`, never re-derived from tool input.
