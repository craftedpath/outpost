export function composerSendAction({ status, draft, runId } = {}) {
  if (status === "working" && runId && !String(draft || "").trim()) return "stop";
  return "send";
}

export function queuedMessageTiming({ index = 0, working = false, locked = false, paused = false } = {}) {
  if (locked) return "Waiting for your response";
  if (paused) return "Paused · choose Send now to continue";
  if (index > 0) return "Sends after the messages above";
  return working ? "Sends when this response finishes" : "Up next";
}
