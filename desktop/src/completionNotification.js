export function awaitingInputNotification({ conversation, question = "", approval = false, preferences }) {
  if (!preferences?.notifyNeedsInput) return null;
  const body = String(question || "").replace(/\s+/g, " ").trim().slice(0, 140);
  return {
    title: `${conversation?.name || "Outpost"} ${approval ? "needs approval" : "needs input"}`,
    ...(body ? { body } : {}),
  };
}

export function failedWorkNotification({ conversation, message, error = "", preferences }) {
  if (!preferences?.notifyNeedsInput) return null;
  if (message?.handoff || message?.internalRelay) return null;

  const body = String(error || "").replace(/\s+/g, " ").trim().slice(0, 140);
  return {
    title: `${conversation?.name || "Outpost"} failed`,
    ...(body ? { body } : {}),
  };
}

export function completedWorkNotification({ conversation, message, preferences, response = "" }) {
  if (!preferences?.notifyCompleted) return null;
  if (message?.routine || message?.handoff || message?.internalRelay) return null;

  const body = String(response || "").replace(/\s+/g, " ").trim().slice(0, 140);
  return {
    title: `${conversation?.name || "Outpost"} finished work`,
    ...(body ? { body } : {}),
  };
}

/**
 * Decides how a thread notification should reach the user:
 * - "none": the thread is already open in a focused window.
 * - "toast": the Outpost window is focused, but showing another thread or screen.
 * - "desktop": the Outpost window is unfocused or hidden; post an OS alert.
 */
export function notificationDelivery({ focused = false, viewingTarget = false } = {}) {
  if (focused && viewingTarget) return "none";
  if (focused) return "toast";
  return "desktop";
}
