const STARTER_AUTHORS = new Set(["user", "routine", "delegation"]);

export function isRunReply(message, runId) {
  if (!message || !runId) return false;
  if (message.id === `stream-${runId}` || message.id === `group-stream-${runId}`) return true;
  return message.runId === runId && (message.author === "bot" || message.author === "error");
}

export function hasRunStreamStarted(messages = [], runId) {
  if (!runId) return false;
  return messages.some((message) => (
    message.id === `stream-${runId}` || message.id === `group-stream-${runId}`
  ) && String(message.text || "").trim());
}

export function hasVisibleRunStreamStarted(messages = [], runId) {
  if (!hasRunStreamStarted(messages, runId)) return false;
  return messages.some((message) => (
    (message.id === `stream-${runId}` || message.id === `group-stream-${runId}`)
    && String(message.text || "").trim()
    && isVisibleConversationMessage(message, messages)
  ));
}

export function isPrivateHandoffReply(message, messages = []) {
  if (!message) return false;
  if (message.privateHandoff || (message.author === "bot" && message.handoff)) return true;
  if (message.author !== "bot") return false;
  const runId = message.runId || (String(message.id || "").startsWith("stream-") ? message.id.slice(7) : "");
  if (!runId) return false;
  return messages.some((item) => item?.runId === runId && item.author === "delegation" && item.handoff);
}

export function isVisibleConversationMessage(message, messages = []) {
  if (!message || isPrivateHandoffReply(message, messages)) return false;
  if (message.author === "choice" && message.livePermission) return false;
  if (message.author === "bot") return Boolean(message.work || String(message.text || "").trim());
  return true;
}

export function visibleConversationMessages(messages = []) {
  return messages.filter((message) => isVisibleConversationMessage(message, messages));
}

function lastMatchingIndex(messages, predicate) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (predicate(messages[index])) return index;
  }
  return -1;
}

export function activityStackInsertIndex(messages = [], activityRunId, hasActivities = false) {
  if (!hasActivities) return -1;

  const replyIndex = activityRunId
    ? lastMatchingIndex(messages, (message) => isRunReply(message, activityRunId))
    : -1;
  if (replyIndex >= 0) return replyIndex;

  const starterIndex = activityRunId
    ? lastMatchingIndex(messages, (message) => message.runId === activityRunId && STARTER_AUTHORS.has(message.author))
    : -1;
  if (starterIndex >= 0) return starterIndex + 1;
  return messages.length;
}

export function activityStatusKind(status) {
  const value = String(status || "").trim().toLowerCase().replace(/[_-]/g, "");
  if (["completed", "complete", "success"].includes(value)) return "completed";
  if (["failed", "cancelled", "canceled", "timedout", "timeout", "error", "interrupted"].includes(value)) return "failed";
  return "running";
}

export function settleActivities(activities = []) {
  return (Array.isArray(activities) ? activities : []).map((activity) => (
    activity?.status && activityStatusKind(activity.status) === "running"
      ? { ...activity, status: "failed" }
      : activity
  ));
}

export function mergeRunActivity(activities = [], incoming, recentActivityLimit = 6) {
  if (!incoming?.id) return Array.isArray(activities) ? activities : [];
  const current = Array.isArray(activities) ? activities : [];
  const existing = current.findIndex((activity) => activity.id === incoming.id);
  const merged = existing >= 0
    ? current.map((activity, index) => index === existing ? incoming : activity)
    : [...current, incoming];
  const recentNonAudits = merged.filter((activity) => activity.kind !== "skill").slice(-recentActivityLimit);
  const retainedIds = new Set([
    ...merged.filter((activity) => activity.kind === "skill").map((activity) => activity.id),
    ...recentNonAudits.map((activity) => activity.id),
  ]);
  return merged.filter((activity) => retainedIds.has(activity.id));
}

export function workingActivityHeading(activities = [], { away = false, fallback = "Working..." } = {}) {
  if (away) return "Working in another thread";
  const latest = [...activities].reverse().find((activity) => String(activity?.label || "").trim());
  const running = [...activities].reverse().find((activity) => activity?.status && activityStatusKind(activity.status) === "running");
  return String((running || latest)?.label || "").trim() || fallback;
}

export function activityStackAttachesToFooter(messages = [], activityRunId, hasActivities = false, workingWithoutReply = false) {
  if (workingWithoutReply) return false;
  const index = activityStackInsertIndex(messages, activityRunId, hasActivities);
  if (index < 0) return false;
  const author = messages[index]?.author;
  return author === "bot" || author === "error";
}
