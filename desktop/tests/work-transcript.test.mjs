import assert from "node:assert/strict";
import test from "node:test";
import { THINKING_PHRASES, agentGroupHeadline, inlineCanvasMessageIds, placeCanvasInWork, settleSteeredWork, workTimeline, agentGroupSummary, agentMetaText, agentRowDetail, createWorkMessage, deliverPendingSteer, humanizeToolName, isImageView, requeueUndeliveredSteers, runShowsWorkTranscript, steerWorkTranscript, steeredReplyText, toolGroupIcon, updateWorkTranscript, workFinalText, workHistoryGroups, toolGroupSummary, workDuration, workToolPresentation, workStatusPresentation } from "../src/workTranscript.js";
import { createPiEventAdapter, viewedImageDataUrl } from "../electron/ai/pi-events.mjs";
import { updateRunThread } from "../src/runThreads.js";
import { isVisibleConversationMessage } from "../src/activityStack.js";
import { botReplyMarkdown } from "../src/botReplyCopy.js";
import { appendCanvasMessage } from "../src/canvas.js";
import { buildChoicePromptRelay } from "../src/choicePrompt.js";
import { buildMcpInstallOutcomeRelay } from "../src/mcpInstall.js";
import { generatedImageCalls } from "../src/generatedImages.js";
import { runPiAgent } from "../electron/ai/pi-session.mjs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function runFixture() {
  let conversation = { messages: [createWorkMessage("run", 1000)], runId: "run" };
  const events = [];
  const adapter = createPiEventAdapter({ onEvent: (event) => {
    events.push(event);
    conversation = updateWorkTranscript(conversation, { ...event, runId: "run" }, 2000 + events.length);
  } });
  return { adapter, events, message: () => conversation.messages[0], conversation: () => conversation };
}

function assistant(adapter, text, { stopReason = "toolUse", tools = true } = {}) {
  adapter.handle({ type: "message_start", message: { role: "assistant" } });
  for (const delta of [text.slice(0, 4), text.slice(4)]) adapter.handle({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta } });
  const message = { role: "assistant", stopReason, content: [{ type: "text", text }, ...(tools ? [{ type: "toolCall", id: "call" }] : [])] };
  adapter.handle({ type: "message_end", message });
  return message;
}

test("Pi progress and tools retain chronology; the final answer is separate and copied alone", () => {
  const f = runFixture();
  assistant(f.adapter, "I’ll inspect the picker.");
  for (let index = 0; index < 10; index++) {
    const tool = { toolCallId: `read-${index}`, toolName: "read", args: { path: `file-${index}.js` } };
    f.adapter.handle({ type: "tool_execution_start", ...tool });
    f.adapter.handle({ type: "tool_execution_end", ...tool });
  }
  assistant(f.adapter, "The picker omits Max.");
  f.adapter.handle({ type: "tool_execution_start", toolCallId: "edit", toolName: "edit", args: { path: "picker.jsx" } });
  f.adapter.handle({ type: "tool_execution_end", toolCallId: "edit", toolName: "edit", args: { path: "picker.jsx" } });
  const final = assistant(f.adapter, "Added Max. Tests passed.", { stopReason: "stop", tools: false });
  f.adapter.handle({ type: "agent_end", messages: [final] });
  const groups = workHistoryGroups(f.message().work);
  assert.deepEqual(groups.map((group) => group.type), ["message", "tools", "message", "tools"]);
  assert.equal(groups[1].items.length, 10);
  assert.equal(toolGroupSummary(groups[1].items), "Read 10 files");
  assert.equal(groups[0].text, "I’ll inspect the picker.");
  assert.equal(workFinalText(f.message()), "Added Max. Tests passed.");
  assert.equal(botReplyMarkdown(f.message()), "Added Max. Tests passed.");
  assert.equal(f.message().work.items.filter((item) => item.phase === "final").length, 1);
  assert.equal(f.adapter.text(), "I’ll inspect the picker.\n\nThe picker omits Max.\n\nAdded Max. Tests passed.");
});

