import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { wrapMcpToolSearchRuntime } from "../ai/mcp-tool-search.mjs";
import { openRouterCitations } from "../ai/openrouter-search.mjs";
import { createPiEventAdapter, piImageParts, trackSteerDelivery } from "../ai/pi-events.mjs";
import { outpostAgentDir } from "../ai/pi-paths.mjs";
import { migrateProviderId, piThinkingLevel, providerLabel } from "../ai/pi-providers.mjs";
import { piSpeedTier } from "../ai/pi-speed.mjs";
import { promptWithHistory } from "../ai/run-history.mjs";
import { createPlanToolRuntime } from "../ai/run-plan.mjs";
import { mergeSearchCitations } from "../ai/search-citations.mjs";
import { OPENROUTER_WEB_SEARCH_TOOL, usesOpenRouterSearch } from "../ai/search-provider.mjs";
import { CloudError, HOME } from "./e2b-provider.mjs";

const PI_BIN = `${HOME}/.local/bin/pi`;
const PI_HOME = `${HOME}/.outpost/pi`;
const THREAD_PREFIX = "pi-cloud:";
/** Fills the key field on the machine. E2B replaces the header it ends up in. */
const PLACEHOLDER_KEY = "outpost-placeholder";
const SIGN_IN_FAILED = /\b401\b|unauthorized|(?:invalid|incorrect|missing)[^.]{0,20}api.?key|authentication_error|api key not valid/i;

/** The request header each of Pi's APIs puts the key in. Other APIs sign requests in ways E2B cannot fill in. */
const KEY_HEADERS = {
  "anthropic-messages": "x-api-key",
  "google-generative-ai": "x-goog-api-key",
  "mistral-conversations": "Authorization",
  "openai-completions": "Authorization",
  "openai-responses": "Authorization",
};
/** What `models.json` can hold. `headers` is left out because a header can carry a key. */
const MODEL_FIELDS = ["id", "name", "api", "baseUrl", "input", "inputLimits", "cost", "reasoning", "thinkingLevelMap", "promptCache", "contextWindow", "maxTokens", "samplingParams", "samplingParamsByThinkingLevel", "compat"];

const cloudSessionId = (threadId) => (String(threadId || "").startsWith(THREAD_PREFIX) ? String(threadId).slice(THREAD_PREFIX.length) : "");

let version = "";
/** The Pi this app ships with, so the machine offers the same models and speaks the same protocol. */
function piVersion() {
  version ||= JSON.parse(readFileSync(new URL("../package.json", import.meta.resolve("@earendil-works/pi-coding-agent")), "utf8")).version;
  return version;
}

/** Where a model answers and which header carries its key, or an error when E2B cannot sign its requests. */
export function piKeyTarget(model) {
  const label = providerLabel(model.provider);
  let address = null;
  try { address = new URL(model.baseUrl); } catch { /* A template or an empty address. */ }
  const header = KEY_HEADERS[model.api];
  if (!header || address?.protocol !== "https:" || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(address.hostname)) {
    throw new CloudError(`${label} models cannot run in the cloud yet. Pick another model, or run this thread on your Mac.`, "UNSUPPORTED_MODEL");
  }
  return { host: address.hostname, header };
}

