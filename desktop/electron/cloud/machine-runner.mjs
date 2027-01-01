/**
 * Runs one turn of a cloud thread, on the cloud machine. It uses only Node
 * built-ins and the goal helper Outpost copies alongside this file.
 *
 *   node machine-runner.mjs <turn folder>
 *
 * The turn folder is the whole connection to the Mac, so the agent keeps
 * working while the Mac sleeps:
 *   start.json      written by Outpost before the turn starts
 *   events.ndjson   everything the agent reports, plus `outpost.*` lines
 *                   (tool, sign_in, tool_done, missed, exit)
 *   inbox/<n>.json  messages, tool results and Stop, in order
 *   heartbeat       touched by Outpost while it is connected
 */
import { createCodexGoals } from "./codex-goals.mjs";
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

export const OFFLINE_MESSAGE = "The user's Mac is offline, so this Outpost tool cannot run right now. Carry on with work that only needs this machine, and tell the user in your reply what still needs their Mac.";
const TICK_MS = 200;
const KILL_AFTER_MS = 5_000;
const OFFLINE_RESULT = { content: [{ type: "text", text: OFFLINE_MESSAGE }], isError: true };

/** Runs each full line of a process's output through `onLine`. */
function readLines(stream, onLine) {
  let partial = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    const lines = (partial + chunk).split("\n");
    partial = lines.pop();
    for (const line of lines) if (line.trim()) onLine(line);
  });
}

/** Claude Code in its streaming mode. Outpost tools reach it through a small MCP server on this machine. */
function runClaude({ start, turnDir, spawnProcess, record, missed, callTool, finish }) {
  /** Messages Claude Code has not answered yet. Its input closes when none are left. */
  const unanswered = [];
  let claude = null;

  async function answerMcp(message) {
    const reply = (result) => ({ jsonrpc: "2.0", id: message.id, result });
    if (message.method === "initialize") {
      return reply({ protocolVersion: message.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "outpost", version: "1.0.0" } });
    }
    if (message.method === "ping") return reply({});
    if (message.method === "tools/list") return reply({ tools: start.tools || [] });
    if (message.method === "tools/call") return reply(await callTool({ name: message.params?.name, args: message.params?.arguments || {} }));
    return { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } };
  }

  const server = createServer((request, response) => {
    if (request.method !== "POST") return response.writeHead(405).end();
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", async () => {
      try {
        const message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (message.id === undefined) return response.writeHead(202).end();
        const answer = await answerMcp(message);
        response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(answer));
      } catch {
        response.writeHead(400).end();
      }
    });
  });
  // An Outpost tool can wait a long time for the user, so Node must not cut the request off.
  server.requestTimeout = 0;

  function send(message) {
    if (!claude || claude.stdin.writableEnded) return missed(message);
    unanswered.push(message.uuid);
    claude.stdin.write(`${JSON.stringify(message)}\n`);
  }

  function handleResult(result) {
    const answered = Array.isArray(result.user_message_uuids) ? result.user_message_uuids
      : result.user_message_uuid ? [result.user_message_uuid] : unanswered.slice(0, 1);
    for (const uuid of answered) {
      const index = unanswered.indexOf(uuid);
      if (index >= 0) unanswered.splice(index, 1);
    }
    if (!unanswered.length) claude.stdin.end();
  }

  server.listen(0, "127.0.0.1", () => {
    const mcpFile = join(turnDir, "mcp.json");
    const url = `http://127.0.0.1:${server.address().port}/mcp`;
    writeFileSync(mcpFile, JSON.stringify({ mcpServers: start.tools?.length ? { outpost: { type: "http", url, alwaysLoad: true } } : {} }));
    claude = spawnProcess(start.command, [...start.args, "--mcp-config", mcpFile], { cwd: start.cwd, env: { ...process.env, ...start.env }, stdio: ["pipe", "pipe", "pipe"] });
    let stderr = "";
    const end = (code, error = "") => {
      server.closeAllConnections();
      server.close();
      finish(code, error || stderr);
    };
    claude.stdin.on("error", () => {});
    readLines(claude.stdout, (line) => {
      record(line);
      if (!line.includes('"result"')) return;
      try {
        const message = JSON.parse(line);
        if (message.type === "result") handleResult(message);
      } catch { /* Not a message. */ }
    });
    claude.stderr.setEncoding("utf8");
    claude.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-8_000); });
    claude.on("error", (error) => end(null, error.message));
    claude.on("close", (code) => end(code));
    send(start.message);
  });

  return {
    send,
    stop() {
      claude?.kill("SIGINT");
      setTimeout(() => claude?.kill("SIGKILL"), KILL_AFTER_MS).unref();
    },
  };
}