test("a Pi image read keeps the image the model saw on the transcript item", () => {
  const f = runFixture();
  const read = (toolCallId, path, content, isError = false) => {
    f.adapter.handle({ type: "tool_execution_start", toolCallId, toolName: "read", args: { path } });
    f.adapter.handle({ type: "tool_execution_end", toolCallId, toolName: "read", args: { path }, isError, result: { content } });
  };
  read("shot", "/tmp/shots/dock.png", [{ type: "text", text: "Read image file [image/png]" }, { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" }]);
  read("code", "app.js", [{ type: "text", text: "const a = 1;" }]);
  const items = Object.fromEntries(f.message().work.items.filter((item) => item.type === "tool").map((item) => [item.id, item]));
  assert.equal(items.shot.dataUrl, "data:image/png;base64,iVBORw0KGgo=");
  assert.equal(isImageView(items.shot), true);
  assert.equal(items.code.dataUrl, undefined);
});

test("viewedImageDataUrl reads both runtimes' image parts and skips unusable ones", () => {
  assert.equal(viewedImageDataUrl([{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "/9j/" } }]), "data:image/jpeg;base64,/9j/");
  assert.equal(viewedImageDataUrl([{ type: "image", data: "R0lG", mimeType: "image/gif" }]), "data:image/gif;base64,R0lG");
  assert.equal(viewedImageDataUrl([{ type: "image", source: { type: "url", url: "https://example.com/a.png" } }]), "");
  assert.equal(viewedImageDataUrl([{ type: "image", data: "AAAA", mimeType: "text/html" }]), "");
  assert.equal(viewedImageDataUrl([{ type: "image", data: "A".repeat(12 * 1024 * 1024 + 1), mimeType: "image/png" }]), "", "oversized images stay out of chat state");
  assert.equal(viewedImageDataUrl("File does not exist."), "");
});

test("thinking is only a status; private reasoning does not enter work history", () => {
  const f = runFixture();
  f.adapter.handle({ type: "message_update", assistantMessageEvent: { type: "thinking_start" } });
  f.adapter.handle({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta: "hidden reasoning" } });
  assert.equal(f.message().work.phase, "Thinking");
  assert.equal(f.message().work.items.length, 0);
  assert.equal(JSON.stringify(f.message()).includes("hidden reasoning"), false);
  assert.equal(isVisibleConversationMessage(f.message()), true);
});

test("completed, failed and stopped turns retain their own tool history", () => {
  for (const [type, error, status] of [["run.completed", "", "completed"], ["run.failed", "Provider error", "failed"], ["run.failed", "Run stopped", "stopped"]]) {
    let bot = { messages: [createWorkMessage("old", 0), createWorkMessage("run", 1000)] };
    bot = updateWorkTranscript(bot, { runId: "run", type: "activity", activity: { id: "a", label: "Read file", status: "in_progress" } }, 1500);
    bot = updateWorkTranscript(bot, { runId: "run", type, error }, 53000);
    assert.equal(bot.messages[0].work.items.length, 0);
    assert.equal(bot.messages[1].work.status, status);
    assert.equal(bot.messages[1].work.items[0].status, "interrupted");
    assert.equal(workDuration(bot.messages[1].work, 999999), "52s");
  }
});

test("work history survives serialization and updates the parked owning thread", () => {
  const original = { id: "bot", messages: [], runId: null, previousChats: [{ id: "parked", runId: "run", status: "working", messages: [createWorkMessage("run", 1000)] }] };
  const restored = JSON.parse(JSON.stringify(original));
  const updated = updateRunThread(restored, "run", (bot) => updateWorkTranscript(bot, { runId: "run", type: "run.item", item: { id: "p", type: "message", phase: "progress", text: "Checking files" } }, 2000));
  assert.deepEqual(updated.messages, []);
  assert.equal(updated.previousChats[0].messages[0].work.items[0].text, "Checking files");
});

test("a terminal provider error cannot be mistaken for a final answer", () => {
  const f = runFixture();
  const message = assistant(f.adapter, "Partial reply", { stopReason: "error", tools: false });
  f.adapter.handle({ type: "agent_end", messages: [message] });
  assert.ok(f.adapter.error());
  assert.equal(workFinalText(f.message()), "");
  assert.equal(workHistoryGroups(f.message().work)[0].text, "Partial reply");
});

test("legacy messages and event producers still display their answers", () => {
  assert.equal(workFinalText({ text: "Old answer" }), "Old answer");
  const bot = updateWorkTranscript({ messages: [createWorkMessage("run")] }, { type: "run.completed", runId: "run", finalResponse: "Answer" });
  assert.equal(workFinalText(bot.messages[0]), "Answer");
});

test("queued continuation moves the previous answer back into ordered work history", () => {
  const f = runFixture();
  assistant(f.adapter, "First answer", { stopReason: "stop", tools: false });
  assistant(f.adapter, "Following up", { stopReason: "toolUse" });
  assert.equal(workFinalText(f.message()), "");
  assistant(f.adapter, "Finished follow-up", { stopReason: "stop", tools: false });
  assert.deepEqual(workHistoryGroups(f.message().work).map((item) => item.text), ["First answer", "Following up"]);
  assert.equal(workFinalText(f.message()), "Finished follow-up");
});

test("duration stops at the final answer boundary and formats minutes", () => {
  assert.equal(workDuration({ startedAt: 1000, items: [{ type: "message", phase: "final", startedAt: 65000 }] }, 90000), "1m 4s");
});

test("provider terminal errors reject the run instead of reporting successful work", async () => {
  const userData = await mkdtemp(join(tmpdir(), "orbit-work-error-"));
  try {
    const model = { id: "test", provider: "openai" };
    await assert.rejects(runPiAgent({
      request: { providerId: "openai", model: "test", prompt: "Test" },
      userDataPath: userData, workingDirectory: userData, persistSession: false,
      modelRuntime: { getModel: () => model, getModels: () => [model] },
      createSession: async () => {
        let listener;
        return { session: {
          subscribe: (next) => { listener = next; return () => {}; },
          prompt: async () => {
            const message = { role: "assistant", content: [], stopReason: "error", errorMessage: "Provider unavailable" };
            listener({ type: "message_end", message });
            listener({ type: "agent_end", messages: [message] });
          },
          dispose() {},
        } };
      },
    }), /Provider unavailable/);
  } finally {
    await rm(userData, { recursive: true, force: true });
  }
});

test("provider commentary and final blocks stay separate before the message ends", () => {
  const f = runFixture();
  f.adapter.handle({ type: "message_start", message: { role: "assistant" } });
  const content = [
    { type: "text", text: "Checking the result.", textSignature: JSON.stringify({ v: 1, id: "a", phase: "commentary" }) },
    { type: "text", text: "Everything passed.", textSignature: JSON.stringify({ v: 1, id: "b", phase: "final_answer" }) },
  ];
  for (let contentIndex = 0; contentIndex < content.length; contentIndex++) {
    f.adapter.handle({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex, delta: content[contentIndex].text, partial: { content } } });
  }
  assert.equal(workFinalText(f.message()), "Everything passed.");
  assert.equal(workHistoryGroups(f.message().work)[0].text, "Checking the result.");
  const message = { role: "assistant", content, stopReason: "stop" };
  f.adapter.handle({ type: "message_end", message });
  f.adapter.handle({ type: "agent_end", messages: [message] });
  assert.equal(workFinalText(f.message()), "Everything passed.");
  assert.equal(f.message().work.items.length, 2);
});


