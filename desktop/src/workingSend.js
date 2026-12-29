/**
 * What Enter does while a thread's run is working. Queue holds the message
 * until the run finishes and then starts a new run with it; Steer hands it to
 * the running agent now. Cmd+Enter (Ctrl+Enter) always does the other one, so
 * both stay one key away.
 */
export const WORKING_SEND_MODES = [
  { value: "queue", label: "Queue", description: "Enter waits for the run to finish. ⌘ Enter steers it." },
  { value: "steer", label: "Steer", description: "Enter adds the message to the running work. ⌘ Enter queues it." },
];
export const DEFAULT_WORKING_SEND_MODE = "queue";

export function normalizeWorkingSendMode(value) {
  return WORKING_SEND_MODES.some((mode) => mode.value === value) ? value : DEFAULT_WORKING_SEND_MODE;
}

/**
 * Whether a message sent now should steer the working run. Only a working run
 * with a live run id can take one. A run waiting on a permission or a question
 * keeps new messages in the queue, so they are not read as its answer.
 *
 * @param {{mode?: string, modifier?: boolean, conversation?: {status?: string, runId?: string}}} options
 */
export function shouldSteerWorkingRun({ mode, modifier = false, conversation } = {}) {
  if (conversation?.status !== "working" || !conversation?.runId) return false;
  const steerByDefault = normalizeWorkingSendMode(mode) === "steer";
  return modifier ? !steerByDefault : steerByDefault;
}
