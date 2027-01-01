/**
 * Codex sends explicit goal states. Claude Code's `/goal <condition>` adds a Stop hook that keeps the run going
 * until the condition holds. The SDK reports it with `active_goal` messages:
 * `value` carries the condition and check count while the goal is open, and
 * turns null once it is met or cleared. These helpers turn that stream into
 * the state Outpost shows above the composer.
 */

/** The words Claude Code accepts after `/goal` to clear a goal early. */
export const GOAL_CLEAR_WORDS = ["clear", "stop", "off", "reset", "none", "cancel"];

export const EMPTY_GOAL = Object.freeze({ status: "none", condition: "", iterations: 0, setAt: 0, lastReason: "", endedAt: 0 });

export function supportsPersistent(model) {
  return Boolean(model?.efforts?.includes("persistent"));
}

export function goalSuggestions(token, providerId, model) {
  if (token?.trigger !== "/" || token.start !== 0 || !["openai-codex", "claude-code"].includes(providerId)) return [];
  const persistent = providerId === "openai-codex" && supportsPersistent(model);
  const commands = [{ name: "/goal", description: persistent ? "Run a task in Persistent mode" : "Keep working until a condition is met" }];
  if (persistent) commands.push({ name: "/persistent", description: "Keep working on this request across steps" });
  const prefix = "/" + token.query.toLowerCase().replace(/^persista/, "persiste");
  return commands.filter(({ name }) => name.startsWith(prefix)).map((item) => ({ ...item, id: item.name, kind: "command" }));
}

/** Older callers append context after a blank line. New ones keep the original draft. */
export function goalCommandText(text, draft) {
  const prompt = String(text || "").trim();
  return draft && prompt.startsWith(draft) ? draft : prompt.split(/\n\s*\n/, 1)[0].trim();
}

export function parseGoalCommand(text, codex = false) {
  const persistent = String(text || "").trim().match(/^\/persist[ae]nt(?:\s+([\s\S]*))?$/i);
  if (persistent) return { kind: "persistent", condition: persistent[1] || "" };
  const match = String(text || "").trim().match(/^\/goal(?:\s+([\s\S]*))?$/i);
  if (!match) return null;
  const argument = (match[1] || "").trim();
  if (!argument) return { kind: "show" };
  if (GOAL_CLEAR_WORDS.includes(argument.toLowerCase())) return { kind: "clear" };
  if (codex && /^(pause|resume|edit)$/i.test(argument)) return { kind: argument.toLowerCase() };
  return { kind: "set", condition: argument };
}

export function goalCommandError(command, providerId, model) {
  if (!command) return "";
  if (!["openai-codex", "claude-code"].includes(providerId)) return "Choose Codex or Claude Code to use a goal.";
  if (command.kind === "persistent") {
    if (providerId !== "openai-codex" || !supportsPersistent(model)) return "This model doesn't support Persistent mode. Try /goal with your task.";
    if (!command.condition) return "Add a task after /persistent.";
  }
  if (command.kind === "edit") return "Type /goal followed by the new objective.";
  return "";
}

/**
 * Folds one `active_goal` value into the goal state. A null value only says the
 * goal ended, so `clearRequested` (the user sent `/goal clear`) tells a cleared
 * goal from a met one. The met check is counted in `iterations`.
 */
export function nextGoalState(state = EMPTY_GOAL, value, { clearRequested = false, now = Date.now() } = {}) {
  if (value?.status === "cleared") {
    if (state.status === "none" || state.status === "cleared") return state;
    return { ...state, status: "cleared", endedAt: now };
  }
  if (value) {
    return {
      status: value.status || "active",
      condition: String(value.condition || ""),
      iterations: Number(value.iterations) || 0,
      setAt: Number(value.set_at) || now,
      lastReason: String(value.last_reason || ""),
      endedAt: value.ended_at || 0,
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
  if (state.status === "paused") return "Goal paused";
  if (state.status === "blocked") return "Goal blocked";
  if (state.status === "usageLimited") return "Usage limit reached";
  if (state.status === "budgetLimited") return "Goal budget reached";
  if (state.status === "met") return "Goal met";
  if (state.status === "cleared") return "Goal cleared";
  return "Goal";
}

/** The muted right-hand detail: progress while open, totals once it ended. */
export function goalDetail(state, now = Date.now(), working = true) {
  if (state.status === "none") return "";
  const elapsed = formatGoalDuration((state.endedAt || now) - state.setAt);
  if (state.status === "active" && working && !state.iterations) return `Working · ${elapsed}`;
  return state.iterations ? `${goalChecksLabel(state.iterations)} · ${elapsed}` : elapsed;
}

/**
 * The transcript notice for a goal change, or "" when nothing changed. Failed
 * checks stay out of the thread, and a met goal shows in the final reply's
 * footer (goalFooterText) instead of as a notice.
 */
export function goalEventText(previous, next) {
  if (next.status !== previous.status && ["paused", "blocked", "usageLimited", "budgetLimited"].includes(next.status)) return goalHeadline(next);
  if (next.status === "active" && previous.status === "paused" && previous.condition === next.condition) return "Goal resumed";
  if (next.status === "active" && (previous.status !== "active" || previous.condition !== next.condition)) return "Goal set";
  if (next.status === "cleared" && previous.status !== "cleared") return "Goal cleared";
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

/** The goal the activity line shows, or null when the thread has none or the user dismissed it. */
export function currentGoal(messages = []) {
  const index = lastGoalIndex(messages);
  if (index < 0) return null;
  const message = messages[index];
  if (message.goalDismissed || message.goal.status === "none") return null;
  return message.goal;
}

/** Hides an ended goal's activity line. The thread's notices and footer stay. */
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
 * Folds one goal update into a thread's messages. A new goal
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
    // Codex replays the last goal on resume. Don't attach it to another reply.
    if (previous.status === "met" && previous.setAt === next.setAt && previous.condition === next.condition) return messages;
    const replyIndex = replyId ? messages.findIndex((message) => message?.id === replyId) : -1;
    const target = replyIndex >= 0 ? replyIndex : index;
    if (target < 0) return [...messages, { id: makeId(), author: "goal", text: "Goal met", time: "Now", goal: next }];
    return messages.map((message, at) => {
      if (at === target) return { ...message, goal: next };
      // The notice keeps the goal as it was set, so it no longer counts as current.
      if (at === index && target !== index) return { ...message, goal: { ...message.goal, status: "met", endedAt: next.endedAt } };
      return message;
    });
  }
  return messages.map((message, at) => (at === index ? { ...message, goal: next } : message));
}
