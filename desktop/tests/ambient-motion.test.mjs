import assert from "node:assert/strict";
import test from "node:test";
import { AMBIENT_LOOP_MIN_MS, createAmbientClock, paceAmbientMotion } from "../src/ambientMotion.js";

function setup() {
  const listeners = {};
  let time = 1000;
  let tick = null;
  const log = [];
  const target = { hidden: false, addEventListener: (type, listener) => { listeners[type] = listener; }, removeEventListener: (type) => { delete listeners[type]; } };
  const clock = createAmbientClock({ setTimer: (callback) => { tick = callback; return 1; }, clearTimer: () => { tick = null; } });
  const stop = paceAmbientMotion({ target, now: () => time, clock });
  function start({ name = "shimmer", duration = 2000, iterations = Infinity, pseudoElement = null, currentTime = 0 } = {}) {
    const element = {};
    const animation = {
      animationName: name, state: "running", time: currentTime,
      effect: { target: element, pseudoElement, getTiming: () => ({ duration, iterations }) },
      get playState() { log.push("read"); return this.state; },
      get currentTime() { return this.time; },
      set currentTime(value) { log.push("move"); this.time = value; },
      pause() { this.state = "paused"; },
      play() { this.state = "running"; },
    };
    element.getAnimations = ({ subtree } = {}) => (pseudoElement && !subtree ? [] : [animation]);
    listeners.animationstart({ target: element, animationName: name, pseudoElement: pseudoElement || "" });
    return animation;
  }
  return { start, stop, target, log, clock, running: () => tick !== null, advance: (ms) => { time += ms; tick?.(); } };
}

test("a long loop is moved by the shared timer from where it was", () => {
  const pacer = setup();
  const first = pacer.start({ currentTime: 300 });
  const pseudo = pacer.start({ pseudoElement: "::after" });
  pacer.advance(50);
  assert.equal(first.state, "paused");
  assert.equal(first.time, 350);
  assert.equal(pseudo.time, 50);
});

test("spinners and one-time animations keep the display's rate", () => {
  const pacer = setup();
  assert.equal(pacer.start({ duration: AMBIENT_LOOP_MIN_MS - 1 }).state, "running");
  assert.equal(pacer.start({ iterations: 1 }).state, "running");
  assert.equal(pacer.running(), false);
});

test("a cancelled loop is dropped, never revived, and the timer ends with the last one", () => {
  const pacer = setup();
  const loop = pacer.start();
  loop.state = "idle";
  pacer.advance(50);
  assert.equal(loop.time, 0);
  assert.equal(pacer.running(), false);
  pacer.start();
  assert.equal(pacer.running(), true);
});

test("every state is read before anything moves, so a tick recalculates styles once", () => {
  const pacer = setup();
  for (let index = 0; index < 3; index += 1) pacer.start();
  pacer.log.length = 0;
  pacer.advance(50);
  assert.deepEqual(pacer.log, ["read", "read", "read", "move", "move", "move"]);
});

test("a hidden window does no work, and stopping hands the loops back", () => {
  const pacer = setup();
  const loop = pacer.start();
  pacer.target.hidden = true;
  pacer.advance(50);
  assert.equal(loop.time, 0);
  pacer.stop();
  assert.equal(loop.state, "running");
  assert.equal(pacer.running(), false);
});

test("streamed text waits for the same tick and is drawn before the loops move", () => {
  const pacer = setup();
  pacer.start();
  pacer.log.length = 0;
  pacer.clock.next(() => pacer.log.push("text"));
  assert.deepEqual(pacer.log, []);
  pacer.advance(50);
  assert.deepEqual(pacer.log, ["text", "read", "move"]);
  pacer.log.length = 0;
  pacer.advance(50);
  assert.deepEqual(pacer.log, ["read", "move"], "a callback runs once");
});

test("the timer runs for text alone and stops after it", () => {
  const pacer = setup();
  let calls = 0;
  pacer.clock.next(() => { calls += 1; });
  assert.equal(pacer.running(), true);
  pacer.advance(50);
  assert.equal(calls, 1);
  assert.equal(pacer.running(), false);
});
