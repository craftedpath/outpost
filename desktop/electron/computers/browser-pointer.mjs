/** Cursor travel time for the inline agent cursor: quick hops, capped long moves. */
export function pointerTravelMs(from, to) {
  if (!from) return 180;
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  return Math.round(Math.min(420, 120 + distance * 0.4));
}

/**
 * One Outpost window has one focused <webview>, so its tabs take turns borrowing
 * focus for input. Each holder runs focus, command, and restore without another
 * tab moving focus in between. Reads and navigation never take this lock.
 */
export function createInputLock() {
  let tail = Promise.resolve();
  return {
    async acquire() {
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      const previous = tail;
      tail = previous.then(() => held);
      await previous;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        release();
      };
    },
  };
}