test("tool completion without arguments preserves commands, paths and queries", () => {
  const f = runFixture();
  const cases = [
    ["bash", { command: "ls -la src && echo read" }, "Ran ls -la src && echo read", "command"],
    ["read", { path: "src/App.jsx" }, "Read App.jsx", "file"],
    ["grep", { pattern: "work-transcript", path: "src/styles.css" }, "Searched for work-transcript in src/styles.css", "search"],
    ["web_search", { query: "React streaming" }, "Searched the web for React streaming", "web"],
  ];
  for (const [toolName, args, text, icon] of cases) {
    f.adapter.handle({ type: "tool_execution_start", toolCallId: toolName, toolName, args });
    f.adapter.handle({ type: "tool_execution_end", toolCallId: toolName, toolName, result: {} });
    const item = f.message().work.items.find((entry) => entry.id === toolName);
    const { text: shownText, icon: shownIcon } = workToolPresentation(item);
    assert.deepEqual({ text: shownText, icon: shownIcon }, { text, icon });
    assert.equal(item.status, "completed");
  }
});

test("failed commands keep the command and error separately", () => {
  const f = runFixture();
  f.adapter.handle({ type: "tool_execution_start", toolCallId: "bad", toolName: "bash", args: { command: "npm test" } });
  f.adapter.handle({ type: "tool_execution_end", toolCallId: "bad", toolName: "bash", isError: true, result: { content: [{ type: "text", text: "Exit code 1" }] } });
  const item = f.message().work.items[0];
  assert.equal(workToolPresentation(item).text, "Ran npm test");
  assert.equal(item.error, "Exit code 1");
  assert.equal(item.status, "failed");
});


test("live status identifies the running action and uses short public progress between calls", () => {
  const f = runFixture();
  f.adapter.handle({ type: "tool_execution_start", toolCallId: "status", toolName: "bash", args: { command: "npm test" } });
  assert.deepEqual(workStatusPresentation(f.message().work), { text: "Running npm test", icon: "command" });
  f.adapter.handle({ type: "tool_execution_end", toolCallId: "status", toolName: "bash" });
  assert.ok(THINKING_PHRASES.includes(workStatusPresentation(f.message().work).text));
  assistant(f.adapter, "Checking latest run metadata");
  const status = workStatusPresentation(f.message().work);
  assert.equal(status.text, "Checking latest run metadata");
  assert.ok(status.sourceItemId);
  assert.equal(workStatusPresentation({ ...f.message().work, phase: "Waiting for your response" }).text, "Waiting for your response");
  assert.equal(workStatusPresentation({ ...f.message().work, phase: "Summarizing context" }).text, "Summarizing context");
});


