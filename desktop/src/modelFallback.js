/**
 * Usage limit fallback: when a run's model is out of plan usage or credits,
 * Outpost runs it on the first model from the user's Settings > Models list that
 * still has usage. The thread keeps its own model, so it goes back to it once
 * the limit resets. Shared by the renderer and the Electron main process.
 */

export const MAX_MODEL_FALLBACKS = 3;

/** The saved fallback list: up to three distinct provider and model pairs, in order. */
export function normalizeModelFallbacks(value) {
  const seen = new Set();
  const fallbacks = [];
  for (const entry of Array.isArray(value) ? value : []) {
    const providerId = String(entry?.providerId || "").trim();
    const model = String(entry?.model || "").trim();
    const key = `${providerId}/${model}`;
    if (!providerId || !model || seen.has(key)) continue;
    seen.add(key);
    fallbacks.push({ providerId, model });
    if (fallbacks.length === MAX_MODEL_FALLBACKS) break;
  }
  return fallbacks;
}

/** Sets, or with an empty model removes, the fallback at `index`. */
export function updateModelFallbacks(fallbacks, index, providerId, model) {
  const next = normalizeModelFallbacks(fallbacks);
  if (!providerId || !model) next.splice(index, 1);
  else next[index] = { providerId, model };
  return normalizeModelFallbacks(next);
}

/** "3:00 PM" for a reset later today, "Tue 3:00 PM" for a later day. */
export function formatResetTime(resetsAt, now = Date.now()) {
  const time = Number(resetsAt);
  if (!Number.isFinite(time) || time <= now) return "";
  const date = new Date(time);
  const clock = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return date.toDateString() === new Date(now).toDateString()
    ? clock
    : `${date.toLocaleDateString([], { weekday: "short" })} ${clock}`;
}

/** The runtime distinguishes a fresh switch from starting on a cached fallback. Old events stay conservative. */
export function modelFallbackNoticeCopy({ from, to, resetsAt, fallbackAction, notedAt } = {}, now = notedAt || Date.now()) {
  const fromLabel = from?.label || from?.model || "Your model";
  const toLabel = to?.label || to?.model || "a fallback model";
  const reset = formatResetTime(resetsAt, now);
  return {
    label: fallbackAction === "switched" ? "Switched to" : "Used",
    value: toLabel,
    detail: `${fromLabel} is at its usage limit.${reset ? ` Resets ${reset}.` : ""}`,
  };
}

export function modelFallbackNoticeText(event = {}, now) {
  const copy = modelFallbackNoticeCopy(event, now);
  return `${copy.label} ${copy.value}. ${copy.detail}`;
}

/** Keep the active run model separate from the thread's preferred model. */
export function modelFallbackForRun(previous, { runId, from, to, resetsAt, retryAt } = {}, now = Date.now()) {
  if (!to?.providerId || !to.model) return null;
  const continuesChain = Boolean(previous?.runId) && previous.runId === runId
    && previous.to?.providerId === from?.providerId && previous.to?.model === from?.model;
  const reset = Number(retryAt || resetsAt);
  return {
    runId,
    from: continuesChain ? previous.from : from,
    to,
    resetsAt: continuesChain ? previous.resetsAt : (Number.isFinite(reset) && reset > now ? reset : now + 60 * 60_000),
  };
}

/** The picker and usage gauge follow the fallback without changing future run requests. */
export function resolveDisplayedRunModel(conversation, preferred, now = Date.now()) {
  const fallback = conversation?.modelFallback;
  if (!fallback?.to?.providerId || !fallback.to.model
    || fallback.from?.providerId !== preferred.providerId || fallback.from?.model !== preferred.model) return preferred;
  const running = conversation.status === "working" && conversation.runId === fallback.runId;
  if (!running && !(fallback.resetsAt > now)) return preferred;
  return { providerId: fallback.to.providerId, model: fallback.to.model };
}

/** The thread notice for a `run.model_fallback` event, placed above that run's reply. */
export function appendModelFallbackNotice(bot, event, now = Date.now()) {
  if (event?.type !== "run.model_fallback" || !event.to?.providerId) return bot;
  const id = `model-fallback-${event.runId || ""}-${event.to.providerId}/${event.to.model || ""}`;
  const messages = bot.messages || [];
  if (messages.some((message) => message.id === id)) return bot;
  const notice = {
    id,
    author: "model-fallback",
    runId: event.runId || null,
    text: modelFallbackNoticeText(event, now),
    from: event.from || null,
    to: event.to,
    resetsAt: event.resetsAt || null,
    fallbackAction: event.fallbackAction === "switched" ? "switched" : "used",
    notedAt: now,
    time: "Now",
  };
  const replyIndex = event.runId ? messages.findIndex((message) => message.runId === event.runId && message.author === "bot") : -1;
  return {
    ...bot,
    modelFallback: modelFallbackForRun(bot.modelFallback, event, now),
    messages: replyIndex >= 0
      ? [...messages.slice(0, replyIndex), notice, ...messages.slice(replyIndex)]
      : [...messages, notice],
  };
}

/** The request for "Continue with <model>" after a run stopped partway at a usage limit. */
export function usageLimitContinuation(retryMessage, fallback, id) {
  if (!retryMessage || !fallback?.providerId) return null;
  const original = retryMessage.prompt || retryMessage.text || "";
  return {
    ...retryMessage,
    id,
    modelOverride: { providerId: fallback.providerId, model: fallback.model },
    prompt: `The previous model hit its usage limit partway through this request. Continue from where it stopped, using the conversation and the current state of files and tools. Do not redo work that is already complete.\n\nOriginal request:\n${original}`,
  };
}
