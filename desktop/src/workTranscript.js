import { WORKSPACE_MCP_NAME } from "./appIdentity.js";
import { replaceCanvasBlocks } from "./markdownInlineCanvas.js";
import { classifyProgressActivity } from "./progressJournal.js";

export const THINKING_PHRASES = ["Mulling it over...", "Connecting the dots...", "Thinking it through...", "Pondering the possibilities..."];

export function createWorkMessage(runId, now = Date.now()) {
  return {
    id: `stream-${runId}`, runId, author: "bot", text: "", time: "Now",
    work: { startedAt: now, updatedAt: now, status: "working", phase: "Thinking", thinkingIndex: [...runId].reduce((value, character) => (value * 31 + character.charCodeAt(0)) >>> 0, 0) % THINKING_PHRASES.length, items: [] },
  };
}

/**
 * Whether a run starting from this queued message gets a work transcript.
 * Hidden relay turns do too: the run that continues after an ask_user answer
 * or a connector install is the agent's own work in the thread, and a steer
 * can only split a run that has a transcript. Group replies and delegated
 * runs keep their plain stream message.
 */
export function runShowsWorkTranscript(message) {
  return Boolean(message) && !message.handoff && !message.groupChatId && !message.mentionJobs?.length;
}

export function workFinalText(message) {
  if (!message?.work) return String(message?.text || "");
  return message.work.items.filter((item) => item.type === "message" && item.phase === "final")
    .map((item) => item.text).filter(Boolean).join("\n\n");
}

export function chatTranscriptMarkdown(conversation, title = "", agentName = "Outpost") {
  const name = String(title || conversation?.name || "Chat").trim() || "Chat";
  const lines = [`# ${name}`, ""];
  for (const message of conversation?.messages || []) {
    if (message?.author === "user") {
      const text = String(message.text || "").trim();
      if (!text) continue;
      lines.push("**You**", "", text, "");
    } else if (message?.author === "bot") {
      const text = String(message.text || workFinalText(message) || "").trim();
      if (!text) continue;
      lines.push(`**${agentName}**`, "", text, "");
    }
  }
  return lines.join("\n").trimEnd() + "\n";
}

/**
 * Settles the work shown so far when the user steers: a trailing reply becomes
 * that segment's answer, and the segment stops presenting as live.
 */
export function settleSteeredWork(work, now = Date.now()) {
  const last = work.items.findLast((item) => item.type !== "canvas");
  const items = last?.type === "message" && last.text
    ? work.items.map((entry) => entry === last ? { ...entry, phase: "final" } : entry.phase === "final" ? { ...entry, phase: "progress" } : entry)
    : work.items;
  return { ...work, plan: undefined, items, status: "steered", streamingText: false, endedAt: now, updatedAt: now };
}

// A steer splits the transcript, but the run still owns a single live checklist.
function continuedWorkMessage(message, now) {
  const next = createWorkMessage(message.runId, now);
  next.steerTextBase = String(message.streamText || message.steerTextBase || message.text || "");
  if (message.work.plan) next.work.plan = message.work.plan;
  if (message.work.persistentSince) next.work.persistentSince = message.work.persistentSince;
  return next;
}

/**
 * Splits a live run at the point the user steered it. The work so far keeps
 * its place under a settled id, the steer prompt follows it, and later events
 * stream into a fresh `stream-<runId>` message below the prompt. Returns null
 * when the run has nothing visible yet, so the prompt can simply sit above it.
 */
export function steerWorkTranscript(conversation, runId, userMessage, now = Date.now()) {
  const id = `stream-${runId}`;
  const index = conversation.messages.findIndex((item) => item.id === id);
  const message = conversation.messages[index];
  if (!message?.work?.items.length) return null;
  const segment = conversation.messages.filter((item) => item.work && item.runId === runId).length;
  const settled = { ...message, id: `${id}-steer-${segment}`, work: settleSteeredWork(message.work, now) };
  const live = continuedWorkMessage(message, now);
  return {
    ...conversation,
    messages: [...conversation.messages.slice(0, index), settled, userMessage, live, ...conversation.messages.slice(index + 1)],
  };
}

