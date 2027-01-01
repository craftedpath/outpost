import { fork } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { STORE_NAME } from "../../src/appIdentity.js";
import { acpImageParts } from "../../src/composerAttachments.js";
import { isFolderRun } from "../code/code-mode.mjs";
import { claudeCodeSkillCatalog, createClaudeCodePermissionGate, repositoryInstructions, skillCatalogInstruction } from "./claude-code-session.mjs";
import { wrapMcpToolSearchRuntime } from "./mcp-tool-search.mjs";
import { buildRunInstructions } from "./outpost-harness.mjs";
import { promptWithHistory } from "./run-history.mjs";
import { shellSandboxAvailable } from "./shell-sandbox.mjs";
import { buildToolCatalog, chatGrantStore, profileForRequest, scheduledRunPolicy, shellSandboxRequested, withStandingGrants } from "./tool-policy.mjs";
import { startOutpostTools } from "./antigravity-tools.mjs";

export function grokWorker(input, { signal, onSession, receive }) {
  signal.throwIfAborted();
  const child = fork(new URL("./grok-worker.mjs", import.meta.url), [], {
    cwd: input.cwd, execArgv: [], stdio: ["ignore", "ignore", "ignore", "ipc"],
    env: { HOME: dirname(input.cwd), PATH: process.env.PATH, TMPDIR: process.env.TMPDIR,
      ELECTRON_RUN_AS_NODE: "1", OUTPOST_GROK_WORKER: "1" },
  });
  const pending = new Map();
  let canceled = false;
  const cancel = () => {
    if (canceled) return;
    canceled = true;
    if (child.connected) child.send({ type: "cancel" });
    setTimeout(() => child.kill(), 2000).unref();
  };
  signal.addEventListener("abort", cancel, { once: true });
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.once("exit", () => reject(signal.reason || new Error("Grok Build stopped before completing the turn.")));
    child.on("message", message => {
      if (message.type === "finished") resolve(message.result);
      else if (message.type === "failed") reject(new Error(message.detail));
      else if (message.type === "ack") {
        pending.get(message.id)?.(message.accepted);
        pending.delete(message.id);
      } else receive(message);
    });
    onSession({
      abort: cancel,
      steer(text, images) {
        if (!child.connected || signal.aborted || images?.length) return false;
        return new Promise(done => {
          const id = randomUUID();
          pending.set(id, done);
          child.send({ type: "steer", id, text });
        });
      },
    });
    child.send({ type: "start", input });
  }).finally(() => {
    signal.removeEventListener("abort", cancel);
    for (const done of pending.values()) done(false);
    child.kill();
  });
}

