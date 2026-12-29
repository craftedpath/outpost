import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import {
  collectDueRoutines, compileCron, createRoutineFromToolArgs, isRoutineDue, localScheduleDateTime,
  markRoutineDispatched, nextRoutineRun, normalizeRoutine, normalizeRunAt, publicRoutineRecord,
  routineChangesFromToolArgs, runAtFromLocalDateTime, updateRoutine,
} from "../src/routineSchedule.js";
import { createTeammateToolRuntime, OUTPOST_TEAMMATE_TOOLS } from "../electron/workspace/teammate-tools.mjs";

const now = new Date("2027-01-10T12:00:00Z");
const runAt = "2027-01-11T09:00:00-05:00";
const due = new Date("2027-01-11T14:00:00Z");
const create = (args = {}) => createRoutineFromToolArgs({ name: "Check the report", instruction: "Read the latest report.", when: "once", run_at: runAt, ...args }, { id: "once", now });

test("Once stores an absolute instant, never a cron expression, and keeps Project and folder ownership", () => {
  const routine = create();
  assert.equal(routine.schedule.kind, "once");
  assert.equal(routine.schedule.runAt, due.toISOString());
  assert.equal(routine.cron, "");
  assert.equal(compileCron(routine.schedule), "");
  assert.equal(routine.enabled, true);
  assert.equal(nextRoutineRun(routine, now).toISOString(), due.toISOString());
  const record = publicRoutineRecord(routine, { id: "folder", kind: "codebase", workspace: "/sites/reports", name: "reports", projectLink: { id: "client", name: "Acme", providerId: "orbitos" } });
  assert.equal(record.schedule, "once");
  assert.equal(record.run_at, due.toISOString());
  assert.equal(record.completed_at, null);
  assert.equal(record.runs_in, "folder");
  assert.equal(record.project, "Acme");
  assert.equal(record.codebase, "reports");
  assert.equal(create({ when: "one-time" }).schedule.kind, "once");
});

test("one-time tools require a real future date, timezone and no cron approximation", () => {
  for (const run_at of [undefined, "", "tomorrow at 9", "2027-01-11T09:00", "2027-02-30T09:00:00Z", "2027-13-11T09:00:00Z", "2027-01-11T24:00:00Z", "2027-01-11T09:00:00+25:00", now.toISOString(), "2027-01-09T09:00:00Z"]) {
    assert.throws(() => create({ run_at }), undefined, String(run_at));
  }
  assert.throws(() => create({ cron: "0 9 11 1 *" }), /not cron/);
  assert.throws(() => routineChangesFromToolArgs(create(), { time: "10:00" }, { now }), /run_at/);
  assert.throws(() => create({ when: "daily" }), /when=once/);
  assert.equal(normalizeRunAt("2028-02-29T09:00:00Z"), "2028-02-29T09:00:00.000Z");
  assert.equal(normalizeRunAt("2027-02-29T09:00:00Z"), "");
});

test("a missed one-time schedule catches up once, persists completion, and never repeats on resume or rename", () => {
  const routine = create();
  assert.equal(isRoutineDue(routine, new Date(due.getTime() - 1)), false);
  assert.equal(isRoutineDue(routine, due), true);
  const reopened = new Date("2027-01-14T10:00:00Z");
  const items = collectDueRoutines([{ id: "agent", routines: [routine] }], reopened);
  assert.equal(items.length, 1);
  assert.equal(items[0].tick.toISOString(), due.toISOString());
  const consumed = markRoutineDispatched(routine, items[0].tick, reopened);
  assert.equal(consumed.enabled, false);
  assert.equal(consumed.completedAt, reopened.toISOString());
  assert.equal(consumed.lastRunAt, due.toISOString());
  const restored = normalizeRoutine(JSON.parse(JSON.stringify(consumed)), reopened);
  assert.equal(restored.completedAt, consumed.completedAt);
  assert.equal(nextRoutineRun(restored, reopened), null);
  assert.equal(isRoutineDue(restored, reopened), false);
  assert.equal(isRoutineDue({ ...restored, enabled: true }, reopened), false);
  assert.equal(updateRoutine(restored, { name: "Renamed" }, reopened).completedAt, consumed.completedAt);
  assert.throws(() => routineChangesFromToolArgs(restored, { enabled: true }, { now: reopened }), /already ran/);
  assert.equal(publicRoutineRecord(restored).completed_at, consumed.completedAt);
});

