/** Frames a second for looping status motion and streamed text. It divides evenly into 60 and 120 Hz displays. */
export const AMBIENT_FPS = 20;
/** Shorter loops are spinners and progress sweeps, which look choppy at this rate and end soon. */
export const AMBIENT_LOOP_MIN_MS = 1200;

/**
 * One timer for everything that changes while an agent works, so streamed text
 * and the status loops are drawn in the same frame instead of one each. It
 * runs only while something needs it.
 */
export function createAmbientClock({ setTimer = setInterval, clearTimer = clearInterval } = {}) {
  let waiting = [];
  let loop = null;
  let timer = null;

  function settle() {
    if (loop || waiting.length) {
      timer ??= setTimer(tick, 1000 / AMBIENT_FPS);
    } else if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  }

  function tick() {
    const due = waiting;
    waiting = [];
    try {
      for (const callback of due) callback();
    } finally {
      loop?.();
      settle();
    }
  }

  return {
    /** Calls `callback` once, on the next tick, before the status loops move. */
    next(callback) {
      waiting.push(callback);
      settle();
    },
    /** Calls `callback` on every tick until it is replaced or set to null. */
    setLoop(callback) {
      loop = callback;
      settle();
    },
  };
}

export const ambientClock = createAmbientClock();

/**
 * Draws long CSS loops, such as the working logo and shimmering status text,
 * at `AMBIENT_FPS` instead of the display's rate. They run for as long as an
 * agent works, and on a 120 Hz display each one repainted the window 120 times
 * a second, which cost more than the rest of the app.
 *
 * Each loop is paused and moved along by the ambient clock, so all of them
 * change in the same frame and nothing is drawn in between. The stylesheet
 * still owns how a loop looks, how long it takes and when it starts or stops.
 *
 * @returns {() => void} Stops pacing and lets the loops run by themselves.
 */
export function paceAmbientMotion({ target = document, now = () => performance.now(), clock = ambientClock } = {}) {
  const loops = new Map();

  function tick() {
    if (target.hidden) return;
    const time = now();
    // Removing the element or its class cancels a loop, and moving it again would bring it back.
    // Reading a state after a move recalculates styles, so every read comes before the first move.
    for (const animation of [...loops.keys()]) if (animation.playState !== "paused") loops.delete(animation);
    for (const [animation, startedAt] of loops) animation.currentTime = time - startedAt;
    if (!loops.size) clock.setLoop(null);
  }

  function onStart(event) {
    const pseudo = event.pseudoElement || null;
    for (const animation of event.target.getAnimations({ subtree: Boolean(pseudo) })) {
      if (animation.animationName !== event.animationName || loops.has(animation)) continue;
      if (animation.effect?.target !== event.target || (animation.effect.pseudoElement || null) !== pseudo) continue;
      const { iterations, duration } = animation.effect.getTiming();
      if (iterations !== Infinity || !(duration >= AMBIENT_LOOP_MIN_MS)) continue;
      loops.set(animation, now() - (animation.currentTime || 0));
      animation.pause();
      clock.setLoop(tick);
    }
  }

  target.addEventListener("animationstart", onStart, true);
  return () => {
    target.removeEventListener("animationstart", onStart, true);
    clock.setLoop(null);
    for (const animation of loops.keys()) if (animation.playState === "paused") animation.play();
    loops.clear();
  };
}
