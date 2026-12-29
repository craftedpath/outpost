import { EFFECT } from "../../src/toolPolicyTable.js";

/**
 * The plan an agent keeps while it works: the steps it means to take, checked
 * off as it goes. Each provider reports it its own way (Claude Code's
 * TodoWrite, Codex's turn/plan/updated, an ACP `plan` update, or Outpost's own
 * update_plan tool on Pi runs); these helpers turn every one of them into one
 * `run.plan` event, which the chat draws as the plan card in the reply.
 */

/** Outpost's own plan tool, given to runs on Outpost's harness, which have no plan tool of their own. */
export const PLAN_TOOL = "update_plan";

const MAX_STEPS = 100;
const MAX_TEXT = 512;

const WORKING = new Set(["inprogress", "working", "active", "running"]);
const DONE = new Set(["completed", "complete", "done", "finished"]);

function text(value) {
  return (typeof value === "string" ? value : "").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
}

/** in_progress, inProgress and "in progress" all read as working. */
function stepStatus(value) {
  const status = String(value || "").toLowerCase().replace(/[^a-z]/g, "");
  if (DONE.has(status)) return "done";
  if (WORKING.has(status)) return "working";
  return "pending";
}

/** Keep the first active step and drop empty titles. */
export function normalizePlanSteps(steps = []) {
  if (!Array.isArray(steps)) return [];
  const normalized = [];
  let sawWorking = false;
  for (const step of steps) {
    const title = text(step?.title);
    if (!title) continue;
    const status = stepStatus(step.status);
    normalized.push({ title, status: sawWorking && status === "working" ? "pending" : status });
    if (status === "working") sawWorking = true;
    if (normalized.length === MAX_STEPS) break;
  }
  return normalized;
}

/** The run event for a plan, or null when it has no steps. */
export function planEvent(steps) {
  const normalized = normalizePlanSteps(steps);
  return normalized.length ? { type: "run.plan", steps: normalized } : null;
}

/** Claude Code's TodoWrite input: `todos` of `{ content, status }`. */
export function planFromTodoWrite(input = {}) {
  return planEvent((Array.isArray(input?.todos) ? input.todos : []).map((todo) => ({ title: todo?.content, status: todo?.status })));
}

/** Codex's `turn/plan/updated`: `plan` of `{ step, status }`, status pending, inProgress or completed. */
export function planFromCodex(params = {}) {
  return planEvent((Array.isArray(params?.plan) ? params.plan : []).map((item) => ({ title: item?.step, status: item?.status })));
}

/** An ACP `plan` session update: `entries` of `{ content, status }`. */
export function planFromAcp(update = {}) {
  return planEvent((Array.isArray(update?.entries) ? update.entries : []).map((entry) => ({ title: entry?.content, status: entry?.status })));
}

/**
 * Outpost's update_plan tool, as a runtime the Pi harness takes. Each call
 * replaces the whole plan and is reported through `onPlan`.
 */
export function createPlanToolRuntime(onPlan = () => {}) {
  return {
    tools: [{
      name: PLAN_TOOL,
      policy: { effect: EFFECT.Read },
      description: "Show the user your plan for a task with three or more steps, and keep it current. Send every step each time, in order, with its status: pending, in_progress (one at a time) or completed. Call it once before you start, then again each time a step starts or finishes, and add steps you discover. Skip it for quick one-step requests.",
      parameters: {
        type: "object",
        properties: {
          steps: {
            type: "array",
            description: "Every step of the plan, in order.",
            items: {
              type: "object",
              properties: {
                title: { type: "string", description: "What the step does, in a few words." },
                status: { type: "string", enum: ["pending", "in_progress", "completed"] },
              },
              required: ["title", "status"],
            },
          },
        },
        required: ["steps"],
      },
    }],
    async executeTool(name, args = {}) {
      if (name !== PLAN_TOOL) throw new Error(`Unknown tool ${name}.`);
      const event = planEvent(args?.steps);
      if (!event) throw new Error("A plan needs at least one step with a title.");
      onPlan(event);
      const done = event.steps.filter((step) => step.status === "done").length;
      return { text: `Plan shown to the user: ${done} of ${event.steps.length} steps done.` };
    },
  };
}
