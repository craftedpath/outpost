/**
 * Thread sync between the desktop and the phone.
 *
 * The desktop sends a thread once as a snapshot, then patches. A patch holds
 * changed top-level fields (`meta`), changed or new messages (`upserts`), the
 * new message order when it changed (`order`), and streamed text as
 * `{ id, append }` so a growing reply only sends its new characters.
 *
 * Shared by the desktop host (diff) and the iPhone app (apply).
 */

function stable(value) {
  return JSON.stringify(value);
}

function withoutMessages(thread) {
  const { messages: _messages, ...meta } = thread || {};
  return meta;
}

/** A message whose only change is text that grew at the end. */
function appendedText(previous, next) {
  if (typeof previous?.text !== "string" || typeof next?.text !== "string") return null;
  if (next.text.length <= previous.text.length || !next.text.startsWith(previous.text)) return null;
  if (stable({ ...previous, text: "" }) !== stable({ ...next, text: "" })) return null;
  return next.text.slice(previous.text.length);
}

/**
 * @returns {null | { meta?: object, upserts?: object[], order?: string[] }}
 */
export function diffThreadProjection(previous, next) {
  if (!previous) return null;
  const patch = {};
  const previousMeta = withoutMessages(previous);
  const nextMeta = withoutMessages(next);
  const meta = {};
  for (const key of new Set([...Object.keys(previousMeta), ...Object.keys(nextMeta)])) {
    if (stable(previousMeta[key]) !== stable(nextMeta[key])) meta[key] = key in nextMeta ? nextMeta[key] : null;
  }
  if (Object.keys(meta).length) patch.meta = meta;

  const previousById = new Map((previous.messages || []).map((message) => [message.id, message]));
  const upserts = [];
  for (const message of next.messages || []) {
    const before = previousById.get(message.id);
    if (!before) {
      upserts.push(message);
      continue;
    }
    if (before === message || stable(before) === stable(message)) continue;
    const append = appendedText(before, message);
    upserts.push(append === null ? message : { id: message.id, append });
  }
  if (upserts.length) patch.upserts = upserts;
  const previousOrder = (previous.messages || []).map((message) => message.id);
  const nextOrder = (next.messages || []).map((message) => message.id);
  if (stable(previousOrder) !== stable(nextOrder)) patch.order = nextOrder;
  return Object.keys(patch).length ? patch : null;
}

export function applyThreadPatch(thread, patch) {
  if (!thread || !patch) return thread;
  const byId = new Map((thread.messages || []).map((message) => [message.id, message]));
  for (const upsert of patch.upserts || []) {
    if (typeof upsert.append === "string" && Object.keys(upsert).length === 2) {
      const before = byId.get(upsert.id);
      if (before) byId.set(upsert.id, { ...before, text: `${before.text || ""}${upsert.append}` });
    } else {
      byId.set(upsert.id, upsert);
    }
  }
  const order = patch.order || (thread.messages || []).map((message) => message.id);
  const known = new Set(order);
  const messages = order.map((id) => byId.get(id)).filter(Boolean);
  // A new message without an explicit order goes to the end.
  for (const upsert of patch.upserts || []) {
    if (!known.has(upsert.id) && byId.get(upsert.id) && !messages.includes(byId.get(upsert.id))) messages.push(byId.get(upsert.id));
  }
  const meta = { ...withoutMessages(thread) };
  for (const [key, value] of Object.entries(patch.meta || {})) {
    if (value === null) delete meta[key];
    else meta[key] = value;
  }
  return { ...meta, messages };
}