/**
 * Pi holds a steer until the current turn and its tools finish. The prompt
 * waits at the end of the thread while the run keeps streaming above it; when
 * Pi delivers it, the work so far settles and later output streams below it.
 */
export function deliverPendingSteer(conversation, runId, now = Date.now()) {
  const pending = conversation.messages.find((item) => item.steerPending && item.runId === runId);
  if (!pending) return conversation;
  const id = `stream-${runId}`;
  const live = conversation.messages.find((item) => item.id === id && item.work);
  const delivered = { ...pending, steerPending: false };
  delete delivered.steerMessage;
  if (!live) return { ...conversation, messages: conversation.messages.map((item) => item === pending ? delivered : item) };
  const segment = conversation.messages.filter((item) => item.work && item.runId === runId).length;
  const next = live.work.items.length
    ? continuedWorkMessage(live, now)
    : live;
  const messages = conversation.messages.flatMap((item) => {
    if (item === live) return live.work.items.length ? [{ ...live, id: `${id}-steer-${segment}`, work: settleSteeredWork(live.work, now) }] : [];
    if (item === pending) return [delivered, next];
    return [item];
  });
  return { ...conversation, messages };
}

/**
 * Steers the run never picked up go back to the front of the queue, marked
 * `steered` so they send on their own once the response ends.
 */
export function requeueUndeliveredSteers(conversation, runId) {
  const pending = conversation.messages.filter((item) => item.steerPending && item.runId === runId);
  if (!pending.length) return conversation;
  return {
    ...conversation,
    messages: conversation.messages.filter((item) => !pending.includes(item)),
    messageQueue: [...pending.map((item) => item.steerMessage && { ...item.steerMessage, steered: true }).filter(Boolean), ...(conversation.messageQueue || [])],
  };
}

/** Strips reply text that belongs to segments settled by an earlier steer. */
export function steeredReplyText(message, text) {
  const base = String(message?.steerTextBase || "");
  const value = String(text || "");
  return base && value.startsWith(base) ? value.slice(base.length).trimStart() : value;
}

/**
 * Swaps fixed inline canvas blocks into every message of a run: the reply
 * text, the streamed text, and each utterance in its work history. Main sends
 * this before run.completed when it repaired a block that failed its check.
 */
export function reviseRunReply(conversation, runId, replacements = []) {
  if (!runId || !Array.isArray(replacements) || !replacements.length) return conversation;
  const revise = (value) => (typeof value === "string" ? replaceCanvasBlocks(value, replacements) : value);
  let changed = false;
  const messages = conversation.messages.map((message) => {
    const owned = message.runId === runId || message.id === `stream-${runId}` || message.id === `group-stream-${runId}`;
    if (!owned) return message;
    const next = {
      ...message,
      text: revise(message.text),
      ...(message.streamText !== undefined ? { streamText: revise(message.streamText) } : {}),
      ...(message.work ? { work: { ...message.work, items: message.work.items.map((item) => (item.type === "message" ? { ...item, text: revise(item.text) } : item)) } } : {}),
    };
    changed = true;
    return next;
  });
  return changed ? { ...conversation, messages } : conversation;
}

export const TOOL_DETAIL_LIMIT = 4_000;
export const TOOL_OUTPUT_LIMIT = 20_000;

function clipToolField(value, limit) {
  if (typeof value !== "string" || value.length <= limit) return value;
  return `${value.slice(0, limit)}\n…`;
}

function boundWorkItem(item) {
  if (!item || item.type !== "tool") return item;
  const detail = clipToolField(item.detail, TOOL_DETAIL_LIMIT);
  const output = clipToolField(item.output, TOOL_OUTPUT_LIMIT);
  const diff = clipToolField(item.diff, TOOL_OUTPUT_LIMIT);
  if (detail === item.detail && output === item.output && diff === item.diff) return item;
  return { ...item, detail, output, diff };
}

