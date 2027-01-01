import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { claudeCodeSkillCatalog, createClaudeCodePermissionGate, outpostToolResultToClaude, skillCatalogInstruction } from "../ai/claude-code-session.mjs";
import { usageLimitError } from "../ai/model-fallback.mjs";
import { buildRunInstructions } from "../ai/outpost-harness.mjs";
import { toolDisplayInfo } from "../ai/pi-events.mjs";
import { buildToolCatalog, chatGrantStore, profileForRequest, withStandingGrants } from "../ai/tool-policy.mjs";
import { createClaudeEngine } from "./claude-engine.mjs";
import { createCodexEngine } from "./codex-engine.mjs";
import { createPiEngine } from "./pi-engine.mjs";
import { CloudError, HOME, cloudError } from "./e2b-provider.mjs";
import { uploadSkills } from "./skill-upload.mjs";
import { createTurnLink } from "./turn-link.mjs";

const STOP_WAIT_MS = 10_000;
const KEEP_EVERY_MS = 4 * 60_000;
const PULL_ATTEMPTS = 3;

/** Thrown when Outpost quits while a cloud turn is still working. The turn carries on and is picked up at the next start. */
export class CloudDetachedError extends Error {
  constructor() {
    super("Outpost closed while the cloud thread was working.");
    this.name = "CloudDetachedError";
    this.code = "CLOUD_DETACHED";
  }
}

/** Replaces one folder path with another in every string of a value. */
export function mapPaths(value, from, to) {
  if (typeof value === "string") return value.includes(from) ? value.replaceAll(from, to) : value;
  if (Array.isArray(value)) return value.map((item) => mapPaths(item, from, to));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapPaths(item, from, to)]));
  return value;
}

/** What differs from a thread on the Mac. */
function machineInstruction({ secretNames, setupProblem }) {
  return [
    "This thread runs on its own Linux cloud machine, not on the user's Mac. Your file and shell tools work on this machine, need no approval, and cannot see the Mac's files or apps. It has Node, Python, PHP, Composer and sudo. Install anything else you need.",
    "Outpost tools, meaning every tool beside your own file, shell and search tools, run on the user's Mac. When the Mac is offline they return an error saying so. Files those tools save stay on the Mac; generated images and sounds are also copied to ~/outpost-files here.",
    "When the turn ends, Outpost copies this folder's commits and uncommitted files to the thread's branch on the Mac, except ignored files. This machine has no Git remote and no push access. If the user asks to push or deploy, tell them to do it from their Mac after the turn ends.",
    `Saved secrets are not set here${secretNames.length ? `, except ${secretNames.join(", ")}` : ""}. Never read, print or copy ~/.outpost-claude-env, which holds the user's Claude sign-in.`,
    "Start servers and long jobs detached, for example `(nohup <command> > <log file> 2>&1 &)`, and read the log later. The machine sleeps about 10 minutes after a turn ends, which pauses them until the next message or preview visit.",
    setupProblem || "",
  ].filter(Boolean).join("\n\n");
}

/** Copies an image or sound a tool saved on the Mac to the machine, and tells the agent where it is. */
async function shareMedia(machine, result) {
  const path = result?.activity?.image?.path || result?.activity?.audio?.path;
  if (!path || typeof result !== "object") return result;
  try {
    const remote = `${HOME}/outpost-files/${basename(path).replace(/[^\w.-]/g, "-")}`;
    await machine.write(remote, await readFile(path));
    return { ...result, text: `${result.text || ""}\nA copy is on this cloud machine at ${remote}.` };
  } catch {
    return result;
  }
}

/**
 * Runs one turn of a cloud thread on the thread's machine: with Codex when
 * given the Mac's Codex `client`, with Pi when given its `modelRuntime` and
 * `credentials`, and with Claude Code otherwise. It takes and returns what
 * their local runs do, plus the cloud `service`, the thread's `worktree`, and
 * `attach` to pick up a turn already running there.
 */
