/** Resolve the moving endpoint, including backward and keyboard selections. */
export function selectionFocusPoint(selection) {
  const range = selection.getRangeAt(0);
  const caret = range.cloneRange();
  caret.setStart(selection.focusNode, selection.focusOffset);
  caret.collapse(true);
  const caretRect = caret.getBoundingClientRect();
  if (caretRect.height) return { x: caretRect.left, y: caretRect.bottom };

  const backwards = caret.compareBoundaryPoints(caret.START_TO_START, range) === 0;
  const rects = [...range.getClientRects()].filter((rect) => rect.width && rect.height);
  const rect = (backwards ? rects[0] : rects.at(-1)) || range.getBoundingClientRect();
  return { x: backwards ? rect.left : rect.right, y: rect.bottom };
}

/** Open beside the release point, flipping above only when there is no room below. */
export function selectionMenuPosition(point, popup, viewport) {
  const inset = 8;
  const gap = 8;
  const below = point.y + gap;
  return {
    left: Math.max(inset, Math.min(point.x + gap, viewport.width - popup.width - inset)),
    top: Math.max(inset, Math.min(below + popup.height <= viewport.height - inset ? below : point.y - popup.height - gap, viewport.height - popup.height - inset)),
  };
}

function elementFor(node) {
  return node?.nodeType === 1 ? node : node?.parentElement;
}

/** Only message prose in this transcript qualifies, never tool output or the composer. */
export function selectedChatQuote(selection, root) {
  if (!root || !selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const start = elementFor(range.startContainer);
  const end = elementFor(range.endContainer);
  const markdown = start?.closest(".message__markdown");
  const source = markdown?.closest("[data-chat-quote-source]");
  if (!source || !root.contains(source) || end?.closest(".message__markdown") !== markdown) return null;
  if (start.closest("input, textarea, [contenteditable=true]") || end.closest("input, textarea, [contenteditable=true]")) return null;
  const text = selection.toString().trim();
  return text ? { text, messageId: source.dataset.chatQuoteSource, author: source.dataset.chatQuoteAuthor === "user" ? "user" : "bot" } : null;
}
