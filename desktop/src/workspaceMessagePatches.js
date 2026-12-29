function messageEntries(messages) {
  const entries = new Map();
  for (const [index, message] of messages.entries()) {
    const base = String(message?.id ?? index);
    let key = base;
    for (let copy = 2; entries.has(key); copy += 1) key = `${base}#${copy}`;
    entries.set(key, message);
  }
  return entries;
}

/**
 * Stable messages are omitted from the IPC payload; order changes carry only ids.
 * `fullOrder` always sends the order, for a patch that may land on top of a newer
 * unacknowledged write than `previous`.
 */
export function workspaceMessagePatch(previous, messages, { fullOrder = false } = {}) {
  const before = messageEntries(Array.isArray(previous) ? previous : []);
  const after = messageEntries(messages);
  const oldOrder = [...before.keys()];
  const order = [...after.keys()];
  const changedOrder = fullOrder || !Array.isArray(previous) || oldOrder.length !== order.length || order.some((key, index) => key !== oldOrder[index]);
  return {
    ...(changedOrder ? { order } : {}),
    values: Object.fromEntries([...after].filter(([key, message]) => before.get(key) !== message)),
  };
}

/** Idempotent patches can be replayed after an interrupted checkpoint. */
export function applyWorkspaceMessagePatch(previous, patch) {
  const entries = messageEntries(Array.isArray(previous) ? previous : []);
  for (const [key, message] of Object.entries(patch.values || {})) entries.set(key, message);
  const order = patch.order || [...entries.keys()];
  if (order.some((key) => !entries.has(key))) throw new Error("Workspace message patch is missing history.");
  return order.map((key) => entries.get(key));
}
