import { extractSearchCitations, mergeSearchCitations, summarizeSearchActivity } from "./search-citations.mjs";
import { GENERATE_IMAGE_TOOL, imageToolActivity } from "./image-generation.mjs";
import { GENERATE_SOUND_TOOL, soundToolActivity } from "./sound-generation.mjs";
import { resolveMcpBridgeActivity } from "./mcp-tool-search.mjs";
import { PLAN_TOOL } from "./run-plan.mjs";

const EDIT_TOOLS = new Set(["edit", "write"]);
const EXPLORE_TOOLS = new Set(["read", "grep", "find", "ls"]);
const COMMAND_TOOLS = new Set(["bash", "powershell"]);

export function piImageParts(images = []) {
  return (Array.isArray(images) ? images : []).flatMap((image) => {
    const dataUrl = String(image?.dataUrl || image?.url || "").trim();
    if (!dataUrl) return [];
    const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/i);
    const mimeType = image?.mimeType || match?.[1] || "image/png";
    const data = match?.[2] || (dataUrl.includes("base64,") ? dataUrl.slice(dataUrl.indexOf("base64,") + 7) : "");
    if (!data) return [];
    return [{ type: "image", data, mimeType }];
  });
}

/** Larger results stay out of chat state; the thumbnail then reads the file from disk. */
const VIEWED_IMAGE_DATA_LIMIT = 12 * 1024 * 1024;

/**
 * The image a read tool returned, as a data URL, or "" when it returned none.
 * Pi parts are `{ type: "image", data, mimeType }`; Claude Code parts carry a
 * base64 `source`. The transcript keeps this copy because the file it came
 * from is often scratch output that a later step deletes or overwrites.
 */
export function viewedImageDataUrl(content) {
  for (const part of Array.isArray(content) ? content : []) {
    if (part?.type !== "image") continue;
    const data = String(part.source?.type === "base64" ? part.source.data || "" : part.data || "");
    const mimeType = String(part.source?.media_type || part.mimeType || "");
    if (!data || !/^image\/[\w.+-]+$/i.test(mimeType) || data.length > VIEWED_IMAGE_DATA_LIMIT) continue;
    return `data:${mimeType};base64,${data}`;
  }
  return "";
}

/**
 * Display names for connected tools, so the transcript can say "Used Outpost
 * workspace" instead of a raw `mcp__server__tool` name: the server's display
 * name and the tool's own title when the server provides one.
 */
export function toolDisplayInfo(runtimes = []) {
  const byName = new Map();
  const byRemote = new Map();
  for (const runtime of runtimes) {
    const list = [
      ...(Array.isArray(runtime?.allTools) ? runtime.allTools : []),
      ...(Array.isArray(runtime?.tools) ? runtime.tools : []),
    ];
    for (const tool of list) {
      const server = String(tool.policy?.serverLabel || tool.policy?.server || "").trim();
      const title = String(tool.title || "").trim();
      if (!server && !title) continue;
      const entry = { name: tool.name, ...(server ? { server } : {}), ...(title ? { title } : {}) };
      byName.set(tool.name, entry);
      const remote = String(tool.policy?.remoteName || "").trim();
      if (remote) {
        const existing = byRemote.get(remote);
        if (!existing) byRemote.set(remote, entry);
        else if (existing.name !== tool.name) byRemote.set(remote, null);
      }
    }
  }
  return (name) => {
    const key = String(name || "");
    return byName.get(key) || byRemote.get(key) || null;
  };
}

export function activityForPiTool(toolName, args = {}, result, info = null) {
  const bridge = resolveMcpBridgeActivity(toolName, args, () => info);
  if (bridge?.activity) return bridge.activity;
  if (bridge?.toolName) {
    toolName = bridge.toolName;
    args = bridge.args;
  }
  const search = summarizeSearchActivity(toolName, args);
  if (search) return search;
  const activity = result?.activity || result?.details?.activity;
  if (toolName === GENERATE_IMAGE_TOOL) return imageToolActivity(args, activity);
  if (toolName === GENERATE_SOUND_TOOL) return soundToolActivity(args, activity);
  if (activity) return { ...activity, kind: activity.kind || "tool", label: activity.label || activity.title || toolName };
  const name = String(toolName || "").trim();
  if (COMMAND_TOOLS.has(name)) {
    return { kind: "command", label: "Ran command", detail: String(args.command || "Running locally").slice(0, 4_000) };
  }
  if (EDIT_TOOLS.has(name)) {
    return { kind: "command", label: name === "write" ? "Wrote file" : "Edited file", detail: String(args.path || args.file || "").slice(0, 180) };
  }
  if (EXPLORE_TOOLS.has(name)) {
    const label = name === "read" ? "Read file" : name === "ls" ? "Listed folder" : name === "find" ? "Glob" : "Grep";
    const query = args.pattern || args.query || args.glob;
    const detail = ["grep", "find"].includes(name) && query ? `${query}${args.path ? ` in ${args.path}` : ""}` : args.path || "";
    return { kind: "tool", label, detail: String(detail) };
  }
  const summary = String(args.toolSummary || "").trim().slice(0, 180);
  return { kind: "tool", label: name || "Tool", detail: summary || "Using connected tool", ...(info?.server ? { server: info.server } : {}), ...(info?.title ? { title: info.title } : {}) };
}

