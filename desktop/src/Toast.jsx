import { X } from "@phosphor-icons/react";
import { MotionSurface } from "./Motion";

/**
 * A short notice at the top of the window. `onDismiss` adds a close button at the
 * right end, shown on hover or keyboard focus, so the user never has to wait out the timer.
 */
export function Toast({
  tone = "neutral",
  title,
  detail = "",
  children = null,
  className = "",
  onDismiss = null,
}) {
  return (
    <MotionSurface
      variant="toast"
      className={`app-toast popup-surface${tone === "error" ? " is-error" : ""}${tone === "success" ? " is-success" : ""} ${className}`.trim()}
      role="status"
      aria-live={tone === "error" ? "assertive" : "polite"}
    >
      <span className="app-toast__copy">
        {title}
        {detail ? <small>{detail}</small> : null}
      </span>
      {children}
      {onDismiss ? (
        <button type="button" className="icon-button app-toast__dismiss" onClick={onDismiss} aria-label="Dismiss notification">
          <X size={14} weight="bold" aria-hidden="true" />
        </button>
      ) : null}
    </MotionSurface>
  );
}
