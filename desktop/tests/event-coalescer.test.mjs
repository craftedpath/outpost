import test from "node:test";
import assert from "node:assert/strict";
import { botEventCoalesceKey, createEventCoalescer } from "../electron/ai/event-coalescer.mjs";

function harness() {
  const delivered = [];
  let scheduled = null;
  const coalescer = createEventCoalescer({
    deliver: (payload) => delivered.push(payload),
    setTimer: (callback) => { scheduled = callback; return 1; },
    clearTimer: () => { scheduled = null; },
  });
  return { delivered, coalescer, fire: () => { const callback = scheduled; scheduled = null; callback?.(); }, armed: () => scheduled !== null };
}

const snapshot = (text, runId = "r1", id = "message-1-0") => ({ runId, type: "run.item", item: { id, type: "message", text } });

test("only streaming snapshots are coalesced", () => {
  assert.equal(botEventCoalesceKey(snapshot("a")), "r1:run.item:message-1-0");
  assert.equal(botEventCoalesceKey({ runId: "r1", type: "agent.message", text: "a", status: "item.updated" }), "r1:agent.message");
  assert.equal(botEventCoalesceKey({ runId: "r1", type: "thinking", text: "a" }), "r1:thinking");
  for (const type of ["activity", "run.phase", "tool.permission", "prompt.choice", "run.started", "run.completed", "run.failed", "citations"]) {
    assert.equal(botEventCoalesceKey({ runId: "r1", type }), "", `${type} stays ordered`);
  }
});

test("a burst of token snapshots delivers the newest one per item", () => {
  const { delivered, coalescer, fire } = harness();
  coalescer.emit(snapshot("H"));
  coalescer.emit(snapshot("He"));
  coalescer.emit(snapshot("other run", "r2"));
  coalescer.emit(snapshot("Hel"));
  assert.deepEqual(delivered, []);
  fire();
  assert.deepEqual(delivered.map((event) => event.item.text), ["Hel", "other run"]);
});

test("an ordered event flushes pending text first so it never arrives before the text it followed", () => {
  const { delivered, coalescer, armed } = harness();
  coalescer.emit(snapshot("Let me check"));
  coalescer.emit({ runId: "r1", type: "tool.permission", id: "p1" });
  assert.deepEqual(delivered.map((event) => event.type), ["run.item", "tool.permission"]);
  assert.equal(armed(), false);
  coalescer.emit({ runId: "r1", type: "run.completed" });
  assert.equal(delivered.at(-1).type, "run.completed");
});

test("a zero delay delivers every event immediately", () => {
  const delivered = [];
  const coalescer = createEventCoalescer({ deliver: (payload) => delivered.push(payload), delayMs: 0 });
  coalescer.emit(snapshot("H"));
  coalescer.emit(snapshot("He"));
  assert.equal(delivered.length, 2);
});
