const MAX_BODY_LENGTH = 140;

/** Keeps only the string ids the renderer needs to reopen the notifying thread. */
function notificationTarget(target) {
  const conversationId = typeof target?.conversationId === "string" ? target.conversationId : "";
  if (!conversationId) return null;
  const runId = typeof target.runId === "string" ? target.runId : "";
  return runId ? { conversationId, runId } : { conversationId };
}

/**
 * Posts a native desktop notification from the main process. Electron 42 sends
 * macOS notifications through UNNotification, which drops them silently unless
 * the app is signed and authorized, so failures are logged instead of lost.
 * Shown notifications are held until they close: Electron removes a
 * garbage-collected notification from Notification Center. A click hands the
 * request's conversation target back so the renderer can open that thread.
 */
export function createDesktopNotifier({
  Notification,
  onClick = () => {},
  log = console,
} = {}) {
  const live = new Set();

  return function showDesktopNotification(request = {}) {
    const title = String(request.title || "").trim();
    if (!title || !Notification?.isSupported?.()) return false;
    const body = String(request.body || "").replace(/\s+/g, " ").trim().slice(0, MAX_BODY_LENGTH);
    let notification;
    try {
      notification = new Notification(body ? { title, body } : { title });
    } catch (error) {
      log.warn?.("[outpost] Desktop notification could not be created:", error?.message || error);
      return false;
    }
    const target = notificationTarget(request.target);
    live.add(notification);
    const release = () => live.delete(notification);
    notification.on("click", () => {
      release();
      onClick(target);
    });
    notification.on("close", release);
    notification.on("failed", (_event, error) => {
      release();
      log.warn?.("[outpost] macOS did not show the desktop notification:", error);
    });
    notification.show();
    return true;
  };
}