test("thinking phrases stay stable per stretch, change for new work, and yield to streamed text", () => {
  let bot = { messages: [createWorkMessage("phrases", 1000)] };
  const phase = () => workStatusPresentation(bot.messages[0].work).text;
  const initial = phase();
  assert.ok(THINKING_PHRASES.includes(initial));
  assert.equal(phase(), initial);
  bot = updateWorkTranscript(bot, { runId: "phrases", type: "run.item", item: { id: "text", type: "message", text: "Here", phase: "progress" } }, 1500);
  assert.equal(bot.messages[0].work.streamingText, true);
  bot = updateWorkTranscript(bot, { runId: "phrases", type: "run.phase", phase: "Thinking" }, 2000);
  assert.equal(bot.messages[0].work.streamingText, false);
  assert.notEqual(bot.messages[0].work.thinkingIndex, createWorkMessage("phrases", 1000).work.thinkingIndex);
  bot = updateWorkTranscript(bot, { runId: "phrases", type: "activity", activity: { id: "cmd", kind: "command", label: "Ran command", detail: "npm test", status: "in_progress" } }, 2100);
  assert.equal(phase(), "Running npm test");
  bot = updateWorkTranscript(bot, { runId: "phrases", type: "activity", activity: { id: "cmd", kind: "command", label: "Ran command", detail: "npm test", status: "completed" } }, 2200);
  assert.ok(THINKING_PHRASES.includes(phase()));
  const restored = JSON.parse(JSON.stringify(bot));
  assert.equal(workStatusPresentation(restored.messages[0].work).text, phase());
});

test("interrupted work retains copyable partial text and frozen duration across serialization", () => {
  let chat = {messages:[createWorkMessage("restore",1000)]};
  chat = updateWorkTranscript(chat,{runId:"restore",type:"run.item",item:{id:"partial",type:"message",phase:"progress",text:"A partial answer."}},2000);
  chat = updateWorkTranscript(chat,{runId:"restore",type:"run.failed",error:"Connection lost"},5000);
  const restored = JSON.parse(JSON.stringify(chat.messages[0]));
  assert.equal(botReplyMarkdown(restored),"A partial answer.");
  assert.equal(restored.work.error,"Connection lost");
  assert.equal(workDuration(restored.work,999999),"4s");
});

test("steering splits the run so earlier work stays above the steer prompt", () => {
  let bot = { runId: "run", messages: [{ id: "u1", runId: "run", author: "user", text: "Build it" }, createWorkMessage("run", 1000)] };
  bot = updateWorkTranscript(bot, { runId: "run", type: "activity", activity: { id: "read", label: "Read file", status: "in_progress" } }, 1100);
  bot = updateWorkTranscript(bot, { runId: "run", type: "run.item", item: { id: "m1", type: "message", phase: "progress", text: "Reading the files." } }, 1200);
  bot = { ...bot, messages: bot.messages.map((message) => message.id === "stream-run" ? { ...message, text: "Reading the files.", streamText: "Reading the files." } : message) };

  bot = steerWorkTranscript(bot, "run", { id: "u2", runId: "run", author: "user", text: "Use TypeScript" }, 1300);
  assert.deepEqual(bot.messages.map((message) => message.id), ["u1", "stream-run-steer-1", "u2", "stream-run"]);
  const settled = bot.messages[1];
  assert.equal(settled.work.status, "steered");
  assert.equal(workFinalText(settled), "Reading the files.");
  assert.equal(bot.messages[3].work.items.length, 0);

  bot = updateWorkTranscript(bot, { runId: "run", type: "activity", activity: { id: "read", label: "Read file", status: "completed" } }, 1400);
  bot = updateWorkTranscript(bot, { runId: "run", type: "run.item", item: { id: "m2", type: "message", phase: "final", text: "Switched to TypeScript." } }, 1500);
  assert.equal(bot.messages[1].work.items.find((item) => item.id === "read").status, "completed");
  assert.deepEqual(bot.messages[3].work.items.map((item) => item.id), ["m2"]);
  assert.equal(steeredReplyText(bot.messages[3], "Reading the files.\n\nSwitched to TypeScript."), "Switched to TypeScript.");

  bot = updateWorkTranscript(bot, { runId: "run", type: "run.completed", finalResponse: "Reading the files.\n\nSwitched to TypeScript." }, 1600);
  assert.equal(bot.messages[1].work.status, "steered");
  assert.equal(bot.messages[3].work.status, "completed");
});

test("steering before anything is visible leaves the prompt above the live run", () => {
  const bot = { runId: "run", messages: [createWorkMessage("run", 1000)] };
  assert.equal(steerWorkTranscript(bot, "run", { id: "u", author: "user", text: "Wait" }), null);
});

