export const WORK_SESSION_STATUSES = ["queued", "working", "needs-input", "done", "failed"];

export function workSessionKey(item) {
  if (!item?.id) return "";
  return item.providerId ? `${item.providerId}:${item.id}` : String(item.id);
}

export function workSessionLabel(status) {
  if (status === "queued") return "Queued";
  if (status === "working") return "Working";
  if (status === "needs-input") return "Needs input";
  if (status === "failed") return "Stopped";
  if (status === "done") return "Done";
  return "";
}

export function workSessionPrompt(item, project) {
  const projectContext = project?.name ? ` in ${project.name}` : "";
  return item?.title
    ? `Handle "${item.title}"${projectContext}. Read its current workspace context, complete the task, and write the result and status back.`
    : "Review this workspace record, handle its next step, and write the result and status back.";
}

export function startWorkSession(sessions, item, { botId, messageId, queued = false, now = Date.now() } = {}) {
  const key = workSessionKey(item);
  if (!key || !botId) return sessions;
  return {
    ...sessions,
    [key]: {
      key,
      botId,
      messageId: messageId || "",
      title: item?.title || "",
      status: queued ? "queued" : "working",
      startedAt: now,
      updatedAt: now,
    },
  };
}

function nextSessionStatus(session, bot) {
  if (!bot) return null;
  const queued = session.messageId && (bot.messageQueue || []).some((message) => message.id === session.messageId);
  if (queued) return "queued";
  if (bot.status === "working") return "working";
  if (bot.status === "needs-input") return "needs-input";
  if (session.status === "queued" || session.status === "working" || session.status === "needs-input") return "done";
  return session.status;
}

export function failWorkSession(sessions, key, now = Date.now()) {
  const session = key ? sessions?.[key] : null;
  if (!session || session.status === "failed") return sessions;
  return { ...sessions, [key]: { ...session, status: "failed", updatedAt: now } };
}

export function reconcileWorkSessions(sessions, bots, now = Date.now()) {
  let changed = false;
  const next = {};
  for (const [key, session] of Object.entries(sessions || {})) {
    const bot = (bots || []).find((candidate) => candidate.id === session.botId);
    const status = nextSessionStatus(session, bot);
    if (!status) {
      changed = true;
      continue;
    }
    if (status === session.status) {
      next[key] = session;
      continue;
    }
    changed = true;
    next[key] = { ...session, status, updatedAt: now };
  }
  return changed ? next : sessions;
}

export function clearWorkSession(sessions, item) {
  const key = workSessionKey(item);
  if (!key || !sessions?.[key]) return sessions;
  const { [key]: _removed, ...rest } = sessions;
  return rest;
}