export function updateWorkTranscript(conversation, event, now = Date.now()) {
  if (event.type === "run.reply.revised") return reviseRunReply(conversation, event.runId, event.replacements);
  const id = `stream-${event.runId}`;
  const incoming = event.type === "run.item" ? event.item : event.type === "activity" ? event.activity : null;
  // Output for an item that began before a steer keeps updating its own segment.
  const settled = incoming?.id && conversation.messages.find((item) => item.id !== id && item.work && item.runId === event.runId && item.work.items.some((entry) => entry.id === incoming.id));
  if (settled) {
    const items = settled.work.items.map((entry) => entry.id === incoming.id ? boundWorkItem({ ...entry, ...incoming, type: entry.type }) : entry);
    return { ...conversation, messages: conversation.messages.map((entry) => entry === settled ? { ...entry, work: { ...settled.work, items } } : entry) };
  }
  const message = conversation.messages.find((item) => item.id === id);
  if (!message?.work) return conversation;
  const work = { ...message.work, updatedAt: now };
  if (event.type === "run.persistent") work.persistentSince = event.since;
  if (event.type === "run.model_fallback") delete work.persistentSince;
  if (event.type === "run.plan") {
    work.plan = { steps: event.steps };
    work.streamingText = false;
    work.phase = "Thinking";
  }
  let item;
  if (event.type === "run.item") item = event.item;
  if (event.type === "activity" && event.activity?.id) {
    item = { ...event.activity, type: "tool" };
    work.phase = "Thinking";
  }
  if (item?.type === "message" && item.text) work.streamingText = true;
  if (["activity", "run.phase", "tool.permission", "prompt.choice", "prompt.secret", "run.completed", "run.failed"].includes(event.type)) work.streamingText = false;
  if (item) {
    const existing = work.items.find((entry) => entry.id === item.id);
    if (!existing && item.type === "message") {
      work.items = work.items.map((entry) => entry.phase === "final" ? { ...entry, phase: "progress" } : entry);
    }
    const next = boundWorkItem({ startedAt: now, ...existing, ...item });
    work.items = existing ? work.items.map((entry) => entry.id === item.id ? next : entry) : [...work.items, next];
  }
  if (event.type === "run.phase") work.phase = event.phase;
  if ((event.type === "run.phase" && event.phase === "Thinking") || (event.type === "activity" && ["completed", "failed"].includes(event.activity?.status))) {
    work.thinkingIndex = ((work.thinkingIndex || 0) + 1) % THINKING_PHRASES.length;
  }
  if (event.type === "tool.permission") work.phase = "Waiting for approval";
  if (event.type === "prompt.choice" || event.type === "prompt.secret") work.phase = "Waiting for your response";
  if (event.type === "run.completed" || event.type === "run.failed") {
    work.status = event.type === "run.completed" ? "completed" : event.error === "Run stopped" ? "stopped" : "failed";
    work.endedAt = now;
    if (event.type === "run.completed" && event.sessionCheckpoint) work.sessionCheckpoint = event.sessionCheckpoint;
    if (event.fileCheckpoint) work.fileCheckpoint = event.fileCheckpoint;
    work.error = event.type === "run.failed" ? String(event.error || "The response was interrupted.") : "";
    work.items = work.items.map((entry) => entry.type === "tool" && entry.status === "in_progress"
      ? { ...entry, status: "interrupted" } : entry);
    // Legacy event producers have no utterance boundaries. Keep their answer visible.
    const fallbackText = message.steerTextBase ? steeredReplyText(message, event.finalResponse || message.text) : event.finalResponse || message.text;
    if (!work.items.some((entry) => entry.type === "message") && fallbackText) {
      work.items = [...work.items, { id: "final", type: "message", phase: "final", text: fallbackText, startedAt: now }];
    }
  }
  return { ...conversation, messages: conversation.messages.map((entry) => entry.id === id ? { ...entry, work } : entry) };
}