test("the run that continues after an ask_user answer gets a transcript a steer can split", async () => {
  const relay = buildChoicePromptRelay({ promptId: "choice-1", question: "Which skins go?", answer: "Four-star and down" });
  assert.equal(relay.internalRelay, true);
  assert.equal(runShowsWorkTranscript(relay), true);
  assert.equal(runShowsWorkTranscript(buildMcpInstallOutcomeRelay({ confirmationId: "install-1", name: "Stripe", mcpId: "stripe", approved: true })), true);
  assert.equal(runShowsWorkTranscript({ text: "Build it" }), true);
  assert.equal(runShowsWorkTranscript({ ...relay, groupChatId: "group" }), false);
  assert.equal(runShowsWorkTranscript({ text: "Review this", handoff: { id: "h" } }), false);
  assert.equal(runShowsWorkTranscript({ text: "Ask them", mentionJobs: [{ id: "job" }] }), false);
  assert.equal(runShowsWorkTranscript(null), false);

  // The relay adds no user message, so the transcript sits right under the answered question.
  let bot = { runId: "run", messages: [{ id: "choice-1", author: "choice", choiceStatus: "answered", text: "Answered: Four-star and down" }, createWorkMessage("run", 1000)] };
  bot = updateWorkTranscript(bot, { runId: "run", type: "run.item", item: { id: "m1", type: "message", phase: "progress", text: "Removing every skin for four-star heroes." } }, 1100);
  bot = updateWorkTranscript(bot, { runId: "run", type: "activity", activity: { id: "rm", label: "Deleted files", status: "completed" } }, 1200);
  bot = steerWorkTranscript(bot, "run", { id: "u", runId: "run", author: "user", text: "Give me the updated overview after" }, 1300);
  assert.deepEqual(bot.messages.map((message) => message.id), ["choice-1", "stream-run-steer-1", "u", "stream-run"]);
  assert.deepEqual(bot.messages[1].work.items.map((item) => item.id), ["m1", "rm"]);

  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /messages: runShowsWorkTranscript\(message\) \? \[\.\.\.messages, createWorkMessage\(runId\)\] : messages,/);
});

test("a steered run without reply items falls back to only the post-steer answer", () => {
  let bot = { runId: "run", messages: [{ ...createWorkMessage("run", 1000), steerTextBase: "Earlier text." }] };
  bot = updateWorkTranscript(bot, { runId: "run", type: "run.completed", finalResponse: "Earlier text.\n\nNew answer." }, 2000);
  assert.equal(workFinalText(bot.messages[0]), "New answer.");
});

test("a Pi steer waits below the live work until Pi delivers it", () => {
  const queued = { id: "q", text: "Use TypeScript", prompt: "Use TypeScript" };
  let bot = { runId: "run", messages: [{ id: "u1", runId: "run", author: "user", text: "Build it" }, createWorkMessage("run", 1000)] };
  bot = updateWorkTranscript(bot, { runId: "run", type: "run.item", item: { id: "m1", type: "message", phase: "progress", text: "Reading." } }, 1100);
  bot = { ...bot, messages: [...bot.messages, { id: "u2", runId: "run", author: "user", text: "Use TypeScript", steerPending: true, steerMessage: queued }] };

  // Output before delivery still belongs above the waiting steer.
  bot = updateWorkTranscript(bot, { runId: "run", type: "activity", activity: { id: "read", label: "Read file", status: "completed" } }, 1200);
  assert.deepEqual(bot.messages.map((message) => message.id), ["u1", "stream-run", "u2"]);
  assert.equal(bot.messages[1].work.items.length, 2);

  bot = deliverPendingSteer(bot, "run", 1300);
  assert.deepEqual(bot.messages.map((message) => message.id), ["u1", "stream-run-steer-1", "u2", "stream-run"]);
  assert.equal(bot.messages[2].steerPending, false);
  assert.equal(bot.messages[2].steerMessage, undefined);
  assert.equal(bot.messages[1].work.status, "steered");
  assert.equal(workFinalText(bot.messages[1]), "");
  assert.equal(bot.messages[3].work.items.length, 0);
});

test("a Pi steer delivered before any output moves the empty live run below it", () => {
  let bot = { runId: "run", messages: [createWorkMessage("run", 1000), { id: "u", runId: "run", author: "user", text: "Wait", steerPending: true, steerMessage: { id: "q" } }] };
  bot = deliverPendingSteer(bot, "run", 1100);
  assert.deepEqual(bot.messages.map((message) => message.id), ["u", "stream-run"]);
});

test("steers the run never picked up go back to the front of the queue as steered", () => {
  const bot = requeueUndeliveredSteers({
    messages: [createWorkMessage("run"), { id: "u", runId: "run", author: "user", steerPending: true, steerMessage: { id: "q1", text: "Late steer" } }],
    messageQueue: [{ id: "q2", text: "Queued" }],
  }, "run");
  assert.deepEqual(bot.messages.map((message) => message.id), ["stream-run"]);
  assert.deepEqual(bot.messageQueue.map((message) => [message.id, Boolean(message.steered)]), [["q1", true], ["q2", false]]);
});

