import { findPendingChoice } from "./choicePrompt.js";
import { editQueuedMessageText } from "./composerEntities.js";
import { findPendingMcpInstall } from "./mcpInstall.js";
import { findPendingSecretRequest } from "./secretRequest.js";

/**
 * Queue operations shared by the desktop's queue card and the phone's commands,
 * so a queued message behaves the same from either. Each takes a thread (live or
 * parked; both hold `messageQueue`) and returns the changed thread.
 */

/** Messages the user sees and can act on. Relays, handoffs and group turns are Outpost's own. */
export function visibleQueue(thread) {
  return (thread?.messageQueue || []).filter((message) => !message.internalRelay && !message.handoff && !message.groupChatId);
}

/** Waiting on the user: nothing may send, queue or steer until they answer. */
export function isQueueLocked(thread) {
  return Boolean(findPendingChoice(thread?.messages) || findPendingMcpInstall(thread?.messages) || findPendingSecretRequest(thread?.messages));
}

export function removeFromQueue(thread, messageId) {
  return { ...thread, messageQueue: (thread.messageQueue || []).filter((message) => message.id !== messageId) };
}

/** Clears what the user can see; Outpost's own queued turns stay. */
export function clearVisibleQueue(thread) {
  const visibleIds = new Set(visibleQueue(thread).map((message) => message.id));
  return { ...thread, messageQueue: (thread.messageQueue || []).filter((message) => !visibleIds.has(message.id)) };
}

/** Keeps the message's place in line. Saving empty text removes it. */
export function editInQueue(thread, messageId, text) {
  if (!String(text || "").trim()) return removeFromQueue(thread, messageId);
  return { ...thread, messageQueue: (thread.messageQueue || []).map((message) => message.id === messageId ? editQueuedMessageText(message, text) || message : message) };
}

export function moveToQueueFront(thread, messageId) {
  const queue = thread.messageQueue || [];
  const message = queue.find((item) => item.id === messageId);
  return message ? { ...thread, messageQueue: [message, ...queue.filter((item) => item.id !== messageId)] } : thread;
}

/**
 * Queued messages a phone has open in its editor, held back from dispatch the
 * way the desktop holds the one in its editor. A hold lapses on its own unless
 * the phone renews it, so a phone that drops off cannot stall the queue.
 */
export function createQueueHolds({ ttlMs = 45_000, onChange = () => {}, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const timers = new Map();
  const release = (messageId) => {
    if (!timers.has(messageId)) return;
    clearTimer(timers.get(messageId));
    timers.delete(messageId);
    onChange();
  };
  return {
    hold(messageId) {
      const held = timers.has(messageId);
      if (held) clearTimer(timers.get(messageId));
      timers.set(messageId, setTimer(() => release(messageId), ttlMs));
      if (!held) onChange();
    },
    release,
    has: (messageId) => timers.has(messageId),
  };
}