/**
 * The work history in order: progress commentary, and runs of tool calls. Image
 * views form their own runs, so "Viewed 2 images" can open to thumbnails.
 */
export function workHistoryGroups(work) {
  const groups = [];
  for (const item of work?.items || []) {
    if (item.type === "message") {
      if (item.phase !== "final" && item.text) groups.push(item);
    } else if (item.type === "tool") {
      const type = isAgentItem(item) ? "agents" : isImageView(item) ? "images" : "tools";
      const last = groups.at(-1);
      if (last?.type === type) last.items.push(item);
      else groups.push({ id: item.id, type, items: [item] });
    }
  }
  return groups;
}

/**
 * The work history split around what the run made, so each output shows where
 * it happened instead of after the whole turn: `history` chunks of work items,
 * `images` for one batch of `generate_image` calls, and `canvas` for a canvas
 * the run presented. A batch starts at its first call and takes later calls
 * until the agent says something or presents a canvas, so two rounds of
 * pictures become two galleries. Tool calls inside a batch do not split it,
 * and the calls themselves show only in their gallery.
 * `imageCalls` come from `generatedImageCalls(work)`.
 * `sounds` holds finished `generate_sound` calls made in a row; one still
 * running or failed stays a history row, since there is nothing to play.
 *
 * @returns {Array<{ type: "history", id: string, items: object[] } | { type: "images", id: string, calls: object[] } | { type: "sounds", id: string, items: object[] } | { type: "canvas", id: string, messageId: string }>}
 */
export function workTimeline(work, imageCalls = []) {
  const callsById = new Map(imageCalls.map((call) => [call.id, call]));
  const timeline = [];
  let pending = [];
  let batch = null;
  const flush = () => {
    if (pending.length) timeline.push({ type: "history", id: `history-${pending[0].id}`, items: pending });
    pending = [];
  };
  for (const item of work?.items || []) {
    if (item.type === "canvas") {
      flush();
      batch = null;
      if (item.messageId) timeline.push({ type: "canvas", id: item.id, messageId: item.messageId });
      continue;
    }
    if (item.type === "message" && String(item.text || "").trim()) batch = null;
    if (item.type === "tool" && item.audio?.path) {
      const last = pending.length ? null : timeline.at(-1);
      flush();
      batch = null;
      if (last?.type === "sounds") last.items.push(item);
      else timeline.push({ type: "sounds", id: `sounds-${item.id}`, items: [item] });
      continue;
    }
    const call = item.type === "tool" ? callsById.get(item.id) : null;
    // The gallery shows each call and its status, so the call has no history row of its own.
    if (!call) {
      pending.push(item);
      continue;
    }
    if (batch) {
      batch.calls.push(call);
      continue;
    }
    flush();
    batch = { type: "images", id: `images-${item.id}`, calls: [call] };
    timeline.push(batch);
  }
  flush();
  return timeline;
}

/**
 * Shows a canvas card inside the run's live work transcript, at the point
 * the agent presented it. A replaced canvas keeps one card, so the reference
 * moves from wherever it was to the newest presentation. Runs without a work
 * transcript, such as group replies, keep the standalone card.
 */
export function placeCanvasInWork(conversation, runId, canvasMessageId, now = Date.now()) {
  const id = `stream-${runId}`;
  const live = runId && canvasMessageId ? conversation.messages.find((item) => item.id === id && item.work) : null;
  if (!live) return conversation;
  const isReference = (item) => item.type === "canvas" && item.messageId === canvasMessageId;
  return {
    ...conversation,
    messages: conversation.messages.map((message) => {
      if (!message.work) return message;
      const items = message.work.items.filter((item) => !isReference(item));
      if (message === live) {
        return { ...message, work: { ...message.work, items: [...items, { id: `canvas-${canvasMessageId}`, type: "canvas", messageId: canvasMessageId, startedAt: now }] } };
      }
      return items.length === message.work.items.length ? message : { ...message, work: { ...message.work, items } };
    }),
  };
}

