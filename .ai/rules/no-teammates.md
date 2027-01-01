---
paths:
  - 'desktop/src/**'
  - 'desktop/electron/{workspace,ai}/**'
  - 'desktop/tests/single-agent.test.mjs'
---

# One agent

## No teammates
Outpost is one agent, named Outpost, marked by `workspaceRole: "primary"` in `src/primaryAgent.js`. Do not put teammates back in chrome, copy, settings or prompts, and do not reintroduce the name Orchestrator. User-facing strings say Outpost or agent. Composer `@` is plugins and MCP only and `/` is skills plus supported goal commands at the start of a message; the command palette has an Agent action and no Teammates group; Routines are a flat list.

Every run sends `teamworkEnabled: false`; keep that flag threaded through each prompt builder that calls `workspaceToolInstructions`. Hide `create_teammate`, `update_teammate`, `delete_teammate` and the handoff tools (`SINGLE_AGENT_HIDDEN_TOOLS`). Keep `list_teammates` as the catalog of models, skills and MCP servers. Keep `dropExtraWorkTeammates` and the migration of the legacy `orchestrator` role and `orbit-orchestrator` id. Do not rename the internal bot record while it still carries the primary agent and folders.

## The agent has no profile to edit
There is no name, avatar, instructions or per-agent inspector for the primary agent. Preferences go to memory, procedures to skills. `openSettingsInspector` opens App Settings on Agent. Delegating from Today or a Project row starts a bound run with a row session pill (`src/workSessions.js`), with no picker and no composer draft.

## One memory, in SQLite
Agent memory is the `memory_entries` table behind the `outpost-memory` tool, for the workspace and for each Project. Never add a second memory store; Claude Code runs set `CLAUDE_CODE_DISABLE_AUTO_MEMORY` for that reason. `src/MemoryEntries.jsx` is the one entry list and editor, used by Settings > Memory and the Project dialog. `agentContext` sends the binding's focus and context record ids, and `workspaceMemoryInstructions` wraps the loaded text with the memory rules every model needs.

## No faces, and mentions stay in the composer
Do not bring back blob avatars, `AgentAnimation`, mascots or an avatar editor. Empty chats use `DomeMark` and chat headers are title-only. Replies never turn folder names, skills, plugins or connectors into chips or badges; those belong on the user's composer messages.
