import assert from "node:assert/strict";
import test from "node:test";
import { createStreamEventQueue } from "../src/streamEvents.js";

const message = (text, seq, runId = "run-1") => ({ type: "agent.message", status: "item.updated", runId, text, seq });
const item = (id, text, seq) => ({ type: "run.item", runId: "run-1", item: { type: "message", id, text }, seq });

function setup() {
  const applied = [];
  let frame = null;
  let frames = 0;
  const queue = createStreamEventQueue({
    applySnapshots: (events) => applied.push(events.map((event) => event.seq)),
    apply: (event) => applied.push(event.type),
    nextFrame: (callback) => { frames += 1; frame = callback; },
  });
  return { queue, applied, frames: () => frames, tick: () => { const due = frame; frame = null; due?.(); } };
}

test("one frame of a reply is one update holding the newest snapshots in arrival order", () => {
  const { queue, applied, tick, frames } = setup();
  queue.push(item("a", "He", 1));
  queue.push(message("He", 2));
  queue.push(item("a", "Hello", 3));
  assert.deepEqual(applied, []);
  tick();
  assert.deepEqual(applied, [[2, 3]], "numbers rise, or the app would drop the later event");
  assert.equal(frames(), 1);
});

test("other events are applied at once, after the text that came before them", () => {
  const { queue, applied, tick } = setup();
  queue.push(message("Hello", 1));
  queue.push({ type: "run.completed", runId: "run-1", seq: 2 });
  assert.deepEqual(applied, [[1], "run.completed"]);
  tick();
  assert.equal(applied.length, 2, "an emptied frame applies nothing");
  queue.push(message("Again", 3, "run-2"));
  tick();
  assert.deepEqual(applied.at(-1), [3]);
});

test("flushing on close leaves nothing behind", () => {
  const { queue, applied, tick } = setup();
  queue.push(message("Hello", 1));
  queue.flush();
  tick();
  assert.deepEqual(applied, [[1]]);
});