const toolItem = (fields) => ({ type: "tool", status: "completed", id: fields.label, ...fields });

test("connected tools show their server and a readable action instead of the raw name", () => {
  const titled = toolItem({ label: "mcp__blender__execute_blender_code", detail: "Using connected tool", server: "Blender", title: "Execute blender code for CLI" });
  assert.deepEqual(
    (({ kind, icon, verb, server, text }) => ({ kind, icon, verb, server, text }))(workToolPresentation(titled)),
    { kind: "integration", icon: "integration", verb: "Execute blender code for CLI", server: "Blender", text: "Execute blender code for CLI" },
  );
  // Rows saved before titles existed still read well: the server's repeated name is trimmed.
  const legacy = workToolPresentation(toolItem({ label: "mcp__orbitos__orbitos-query-records", detail: "Using connected tool" }));
  assert.equal(legacy.text, "Query records");
  assert.equal(legacy.server, "Outpost");
  const saved = workToolPresentation(toolItem({ label: "mcp__orbitos__orbitos-records", server: "OrbitOS", title: "OrbitOS records" }));
  assert.equal(saved.server, "Outpost");
  assert.equal(saved.text, "Outpost records");
  assert.equal(workToolPresentation(toolItem({ label: "mcp__marketing_tool__google_ads_query", detail: "Using connected tool" })).text, "Google Ads query");
  assert.equal(workToolPresentation(toolItem({ label: "browser_execute", detail: "Using connected tool" })).text, "Ran a browser script");
  assert.equal(humanizeToolName("openai_ads_insights"), "OpenAI Ads insights");
});

test("rows name the file, flatten commands, and keep the full path for the title", () => {
  const read = workToolPresentation(toolItem({ label: "Read file", detail: "/Users/me/game/vanguard-larger-hands.py", filePath: "/Users/me/game/vanguard-larger-hands.py" }));
  assert.equal(read.text, "Read vanguard-larger-hands.py");
  assert.equal(read.target, "vanguard-larger-hands.py");
  assert.equal(read.path, "/Users/me/game/vanguard-larger-hands.py");
  const command = workToolPresentation(toolItem({ label: "Ran command", detail: "python3 - <<'PY'\nfrom pathlib import Path\n  print(1)" }));
  assert.equal(command.text, "Ran python3 - <<'PY' from pathlib import Path print(1)");
  assert.equal(workToolPresentation(toolItem({ label: "Edited file", detail: "/a/src/App.jsx" })).text, "Edited App.jsx");
  assert.equal(workToolPresentation(toolItem({ label: "Presented canvas", detail: "Weekly report" })).text, "Presented canvas · Weekly report");
});

test("image views form their own group, summarized by count", () => {
  const view = (name) => toolItem({ id: name, label: "Read file", detail: `/renders/${name}`, filePath: `/renders/${name}` });
  const items = [
    toolItem({ id: "blender", label: "mcp__blender__execute_blender_code", server: "Blender" }),
    toolItem({ id: "read", label: "Read file", detail: "/a/build.py" }),
    toolItem({ id: "run", label: "Ran command", detail: "python3 build.py" }),
    view("front.png"),
    view("side.jpg"),
    toolItem({ id: "run-2", label: "Ran command", detail: "ls" }),
  ];
  assert.equal(isImageView(items[3]), true);
  assert.equal(isImageView(items[1]), false);
  const groups = workHistoryGroups({ items });
  assert.deepEqual(groups.map((group) => `${group.type}:${group.items.length}`), ["tools:3", "images:2", "tools:1"]);
  assert.equal(toolGroupSummary(groups[0].items), "Used Blender, read a file, ran a command");
  assert.equal(toolGroupIcon(groups[0].items), "integration");
  assert.equal(toolGroupSummary(groups[1].items), "Viewed 2 images");
  assert.equal(toolGroupIcon(groups[1].items), "image");
  assert.equal(workStatusPresentation({ items: [{ ...view("top.png"), status: "in_progress" }] }).text, "Viewing top.png");
});

test("long summaries list the first kinds of work and count the rest", () => {
  const items = [
    toolItem({ label: "Ran command", detail: "a" }),
    toolItem({ label: "Read file", detail: "b.js" }),
    toolItem({ label: "Grep", detail: "c" }),
    toolItem({ label: "Edited file", detail: "d.js" }),
    toolItem({ label: "Loaded skill", detail: "e" }),
    toolItem({ label: "Search the web", detail: "f" }),
  ];
  assert.equal(toolGroupSummary(items), "Ran a command, read a file, searched files, edited a file, and 2 more");
});

