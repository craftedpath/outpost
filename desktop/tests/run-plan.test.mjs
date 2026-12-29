import test from "node:test";
import assert from "node:assert/strict";
import { PLAN_TOOL, createPlanToolRuntime, normalizePlanSteps, planFromAcp, planFromCodex, planFromTodoWrite } from "../electron/ai/run-plan.mjs";
import { createClaudeCodeEventAdapter } from "../electron/ai/claude-code-session.mjs";
import { createCodexEventAdapter } from "../electron/ai/codex-session.mjs";
import { createPiEventAdapter } from "../electron/ai/pi-events.mjs";
import { buildToolCatalog, classifyToolCall } from "../electron/ai/tool-policy.mjs";
import { createWorkMessage, updateWorkTranscript, steerWorkTranscript, toolGroupSummary } from "../src/workTranscript.js";

const STEPS = [
  { title: "Download the Render invoice", status: "done" },
  { title: "Download the Vercel invoice", status: "working" },
  { title: "Upload them to Drive", status: "pending" },
];

test("every provider's plan becomes the same steps", () => {
  const fromClaude = planFromTodoWrite({ todos: [
    { content: "Download the Render invoice", status: "completed", activeForm: "Downloading the Render invoice" },
    { content: "Download the Vercel invoice", status: "in_progress", activeForm: "Opening Vercel's invoices" },
    { content: "Upload them to Drive", status: "pending", activeForm: "Uploading" },
  ] });
  assert.deepEqual(fromClaude, { type: "run.plan", steps: STEPS });
  const fromCodex = planFromCodex({ plan: [
    { step: "Download the Render invoice", status: "completed" },
    { step: "Download the Vercel invoice", status: "inProgress" },
    { step: "Upload them to Drive", status: "pending" },
  ] });
  assert.deepEqual(fromCodex.steps.map((step) => step.status), ["done", "working", "pending"]);
  const fromAcp = planFromAcp({ sessionUpdate: "plan", entries: [{ content: "Read the page", status: "in_progress", priority: "high" }] });
  assert.deepEqual(fromAcp.steps, [{ title: "Read the page", status: "working" }]);
});

test("a plan keeps one working step, drops untitled steps, and an empty plan is no event", () => {
  const steps = normalizePlanSteps([
    { title: "One", status: "in_progress" },
    { title: "  ", status: "pending" },
    { title: "Two", status: "in progress" },
    { title: "Three", status: "something else" },
  ]);
  assert.deepEqual(steps, [{ title: "One", status: "working" }, { title: "Two", status: "pending" }, { title: "Three", status: "pending" }]);
  assert.equal(planFromTodoWrite({ todos: [] }), null);
  assert.equal(planFromCodex({}), null);
});

test("Outpost's own plan tool reports the plan and refuses an empty one", async () => {
  const reported = [];
  const runtime = createPlanToolRuntime((event) => reported.push(event));
  assert.equal(runtime.tools[0].name, PLAN_TOOL);
  const result = await runtime.executeTool(PLAN_TOOL, { steps: [{ title: "Find the invoice", status: "completed" }, { title: "Upload it", status: "in_progress" }] });
  assert.match(result.text, /1 of 2 steps done/);
  assert.deepEqual(reported[0].steps.map((step) => step.status), ["done", "working"]);
  await assert.rejects(runtime.executeTool(PLAN_TOOL, { steps: [] }), /at least one step/);
});

test("Claude Code's TodoWrite becomes the plan, not a transcript row", () => {
  const events = [];
  const adapter = createClaudeCodeEventAdapter({ onEvent: (event) => events.push(event) });
  adapter.handle({ type: "assistant", parent_tool_use_id: null, message: { id: "m1", content: [{ type: "tool_use", id: "todo1", name: "TodoWrite", input: { todos: [{ content: "Open Render", status: "in_progress", activeForm: "Opening Render" }] } }] } });
  adapter.handle({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "todo1", content: [{ type: "text", text: "Todos have been modified" }] }] } });
  assert.deepEqual(events, [{ type: "run.plan", steps: [{ title: "Open Render", status: "working" }] }]);
});