/** What the Mac draws. Command output deltas and the like would only fill the file. */
const CODEX_EVENTS = new Set([
  "thread/goal/updated", "thread/goal/cleared",
  "turn/plan/updated", "turn/completed", "item/agentMessage/delta", "item/reasoning/summaryTextDelta", "item/reasoning/textDelta",
  "item/started", "item/completed", "error",
]);

/** An Outpost tool's answer, which arrives in MCP form, as Codex takes it. */
function toCodexResult({ content = [], isError = false } = {}) {
  return {
    success: !isError,
    contentItems: content.map((item) => (item.type === "image" ? { type: "inputImage", imageUrl: `data:${item.mimeType};base64,${item.data}` } : { type: "inputText", text: item.text || "" })),
  };
}

/** Codex through `codex app-server`, one JSON-RPC message per line. Outpost tools are its dynamic tools. */
function runCodex({ start, spawnProcess, write, missed, callTool, askSignIn, finish }) {
  const pending = new Map();
  /** Messages for after the current turn. */
  const queued = [];
  let nextId = 0;
  let threadId = "";
  let turnId = "";
  /** True from the first message until Codex has nothing left to answer. */
  let open = true;
  let stopped = false;
  let stderr = "";
  // Codex will not start until its home folder exists.
  if (start.env.CODEX_HOME) mkdirSync(start.env.CODEX_HOME, { recursive: true });
  const codex = spawnProcess(start.command, start.args, { cwd: start.cwd, env: { ...process.env, ...start.env }, stdio: ["pipe", "pipe", "pipe"] });
  const post = (message) => { if (codex.stdin.writable) codex.stdin.write(`${JSON.stringify(message)}\n`); };
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    post({ id, method, params });
  });

  let ended = false;
  const end = (code, error = "") => {
    if (ended) return;
    ended = true;
    open = false;
    for (const { reject } of pending.values()) reject(new Error("Codex stopped."));
    for (const message of queued.splice(0)) missed(message);
    // A steer that was still waiting reports its message as missed first.
    setImmediate(() => finish(code, error));
  };
  /** Closing its input lets Codex finish saving the session before it exits. */
  const close = (code, error = "") => {
    if (!open) return;
    open = false;
    codex.stdin.end();
    const timer = setTimeout(() => codex.kill("SIGKILL"), KILL_AFTER_MS);
    codex.once("close", () => { clearTimeout(timer); end(code, error); });
  };
  const failed = (error) => close(1, error.message);

  const goals = createCodexGoals(request, (method, params) => write({ type: "codex", method, params }));
  async function startTurn({ input, goal, effort }) {
    turnId = "";
    goals.beginTurn(threadId, effort);
    if (goal) {
      if (!await goals.run(threadId, goal, input)) turnCompleted({ status: "completed" });
      return;
    }
    const result = await request("turn/start", { threadId, input, ...start.turn, ...(effort ? { effort } : {}) });
    turnId ||= result?.turn?.id || "";
    if (stopped) interrupt();
  }

  function interrupt() {
    if (turnId) request("turn/interrupt", { threadId, turnId }).catch(() => {});
  }

  function turnCompleted(turn = {}) {
    turnId = "";
    const next = turn.status === "completed" && !stopped ? queued.shift() : null;
    if (next) startTurn(next).catch(failed);
    else close(0);
  }

  async function answer({ method, params = {} }) {
    switch (method) {
      case "item/tool/call": return toCodexResult(await callTool({ name: params.tool, args: params.arguments || {}, callId: params.callId }));
      // The machine holds only this thread, so Codex's own shell and file tools run freely.
      case "item/commandExecution/requestApproval":
      case "item/fileChange/requestApproval": return { decision: "accept" };
      case "item/permissions/requestApproval": return { permissions: {}, scope: "turn" };
      case "mcpServer/elicitation/request": return { action: "decline", _meta: null };
      case "account/chatgptAuthTokens/refresh": return askSignIn();
      default: throw new Error(`Outpost does not support ${method}.`);
    }
  }

  readLines(codex.stdout, (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.id != null && !message.method) {
      const waiting = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) waiting?.reject(new Error(message.error.message || "Codex rejected the request."));
      else waiting?.resolve(message.result);
      return;
    }
    if (message.id != null) {
      answer(message).then((result) => post({ id: message.id, result }), (error) => post({ id: message.id, error: { code: -32000, message: error.message } }));
      return;
    }
    const { method, params = {} } = message;
    if (method === "account/rateLimits/updated") return write({ type: "codex", method, params });
    // Subagents report under their own thread.
    if (!threadId || params.threadId !== threadId) return;
    if (method === "turn/started") {
      turnId = params.turn?.id || turnId;
      if (stopped) interrupt();
    }
    goals.observe(method, params);
    if (CODEX_EVENTS.has(method)) write({ type: "codex", method, params });
    if (method === "turn/completed" && (stopped || !goals.continuing(params.turn))) turnCompleted(params.turn);
  });
  codex.stderr.setEncoding("utf8");
  codex.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-8_000); });
  codex.stdin.on("error", () => {});
  codex.on("error", (error) => end(null, error.message));
  codex.on("close", (code) => { if (open) end(code || 1, stderr); });

  (async () => {
    await request("initialize", { clientInfo: { name: "outpost", title: "Outpost", version: "cloud" }, capabilities: { experimentalApi: true } });
    post({ method: "initialized" });
    await request("account/login/start", { type: "chatgptAuthTokens", ...start.signIn });
    let thread = null;
    if (start.resume) thread = (await request("thread/resume", { threadId: start.resume, excludeTurns: true, ...start.thread }).catch(() => null))?.thread;
    const resumed = Boolean(thread);
    thread ||= (await request("thread/start", { ...start.thread, dynamicTools: start.tools })).thread;
    threadId = thread.id;
    write({ type: "codex.thread", threadId });
    // A session that could not be picked up needs the chat so far.
    await startTurn({ ...start.message, input: resumed ? start.message.input : start.message.freshInput || start.message.input });
  })().catch(failed);

  return {
    send(message) {
      if (!open || stopped) return missed(message);
      if (message.priority !== "now" || message.effort || !turnId) return queued.push(message);
      if (message.goal) return goals.run(threadId, message.goal, message.input).catch(failed);
      request("turn/steer", { threadId, expectedTurnId: turnId, input: message.input }).catch(() => {
        // The turn ended first, so the message starts the next one.
        if (!open) return missed(message);
        queued.push(message);
      });
    },
    stop() {
      stopped = true;
      goals.stop(threadId);
      interrupt();
      setTimeout(() => close(0), KILL_AFTER_MS / 2).unref();
    },
  };
}

