import { isSpeedUnavailableError } from "./modelSpeed.js";

/** Failures that need an explicit choice before the queue can continue. */
const RECOVERABLE_REASONS = new Set(["run-limit", "usage-limit"]);

export function runFailureConversationState(event = {}, interruptedMessage = null) {
  const speedUnavailable = Boolean(interruptedMessage) && isSpeedUnavailableError(event.error);
  const requiresRecovery = speedUnavailable || (RECOVERABLE_REASONS.has(event.reason)
    && event.recoverable === true
    && (event.reason !== "usage-limit" || Boolean(event.fallback?.providerId))
    && Boolean(interruptedMessage));

  return {
    status: requiresRecovery ? "needs-input" : "idle",
    queuePaused: Boolean(interruptedMessage),
    requiresRecovery,
    ...(requiresRecovery ? { recovery: speedUnavailable ? "speed-unavailable" : event.reason } : {}),
  };
}
