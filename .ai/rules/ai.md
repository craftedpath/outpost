---
paths:
  - 'desktop/electron/ai/**'
---

# Agent runtime

## Preserve stdio MCP working directories
MCP stdio definitions have no per-server cwd field. When launching servers with a configured cwd, use /usr/bin/env -C with separate literal arguments. Otherwise Python -m and relative script paths resolve against the agent session directory, even when Outpost preflight succeeded.

## Preserve Pi token bytes and assistant message boundaries
Pi text_delta values are literal token fragments. Concatenate them without adding spaces or deduplicating repeated tokens. Keep each assistant utterance separate, reconcile message_end within that utterance, and avoid appending agent_end's final message twice. The generic assistantText accumulator includes legacy snapshot heuristics and must not process Pi token deltas.

## Pass the requested reasoning level into Pi
Forward valid request.reasoningEffort to createAgentSession as thinkingLevel through `piThinkingLevel`. Pi's levels run off through xhigh and max; the composer's single Max option sends `xhigh`, which becomes `max` only on models whose `thinkingLevelMap` opts into it, and Pi clamps the rest. Without it, Pi silently uses its saved/default level even when Outpost's composer selects another one. Leave the value undefined when no valid override was requested so session settings still apply.

## Persist bounded public tool results for transcript inspection
Pi activity completion includes text output (up to 20,000 characters with a truncation flag), edit patch/diff, file path, and duration. Cache start time and args by toolCallId because completion can omit them. Preserve errors separately from commands. Never use private reasoning for visible tool details.

## Never grant Pi project trust
`runPiAgent` creates `SettingsManager` with `projectTrusted: false`, resolves trust to false, and answers `project_trust` with no. A trusted `.pi/settings.json` sets `shellCommandPrefix`, `shellPath`, `npmCommand`, and `packages`, and Pi installs missing packages during `loader.reload()`, so a cloned repo ran its own command at run start, before any permission prompt (reproduced). `noExtensions` does not cover that path. Code still loads `.pi/skills` and `.agents/skills` through `additionalSkillPaths`. Keep the regression test in `tests/tool-policy.test.mjs`.

## Pi browser sign-in must not reject the manual code prompt
Pi's OAuth logins (openai-codex, anthropic, openrouter) race a `manual_code` prompt against a loopback callback server; rejecting that prompt cancels the callback wait and fails sign-in within milliseconds of opening the browser. `createPiAuthInteraction` keeps it pending until Pi's prompt signal or the sign-in's own signal aborts. Pi leaves deadlines to the host, so `host.configure` bounds each sign-in with a timeout and aborts the previous attempt, which otherwise keeps the callback port bound.

## Shared-surface tools run sequentially and failures are flagged in tool_result
Pi executes sibling tool calls from one assistant message concurrently. Browser and Cua tools drive one surface (Cua rejects overlapping actions), so `runPiAgent` registers the browser runtime with `executionMode: "sequential"`. Pi only sets `isError` when `execute` throws; Outpost runtimes that return `activity.status: "failed"` (including MCP `isError` results) are flagged by the extension's `tool_result` handler, which keeps their content, screenshots, and activity details. Do not convert those returns into throws.

## Stdio MCP stderr stays ignored, and tool calls carry the run's signal
A piped stderr nothing reads fills up, and a Python server then blocks on its next log line (about 240 KB in). Node servers hide this by queueing in memory, so test with a blocking write. `executeTool` passes the run's signal and an explicit timeout to `callTool`; without them Stop waits for the tool and the SDK fails anything over 60 seconds.

## Keep the harness short; skills do the heavy lifting
Single-agent runs get `SINGLE_AGENT_TOOL_INSTRUCTIONS`, which points at `load_skill` and the bundled `outpost-routines`, `outpost-connectors`, and `outpost-skill-authoring` skills in `desktop/.outpost/skills`. Put new tool operating guidance in a bundled skill and reference it from the compact instructions instead of growing `WORKSPACE_TOOL_INSTRUCTIONS`. Bundled skills must stay discoverable from the packaged app root (`discoverFederatedPlugins({ bundledRoot })` plus the `.outpost/skills/**` entry in `desktop/package.json` files).

## One agent harness; the folder decides the rest
`buildRunInstructions` in `desktop/electron/ai/outpost-harness.mjs` always starts with `agentPreamble`: one identity, file and shell tools, and the full workspace tools in every thread. There are no Work and Code modes. A run is a folder run when the renderer sends `request.codebase` (`isFolderRun` in `desktop/electron/code/code-mode.mjs`); `folderRunInstructions` adds only what needs a repository (the folder path, outpost-coding, commit rules, a linked Project's scope, the wrap-up). Do not reintroduce `request.mode`, a per-mode preamble, or a Code-only tool filter. A thread with no folder works in its own scratch folder (`resolveRuntimeWorkingDirectory`). Do not call the agent a teammate overlay. Every chat runtime uses this harness (Pi, Claude Code, Codex, and Antigravity). Do not prepend a raw Fireworks/OpenRouter catchall. Do not copy Codex catalog templates or OpenCode family files. Titles, commit messages, and the learning reviewer keep their own prompts. Work identity stays "agent".

## File and shell tools are Pi builtins
Every Pi run uses the builtins (`read`, `bash`, `edit`, `write`, `grep`, `find`, `ls`) with `cwd` at the opened folder, or the agent's scratch folder when no folder is open. Do not restore `createCodeHarness`. What git may do is in permissions.md.

## Folder wrap-ups explain the work
`folderRunInstructions` and the bundled `outpost-coding` skill ask for a real finish: what changed, why, how it was verified, and what to check. Do not shorten that to a one-line summary request, which produced two-line stubs after long runs.
