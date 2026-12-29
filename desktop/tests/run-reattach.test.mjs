import test from "node:test";
import assert from "node:assert/strict";
import { createRunJournal } from "../electron/ai/run-journal.mjs";
import {
  advanceRunEventCursor,
  appliedRunEventSeq,
  createRunEventGate,
  journalEventsToReplay,
  journalLastSeq,
  reattachableRuns,
} from "../src/runReattach.js";
import { createWorkMessage, updateWorkTranscript } from "../src/workTranscript.js";

function journalHarness(options = {}) {
  const timers = [];
  const journal = createRunJournal({
    setTimer: (callback, ms) => { timers.push({ callback, ms }); return timers.length; },
    clearTimer: () => {},
    ...options,
  });
  return { journal, expire: () => timers.splice(0).forEach(({ callback }) => callback()), timers };
}

const tool = (runId, id, status = "in_progress") => ({ runId, type: "activity", activity: { id, label: "Ran command", status } });
const message = (runId, id, text) => ({ runId, type: "run.item", item: { id, type: "message", phase: "progress", text } });

test("the journal numbers events only for runs it tracks", () => {
  const { journal } = journalHarness();
  journal.start("run-1", { botId: "orbit" });
  assert.equal(journal.record(tool("run-1", "t1")).seq, 1);
  assert.equal(journal.record(tool("run-1", "t2")).seq, 2);
  const untracked = { runId: "run-9", type: "run.phase" };
  assert.equal(journal.record(untracked), untracked);
  assert.equal(journal.record({ type: "workspace.section.created" }).seq, undefined);
  assert.deepEqual(journal.runIds(), ["run-1"]);
  const [snapshot] = journal.snapshot(["run-1"]);
  assert.equal(snapshot.botId, "orbit");
  assert.equal(snapshot.done, false);
  assert.deepEqual(snapshot.events.map((event) => event.seq), [1, 2]);
});

test("a newer streaming snapshot replaces the older one in place with a newer seq", () => {
  const { journal } = journalHarness();
  journal.start("run-1");
  journal.record(message("run-1", "m1", "Read"));
  journal.record(tool("run-1", "t1"));
  journal.record(message("run-1", "m1", "Reading the loader"));
  const [snapshot] = journal.snapshot();
  assert.deepEqual(snapshot.events.map((event) => [event.seq, event.item?.text || event.activity.id]), [[3, "Reading the loader"], [2, "t1"]]);
  assert.equal(journalLastSeq(snapshot), 3);
});

test("a finished run stays in the journal until its retention expires", () => {
  const { journal, expire, timers } = journalHarness({ retainMs: 1000 });
  journal.start("run-1");
  journal.record({ runId: "run-1", type: "run.completed", finalResponse: "Done" });
  journal.finish("run-1");
  assert.equal(timers[0].ms, 1000);
  assert.equal(journal.snapshot()[0].done, true);
  assert.deepEqual(journal.runIds(), ["run-1"]);
  expire();
  assert.deepEqual(journal.runIds(), []);
});

test("the journal drops its oldest events past the cap", () => {
  const { journal } = journalHarness({ maxEvents: 2 });
  journal.start("run-1");
  journal.record(message("run-1", "m1", "a"));
  journal.record(tool("run-1", "t1"));
  journal.record(tool("run-1", "t2"));
  journal.record(message("run-1", "m1", "ab"));
  assert.deepEqual(journal.snapshot()[0].events.map((event) => event.seq), [3, 4]);
});

test("reattachable runs cover live and parked threads and read only the current run's cursor", () => {
  const bots = [{
    id: "orbit",
    runId: "run-live",
    runEventCursor: { runId: "run-live", seq: 7 },
    previousChats: [
      { id: "thread-1", runId: "run-parked", runEventCursor: { runId: "run-old", seq: 90 } },
      { id: "thread-2", runId: "run-gone" },
    ],
  }];
  assert.deepEqual(reattachableRuns(bots, new Set(["run-live", "run-parked"])), [
    { runId: "run-live", botId: "orbit", runEventSeq: 7 },
    { runId: "run-parked", botId: "orbit", runEventSeq: 0 },
  ]);
  assert.deepEqual(reattachableRuns(bots, new Set()), []);
});

test("the cursor advances only for the thread's current run", () => {
  const thread = { runId: "run-2", runEventCursor: { runId: "run-1", seq: 500 } };
  const advanced = advanceRunEventCursor(thread, { runId: "run-2", seq: 3 });
  assert.deepEqual(advanced.runEventCursor, { runId: "run-2", seq: 3 });
  assert.equal(advanceRunEventCursor(advanced, { runId: "run-2", seq: 2 }), advanced);
  assert.equal(advanceRunEventCursor(advanced, { runId: "run-1", seq: 900 }), advanced);
  assert.equal(appliedRunEventSeq(advanced, "run-1"), 0);
});

test("the gate holds a reattaching run, then releases only events newer than the replay", () => {
  const gate = createRunEventGate();
  gate.hold(["run-1"]);
  assert.equal(gate.accept({ runId: "run-1", seq: 4, type: "run.phase" }), false);
  assert.equal(gate.accept({ runId: "run-1", seq: 6, type: "run.phase" }), false);
  assert.equal(gate.accept({ runId: "run-2", seq: 1, type: "run.phase" }), true);
  assert.equal(gate.accept({ type: "workspace.section.created" }), true);

  const released = gate.release("run-1", 5);
  assert.deepEqual(released.map((event) => event.seq), [6]);
  assert.equal(gate.isHeld("run-1"), false);
  assert.equal(gate.accept({ runId: "run-1", seq: 6, type: "run.phase" }), false);
  assert.equal(gate.accept({ runId: "run-1", seq: 7, type: "run.phase" }), true);
});

test("replaying the missed journal restores the transcript a reload cut off", () => {
  const { journal } = journalHarness();
  journal.start("run-1", { botId: "orbit" });
  const events = [
    journal.record(message("run-1", "m1", "Reading the loader")),
    journal.record(tool("run-1", "t1")),
    journal.record(tool("run-1", "t1", "completed")),
    journal.record(tool("run-1", "t2")),
    journal.record(tool("run-1", "t2", "completed")),
    journal.record({ runId: "run-1", type: "run.item", item: { id: "m2", type: "message", phase: "final", text: "Added the starter level." } }),
    journal.record({ runId: "run-1", type: "run.completed", finalResponse: "Added the starter level." }),
  ];
  journal.finish("run-1");

  // The saved state saw the first three events before the page reloaded.
  let saved = { runId: "run-1", messages: [createWorkMessage("run-1", 0)] };
  for (const event of events.slice(0, 3)) saved = advanceRunEventCursor(updateWorkTranscript(saved, event, 1), event);
  const [run] = reattachableRuns([{ id: "orbit", ...saved }], new Set(journal.runIds()));
  assert.equal(run.runEventSeq, 3);

  let restored = saved;
  for (const event of journalEventsToReplay(journal.snapshot([run.runId])[0], run.runEventSeq)) restored = updateWorkTranscript(restored, event, 2);
  const work = restored.messages[0].work;
  assert.equal(work.status, "completed");
  assert.deepEqual(work.items.map((item) => [item.id, item.status || item.phase]), [
    ["m1", "progress"],
    ["t1", "completed"],
    ["t2", "completed"],
    ["m2", "final"],
  ]);
});
