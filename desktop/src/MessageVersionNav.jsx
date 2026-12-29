import { CaretLeft, CaretRight } from "@phosphor-icons/react";

/** "< 2/3 >" under an edited message. Each version keeps its own replies. */
export function MessageVersionNav({ index, count, disabled = false, onSelect }) {
  return (
    <span className="message-versions" role="group" aria-label="Message versions">
      <button type="button" className="icon-button message-versions__step" onClick={() => onSelect(index - 1)} disabled={disabled || index <= 0} aria-label="Previous version">
        <CaretLeft size={12} aria-hidden="true" />
      </button>
      <span className="message-versions__count" aria-live="polite">{index + 1}/{count}</span>
      <button type="button" className="icon-button message-versions__step" onClick={() => onSelect(index + 1)} disabled={disabled || index >= count - 1} aria-label="Next version">
        <CaretRight size={12} aria-hidden="true" />
      </button>
    </span>
  );
}