/** Pi on a cloud machine, on the user's own API key. */
export function createPiEngine({ request, modelRuntime, credentials, limitUsd = 0 }) {
  const provider = migrateProviderId(request.providerId);
  const label = providerLabel(provider);
  const model = modelRuntime.getModel(provider, request.model);
  if (!model) throw new CloudError("This model is no longer available. Pick another one, then send your message again.", "MODEL_UNAVAILABLE");
  const target = piKeyTarget(model);
  const tier = piSpeedTier(model, request.speedMode);
  const prompt = (text, images) => ({ text, images: piImageParts(images) });
  return {
    id: "pi",
    label: "Pi",
    steerDelivery: "deferred",
    skillDir: (userDataPath) => `${outpostAgentDir(userDataPath)}/workspace-skills`,
    mcpRuntime: wrapMcpToolSearchRuntime,
    planRuntime: createPlanToolRuntime,
    gateToolName: (name) => name,
    toolName: (name) => name,
    instructions: () => ["Your built-in tools are read, bash, edit, write, grep and ls. Outpost and connected MCP tools sit beside them. Outpost asks the user before any Outpost tool its permission policy flags."],
    /** The saved session to resume, if this machine made it. */
    resumable: (record) => {
      const wanted = cloudSessionId(request.threadId);
      return wanted && record.pi?.sessionId === wanted ? wanted : "";
    },
    async install(machine, { onPhase }) {
      const wanted = piVersion();
      const found = await machine.run(`${PI_BIN} --version 2>/dev/null || true`);
      if (!`${found.stdout}${found.stderr}`.includes(wanted)) {
        onPhase("Installing Pi");
        const result = await machine.run(`npm install --global --no-audit --no-fund --prefix ${HOME}/.local @earendil-works/pi-coding-agent@${wanted}`, { timeoutMs: 5 * 60_000 });
        if (result.exitCode !== 0) throw new CloudError(`Could not install Pi on the cloud machine. ${result.stderr.trim().slice(-300)}`, "INSTALL_FAILED");
      }
      // The Mac's catalog can be newer than the one inside Pi, so the machine gets this model in full.
      const known = Object.fromEntries(MODEL_FIELDS.filter((field) => model[field] !== undefined).map((field) => [field, model[field]]));
      await machine.write(`${PI_HOME}/models.json`, JSON.stringify({ providers: { [provider]: { baseUrl: model.baseUrl, api: model.api, apiKey: PLACEHOLDER_KEY, models: [known] } } }));
    },
    /** Lets E2B add the key to this machine's requests to the model's provider, until `signOut`. */
    async signIn(service, machine, record) {
      const credential = await credentials.read(provider);
      // A subscription sign-in may only be used by the app it was made for.
      if (credential?.type !== "api_key" || !credential.key || credential.key.includes("sk-ant-oat")) {
        throw new CloudError(`Cloud threads need an API key for ${label}. Add one in Settings › Models, or pick another model.`, "NOT_SIGNED_IN");
      }
      await service.sharePiKey(machine, record, { provider, key: credential.key, ...target });
    },
    signOut: (service, machine, record) => service.endSigning(machine, record),
    start({ cwd, instructionsFile, runtimes, secretEnv, remote }) {
      const thinking = piThinkingLevel(model, request.reasoningEffort);
      return {
        engine: "pi",
        command: PI_BIN,
        cwd,
        args: [
          "--mode", "rpc", "--provider", provider, "--model", model.id, ...(thinking ? ["--thinking", thinking] : []),
          "--agent-dir", PI_HOME, "--session-dir", `${PI_HOME}/sessions`, "--system-prompt", instructionsFile,
          // The project's own Pi settings and extensions stay off, as on the Mac. `find` needs a program the machine lacks.
          "--no-approve", "--no-extensions", "--extension", `${HOME}/.outpost/pi-extension.mjs`, "--no-skills", "--no-mcp", "--tools", "+grep,+ls",
        ],
        // E2B adds the key by answering for the provider with its own certificate, which Node trusts only when told to.
        env: { ...secretEnv, PI_OFFLINE: "1", NODE_EXTRA_CA_CERTS: "/etc/ssl/certs/ca-certificates.crt" },
        tools: runtimes.flatMap(({ runtime, sequential }) => runtime.tools.map((tool) => ({
          name: tool.name, description: tool.description || tool.name, parameters: tool.parameters || { type: "object", properties: {} }, ...(sequential ? { sequential } : {}),
        }))),
        webSearch: usesOpenRouterSearch(provider) ? OPENROUTER_WEB_SEARCH_TOOL : null,
        serviceTier: tier || "",
        watchTier: request.speedMode === "fast",
        limitUsd,
        message: {
          ...prompt(remote(promptWithHistory(request, true)), request.images),
          freshText: remote(promptWithHistory(request, false)),
        },
      };
    },
    resuming: (start, session) => ({ ...start, sessionId: session || randomUUID(), resume: Boolean(session) }),
    message: prompt,
    goalSet: () => null,
    adapter({ toolInfo, onEvent }) {
      const adapter = createPiEventAdapter({ toolInfo, onEvent });
      const steering = trackSteerDelivery({ onEvent });
      const activities = new Map();
      let sessionId = "";
      let citations = [];
      let limit = "";
      const handlers = {
        "pi.session": (event) => { sessionId = event.sessionId; },
        "pi.limit": (event) => { steering.stop(); limit = `This message reached the $${event.limitUsd} limit for API keys in cloud threads, so it stopped. The work so far is saved. Send another message to carry on, or raise the limit in Settings › Cloud.`; },
        "pi.standard_speed": () => onEvent({ type: "run.speed_fallback", requested: "fast", actual: "standard", model: model.id, providerId: provider }),
        "pi.sources": (event) => {
          const next = mergeSearchCitations(citations, openRouterCitations(event));
          if (next.length === citations.length) return;
          citations = next;
          onEvent({ type: "citations", citations });
        },
        pi: ({ event }) => {
          steering.handle(event);
          const activity = event.type === "tool_execution_end" && activities.get(event.toolCallId);
          adapter.handle(activity ? { ...event, result: { ...event.result, details: { ...event.result?.details, activity } } } : event);
        },
      };
      return {
        handle: (event) => handlers[event.type]?.(event),
        recordActivity: (_name, callId, activity) => { activities.set(callId, activity); },
        sessionId: () => sessionId,
        error: () => limit || adapter.error(),
        exitError: () => "",
        usageLimit: () => null,
        finalResponse: () => adapter.text(),
      };
    },
    saveSession: (record, sessionId) => { record.pi = { sessionId }; },
    threadId: (_record, sessionId) => (sessionId ? `${THREAD_PREFIX}${sessionId}` : ""),
    signInError: (problem) => (SIGN_IN_FAILED.test(problem) ? new CloudError(`${label} turned down the API key for this cloud turn. Check it in Settings › Models. ${problem}`, "NOT_SIGNED_IN") : null),
  };
}