test("test runs and pauses do not consume a one-time schedule; rescheduling needs an explicit future date", () => {
  const routine = create();
  const paused = updateRoutine(routine, { enabled: false }, now);
  assert.equal(isRoutineDue(paused, due), false);
  assert.equal(paused.completedAt, null);
  assert.equal(isRoutineDue(updateRoutine(paused, { enabled: true }, due), due), true);
  const completed = markRoutineDispatched(routine, due, due);
  const after = new Date("2027-01-12T12:00:00Z");
  const revisedTime = "2027-01-13T18:00:00Z";
  const changes = routineChangesFromToolArgs(completed, { run_at: revisedTime }, { now: after });
  const revised = updateRoutine(completed, changes, after);
  assert.equal(revised.completedAt, null);
  assert.equal(revised.enabled, true);
  assert.equal(isRoutineDue(revised, after), false);
  assert.equal(isRoutineDue(revised, new Date(revisedTime)), true);
  assert.throws(() => routineChangesFromToolArgs(completed, { run_at: runAt }, { now: after }), /future/);
  const daily = updateRoutine(completed, routineChangesFromToolArgs(completed, { when: "daily" }, { now: after }), after);
  assert.equal(daily.completedAt, undefined);
  assert.notEqual(daily.cron, "");
});

test("malformed persisted Once schedules cannot fall back to a saved hourly cron", () => {
  const invalid = normalizeRoutine({ ...create(), schedule: { kind: "once", runAt: "bad" }, cron: "* * * * *" }, now);
  assert.equal(invalid.enabled, false);
  assert.equal(invalid.cron, "");
  assert.equal(isRoutineDue(invalid, due), false);
  assert.equal(isRoutineDue({ ...create(), prompt: "" }, due), false);
  const pastEdit = updateRoutine(create(), { schedule: { kind: "once", runAt: "2027-01-09T10:00:00Z" } }, now);
  assert.equal(pastEdit.enabled, false, "editing a date into the past must not immediately dispatch a task");
  assert.equal(normalizeRoutine(create(), new Date("2027-02-01T00:00:00Z")).enabled, true, "restoring an overdue schedule still catches up");
  assert.equal(isRoutineDue({ ...create(), trigger: { id: "webhook", source: "webhook" } }, due), false);
});

test("local date/time edits keep an absolute instant and reject daylight saving gaps", () => {
  assert.equal(runAtFromLocalDateTime(localScheduleDateTime(due.toISOString())), due.toISOString());
  const script = `import {runAtFromLocalDateTime,localScheduleDateTime} from './src/routineSchedule.js'; console.log(JSON.stringify({gap:runAtFromLocalDateTime('2027-03-14T02:30'),winter:runAtFromLocalDateTime('2027-01-11T09:00'),summer:runAtFromLocalDateTime('2027-07-11T09:00'),display:localScheduleDateTime('2027-01-11T14:00:00Z')}));`;
  const values = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: new URL("..", import.meta.url), env: { ...process.env, TZ: "America/New_York" }, encoding: "utf8" }));
  assert.deepEqual(values, { gap: "", winter: "2027-01-11T14:00:00.000Z", summer: "2027-07-11T13:00:00.000Z", display: "2027-01-11T09:00" });
});

test("agents can create, list and reschedule one-offs through the real tool runtime", async () => {
  const events = [];
  const owner = { id: "orbit", name: "Outpost", workspaceRole: "primary", routines: [] };
  const runtime = createTeammateToolRuntime({ teammates: [owner], requestedByBotId: "orbit", onMutation: (event) => events.push(event) });
  const future = new Date(Date.now() + 86400000).toISOString();
  const result = JSON.parse((await runtime.executeTool("create_routine", { name: "One-off check", instruction: "Check the report.", when: "once", run_at: future })).text);
  assert.equal(result.created.run_at, future);
  assert.equal(events[0].routine.schedule.kind, "once");
  const listed = JSON.parse((await runtime.executeTool("list_routines")).text);
  assert.equal(listed.routines.length, 1);
  assert.equal(listed.routines[0].run_at, future);
  assert.equal(listed.timezone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert.ok(Math.abs(Date.parse(listed.current_time) - Date.now()) < 5000);
  const revised = new Date(Date.now() + 172800000).toISOString();
  const update = JSON.parse((await runtime.executeTool("update_routine", { routine_id: result.created.id, run_at: revised })).text);
  assert.equal(update.updated.run_at, revised);
  assert.equal(JSON.parse((await runtime.executeTool("list_routines")).text).routines.length, 1);
  for (const name of ["create_routine", "update_routine"]) {
    assert.equal(OUTPOST_TEAMMATE_TOOLS.find((tool) => tool.name === name).parameters.properties.run_at.type, "string");
  }
});

test("App dispatch consumes the schedule in the same state update that creates its thread; tests do not consume it", async () => {
  const source = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(source, /seedStartedThread\(\{[\s\S]*?routines: routineItemsFor\(current\)\.map\(\(item\) => !test && !triggerEvent && item\.id === routine\.id \? markRoutineDispatched\(item, tick\) : item\)/);
  assert.match(source, /routine\.completedAt \? \{ completedAt: routine\.completedAt \}/);
  const mcp = await readFile(new URL("../electron/workspace/teammate-mcp.mjs", import.meta.url), "utf8");
  assert.equal((mcp.match(/run_at: z\.string\(\)/g) || []).length, 2);
  const skill = await readFile(new URL("../.outpost/skills/outpost-routines/SKILL.md", import.meta.url), "utf8");
  assert.match(skill, /when: "once"/);
  assert.match(skill, /Test run does not consume/);
});
