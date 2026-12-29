import {
  BUILTIN_TOOLS, OUTPOST_MCP_SERVER, claudeCodeDir, claudeCodeGoalCommand, claudeCodeGoalSetEvent, claudeCodePromptText,
  createClaudeCodeEventAdapter, repositoryInstructions, userMessage,
} from "../ai/claude-code-session.mjs";
import { claudeCodeEffort, claudeCodeModel, claudeCodeSessionId, claudeCodeThreadId } from "../ai/claude-code-provider.mjs";
import { join } from "node:path";
import { CloudError, HOME } from "./e2b-provider.mjs";

const TOOL_PREFIX = `mcp__${OUTPOST_MCP_SERVER}__`;
const SIGN_IN_FAILED = /invalid (bearer|api key)|oauth token|authentication_error|please run \/login|not logged in|failed to authenticate/i;

/** Claude Code on a cloud machine, signed in by the user on the machine itself. */
export function createClaudeEngine({ request }) {
  return {
    id: "claude",
    label: "Claude Code",
    skillDir: (userDataPath) => join(claudeCodeDir(userDataPath), "workspace-skills"),
    mcpRuntime: (runtime) => runtime,
    gateToolName: (name) => `${TOOL_PREFIX}${name}`,
    toolName: (name) => name,
    instructions: ({ cwd }) => [
      `You are running inside Outpost on Claude Code. Your built-in tools are ${BUILTIN_TOOLS.join(", ")}. Outpost tools and connected MCP tools are named ${TOOL_PREFIX}<tool>. Outpost asks the user before any Outpost tool its permission policy flags.`,
      "Background Bash tasks are off.",
      repositoryInstructions(cwd),
    ],
    /** The saved session to resume, if this machine made it. */
    resumable: (record) => {
      const wanted = claudeCodeSessionId(request.threadId);
      return wanted && record.sessionId === wanted ? wanted : "";
    },
    install: async () => {},
    signIn: null,
    start({ cwd, instructionsFile, runtimes, secretEnv, resume, remote }) {
      return {
        engine: "claude",
        command: `${HOME}/.local/bin/claude`,
        cwd,
        args: [
          "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
          // The machine holds only this thread, so its own file and shell tools run freely. Outpost tools are checked on the Mac.
          "--permission-mode", "bypassPermissions", "--strict-mcp-config", "--setting-sources=", `--tools=${BUILTIN_TOOLS.join(",")}`,
          "--append-system-prompt-file", instructionsFile,
          ...(claudeCodeModel(request.model) ? ["--model", claudeCodeModel(request.model)] : []),
          ...(claudeCodeEffort(request.reasoningEffort) ? ["--effort", claudeCodeEffort(request.reasoningEffort)] : []),
        ],
        env: { ...secretEnv, MCP_TOOL_TIMEOUT: String(24 * 60 * 60_000), CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
        tools: runtimes.flatMap(({ runtime }) => runtime.tools.map((tool) => ({ name: tool.name, description: tool.description || tool.name, inputSchema: tool.parameters || { type: "object", properties: {} } }))),
        message: userMessage(remote(claudeCodePromptText(request, Boolean(resume))), request.images),
      };
    },
    resuming: (start, session) => (session ? { ...start, args: [...start.args, "--resume", session] } : start),
    message: (text, images) => userMessage(claudeCodeGoalCommand(text) || text, images),
    goalSet: claudeCodeGoalSetEvent,
    adapter({ toolInfo, onEvent }) {
      const adapter = createClaudeCodeEventAdapter({ toolInfo, onEvent });
      return {
        handle: (event) => adapter.handle(event),
        recordActivity(name, _callId, activity) {
          const id = adapter.pendingToolUse(`${TOOL_PREFIX}${name}`);
          if (id) adapter.recordActivity(id, activity);
        },
        sessionId: () => adapter.sessionId(),
        error: () => adapter.error(),
        exitError: () => adapter.apiError(),
        usageLimit: () => adapter.usageLimit(),
        finalResponse: () => adapter.finalResponse(),
      };
    },
    saveSession: (record, sessionId) => { record.sessionId = sessionId; },
    threadId: (_record, sessionId) => claudeCodeThreadId(sessionId),
    signInError: (problem) => (SIGN_IN_FAILED.test(problem) ? new CloudError("Claude turned down the sign-in saved for cloud threads. Sign in again in Settings › Cloud.", "NOT_SIGNED_IN") : null),
  };
}