export async function runCloudAgent({
  client = null, modelOption, modelRuntime = null, credentials = null, service, worktree, attach = null, request = {}, userDataPath,
  workspaceRuntime = null, mcpRuntime = null, browserRuntime = null, imageRuntime = null,
  bundledSkillsRoot = "", permissionMode, onPermissionRequest, waitForPermission, reviewPermission = null,
  onEvent = () => {}, onSession = () => {}, onLaunched = () => {}, signal, secretEnv = {}, linkOptions = {},
} = {}) {
  const { root } = worktree;
  const engine = client ? createCodexEngine({ request, client, modelOption })
    : modelRuntime ? createPiEngine({ request, modelRuntime, credentials, limitUsd: service.store.state.piLimitUsd })
      : createClaudeEngine({ request });
  const engineMcpRuntime = engine.mcpRuntime(mcpRuntime);
  const planRuntime = engine.planRuntime?.(onEvent) || null;
  const runtimes = [{ runtime: planRuntime }, { runtime: workspaceRuntime }, { runtime: engineMcpRuntime }, { runtime: browserRuntime, sequential: true }, { runtime: imageRuntime }].filter(({ runtime }) => runtime?.tools?.length);
  engine.prepare?.(runtimes);
  const outbox = [];
  let link = null;
  let detached = false;
  let launched = Boolean(attach);
  const send = (command) => (link ? link.send(command) : Boolean(outbox.push(command)));
  const reportGoalSet = (text, draft) => {
    const event = engine.goalSet(text, Date.now(), draft);
    if (event) onEvent(event);
  };
  const say = (priority) => (text, images) => {
    reportGoalSet(text);
    const prompt = mapPaths(text, root, service.store.machine(root)?.remoteRoot || root);
    return send({ type: "message", message: { ...engine.message(prompt, images), uuid: randomUUID(), priority } });
  };
  onSession({
    abort: () => {},
    steer: say("now"),
    followUp: say("next"),
    steerDelivery: engine.steerDelivery,
    /** Stops following a turn that is already on the machine. False means there is nothing to come back to. */
    detach: () => {
      if (!launched) return false;
      detached = true;
      link?.drop();
      return true;
    },
  });

  return service.exclusive(root, async () => {
    try {
      return await runTurns();
    } catch (error) {
      if (detached) throw new CloudDetachedError();
      if (signal?.aborted) throw new Error("Run stopped");
      throw error?.code ? error : cloudError(error);
    }
  });

  async function runTurns() {
    if (detached) throw new CloudDetachedError();
    if (signal?.aborted) throw new Error("Run stopped");
    const phase = (name) => onEvent({ type: "run.phase", phase: name });
    let machine;
    let record;
    let resume = "";
    let turnDir;
    let start = null;

    if (attach) {
      phase("Reconnecting to the cloud machine");
      record = service.store.machine(root);
      if (!record) throw new CloudError("This thread's cloud machine no longer exists. Send your message again to start a new one.", "MACHINE_GONE");
      turnDir = attach.turnDir;
    } else {
      const opened = await service.open(worktree, { engine, onPhase: phase, signal });
      ({ machine, record } = opened);
      await service.installRunner(machine, record);
      // The agent keeps its sessions on the machine, so an earlier one is only there if this machine made it.
      resume = engine.resumable(record);
      const remote = (value) => mapPaths(value, root, record.remoteRoot);
      const catalog = await claudeCodeSkillCatalog({ request, cwd: worktree.path, bundledSkillsRoot, skillDir: engine.skillDir(userDataPath) });
      const uploaded = await uploadSkills(machine, catalog, { root, remoteRoot: record.remoteRoot, lastKey: record.skillsKey });
      record.skillsKey = uploaded.key;
      service.store.save();
      const secretNames = Object.keys(secretEnv);
      const instructions = [
        buildRunInstructions({
          providerId: request.providerId,
          request: { ...request, browserAvailable: Boolean(browserRuntime) },
          workingDirectory: opened.remoteCwd,
          modelCatalog: request.modelCatalog,
          canEditFiles: true,
          mcpDefinitions: request.mcpDefinitions,
          mcpRuntime: engine.instructionsMcpRuntime?.(engineMcpRuntime) || engineMcpRuntime,
        }),
        ...engine.instructions({ cwd: worktree.path }),
        machineInstruction({ secretNames, setupProblem: record.setupProblem }),
        skillCatalogInstruction(uploaded.skills),
      ].filter(Boolean).join("\n\n");
      const instructionsFile = `${HOME}/.outpost/instructions.md`;
      await machine.write(instructionsFile, remote(instructions));
      start = engine.start({ record, cwd: opened.remoteCwd, instructionsFile, instructions: remote(instructions), runtimes, secretEnv, resume, remote });
      start.message.uuid = randomUUID();
      reportGoalSet(request.prompt, request.commandText);
    }

    const { remoteRoot } = record;
    const toMac = (event) => mapPaths(event, remoteRoot, root);
    let replaying = Boolean(attach);
    const adapter = engine.adapter({
      toolInfo: toolDisplayInfo(runtimes.map(({ runtime }) => runtime)),
      // Thinking is sent as pieces, so replaying it would write it twice.
      onEvent: (event) => { if (!replaying || event.type !== "thinking") onEvent(toMac(event)); },
    });
    const chatGrants = chatGrantStore(userDataPath);
    const grantKey = request.threadId || `run:${request.runId || Date.now()}`;
    const gate = createClaudeCodePermissionGate({
      profile: profileForRequest(request),
      permissionMode: permissionMode || request.permissionMode,
      catalog: buildToolCatalog({ workspace: workspaceRuntime, mcp: engineMcpRuntime, browser: browserRuntime, image: imageRuntime, plan: planRuntime }),
      cwd: worktree.path,
      rules: request.toolRules,
      grants: withStandingGrants(chatGrants.for(grantKey), request.toolGrants),
      review: reviewPermission,
      onReview: (step) => phase(step === "start" ? "Reviewing action" : "Thinking"),
      onPermissionRequest,
      waitForPermission,
    });
    let browserQueue = Promise.resolve();

    async function runTool({ id, callId, name: agentName, args }) {
      const name = engine.toolName(agentName);
      let answer;
      try {
        const entry = runtimes.find(({ runtime }) => runtime.tools.some((tool) => tool.name === name));
        if (!entry) throw new Error(`Connected tool “${name}” is unavailable.`);
        const input = toMac(args || {});
        const decision = await gate.decide(engine.gateToolName(name), input, id);
        if (!decision.allowed) throw new Error(decision.reason);
        const approval = gate.redeem(id);
        const execute = () => entry.runtime.executeTool(name, input, { signal, approvedForeground: Boolean(approval.foreground) });
        const pending = entry.sequential ? browserQueue.then(execute) : execute();
        if (entry.sequential) browserQueue = pending.catch(() => {});
        const result = await pending;
        if (result?.activity) adapter.recordActivity(name, callId, result.activity);
        answer = mapPaths(outpostToolResultToClaude(await shareMedia(link.machine(), result)), root, remoteRoot);
      } catch (error) {
        answer = { content: [{ type: "text", text: String(error?.message || error) }], isError: true };
      }
      link.send({ type: "tool_result", id, result: answer });
    }

    /** The agent's sign-in ran out mid-turn. The machine cannot renew it, so the Mac stores a new one. */
    async function renewSignIn({ id }) {
      const result = await engine.signIn(service, link.machine(), record, { renew: true }).catch(() => null);
      link.send({ type: "sign_in", id, result });
    }

    let exit = null;
    const abort = () => {
      if (!link) return;
      link.send({ type: "stop" });
      setTimeout(() => link.drop(), linkOptions.stopWaitMs || STOP_WAIT_MS).unref?.();
    };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      for (;;) {
        const missed = [];
        const sent = new Map();
        let nextInbox = 1;
        let done = new Set();
        let replayUntil = 0;
        if (attach && replaying) {
          machine = await service.connect(root).catch(() => null);
          const look = async (box) => {
            const quoted = `'${turnDir}'`;
            const { stdout } = await box.run(`ls ${quoted}/inbox | sort -n | tail -1; wc -l < ${quoted}/events.ndjson; grep -o '^{"type":"outpost.tool_done".*' ${quoted}/events.ndjson || true`);
            const [last, count, ...rest] = stdout.split("\n");
            nextInbox = (Number.parseInt(last, 10) || 0) + 1;
            replayUntil = Number(count) || 0;
            done = new Set(rest.filter(Boolean).map((line) => JSON.parse(line).id));
          };
          while (!machine && !detached && !signal?.aborted) {
            await new Promise((resolve) => setTimeout(resolve, linkOptions.retryMs || 5_000));
            machine = await service.connect(root).catch((error) => {
              if (/NotFound/i.test(error?.name || "")) throw new CloudError("This thread's cloud machine no longer exists. Send your message again to start a new one.", "MACHINE_GONE");
              return null;
            });
          }
          if (!machine) throw new Error("Run stopped");
          await look(machine);
        } else {
          turnDir = `${HOME}/.outpost/turns/${request.runId || "run"}-${Date.now().toString(36)}`;
          const turn = engine.resuming(start, resume);
          if (engine.signIn) turn.signIn = await engine.signIn(service, machine, record);
          await service.launch(machine, record, turnDir, turn);
          launched = true;
          onLaunched({ turnDir });
          phase("Thinking");
        }

        let kept = Date.now();
        link = createTurnLink({
          machine, turnDir, nextInbox, connect: () => service.connect(root), ...linkOptions,
          onConnection: (online) => phase(online ? "Thinking" : "Waiting for the cloud machine"),
          onBeat: (box) => {
            if (Date.now() - kept < KEEP_EVERY_MS) return;
            kept = Date.now();
            void service.keepWorking(root, box);
          },
          onEvent: (event, line) => {
            replaying = line <= replayUntil;
            if (event.type === "outpost.tool") {
              if (done.has(event.id)) return;
              if (!replaying) void runTool(event);
              else link.send({ type: "tool_result", id: event.id, result: { content: [{ type: "text", text: "Outpost restarted while this tool was running. Check whether it took effect before calling it again." }], isError: true } });
              return;
            }
            if (event.type === "outpost.sign_in") {
              if (!done.has(event.id)) void renewSignIn(event);
              return;
            }
            if (event.type === "outpost.missed") return missed.push(event.uuid);
            if (event.type === "outpost.exit") { exit = event; return; }
            // Late output of a stopped run is not part of the thread.
            if (!event.type?.startsWith("outpost.") && !signal?.aborted) adapter.handle(event);
          },
        });
        const deliver = link.send;
        link.send = (command) => {
          if (command.type === "message") sent.set(command.message.uuid, command.message);
          return deliver(command);
        };
        for (const command of outbox.splice(0)) link.send(command);
        if (signal?.aborted) abort();
        if (detached) link.drop();
        await link.follow();
        machine = link.machine() || machine;
        replaying = false;
        if (adapter.sessionId()) { engine.saveSession(record, adapter.sessionId()); service.store.save(); }
        if (detached) throw new CloudDetachedError();
        // A message that arrived just as the turn ended starts the next one.
        const next = missed.map((uuid) => sent.get(uuid)).filter(Boolean);
        if (signal?.aborted || !next.length || adapter.error() || !start) break;
        link = null;
        resume = adapter.sessionId();
        outbox.unshift(...next.slice(1).map((message) => ({ type: "message", message })));
        start = { ...start, message: next[0] };
      }
      if (exit) await bringBack(machine);
      if (signal?.aborted) throw new Error("Run stopped");
      const problem = adapter.error() || (exit?.code ? adapter.exitError() || exit.stderr || `${engine.label} stopped unexpectedly on the cloud machine.` : "");
      if (problem) {
        const limit = adapter.usageLimit();
        if (limit) throw usageLimitError(problem, { providerId: request.providerId, model: request.model || "", scope: limit.scope, resetsAt: limit.resetsAt });
        throw engine.signInError(problem) || new CloudError(problem, "RUN_FAILED");
      }
      return { ok: true, threadId: engine.threadId(record, adapter.sessionId()) || request.threadId || "", sessionCheckpoint: null, finalResponse: toMac(adapter.finalResponse()) };
    } finally {
      signal?.removeEventListener("abort", abort);
      chatGrants.adopt(grantKey, engine.threadId(record, adapter.sessionId()) || request.threadId || "");
      // Awaited, so it cannot undo the sign-in of the thread's next turn.
      if (!detached && machine) await engine.signOut?.(service, machine, record);
      if (!detached) void service.idle(root);
    }
  }

  /** Copies the turn's files to the Mac. A failure leaves them on the machine, and the next message tries again. */
  async function bringBack(machine) {
    onEvent({ type: "run.phase", phase: "Copying changes to your Mac" });
    const row = (detail, status) => onEvent({ type: "activity", activity: { id: `cloud-files-${randomUUID()}`, kind: "tool", label: "Copied changes from the cloud", detail, status, ...(status === "failed" ? { error: detail } : {}) } });
    for (let attempt = 1; ; attempt += 1) {
      try {
        const { savedBranch } = await service.pull(worktree, machine);
        if (savedBranch) row(`You also edited this folder on your Mac during the turn. Those edits are saved on the branch ${savedBranch}.`, "completed");
        return;
      } catch (error) {
        if (attempt < PULL_ATTEMPTS) {
          machine = await service.connect(root).catch(() => machine);
          continue;
        }
        row(`The changes are still on the cloud machine and will be copied with your next message. ${error.message}`, "failed");
        return;
      }
    }
  }
}