/** What the Mac draws from Pi. Partial command output and user messages would only fill the file. */
const PI_EVENTS = new Set([
  "message_start", "message_update", "message_end", "tool_execution_start", "tool_execution_end", "queue_update",
  "auto_retry_start", "auto_retry_end", "compaction_start", "compaction_end",
]);
const PI_OUTPUT_LIMIT = 20_001;

/** A Pi event with only what the Mac uses, or null. Text keeps its place in the message, because the Mac tells parts apart by index. */
function slimPiEvent(event) {
  if (!PI_EVENTS.has(event.type)) return null;
  if (event.type === "message_start" || event.type === "message_end") {
    const { role, content = [], stopReason, errorMessage } = event.message || {};
    if (role !== "assistant") return null;
    return { type: event.type, message: { role, stopReason, errorMessage, content: content.map((part) => (part.type === "text" ? part : { type: part.type })) } };
  }
  if (event.type === "message_update") {
    const { type, contentIndex, delta, content } = event.assistantMessageEvent || {};
    if (!/^(?:text|thinking)_/.test(type || "")) return null;
    return { type: event.type, assistantMessageEvent: { type, contentIndex, delta, ...(type === "text_end" ? { content } : {}) } };
  }
  if (event.type === "tool_execution_end") {
    const { content = [], details } = event.result || {};
    return { ...event, result: { content: content.map((part) => (part.type === "text" ? { type: "text", text: String(part.text || "").slice(0, PI_OUTPUT_LIMIT) } : part)), details: { diff: details?.diff, patch: details?.patch } } };
  }
  if (event.type === "compaction_end") return { type: event.type };
  return event;
}