test("Codex's turn/plan/updated becomes the plan", async () => {
  const events = [];
  const adapter = createCodexEventAdapter({ onEvent: (event) => events.push(event) });
  await adapter.handle("turn/plan/updated", { threadId: "t", turnId: "u", explanation: null, plan: [{ step: "Open Render", status: "inProgress" }] });
  assert.deepEqual(events, [{ type: "run.plan", steps: [{ title: "Open Render", status: "working" }] }]);
});

test("only the registered Pi plan tool is local, and its successful execution adds no tool row", () => {
  const catalog = buildToolCatalog({ plan: createPlanToolRuntime() });
  const toolName = PLAN_TOOL;
  assert.equal(classifyToolCall({ toolName }, { catalog }).effect, "read");
  assert.notEqual(classifyToolCall({ toolName }).effect, "read");
  const events = [];
  const adapter = createPiEventAdapter({ onEvent: (event) => events.push(event) });
  adapter.handle({ type: "tool_execution_start", toolCallId: "p", toolName });
  adapter.handle({ type: "tool_execution_end", toolCallId: "p" });
  assert.deepEqual(events, []);
  adapter.handle({ type: "tool_execution_end", toolCallId: "bad", toolName, isError: true });
  assert.equal(events[0].activity.status, "failed");
});

test("plan updates replace the current checklist across steering and restoration", () => {
  let chat = { messages: [createWorkMessage("run", 1)] };
  const send = (event) => { chat = updateWorkTranscript(chat, { ...event, runId: "run" }); };
  send({ type: "run.item", item: { id: "start", type: "message", phase: "progress", text: "Getting started." } });
  send({ type: "run.plan", steps: STEPS });
  assert.equal(chat.messages[0].work.streamingText, false);
  chat = steerWorkTranscript(chat, "run", { id: "new", author: "user", text: "Skip the upload" });
  assert.equal(chat.messages[0].work.plan, undefined);
  assert.deepEqual(chat.messages.at(-1).work.plan.steps, STEPS);
  const steps = STEPS.slice(0, 2).map(({ title }) => ({ title, status: "done" }));
  send({ type: "run.plan", steps });
  send({ type: "run.completed", finalResponse: "Downloaded." });
  const restored = JSON.parse(JSON.stringify(chat));
  assert.deepEqual(restored.messages.filter((m) => m.work?.plan).map((m) => m.work.plan.steps), [steps]);
});

test("Codex command counts reflect unique calls, including failures, across start and completion", async () => {
  let chat = { messages: [createWorkMessage("r")] };
  const adapter = createCodexEventAdapter({ onEvent(event) {
    chat = updateWorkTranscript(chat, { ...event, runId: "r" });
  } });
  for (let i = 0; i < 5; i++) {
    const item = { id: String(i), type: "commandExecution", command: "npm test" };
    await adapter.handle("item/started", { item });
    await adapter.handle("item/completed", { item: { ...item, exitCode: i === 1 ? 1 : 0 } });
  }
  const items = chat.messages[0].work.items;
  assert.equal(toolGroupSummary(items), "Ran 5 commands, 1 failed");
  const setup = ["Grep", "Loaded skill", "Read file", "Listed folder"].map(label => ({ label }));
  assert.match(toolGroupSummary([...setup, ...items]), /ran 5 commands, and 1 more, 1 failed/);
  assert.equal(toolGroupSummary([...items, { label: "Loaded skill" }, { label: "Loaded skill", status: "failed" }]), "Ran 5 commands, loaded 2 skills, 2 failed");
  assert.equal(toolGroupSummary([...items, { kind: "command", label: "Edited files" }, { kind: "command", label: "Deleted file" }]), "Ran 5 commands, edited files, deleted file, 1 failed");
});