export async function runGrokAgent({
  request, workingDirectory, userDataPath, apiKey, model, workspaceRuntime, mcpRuntime, browserRuntime, imageRuntime,
  bundledSkillsRoot, permissionMode, onPermissionRequest, waitForPermission, reviewPermission, onEvent, secretEnv, secretRedactor,
  onSession, signal, runWorker = grokWorker,
}) {
  const cwd = await realpath(workingDirectory);
  const root = join(userDataPath, "grok-build");
  const scope = createHash("sha256").update(JSON.stringify([apiKey, cwd])).digest("hex");
  const home = join(root, scope);
  const scratch = join(home, "workspace");
  await mkdir(scratch, { recursive: true, mode: 0o700 });
  const skills = await claudeCodeSkillCatalog({ request, cwd, bundledSkillsRoot, skillDir: join(root, "skills") });
  const protectedPaths = await Promise.all([
    home, join(userDataPath, STORE_NAME + ".json"), join(userDataPath, "pi", "auth.json"),
    join(userDataPath, "codex", "auth.json"), join(userDataPath, "antigravity-cli", ".gemini"),
    join(homedir(), ".codex", "auth.json"), join(homedir(), ".claude", ".credentials.json"),
    join(homedir(), ".cursor", "sdk"), join(homedir(), ".grok"),
  ].map(path => realpath(path).catch(() => path)));
  const sandboxed = shellSandboxRequested(request) && shellSandboxAvailable();
  const grants = chatGrantStore(userDataPath);
  const grantKey = request.threadId || "run:" + request.runId;
  const mcp = wrapMcpToolSearchRuntime(mcpRuntime);
  const controller = new AbortController();
  const turn = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const gate = createClaudeCodePermissionGate({
    profile: profileForRequest(request), permissionMode, cwd, protectedPaths, sandboxed,
    readRoots: [bundledSkillsRoot, ...skills.map(skill => dirname(skill.file))].filter(Boolean),
    catalog: buildToolCatalog({ workspace: workspaceRuntime, mcp, browser: browserRuntime, image: imageRuntime }),
    rules: request.toolRules, grants: withStandingGrants(grants.for(grantKey), request.toolGrants),
    scheduled: scheduledRunPolicy(request), review: reviewPermission, onPermissionRequest,
    waitForPermission: prompt => waitForPermission(prompt, turn),
    onReview: phase => onEvent({ type: "run.phase", phase: phase === "start" ? "Reviewing action" : "Thinking" }),
  });
  const messages = [];
  let current, threadId;
  const host = await startOutpostTools({
    cwd, runtimes: [workspaceRuntime, mcp, browserRuntime, imageRuntime], gate, sandboxed, protectedPaths,
    signal: turn, secretEnv, secretRedactor,
    onEvent(event) {
      if (event.type === "activity") current = null;
      onEvent(event);
    },
  });
  const text = () => messages.map(item => item.text).join("\n\n");
  function receive(message) {
    if (turn.aborted) return;
    if (message.type === "opened") {
      threadId = "grok-build:" + message.id;
      onEvent({ type: "thread.started", threadId });
    }
    if (message.type === "boundary") current = null;
    if (message.type !== "text" || !message.text) return;
    if (!current) {
      current = { id: randomUUID(), type: "message", text: "", startedAt: Date.now() };
      messages.push(current);
    }
    current.text += message.text;
    onEvent({ type: "run.item", item: { ...current, phase: "progress" } });
    onEvent({ type: "agent.message", text: text(), status: "item.updated" });
  }
  try {
    const instructions = [
      buildRunInstructions({
        providerId: "grok-build", request: { ...request, browserAvailable: Boolean(browserRuntime) },
        workingDirectory: cwd, modelCatalog: request.modelCatalog, canEditFiles: true,
        mcpRuntime: mcp, mcpDefinitions: request.mcpDefinitions,
      }),
      "Use the outpost MCP server for all actions including read, write, edit, bash, ls, find and grep. Its working folder is " + cwd,
      isFolderRun(request) && repositoryInstructions(cwd), skillCatalogInstruction(skills),
    ].filter(Boolean).join("\n\n");
    const { url, headers } = host.definition;
    const result = await runWorker({
      apiKey, model, instructions, cwd: scratch, storePath: join(home, "sessions"),
      previous: !request.branchOrigin && !request.rewind && request.threadId?.startsWith("grok-build:")
        ? request.threadId.slice("grok-build:".length) : "",
      server: { type: "http", url, headers: Object.fromEntries(headers.map(h => [h.name, h.value])), skills: "disabled" },
      prompt: request.prompt, contextPrompt: promptWithHistory(request, false),
      images: acpImageParts(request.images).map(({ data, mimeType }) => ({ data, mimeType })),
    }, { signal: turn, onSession, receive });
    turn.throwIfAborted();
    if (!current && result?.trim()) receive({ type: "text", text: result });
    if (!current?.text.trim()) throw new Error("Grok Build finished without a reply.");
    onEvent({ type: "run.item", item: { ...current, phase: "final" } });
    return { threadId, finalResponse: text(), sessionCheckpoint: null };
  } finally {
    controller.abort();
    await host.close();
    if (threadId) grants.adopt(grantKey, threadId);
  }
}
