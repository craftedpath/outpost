/**
 * Claude Code's `/goal <condition>` adds a Stop hook that keeps the run going
 * until the condition holds. The SDK reports it with `active_goal` messages:
 * `value` carries the condition and check count while the goal is open, and
 * turns null once it is met or cleared. These helpers turn that stream into
 * the state Outpost shows above the composer.
 */

/** The words Claude Code accepts after `/goal` to clear a goal early. */
export const GOAL_CLEAR_WORDS = ["clear", "stop", "off", "reset", "none", "cancel"];

export const EMPTY_GOAL = Object.freeze({ status: "none", condition: "", iterations: 0, setAt: 0, lastReason: "", endedAt: 0 });

/** @returns {{kind: "set", condition: string} | {kind: "clear"} | {kind: "show"} | null} */
export function parseGoalCommand(text) {
  const match = String(text || "").trim().match(/^\/goal(?:\s+([\s\S]*))?$/i);
  if (!match) return null;
  const argument = (match[1] || "").trim();
  if (!argument) return { kind: "show" };
  if (GOAL_CLEAR_WORDS.includes(argument.toLowerCase())) return { kind: "clear" };
  return { kind: "set", condition: argument };
}

/**
 * Folds one `active_goal` value into the goal state. A null value only says the
 * goal ended, so `clearRequested` (the user sent `/goal clear`) tells a cleared
 * goal from a met one. The met check is counted in `iterations`.
 */
export function nextGoalState(state = EMPTY_GOAL, value, { clearRequested = false, now = Date.now() } = {}) {
  if (value) {
    return {
      status: "active",
      condition: String(value.condition || ""),
      iterations: Number(value.iterations) || 0,
      setAt: Number(value.set_at) || now,
      lastReason: String(value.last_reason || ""),
      endedAt: 0,
    };
  }
  if (state.status !== "active") return state;
  return {
    ...state,
    status: clearRequested ? "cleared" : "met",
    iterations: clearRequested ? state.iterations : state.iterations + 1,
    lastReason: "",
    endedAt: now,
  };
}

export function goalChecksLabel(count) {
  return `${count} ${count === 1 ? "check" : "checks"}`;
}

export function formatGoalDuration(ms) {
  const seconds = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
}

export function goalHeadline(state) {
  if (state.status === "met") return "Goal met";
  if (state.status === "cleared") return "Goal cleared";
  return "Goal";
}

/** The muted right-hand detail: progress while open, totals once it ended. */
export function goalDetail(state, now = Date.now()) {
  if (state.status === "none") return "";
  const elapsed = formatGoalDuration((state.endedAt || now) - state.setAt);
  if (state.status === "active") return state.iterations ? `${goalChecksLabel(state.iterations)} · ${elapsed}` : `Working · ${elapsed}`;
  return state.iterations ? `${goalChecksLabel(state.iterations)} · ${elapsed}` : elapsed;
}

/**
 * The transcript notice for a goal change, or "" when nothing changed. Failed
 * checks stay out of the thread, and a met goal shows in the final reply's
 * footer (goalFooterText) instead of as a notice.
 */
export function goalEventText(previous, next) {
  if (next.status === "active" && (previous.status !== "active" || previous.condition !== next.condition)) return "Goal set";
  if (next.status === "cleared" && previous.status === "active") return "Goal cleared";
  return "";
}

/** The note in the final reply's footer once the goal is met, or "" otherwise. */
export function goalFooterText(state) {
  if (state.status !== "met") return "";
  return `Goal met in ${formatGoalDuration(state.endedAt - state.setAt)}`;
}

/**
 * A thread keeps its goal on its messages, so it parks, archives and persists
 * with them: the "Goal set" or "Goal cleared" notice (author "goal") carries the
 * goal, and the reply that met it carries the met goal for its footer. The last
 * message with a `goal` holds the current one.
 */
function lastGoalIndex(messages = []) {
  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index]?.goal) return index;
  }
  return -1;
}

/** The goal the composer tab shows, or null when the thread has none or the user dismissed it. */
export function currentGoal(messages = []) {
  const index = lastGoalIndex(messages);
  if (index < 0) return null;
  const message = messages[index];
  if (message.goalDismissed || message.goal.status === "none") return null;
  return message.goal;
}

/** Hides an ended goal's tab. The thread's notices and footer stay. */
export function dismissGoal(messages = []) {
  const index = lastGoalIndex(messages);
  if (index < 0) return messages;
  return messages.map((message, at) => (at === index ? { ...message, goalDismissed: true } : message));
}

function sentGoalClear(messages = []) {
  const lastUser = messages.findLast((message) => message?.author === "user");
  return parseGoalCommand(lastUser?.text)?.kind === "clear";
}

/**
 * Folds one Claude Code `active_goal` value into a thread's messages. A new goal
 * adds a "Goal set" notice; a failed check updates that notice's goal in place;
 * a cleared goal adds "Goal cleared"; a met goal goes on the run's reply
 * (`replyId`) for its footer, or on the notice when the reply is missing.
 *
 * @param {object[]} messages
 * @param {{condition: string, iterations: number, set_at: number, last_reason?: string} | null} value
 * @param {{replyId?: string, now?: number, makeId?: () => string}} [options]
 */
export function applyGoalUpdate(messages = [], value, { replyId = "", now = Date.now(), makeId = () => `goal-${now}` } = {}) {
  const index = lastGoalIndex(messages);
  const previous = index >= 0 ? messages[index].goal : EMPTY_GOAL;
  const next = nextGoalState(previous, value, { clearRequested: sentGoalClear(messages), now });
  if (next === previous) return messages;
  const notice = goalEventText(previous, next);
  if (notice) return [...messages, { id: makeId(), author: "goal", text: notice, time: "Now", goal: next }];
  if (next.status === "met") {
    const replyIndex = replyId ? messages.findIndex((message) => message?.id === replyId) : -1;
    const target = replyIndex >= 0 ? replyIndex : index;
    return messages.map((message, at) => {
      if (at === target) return { ...message, goal: next };
      // The notice keeps the goal as it was set, so it no longer counts as current.
      if (at === index && target !== index) return { ...message, goal: { ...message.goal, status: "met", endedAt: next.endedAt } };
      return message;
    });
  }
  return messages.map((message, at) => (at === index ? { ...message, goal: next } : message));
}
