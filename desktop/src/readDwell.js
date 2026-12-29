import { useEffect, useRef } from "react";

/** How long a thread stays on screen, with the window in front, before it counts as read. */
export const READ_DWELL_MS = 1500;

/**
 * A countdown that only runs while the window has focus: blur pauses it and
 * focus resumes it with the time that was left. Returns a cancel function.
 *
 * @param {{ ms?: number, onDone: () => void, hasFocus?: () => boolean, target?: EventTarget, now?: () => number }} options
 */
export function startFocusedCountdown({ ms = READ_DWELL_MS, onDone, hasFocus = () => document.hasFocus(), target = window, now = () => Date.now() }) {
  let remaining = ms;
  let startedAt = 0;
  let timer = null;
  let finished = false;
  const run = () => {
    if (finished || timer || !hasFocus()) return;
    startedAt = now();
    timer = setTimeout(() => {
      timer = null;
      finished = true;
      cleanup();
      onDone();
    }, Math.max(0, remaining));
  };
  const pause = () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    remaining -= now() - startedAt;
  };
  function cleanup() {
    target.removeEventListener("focus", run);
    target.removeEventListener("blur", pause);
  }
  target.addEventListener("focus", run);
  target.addEventListener("blur", pause);
  run();
  return () => {
    finished = true;
    if (timer) clearTimeout(timer);
    timer = null;
    cleanup();
  };
}

/**
 * Counts a thread as read after READ_DWELL_MS on screen with the window in front.
 * `pendingKey` names the visit being timed (null when nothing is pending);
 * `onRead` marks it read. Changing the key or clearing it cancels the countdown.
 */
export function useReadDwell(pendingKey, onRead) {
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;
  useEffect(() => {
    if (!pendingKey) return undefined;
    return startFocusedCountdown({ onDone: () => onReadRef.current?.(pendingKey) });
  }, [pendingKey]);
}

/** Keys and clicks that count as reading. Cmd and Ctrl shortcuts, such as stepping the queue, do not. */
export function isReadingInteraction(event) {
  if (event?.type === "keydown") return !(event.metaKey || event.ctrlKey);
  return true;
}