/** Canvas messages a work transcript already shows inline, so the thread does not show them twice. */
export function inlineCanvasMessageIds(messages = []) {
  const ids = new Set();
  for (const message of messages) {
    for (const item of message?.work?.items || []) {
      if (item.type === "canvas" && item.messageId) ids.add(item.messageId);
    }
  }
  return ids;
}

const SUMMARY_PHRASES = {
  command: ["ran a command", "ran {n} commands"],
  read: ["read a file", "read {n} files"],
  list: ["listed a folder", "listed {n} folders"],
  search: ["searched files", "searched files {n} times"],
  web: ["searched the web", "searched the web {n} times"],
  page: ["read a page", "read {n} pages"],
  edit: ["edited a file", "edited {n} files"],
  skill: ["loaded a skill", "loaded {n} skills"],
  image: ["generated an image", "generated {n} images"],
  sound: ["generated a sound", "generated {n} sounds"],
  view: ["viewed an image", "viewed {n} images"],
  browser: ["used the browser", "used the browser"],
};
const MAX_SUMMARY_PHRASES = 4;

/**
 * What a run of tool calls did, in the order it happened: "Used Blender, read
 * 2 files, ran 5 commands". Connected tools name their server.
 */
export function toolGroupSummary(items = []) {
  const failed = items.filter((item) => item.status === "failed").length;
  const summary = describeTools(items);
  return failed ? `${summary}, ${failed} failed` : summary;
}

