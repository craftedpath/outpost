import { queuedMessageTiming } from "../../../desktop/src/composerSendAction.js";
import type { Thread, WorkingSendMode } from "./types";

export type SendAction = "send" | "queue" | "steer";

/** Whether this Mac takes the queue.* commands. Older Macs send a read-only list without `queue`. */
export function queueControlsAvailable(thread: Thread | null) {
  return Boolean(thread?.queue);
}

/** The header's total, which can pass the rows the Mac sends. */
export function queueCount(thread: Thread) {
  return thread.queue?.count ?? thread.queued.length;
}

/** The desktop card's status: shown only when dispatch is blocked. */
export function queueStatus(thread: Thread) {
  const locked = Boolean(thread.queue?.locked);
  const paused = Boolean(thread.queue?.paused);
  return locked || paused ? queuedMessageTiming({ working: thread.running, locked, paused }) : "";
}

/**
 * What the composer's button does, and the other choice the desktop keeps on
 * Cmd+Enter. The Mac's Settings > Models picks which is the default while a run
 * works. `modifier` on the send command means "do the other one".
 */
export function composerSendActions(thread: Thread | null, workingSend?: WorkingSendMode): { primary: SendAction; alternate: Exclude<SendAction, "send"> | null } {
  if (!thread?.running) return { primary: "send", alternate: null };
  if (!queueControlsAvailable(thread) || !workingSend) return { primary: "queue", alternate: null };
  return workingSend === "steer" ? { primary: "steer", alternate: "queue" } : { primary: "queue", alternate: "steer" };
}

/** A message sent now lands in the queue or the run, so it never needs a pending bubble in the transcript. */
export function sendLandsInQueue(thread: Thread | null) {
  return Boolean(thread && (thread.running || thread.queued.length));
}
