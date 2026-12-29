import { useEffect, useRef } from "react";
import { CaretDown, CaretUp, X } from "@phosphor-icons/react";

/**
 * Find in page, at the page's top right like Chrome. Enter goes to the next
 * match, Shift+Enter to the previous one, and Escape closes it.
 */
export function BrowserFindBar({ query, result, focusToken, onQueryChange, onStep, onClose }) {
  const inputRef = useRef(null);
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, [focusToken]);
  const count = query ? (result ? `${result.matches ? result.activeMatchOrdinal : 0}/${result.matches}` : "") : "";
  return (
    <div className="code-browser__find" role="search" aria-label="Find in page">
      <input
        ref={inputRef}
        className="code-browser__find-input"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onStep(event.shiftKey ? -1 : 1);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
        placeholder="Find in page"
        aria-label="Find in page"
        spellCheck={false}
      />
      <span className="code-browser__find-count" aria-live="polite">{count}</span>
      <button type="button" className="code-browser__history-toggle" onClick={() => onStep(-1)} disabled={!result?.matches} aria-label="Previous match"><CaretUp size={14} /></button>
      <button type="button" className="code-browser__history-toggle" onClick={() => onStep(1)} disabled={!result?.matches} aria-label="Next match"><CaretDown size={14} /></button>
      <button type="button" className="code-browser__history-toggle" onClick={onClose} aria-label="Close find"><X size={14} /></button>
    </div>
  );
}