function describeTools(items) {
  if (items.length && items.every(isProofCapture)) return items.length === 1 ? "Captured proof" : `Captured ${items.length} proofs`;
  if (items.length && items.every(isPageScreenshot)) return items.length === 1 ? "Took a screenshot" : `Took ${items.length} screenshots`;
  if (items.length && items.every(isImageView)) return items.length === 1 ? "Viewed an image" : `Viewed ${items.length} images`;
  const phrases = new Map();
  for (const item of items) {
    const { kind, server, verb } = workToolPresentation(item);
    const key = kind === "integration" ? `integration:${server || verb}` : kind === "other" ? `other:${verb}` : kind;
    const entry = phrases.get(key) || { kind, server, verb, count: 0 };
    entry.count += 1;
    phrases.set(key, entry);
  }
  const parts = [...phrases.values()].map(({ kind, server, verb, count }) => {
    if (SUMMARY_PHRASES[kind]) return SUMMARY_PHRASES[kind][count === 1 ? 0 : 1].replace("{n}", count);
    if (kind === "integration") return server ? `used ${server}` : count === 1 ? "used a connected tool" : "used connected tools";
    return verb.charAt(0).toLowerCase() + verb.slice(1);
  });
  const shown = parts.slice(0, MAX_SUMMARY_PHRASES);
  // Keep the command count visible even after several kinds of setup work.
  const commandIndex = [...phrases.keys()].indexOf("command");
  if (commandIndex >= MAX_SUMMARY_PHRASES) shown[shown.length - 1] = parts[commandIndex];
  if (parts.length > shown.length) shown.push(`and ${parts.length - shown.length} more`);
  const text = shown.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The icon a run of tool calls shows: its first call's, as the group leads with that work. */
export function toolGroupIcon(items = []) {
  return items.length ? workToolPresentation(items[0]).icon : "tool";
}

export function workDurationMilliseconds(work, now = Date.now()) {
  const final = work.items.find((item) => item.type === "message" && item.phase === "final");
  const end = final?.startedAt ?? work.endedAt ?? (work.status !== "working" ? work.updatedAt : now);
  return Math.max(0, end - work.startedAt);
}

export function workDuration(work, now = Date.now()) {
  const seconds = Math.floor(workDurationMilliseconds(work, now) / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function workStatusPresentation(work) {
  if (work.phase && work.phase !== "Thinking") return { text: work.phase };
  const running = [...work.items].reverse().find((item) => item.type === "tool" && item.status === "in_progress");
  if (running && isAgentItem(running)) return { icon: "agent", text: agentStatusText(work.items) };
  if (running) {
    const presentation = workToolPresentation(running);
    const verbs = { Ran: "Running", Read: "Reading", Searched: "Searching", Listed: "Listing", Wrote: "Writing", Edited: "Editing", Loaded: "Loading", Used: "Using", Viewed: "Viewing", Generated: "Generating", Opened: "Opening", Checked: "Checking", Inspected: "Inspecting", Presented: "Presenting", Asked: "Asking" };
    return { icon: presentation.icon, text: presentation.text.replace(/^(Ran|Read|Searched|Listed|Wrote|Edited|Loaded|Used|Viewed|Generated|Opened|Checked|Inspected|Presented|Asked)\b/, (verb) => verbs[verb]) };
  }
  const latest = work.items.findLast((item) => item.type !== "canvas");
  const progress = latest?.type === "message" && latest.phase === "progress" ? String(latest.text || "").trim() : "";
  if (progress && progress.length <= 160 && !progress.includes("\n")) return { text: progress, sourceItemId: latest.id };
  return { text: THINKING_PHRASES[work.thinkingIndex || 0] || THINKING_PHRASES[0] };
}

export function workStatusText(work) {
  return workStatusPresentation(work).text;
}

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif|heic|bmp)$/i;
const VAGUE_DETAILS = new Set(["Running locally", "Using connected tool", "Fetching a page", "Looking up current sources"]);
const WORD_CASE = {
  ai: "AI", api: "API", cli: "CLI", css: "CSS", csv: "CSV", ga4: "GA4", gsc: "GSC", html: "HTML", id: "ID", json: "JSON", mcp: "MCP", pdf: "PDF", seo: "SEO", sql: "SQL", ui: "UI", url: "URL",
  ads: "Ads", blender: "Blender", cloudflare: "Cloudflare", figma: "Figma", github: "GitHub", gmail: "Gmail", google: "Google", linear: "Linear", meta: "Meta", notion: "Notion", openai: "OpenAI", orbitos: "Outpost", outpost: "Outpost", slack: "Slack", stripe: "Stripe", wordpress: "WordPress",
};
const OUTPOST_TOOL_TEXT = {
  ask_user: ["Asked the user", "tool"],
  browser_batch: ["Ran browser actions", "browser"],
  browser_capture_proof: ["Captured proof", "image"],
  browser_record_proof: ["Recorded proof", "image"],
  browser_execute: ["Ran a browser script", "browser"],
  browser_focus: ["Brought the browser forward", "browser"],
  browser_guide: ["Read the browser guide", "browser"],
  browser_inspect: ["Inspected the page", "browser"],
  browser_open: ["Opened a browser tab", "browser"],
  browser_tabs: ["Checked browser tabs", "browser"],
  call_api_with_secret: ["Called an API with a saved secret", "tool"],
  list_secrets: ["Checked saved secrets", "tool"],
  present_canvas: ["Presented a canvas", "tool"],
  request_secret: ["Asked for a secret", "tool"],
};

/** `src/components/App.jsx` as `App.jsx`; the full path stays in the row's title. */
function fileName(path) {
  const clean = String(path || "").trim().replace(/\/+$/, "");
  return clean.split("/").pop() || clean;
}

/** "google_ads_query" as "Google Ads query": spaced words, known names and acronyms cased. */
export function humanizeToolName(name) {
  const words = String(name || "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[\s_\-.]+/).filter(Boolean).map((word) => word.toLowerCase());
  return words.map((word, index) => WORD_CASE[word] || (index ? word : word.charAt(0).toUpperCase() + word.slice(1))).join(" ");
}

/** A Claude Code subagent, with its own steps folded into one row. */
export function isAgentItem(item) {
  return item?.type === "tool" && item.kind === "agent";
}

/** The live line while subagents run: one agent's latest step, or how many are working. */
export function agentStatusText(items = []) {
  const running = items.filter((item) => isAgentItem(item) && item.status === "in_progress");
  if (running.length > 1) return `Running ${running.length} agents`;
  const agent = running[0];
  if (!agent) return "";
  return agent.progress ? `${agent.detail} · ${agent.progress}` : `Running agent: ${agent.detail}`;
}

/** How long a subagent has run: Claude Code's own count once known, else since its row started. */
export function agentElapsedMilliseconds(item, now = Date.now()) {
  if (item.status !== "in_progress" && Number.isFinite(item.durationMs)) return item.durationMs;
  if (item.usage?.durationMs && item.status !== "in_progress") return item.usage.durationMs;
  return Math.max(0, now - (item.startedAt || now));
}

export function formatElapsed(milliseconds) {
  const seconds = Math.floor(Math.max(0, milliseconds) / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** "3 steps · 12s": what a subagent did, for its collapsed row. */
export function agentMetaText(item, now = Date.now()) {
  const steps = Math.max(item.steps?.length || 0, item.usage?.toolUses || 0);
  return [steps ? `${steps} ${steps === 1 ? "step" : "steps"}` : "", formatElapsed(agentElapsedMilliseconds(item, now))].filter(Boolean).join(" · ");
}

/** The group's heading: "3 agents working", "1 of 3 agents working", then "Ran 3 agents". */
export function agentGroupHeadline(items = [], working = true) {
  const running = working ? items.filter((item) => item.status === "in_progress").length : 0;
  const noun = items.length === 1 ? "agent" : "agents";
  if (!running) return `Ran ${items.length} ${noun}`;
  return `${running === items.length ? "" : `${running} of `}${items.length} ${noun} working`;
}

/** An agent row's muted line: its live step, the first line of its report, or why it stopped. */
export function agentRowDetail(item, running = false) {
  if (running) return item.progress || "Starting";
  if (item.status === "failed") return item.error || "Failed";
  if (item.status !== "completed") return "Stopped with the run";
  return String(item.output || "").split("\n").find((line) => line.trim())?.replace(/[`*_#>]/g, "").trim() || "Done";
}

/** "3 agents · 1 working · 2 done" for a group of subagents started together. */
export function agentGroupSummary(items = []) {
  const working = items.filter((item) => item.status === "in_progress").length;
  const failed = items.filter((item) => ["failed", "interrupted"].includes(item.status)).length;
  const done = items.length - working - failed;
  return [`${items.length} ${items.length === 1 ? "agent" : "agents"}`, working ? `${working} working` : "", done ? `${done} done` : "", failed ? `${failed} failed` : ""].filter(Boolean).join(" · ");
}

/** A Read of an image file, or a page screenshot saved as evidence: the agent looked at a picture. */
export function isImageView(item) {
  if (item?.type !== "tool") return false;
  if (isPageScreenshot(item)) return true;
  return String(item.label || "") === "Read file" && IMAGE_FILE.test(String(item.filePath || item.detail || "").trim());
}

/** A page screenshot carrying its image thumbnail. */
function isPageScreenshot(item) {
  return item?.screenshot === true && Boolean(item.dataUrl);
}

/** A crop of a page saved by browser_capture_proof, or a clip's contact sheet from browser_record_proof, as evidence for the reply. */
function isProofCapture(item) {
  return isPageScreenshot(item) && ["Captured proof", "Recorded proof"].includes(String(item.label || ""));
}

/** The server and tool in a connected tool's `mcp__server__tool` name. */
function connectedToolParts(label) {
  const match = String(label || "").match(/^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/);
  if (!match) return null;
  const [, server, tool] = match;
  if (server === "orbitos" || server === WORKSPACE_MCP_NAME) return { server: WORKSPACE_MCP_NAME, tool: tool.replace(/^(?:orbitos|outpost)[-_]/i, "") || tool };
  // Servers often repeat their own name in each tool: notion-search.
  const trimmed = tool.replace(new RegExp(`^${server.replace(/[^a-z0-9]/gi, "[-_]?")}[-_]`, "i"), "");
  return { server, tool: trimmed || tool };
}

/**
 * One tool call as a row: an icon, a verb phrase, and the thing it acted on
 * (a file name, command, or query). `kind` groups calls in the summary, and
 * `text` joins verb and target for titles, status lines, and the phone.
 */
export function workToolPresentation(item) {
  const category = classifyProgressActivity(item);
  const label = String(item.label || "Tool").trim();
  const rawDetail = String(item.detail || "").trim();
  const detail = rawDetail && !VAGUE_DETAILS.has(rawDetail) ? rawDetail : "";
  const path = String(item.filePath || "").trim() || detail;
  const row = (kind, icon, verb, target = "", extra = {}) => ({ kind, icon, verb, target, text: target ? `${verb} ${target}` : verb, ...extra });
  if (item.image || label === "generate_image") return row("image", "image", "Generated an image");
  if (item.audio) return row("sound", "sound", "Generated a sound");
  if (item.kind === "agent") return row("agent", "agent", "Ran agent", rawDetail);
  if (isProofCapture(item)) return row("view", "image", `${String(item.label)}:`, rawDetail || "a page");
  if (isPageScreenshot(item)) return row("view", "image", "Took a screenshot of", rawDetail || "a page");
  const connected = connectedToolParts(label);
  if (connected) {
    const workspace = connected.server === WORKSPACE_MCP_NAME;
    const server = workspace ? "Outpost" : String(item.server || "").trim() || humanizeToolName(connected.server);
    const title = String(item.title || "").trim();
    const verb = (workspace ? title.replace(/^orbitos\b/i, "Outpost") : title) || humanizeToolName(connected.tool);
    const target = detail && detail.toLowerCase() !== verb.toLowerCase() ? detail : "";
    return row("integration", "integration", verb, target, { server, ...(target ? { text: `${verb} · ${target}` } : {}) });
  }
  if (category === "command" && !["Wrote file", "Edited file", "Edited files", "Deleted file"].includes(label)) {
    const command = label !== "Ran command" ? label : detail.replace(/\s+/g, " ").trim();
    return command ? row("command", "command", "Ran", command) : row("command", "command", label);
  }
  if (label === "Read file") {
    if (isImageView(item)) return row("view", "image", "Viewed", fileName(path), { path });
    return detail ? row("read", "file", "Read", fileName(path), { path }) : row("read", "file", "Read a file");
  }
  if (label === "Listed folder") return row("list", "folder", "Listed", !detail || detail === "." ? "the folder" : fileName(detail), { path: detail });
  if (label === "Grep" || label === "Glob") return detail ? row("search", "search", "Searched for", detail) : row("search", "search", "Searched files");
  if (label === "Search the web") return detail ? row("web", "web", "Searched the web for", detail) : row("web", "web", "Searched the web");
  if (label === "Read page") return detail ? row("page", "web", "Read", detail) : row("page", "web", "Read a page");
  if (category === "edit") {
    const verb = label === "Wrote file" ? "Wrote" : label === "Edited file" ? "Edited" : label;
    return detail ? row("edit", "edit", verb, fileName(path), { path }) : row("edit", "edit", verb);
  }
  if (label === "Loaded skill") return row("skill", "skill", "Loaded skill", detail);
  const outpostTool = OUTPOST_TOOL_TEXT[label.toLowerCase().replace(/\s+/g, "_")];
  if (outpostTool) return row(outpostTool[1] === "browser" ? "browser" : "other", outpostTool[1], outpostTool[0]);
  if (/browser/i.test(label)) return row("browser", "browser", label, detail && detail !== label ? detail : "");
  const verb = /[_]/.test(label) || label === label.toLowerCase() ? humanizeToolName(label) : label;
  const target = detail && detail !== label ? detail : "";
  return row("other", category === "search" ? "search" : "tool", verb, target, target ? { text: `${verb} · ${target}` } : {});
}