test("Claude Code subagents form their own group, one row each, with a live status line", () => {
  let conversation = { messages: [createWorkMessage("run", 1000)], runId: "run" };
  const apply = (event, at) => { conversation = updateWorkTranscript(conversation, { runId: "run", ...event }, at); };
  apply({ type: "activity", activity: { id: "b1", kind: "command", label: "Ran command", detail: "npm test", status: "completed" } }, 1100);
  apply({ type: "activity", activity: { id: "ag1", kind: "agent", label: "Agent", detail: "Map the gate", agentType: "Explore", steps: [], status: "in_progress" } }, 1200);
  apply({ type: "activity", activity: { id: "ag2", kind: "agent", label: "Agent", detail: "Run the tests", agentType: "general-purpose", steps: [], status: "in_progress" } }, 1300);
  let work = conversation.messages[0].work;
  assert.deepEqual(workHistoryGroups(work).map((group) => [group.type, group.items.map((item) => item.id)]), [["tools", ["b1"]], ["agents", ["ag1", "ag2"]]]);
  assert.deepEqual(workStatusPresentation(work), { icon: "agent", text: "Running 2 agents" });

  apply({ type: "activity", activity: { id: "ag2", kind: "agent", label: "Agent", detail: "Run the tests", steps: [{ id: "s1", label: "Ran command", detail: "npm test", status: "completed" }], usage: { toolUses: 1, durationMs: 4200 }, durationMs: 4300, status: "completed" } }, 5600);
  apply({ type: "activity", activity: { id: "ag1", kind: "agent", label: "Agent", detail: "Map the gate", progress: "Reading tool-policy.mjs", steps: [], status: "in_progress" } }, 5700);
  work = conversation.messages[0].work;
  assert.deepEqual(workStatusPresentation(work), { icon: "agent", text: "Map the gate · Reading tool-policy.mjs" });
  const [, agentsGroup] = workHistoryGroups(work);
  assert.equal(agentGroupSummary(agentsGroup.items), "2 agents · 1 working · 1 done");
  assert.equal(agentMetaText(agentsGroup.items[1]), "1 step · 4s");
  assert.equal(workToolPresentation(agentsGroup.items[0]).text, "Ran agent Map the gate");

  apply({ type: "run.failed", error: "Run stopped" }, 6000);
  work = conversation.messages[0].work;
  assert.equal(work.items.find((item) => item.id === "ag1").status, "interrupted", "a stopped run stops its subagents too");
});

test("a subagent group heads with how many are working and each row says what its agent is doing", () => {
  const running = { status: "in_progress", progress: "Reading tool-policy.mjs" };
  const done = { status: "completed", output: "**Every** call passes `gate.preToolUse`.\n\n- more" };
  const failed = { status: "failed", error: "1 test failed." };
  assert.equal(agentGroupHeadline([running, running, running]), "3 agents working");
  assert.equal(agentGroupHeadline([running, done, failed]), "1 of 3 agents working");
  assert.equal(agentGroupHeadline([done]), "Ran 1 agent");
  assert.equal(agentGroupHeadline([running, done], false), "Ran 2 agents", "a stopped run is not still working");
  assert.equal(agentRowDetail(running, true), "Reading tool-policy.mjs");
  assert.equal(agentRowDetail(done), "Every call passes gate.preToolUse.");
  assert.equal(agentRowDetail(failed), "1 test failed.");
  assert.equal(agentRowDetail(running, false), "Stopped with the run");
});

const pictureItem = (id) => ({ id, type: "tool", status: "completed", image: { prompt: id, size: "auto", path: `/i/${id}.png` } });

test("a run's pictures split into one batch per round, and tool calls inside a round do not split it", () => {
  const work = { items: [
    { id: "m1", type: "message", phase: "progress", text: "Five first." },
    pictureItem("a"), { id: "view", type: "tool", status: "completed", label: "Read file", detail: "/i/a.png" }, pictureItem("b"),
    { id: "m2", type: "message", phase: "progress", text: "Seven more." },
    pictureItem("c"),
    { id: "card", type: "canvas", messageId: "canvas-1" },
    pictureItem("d"),
  ] };
  const timeline = workTimeline(work, generatedImageCalls(work));
  assert.deepEqual(timeline.map((entry) => entry.type === "images" ? `images:${entry.calls.map((call) => call.id).join("")}` : entry.type === "canvas" ? `canvas:${entry.messageId}` : `history:${entry.items.map((item) => item.id).join(",")}`), [
    "history:m1", "images:ab", "history:view,m2", "images:c", "canvas:canvas-1", "images:d",
  ]);
  assert.equal(timeline[1].id, "images-a", "a batch keeps the id of its first call as more calls join");
});

