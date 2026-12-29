import { LIVE_THREAD_ID } from "./chatArchive.js";
import { normalizeChatQuotes } from "./chatQuotes.js";

/**
 * Unsent composer text is kept per thread so switching threads or
 * conversations never throws it away. The open thread of a conversation is
 * always its live chat, so drafts are keyed by conversation and thread id and
 * moved alongside the thread whenever it is parked, opened, or archived.
 */
export const NEW_THREAD_DRAFT_ID = "new";

export function composerDraftKey(conversationId, threadId = LIVE_THREAD_ID) {
  return `${conversationId || ""}:${threadId || LIVE_THREAD_ID}`;
}

export function emptyComposerDraft() {
  return { text: "", entities: [] };
}

export function readComposerDraft(drafts, key) {
  const saved = drafts?.[key];
  return saved ? { text: saved.text, entities: saved.entities || [], ...(saved.quotes?.length ? { quotes: normalizeChatQuotes(saved.quotes) } : {}) } : emptyComposerDraft();
}

export function writeComposerDraft(drafts, key, draft) {
  const current = drafts || {};
  const text = String(draft?.text || "");
  const quotes = normalizeChatQuotes(draft?.quotes);
  if (!text.trim() && !quotes.length) {
    if (!(key in current)) return current;
    const { [key]: _removed, ...rest } = current;
    return rest;
  }
  return { ...current, [key]: { text, entities: Array.isArray(draft?.entities) ? draft.entities : [], ...(quotes.length ? { quotes } : {}) } };
}

export function moveComposerDraft(drafts, fromKey, toKey) {
  if (fromKey === toKey) return drafts || {};
  const moved = readComposerDraft(drafts, fromKey);
  return writeComposerDraft(writeComposerDraft(drafts, fromKey, null), toKey, moved);
}

/** Parking the live chat for a new thread: its draft follows it, and any draft typed into an empty new thread comes back. */
export function parkComposerDraft(drafts, conversationId, parkedId) {
  const live = composerDraftKey(conversationId);
  const next = moveComposerDraft(drafts, live, composerDraftKey(conversationId, parkedId));
  return moveComposerDraft(next, composerDraftKey(conversationId, NEW_THREAD_DRAFT_ID), live);
}

/**
 * Swapping another thread into the live slot. A live chat with messages parks
 * under outgoingId; an empty new thread keeps its draft for the next New Chat.
 */
export function swapInComposerDraft(drafts, conversationId, incomingId, outgoingId = "") {
  const live = composerDraftKey(conversationId);
  const next = moveComposerDraft(drafts, live, composerDraftKey(conversationId, outgoingId || NEW_THREAD_DRAFT_ID));
  return moveComposerDraft(next, composerDraftKey(conversationId, incomingId), live);
}