export function createPiEventAdapter({ onEvent = () => {}, toolInfo = () => null } = {}) {
  const utterances = [];
  const toolCalls = new Map();
  let currentText = "";
  let currentThinking = "";
  const textOf = (message) => (message?.content || []).filter((item) => item?.type === "text").map((item) => item.text || "").join("");
  const refreshText = () => { finalText = [...utterances, currentText].filter(Boolean).join("\n\n"); };
  let citations = [];
  let finalText = "";
  let messageNumber = 0;
  const textBlocks = new Map();
  let currentMessageId = "message-0";
  let terminalError = "";

  function emitMessage(text, phase = "progress", index = 0, signature) {
    if (!text) return;
    let providerPhase;
    try {
      const parsed = JSON.parse(signature || "null");
      if (parsed?.v === 1) providerPhase = parsed.phase;
    } catch { /* Providers may use opaque text signatures. */ }
    const previous = textBlocks.get(index);
    const item = {
      id: `${currentMessageId}-${index}`, type: "message", text,
      phase: providerPhase === "commentary" ? "progress" : providerPhase === "final_answer" ? "final" : phase,
      startedAt: previous?.startedAt || Date.now(),
    };
    textBlocks.set(index, item);
    emit({ type: "run.item", item });
  }

  function emitMessageContent(message, phase) {
    const content = message?.content || [];
    const lastTextIndex = content.findLastIndex((part) => part.type === "text");
    content.forEach((part, index) => {
      if (part.type === "text") emitMessage(part.text, index === lastTextIndex ? phase : "progress", index, part.textSignature);
    });
    if (lastTextIndex < 0 && currentText) emitMessage(currentText, phase);
  }

  function emit(payload) {
    onEvent(payload);
  }

  function handle(event) {
    if (!event || typeof event !== "object") return;
    if (event.type === "message_start" && event.message?.role === "assistant") {
      currentMessageId = `message-${++messageNumber}`;
      textBlocks.clear();
      terminalError = "";
      if (currentText) utterances.push(currentText);
      currentText = "";
      currentThinking = "";
    }
    if (event.type === "message_end" && event.message?.role === "assistant") {
      const text = textOf(event.message) || currentText;
      const hasTools = event.message.content?.some((part) => part.type === "toolCall");
      const failed = ["error", "aborted"].includes(event.message.stopReason);
      terminalError = failed ? event.message.errorMessage || (event.message.stopReason === "aborted" ? "Run stopped" : "The provider could not finish the response.") : "";
      emitMessageContent(event.message, !hasTools && event.message.stopReason === "stop" ? "final" : "progress");
      if (text) utterances.push(text);
      currentText = "";
      refreshText();
      emit({ type: "agent.message", text: finalText, status: "item.updated" });
    }
    if (event.type === "message_update") {
      const inner = event.assistantMessageEvent || {};
      if (inner.type === "thinking_start") {
        currentThinking = "";
        emit({ type: "run.phase", phase: "Thinking" });
      }
      if (inner.type === "text_delta" && inner.delta) {
        currentText += inner.delta;
        const index = inner.contentIndex ?? 0;
        const block = inner.partial?.content?.[index];
        emitMessage(block?.text || `${textBlocks.get(index)?.text || ""}${inner.delta}`, "progress", index, block?.textSignature);
        refreshText();
        emit({ type: "agent.message", text: finalText, status: "item.updated" });
      }
      if (inner.type === "text_end") {
        const index = inner.contentIndex ?? 0;
        const block = inner.partial?.content?.[index];
        emitMessage(block?.text || inner.content, "progress", index, block?.textSignature);
      }
      if (inner.type === "thinking_delta" && inner.delta) {
        currentThinking += inner.delta;
        emit({ type: "thinking", text: currentThinking });
      }
      if (inner.type === "thinking_end") currentThinking = "";
      return;
    }
    if (event.type === "tool_execution_start") {
      toolCalls.set(event.toolCallId, { toolName: event.toolName, args: event.args || {}, startedAt: Date.now() });
      if (event.toolName === PLAN_TOOL) return;
      emit({
        type: "activity",
        activity: {
          id: event.toolCallId,
          ...(() => {
            const bridge = resolveMcpBridgeActivity(event.toolName, event.args || {}, toolInfo);
            if (bridge?.activity) return bridge.activity;
            return activityForPiTool(bridge?.toolName || event.toolName, bridge?.args || event.args || {}, undefined, bridge?.info || toolInfo(event.toolName));
          })(),
          filePath: ["read", "edit", "write"].includes(event.toolName) ? event.args?.path : undefined,
          status: "in_progress",
        },
      });
      return;
    }
    if (event.type === "tool_execution_end") {
      const started = toolCalls.get(event.toolCallId);
      event = { ...event, toolName: event.toolName || started?.toolName, args: { ...started?.args, ...event.args } };
      toolCalls.delete(event.toolCallId);
      if (event.toolName === PLAN_TOOL && !event.isError) return;
      const search = summarizeSearchActivity(event.toolName, event.args || {});
      if (search) {
        const text = Array.isArray(event.result?.content)
          ? event.result.content.filter((item) => item?.type === "text").map((item) => item.text || "").join("\n")
          : String(event.result?.text || "");
        citations = mergeSearchCitations(citations, extractSearchCitations(text));
        if (citations.length) emit({ type: "citations", citations });
      }
      const viewed = event.toolName === "read" && !event.isError ? viewedImageDataUrl(event.result?.content) : "";
      emit({
        type: "activity",
        activity: {
          id: event.toolCallId,
          ...(() => {
            const bridge = resolveMcpBridgeActivity(event.toolName, event.args || {}, toolInfo);
            if (bridge?.activity) return bridge.activity;
            return activityForPiTool(bridge?.toolName || event.toolName, bridge?.args || event.args || {}, event.result, bridge?.info || toolInfo(event.toolName));
          })(),
          output: (event.result?.content || []).filter((part) => part.type === "text").map((part) => part.text || "").join("\n").slice(0, 20000),
          outputTruncated: (event.result?.content || []).filter((part) => part.type === "text").reduce((length, part) => length + (part.text?.length || 0), 0) > 20000,
          diff: String(event.result?.details?.patch || event.result?.details?.diff || "").slice(0, 20000),
          filePath: ["read", "edit", "write"].includes(event.toolName) ? event.args?.path : undefined,
          ...(viewed ? { dataUrl: viewed } : {}),
          durationMs: Number.isFinite(event.durationMs) ? event.durationMs : started?.startedAt ? Date.now() - started.startedAt : undefined,
          status: event.isError || event.result?.details?.activity?.status === "failed" ? "failed" : "completed",
          ...(event.isError ? { error: String(event.result?.content?.[0]?.text || "Tool failed").slice(0, 180) } : {}),
        },
      });
      return;
    }
    if (event.type === "agent_end") {
      const last = [...(event.messages || [])].reverse().find((message) => message?.role === "assistant");
      const text = textOf(last);
      if (text && !last?.content?.some((part) => part.type === "toolCall") && !["error", "aborted", "length"].includes(last?.stopReason)) emitMessageContent(last, "final");
      if (text && currentText) currentText = text;
      else if (text && utterances.at(-1) !== text) utterances.push(text);
      refreshText();
    }
    if (event.type === "auto_retry_start") emit({ type: "run.phase", phase: "Retrying connection" });
    if (["auto_compaction_start", "compaction_start"].includes(event.type)) emit({ type: "run.phase", phase: "Summarizing context" });
    if (["auto_retry_end", "auto_compaction_end", "compaction_end"].includes(event.type)) emit({ type: "run.phase", phase: "Thinking" });
  }

  return {
    handle,
    text() {
      return finalText;
    },
    citations() {
      return citations;
    },
    error() {
      return terminalError;
    },
  };
}

/**
 * Pi queues a steer and delivers it after the current turn's tool calls,
 * removing it from its steering queue right before the user message starts.
 * Each drop in that queue is one delivered steer; a cleared queue after abort
 * is not a delivery.
 */
export function trackSteerDelivery({ onEvent = () => {} } = {}) {
  let queued = 0;
  let stopped = false;
  return {
    handle(event) {
      if (event?.type !== "queue_update") return;
      const count = Array.isArray(event.steering) ? event.steering.length : 0;
      if (!stopped) {
        for (let delivered = queued - count; delivered > 0; delivered -= 1) onEvent({ type: "steer.delivered" });
      }
      queued = count;
    },
    stop() {
      stopped = true;
    },
  };
}