/** Pi in its RPC mode, one JSON message per line. Outpost tools reach it through `pi-extension.mjs`. */
function runPi({ start, turnDir, spawnProcess, write, missed, callTool, finish }) {
  /** Commands Pi has not answered yet, by id. */
  const pending = new Map();
  /** Messages Pi took, in order, to hand back any still in its queue at the end. */
  const sent = { steer: [], followUp: [] };
  let queue = { steering: [], followUp: [] };
  let nextId = 0;
  let pi = null;
  let working = true;
  let open = true;
  let ended = false;
  let stopped = false;
  let spent = 0;
  let overLimit = false;
  let stderr = "";

  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", async () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const answer = request.url === "/tool" ? await callTool(body) : write(body) || {};
        response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(answer));
      } catch {
        response.writeHead(400).end();
      }
    });
  });
  server.requestTimeout = 0;

  const command = (type, params = {}) => new Promise((resolve, reject) => {
    const id = `outpost-${++nextId}`;
    pending.set(id, { resolve, reject });
    pi.stdin.write(`${JSON.stringify({ id, type, ...params })}\n`);
  });

  const end = (code, error = "") => {
    if (ended) return;
    ended = true;
    open = false;
    for (const { reject } of pending.values()) reject(new Error("Pi stopped."));
    const left = [...sent.steer.slice(sent.steer.length - queue.steering.length), ...sent.followUp.slice(sent.followUp.length - queue.followUp.length)];
    for (const message of left) missed(message);
    server.closeAllConnections();
    server.close();
    // A message Pi had not answered reports itself as missed first.
    setImmediate(() => finish(code, error));
  };
  /** Closing its input lets Pi finish saving the session before it exits. */
  const close = (code, error = "") => {
    if (!open) return;
    open = false;
    pi.stdin.end();
    const timer = setTimeout(() => pi.kill("SIGKILL"), KILL_AFTER_MS);
    pi.once("close", () => { clearTimeout(timer); end(code, error); });
  };
  const closeWhenDone = () => { if (!working && !pending.size) close(overLimit ? 1 : 0); };

  /** Pi continues with queued messages after an abort, so the queue goes first. */
  function halt() {
    if (stopped || overLimit) for (const type of ["clear_queue", "abort"]) command(type).then(closeWhenDone, () => {});
  }

  function send(message, text = message.text) {
    if (!open || stopped || overLimit) return missed(message);
    const how = message.priority === "now" ? "steer" : "followUp";
    command("prompt", { message: text, images: message.images, streamingBehavior: how }).then((result) => {
      // Pi settles once more after every message it takes.
      if (result?.disposition !== "handled") working = true;
      if (result?.disposition === "queued") sent[how].push(message);
      closeWhenDone();
    }, (error) => {
      if (message === start.message) return close(1, error.message);
      missed(message);
      closeWhenDone();
    });
  }

  function handle(event) {
    if (event.type === "response") {
      const waiting = pending.get(event.id);
      pending.delete(event.id);
      if (event.success) waiting?.resolve(event.data);
      else waiting?.reject(new Error(event.error || "Pi rejected the request."));
      return;
    }
    if (event.type === "queue_update") queue = { steering: event.steering || [], followUp: event.followUp || [] };
    const slim = slimPiEvent(event);
    if (slim) write({ type: "pi", event: slim });
    spent += (event.type === "message_end" ? event.message?.usage : event.type === "compaction_end" ? event.result?.usage : null)?.cost?.total || 0;
    if (start.limitUsd && spent >= start.limitUsd && !overLimit && !stopped && (event.message?.stopReason === "toolUse" || event.type === "compaction_end" || queue.steering.length || queue.followUp.length)) {
      overLimit = true;
      write({ type: "pi.limit", limitUsd: start.limitUsd });
      halt();
    }
    if (event.type === "agent_settled") {
      working = false;
      closeWhenDone();
    }
  }

  server.listen(0, "127.0.0.1", () => {
    const config = join(turnDir, "pi.json");
    writeFileSync(config, JSON.stringify({ tools: start.tools, webSearch: start.webSearch, serviceTier: start.serviceTier, watchTier: start.watchTier }));
    pi = spawnProcess(start.command, [...start.args, "--session-id", start.sessionId], {
      cwd: start.cwd, stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ...start.env, OUTPOST_PI_CONFIG: config, OUTPOST_PI_URL: `http://127.0.0.1:${server.address().port}` },
    });
    pi.stdin.on("error", () => {});
    readLines(pi.stdout, (line) => {
      let event;
      try { event = JSON.parse(line); } catch { return; }
      handle(event);
    });
    pi.stderr.setEncoding("utf8");
    pi.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-8_000); });
    pi.on("error", (error) => end(null, error.message));
    pi.on("close", (code) => { if (open) end(code || 1, stderr); });
    command("get_state").then((state) => {
      write({ type: "pi.session", sessionId: state.sessionId });
      // A session that could not be picked up needs the chat so far.
      const lost = !start.resume || !state.messageCount;
      if (!stopped) send(start.message, lost ? start.message.freshText || start.message.text : start.message.text);
    }).catch(() => {});
  });

  return {
    send,
    stop() {
      stopped = true;
      if (pi) halt();
      setTimeout(() => close(0), KILL_AFTER_MS / 2).unref();
    },
  };
}