test("finished sounds get a player where they were made; running and failed ones stay rows", () => {
  const sound = (id, status, path) => ({ id, type: "tool", kind: "tool", label: "Generating sound", status, audio: { prompt: "Click", ...(path ? { path } : {}) } });
  const work = { status: "working", items: [
    { id: "m1", type: "message", phase: "progress", text: "Making clicks." },
    sound("a", "completed", "/a.wav"), sound("b", "completed", "/b.wav"), sound("c", "failed"), sound("d", "completed", "/d.wav"), sound("e", "in_progress"),
  ] };
  assert.deepEqual(workTimeline(work).map((entry) => `${entry.type}:${entry.items.map((item) => item.id).join("")}`), ["history:m1", "sounds:ab", "history:c", "sounds:d", "history:e"]);
  assert.deepEqual(workStatusPresentation(work), { icon: "sound", text: "Generating a sound" });
  assert.equal(toolGroupSummary([sound("a", "completed", "/a.wav"), sound("b", "completed", "/b.wav")]), "Generated 2 sounds");
});

test("a presented canvas anchors in the run's live work, and a replacement moves the one card to the newest run", () => {
  let conversation = { messages: [createWorkMessage("one", 1)] };
  conversation = appendCanvasMessage(conversation, { canvas: { id: "plan", title: "Plan", kind: "canvas" }, runId: "one" }, { id: "canvas-a" });
  conversation = placeCanvasInWork(conversation, "one", "canvas-a", 5);
  assert.deepEqual(conversation.messages[0].work.items, [{ id: "canvas-canvas-a", type: "canvas", messageId: "canvas-a", startedAt: 5 }]);
  assert.deepEqual([...inlineCanvasMessageIds(conversation.messages)], ["canvas-a"], "the standalone card is hidden while the work shows it");

  conversation = { ...conversation, messages: [...conversation.messages, { id: "user-2", author: "user", text: "Update it" }, createWorkMessage("two", 10)] };
  conversation = appendCanvasMessage(conversation, { canvas: { id: "plan", title: "Plan v2", kind: "canvas" }, runId: "two" }, { id: "canvas-b" });
  conversation = placeCanvasInWork(conversation, "two", conversation.messages.findLast((message) => message.author === "canvas").id, 12);
  const first = conversation.messages.find((message) => message.id === "stream-one");
  const second = conversation.messages.find((message) => message.id === "stream-two");
  assert.deepEqual(first.work.items, [], "the earlier turn no longer shows the replaced card");
  assert.deepEqual(second.work.items.map((item) => item.messageId), ["canvas-a"], "the replaced card keeps its message and shows in the turn that updated it");

  const group = { messages: [{ id: "group-stream-three", author: "bot", text: "Hi" }] };
  assert.equal(placeCanvasInWork(group, "three", "canvas-c"), group, "replies without a work transcript keep the standalone card");
});

test("a steer keeps a canvas card with the work it was presented in", () => {
  let conversation = { messages: [{ id: "user-1", author: "user", text: "Make a plan" }, createWorkMessage("run", 1)] };
  conversation = updateWorkTranscript(conversation, { type: "run.item", runId: "run", item: { id: "say", type: "message", phase: "progress", text: "Here is the plan." } }, 2);
  conversation = placeCanvasInWork(conversation, "run", "canvas-a", 3);
  const steered = steerWorkTranscript(conversation, "run", { id: "user-2", author: "user", text: "Also add costs" }, 4);
  const settled = steered.messages.find((message) => message.id === "stream-run-steer-1");
  assert.deepEqual(settled.work.items.map((item) => item.type), ["message", "canvas"]);
  assert.equal(settled.work.items[0].phase, "final", "the reply before the card still settles as that segment's answer");
  assert.deepEqual(steered.messages.find((message) => message.id === "stream-run").work.items, [], "work after the steer starts clean below the prompt");
  assert.equal(settleSteeredWork({ items: [{ id: "a", type: "canvas", messageId: "x" }] }, 5).items[0].type, "canvas");
});

test("proof captures read as evidence in Activity, with their caption and thumbnail", () => {
  const pending = { type: "tool", label: "browser_capture_proof", detail: "Using connected tool" };
  assert.equal(workToolPresentation(pending).text, "Captured proof");
  const proof = { type: "tool", label: "Captured proof", detail: "Amazon lists the bundle at $499.00.", screenshot: true, dataUrl: "file:///media/proof.jpg" };
  assert.equal(isImageView(proof), true);
  assert.deepEqual(workToolPresentation(proof), { kind: "view", icon: "image", verb: "Captured proof:", target: "Amazon lists the bundle at $499.00.", text: "Captured proof: Amazon lists the bundle at $499.00." });
  assert.equal(toolGroupSummary([proof]), "Captured proof");
  assert.equal(toolGroupSummary([proof, proof]), "Captured 2 proofs");
});
