import { useId, useState } from "react";
import { Button } from "./Button";
import { ArrowBendDownRight, ArrowsLeftRight, CaretRight, ChatSlash, Check, ClockCounterClockwise, Cpu, PencilSimpleLine, Target, XCircle } from "@phosphor-icons/react";

export const INLINE_EVENT_ICONS = {
  fallback: ArrowsLeftRight,
  "fallback-used": Cpu,
  "skill-save": Check,
  "learning-proposal": PencilSimpleLine,
  "thread-start": ArrowBendDownRight,
  "run-interrupted": ClockCounterClockwise,
  "choice-dismissed": ChatSlash,
  routine: ClockCounterClockwise,
  goal: Target,
  "goal-cleared": XCircle,
};

/** Quiet context above a reply, or a standalone outcome when there is no reply. */
export function InlineEvent({ label, value, children, kind, icon, className = "", valueClassName = "", detailsLabel, ariaLabel }) {
  const Icon = icon || INLINE_EVENT_ICONS[kind];
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const hasDetails = children != null;
  const text = ariaLabel || [label, value].filter(Boolean).join(": ");
  const copy = <>
    {Icon && <Icon className="inline-event__icon" size={14} aria-hidden="true" />}
    <span className="inline-event__copy"><span>{label}</span>{value && <span className={valueClassName || "inline-event__value"}>{value}</span>}</span>
    {hasDetails && <CaretRight className="inline-event__caret" size={12} aria-hidden="true" />}
  </>;
  return (
    <article className={`inline-event${open ? " is-open" : ""}${className ? ` ${className}` : ""}`} aria-label={text}>
      <div className="inline-event__row">
        {hasDetails ? <Button variant="ghost" size="sm" className="inline-event__trigger" aria-label={`${open ? "Hide" : "Show"} details: ${text}`} aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen((current) => !current)}>{copy}</Button>
          : <div className="inline-event__static">{copy}</div>}
      </div>
      {hasDetails && <div id={detailsId} className="inline-event__details" hidden={!open} role="region" aria-label={detailsLabel || `${label} details`}>{open && children}</div>}
    </article>
  );
}