export function startTurn(turnDir, { spawnProcess = spawn, tickMs = TICK_MS, offlineAfterMs } = {}) {
  const start = JSON.parse(readFileSync(join(turnDir, "start.json"), "utf8"));
  const events = join(turnDir, "events.ndjson");
  const inbox = join(turnDir, "inbox");
  const heartbeat = join(turnDir, "heartbeat");
  const offlineTicks = Math.ceil((offlineAfterMs ?? start.offlineAfterMs ?? 45_000) / tickMs);
  mkdirSync(inbox, { recursive: true });

  const record = (line) => appendFileSync(events, `${line}\n`);
  const write = (event) => record(JSON.stringify(event));
  /** Calls waiting for the Mac, by id. */
  const waiting = new Map();
  let agent = null;
  let stopping = false;
  let nextInbox = 1;
  let lastBeat = 0;
  // Counted in ticks, not clock time: a paused machine wakes with a jumped clock but no missed ticks.
  let quietTicks = 0;

  const online = () => quietTicks < offlineTicks;

  /** Asks the Mac for something and waits. Resolves to `offline` when nobody is there to answer. */
  function askMac(event, offline) {
    if (!online()) return Promise.resolve(offline);
    const id = `tool-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve) => {
      waiting.set(id, { resolve, offline });
      write({ ...event, id });
    });
  }

  const callTool = (call) => askMac({ type: "outpost.tool", ...call }, OFFLINE_RESULT);

  async function askSignIn() {
    const answer = await askMac({ type: "outpost.sign_in" }, null);
    if (!answer?.accessToken) throw new Error("The ChatGPT sign-in for this turn ended and the user's Mac could not renew it.");
    return answer;
  }

  function answerCall(id, result) {
    const call = waiting.get(id);
    if (!call) return;
    waiting.delete(id);
    // Tells an Outpost that reconnects later not to run this call again.
    write({ type: "outpost.tool_done", id });
    call.resolve(result);
  }

  function readInbox() {
    for (;;) {
      const file = join(inbox, `${nextInbox}.json`);
      if (!existsSync(file)) return;
      let command;
      // A file still being written does not parse yet; the next tick reads it.
      try { command = JSON.parse(readFileSync(file, "utf8")); } catch { return; }
      nextInbox += 1;
      if (command.type === "message") agent.send(command.message);
      if (command.type === "stop" && !stopping) { stopping = true; agent.stop(); }
      if (command.type === "tool_result" || command.type === "sign_in") answerCall(command.id, command.result);
    }
  }

  function tick() {
    let beat = 0;
    try { beat = statSync(heartbeat).mtimeMs; } catch { /* Outpost has not connected yet. */ }
    quietTicks = beat !== lastBeat ? 0 : quietTicks + 1;
    lastBeat = beat;
    readInbox();
    if (online()) return;
    for (const [id, { offline }] of [...waiting]) answerCall(id, offline);
  }

  return new Promise((resolve) => {
    let finished = false;
    const timer = setInterval(tick, tickMs);
    const finish = (code, error = "") => {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      write({ type: "outpost.exit", code, stopped: stopping, stderr: error.slice(-4_000) });
      resolve(code);
    };
    const missed = (message) => { write({ type: "outpost.missed", uuid: message.uuid }); };
    const shared = { start, turnDir, spawnProcess, record, write, missed, callTool, askSignIn, finish };
    agent = ({ codex: runCodex, pi: runPi }[start.engine] || runClaude)(shared);
  });
}

if (process.argv[2] && import.meta.url === `file://${process.argv[1]}`) {
  const turnDir = process.argv[2];
  writeFileSync(join(turnDir, "pid"), String(process.pid));
  startTurn(turnDir).then(() => process.exit(0));
}
