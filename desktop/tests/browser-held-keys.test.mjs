import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { createHeldKeys } from "../electron/computers/browser-held-keys.mjs";

function fakePage(id) {
  const page = new EventEmitter();
  page.id = id;
  page.sent = [];
  page.isDestroyed = () => false;
  page.sendInputEvent = ({ type, keyCode, modifiers }) => page.sent.push([type, keyCode, ...modifiers]);
  for (const method of ["selectAll", "copy", "cut", "paste", "undo", "redo"]) page[method] = () => page.sent.push([method]);
  /** Presses a key and says whether the page was allowed to see it. */
  page.press = (key, extra = {}, type = "keyDown") => {
    const event = { defaultPrevented: Boolean(extra.claimed), preventDefault() { this.defaultPrevented = true; } };
    page.emit("before-input-event", event, { type, key, shift: false, control: false, alt: false, meta: false, ...extra });
    return !event.defaultPrevented;
  };
  return page;
}

test("keys pressed while the agent has focus are typed into the person's page, in order", () => {
  const agent = fakePage(1), person = fakePage(2);
  const keys = createHeldKeys("darwin");
  keys.watch(agent);
  keys.watch(person);
  assert.equal(agent.press("A", { shift: true }), false);
  assert.equal(agent.press("A", { shift: true }, "keyUp"), false);
  assert.equal(person.press(" "), false, "a key that reaches the person's page early waits its turn");
  agent.press("Enter");
  agent.press("ArrowLeft");
  keys.release(person);
  assert.deepEqual(agent.sent, []);
  assert.deepEqual(person.sent, [
    ["keyDown", "A", "shift"], ["char", "A", "shift"], ["keyUp", "A", "shift"],
    ["keyDown", "Space"], ["char", " "],
    ["keyDown", "Enter"], ["char", "\r"],
    ["keyDown", "Left"],
  ]);
  assert.equal(agent.press("b"), true, "nothing is held after release");
});

test("editing shortcuts run in the person's page", () => {
  const agent = fakePage(1), person = fakePage(2);
  const keys = createHeldKeys("darwin");
  keys.watch(agent);
  agent.press("v", { meta: true });
  agent.press("v", { meta: true }, "keyUp");
  agent.press("Z", { meta: true, shift: true });
  keys.release(person);
  assert.deepEqual(person.sent, [["paste"], ["redo"]]);
});

test("Outpost shortcuts and keys another listener used are not held", () => {
  const agent = fakePage(1), person = fakePage(2);
  const keys = createHeldKeys("darwin");
  keys.watch(agent);
  assert.equal(agent.press("k", { meta: true }), true);
  agent.press("Escape", { claimed: true });
  keys.release(person);
  assert.deepEqual(person.sent, []);
});
