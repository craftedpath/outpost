import { goalChecksLabel, goalHeadline, parseGoalCommand, supportsPersistent } from "./goalStatus.js";
import { workStatusText } from "./workTranscript.js";

function draftMarker(draft, providerId, model) {
  if (!["openai-codex", "claude-code"].includes(providerId)) return null;
  const command = parseGoalCommand(draft, providerId === "openai-codex");
  if (!command || !["set", "persistent", "show"].includes(command.kind)) return null;
  const supported = providerId === "openai-codex" && supportsPersistent(model);
  if (command.kind === "persistent" && !supported) return { mode: "Persistent", label: "Unavailable on this model", state: "draft" };
  const mode = supported && command.kind !== "show" ? "Persistent" : "Goal";
  const label = command.kind === "show" ? "Show current goal" : command.condition ? "Ready to send" : "Add a task";
  return { mode, label, state: "draft" };
}

/** Only a provider event can mark a turn as persistent. A draft never starts a timer. */
export function composerRunMarker({ draft, providerId, model, goal, work, working, waiting }) {
  const persistent = Boolean(work?.persistentSince);
  const active = persistent || goal?.status === "active";
  const needsInput = waiting || (working && ["Waiting for approval", "Waiting for your response"].includes(work?.phase));
  const live = active && (working || needsInput);
  if (!live) {
    const preview = draftMarker(draft, providerId, model);
    if (preview) return preview;
  }
  if (!persistent && (!goal || goal.status === "none")) return null;
  const mode = persistent ? "Persistent" : "Goal";
  const start = persistent ? work.persistentSince : goal.setAt;
  const end = persistent ? work.endedAt : goal.endedAt;
  const state = needsInput && active ? "waiting" : working && active ? "running"
    : persistent ? work.status : goal.status === "active" ? "idle" : goal.status;
  const labels = { completed: "Finished", stopped: work?.endedAt ? "Stopped by you" : "Interrupted", failed: "Run failed", working: "Interrupted" };
  let label = persistent ? labels[state] || "Interrupted" : goalHeadline(goal);
  if (state === "running") label = work?.streamingText ? "Writing a reply" : work ? workStatusText(work) : "Working";
  if (state === "waiting") label = work?.phase === "Waiting for approval" ? work.phase : "Waiting for your response";
  if (state === "idle") label = "Not running";
  const detail = persistent ? "" : [goal.condition, goal.iterations && goalChecksLabel(goal.iterations), goal.lastReason].filter(Boolean).join("\n");
  const action = persistent ? (live ? null : "dismiss") : ["met", "cleared"].includes(state) ? "dismiss" : "clear";
  return { mode, state, label, detail, start, end: end || (!live && work?.updatedAt), action };
}

export function markerDuration(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}
