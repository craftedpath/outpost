import { join } from "node:path";
import { codexEffort, codexHomeDir, codexServiceTier, codexThreadId, codexToolSignature, parseCodexThreadId } from "../ai/codex-provider.mjs";
import { codexDynamicTools, codexMcpRuntimeForInstructions, codexThreadConfig, codexToolNameMap, codexUserInput, createCodexEventAdapter } from "../ai/codex-session.mjs";
import { wrapMcpToolSearchRuntime } from "../ai/mcp-tool-search.mjs";
import { promptWithHistory } from "../ai/run-history.mjs";
import { tokenClaims } from "./codex-placeholder.mjs";
import { CloudError, HOME } from "./e2b-provider.mjs";

const CODEX_HOME = `${HOME}/.outpost/codex`;
const CODEX_BIN = `${HOME}/.local/bin/codex`;
const RENEW_WITHIN_MS = 24 * 60 * 60_000;
const SIGN_IN_FAILED = /401|unauthorized|token (?:has )?expired|sign-in for this turn ended|not signed in|authentication/i;

/**
 * A temporary ChatGPT access token from the Codex on this Mac, for cloud
 * turns. Codex hands it out over its app server, so Outpost never
 * opens its sign-in file. The token that renews the sign-in stays on the Mac:
 * OpenAI allows only one machine to use it.
 */
export async function readCodexSignIn(client, { renew = false, now = Date.now } = {}) {
  const read = async (refreshToken) => {
    const status = await client.request("getAuthStatus", { includeToken: true, refreshToken });
    return status?.authMethod === "chatgpt" ? status.authToken || "" : "";
  };
  let token = await read(renew);
  if (token && !renew && (tokenClaims(token).exp || 0) * 1000 - now() < RENEW_WITHIN_MS) token = await read(true);
  const account = tokenClaims(token)["https://api.openai.com/auth"] || {};
  if (!token || !account.chatgpt_account_id) throw new CloudError("Sign in with ChatGPT in Settings › Models first. Cloud threads use that sign-in.", "NOT_SIGNED_IN");
  return { accessToken: token, chatgptAccountId: account.chatgpt_account_id, chatgptPlanType: account.chatgpt_plan_type || null };
}

/** Codex on a cloud machine, on the user's ChatGPT plan. */
export function createCodexEngine({ request, client, modelOption = {} }) {
  let names = new Map();
  let signature = "";
  /** Codex fixes a session's tools when it starts, so the names decide whether one can be resumed. */
  const prepare = (runtimes) => {
    names = codexToolNameMap(runtimes);
    signature = codexToolSignature([...names.keys()]);
  };
  return {
    id: "codex",
    label: "Codex",
    skillDir: (userDataPath) => join(codexHomeDir(userDataPath), "orbit-skills"),
    mcpRuntime: wrapMcpToolSearchRuntime,
    instructionsMcpRuntime: codexMcpRuntimeForInstructions,
    prepare,
    gateToolName: (name) => name,
    toolName: (name) => names.get(name) || name,
    instructions: () => [
      "You are running inside Outpost on Codex. Outpost's workspace, browser, and connected MCP tools are available as functions beside your shell and patch tools. Outpost asks the user before any Outpost tool its permission policy flags.",
    ],
    resumable: (record) => {
      const wanted = parseCodexThreadId(request.threadId);
      return wanted.sessionId && record.codex?.sessionId === wanted.sessionId && wanted.toolSignature === signature ? wanted.sessionId : "";
    },
    /** Puts the Mac's Codex version on the machine, so both offer the same models and speak the same protocol. */
    async install(machine, { onPhase }) {
      const version = String((await client.start())?.userAgent || "").match(/\/(\d+\.\d+\.\d+)/)?.[1] || "latest";
      const found = await machine.run(`${CODEX_BIN} --version 2>/dev/null || true`);
      if (version === "latest" ? found.stdout.trim() : found.stdout.trim().endsWith(` ${version}`)) return;
      onPhase("Installing Codex");
      const result = await machine.run(`npm install --global --no-audit --no-fund --prefix ${HOME}/.local @openai/codex@${version}`, { timeoutMs: 5 * 60_000 });
      if (result.exitCode !== 0) throw new CloudError(`Could not install Codex on the cloud machine. ${result.stderr.trim().slice(-300)}`, "INSTALL_FAILED");
    },
    signIn: async (service, machine, record, options) => service.shareCodexSignIn(machine, record, await readCodexSignIn(client, options)),
    start({ record, cwd, instructions, runtimes, secretEnv, remote }) {
      // Kept with the machine, because the tools can differ by the time a restarted Outpost picks this turn up.
      record.codex = { ...record.codex, signature };
      const effort = codexEffort(request.reasoningEffort, modelOption);
      const serviceTier = codexServiceTier(request.speedMode, modelOption);
      return {
        engine: "codex",
        command: CODEX_BIN,
        cwd,
        args: ["app-server"],
        env: { ...secretEnv, CODEX_HOME },
        tools: codexDynamicTools(runtimes),
        thread: {
          model: request.model || null,
          cwd,
          // The machine holds only this thread, so Codex's own shell and file tools run freely. Outpost tools are checked on the Mac.
          approvalPolicy: "never",
          sandbox: "danger-full-access",
          // Images come from Outpost's own tool, which saves them on the Mac and copies them here.
          config: codexThreadConfig({ nativeImages: false }),
          developerInstructions: instructions,
        },
        turn: { ...(request.model ? { model: request.model } : {}), ...(effort ? { effort } : {}), summary: "auto", ...(serviceTier ? { serviceTierForTurn: serviceTier } : {}) },
        message: {
          input: codexUserInput(remote(promptWithHistory(request, true)), request.images),
          freshInput: codexUserInput(remote(promptWithHistory(request, false)), request.images),
        },
      };
    },
    resuming: (start, session) => ({ ...start, resume: session || "" }),
    message: (text, images) => ({ input: codexUserInput(text, images) }),
    goalSet: () => null,
    adapter({ toolInfo, onEvent }) {
      const adapter = createCodexEventAdapter({ toolInfo, onEvent, outpostToolName: (name) => names.get(name) || name });
      let sessionId = "";
      return {
        handle(event) {
          if (event.type === "codex.thread") { sessionId = event.threadId; return; }
          if (event.type !== "codex") return;
          if (event.method === "account/rateLimits/updated") adapter.observeRateLimits(event.params.rateLimits);
          else adapter.handle(event.method, event.params).catch(() => {});
        },
        recordActivity: (_name, callId, activity) => adapter.recordActivity(callId, activity),
        sessionId: () => sessionId,
        error: () => adapter.error(),
        exitError: () => "",
        usageLimit: () => adapter.usageLimit(),
        finalResponse: () => adapter.text(),
      };
    },
    saveSession: (record, sessionId) => { record.codex = { ...record.codex, sessionId }; },
    threadId: (record, sessionId) => codexThreadId(sessionId, record?.codex?.signature),
    signInError: (problem) => (SIGN_IN_FAILED.test(problem) ? new CloudError(`ChatGPT turned down the sign-in for this cloud turn. Check Settings › Models, then send your message again. ${problem}`, "NOT_SIGNED_IN") : null),
  };
}
