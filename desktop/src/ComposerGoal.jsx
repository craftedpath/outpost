import { CheckCircle, Target, X } from "@phosphor-icons/react";
import { InlineEvent } from "./InlineEvent";
import { goalDetail, goalFooterText, goalHeadline } from "./goalStatus.js";

/**
 * The thread's `/goal` as a tab on the composer: the condition while Claude
 * Code keeps working toward it, then whether it was met or cleared. Why the
 * last check failed lives in the tooltip, so the tab stays one line.
 */
export function ComposerGoal({ goal, now = Date.now(), working = false, onClear, onDismiss }) {
  if (!goal || goal.status === "none") return null;
  const active = goal.status === "active";
  const Icon = goal.status === "met" ? CheckCircle : Target;
  const headline = goalHeadline(goal);
  const tooltip = [`${headline}: ${goal.condition}`, active && goal.lastReason ? `Not yet: ${goal.lastReason}` : ""].filter(Boolean).join("\n");
  return (
    <section className={`composer-goal is-${goal.status}${active && working ? " is-working" : ""}`} aria-label={`${headline}: ${goal.condition}`} title={tooltip} aria-live="polite">
      <div className="composer-goal__row">
        <Icon className="composer-goal__icon" size={14} weight={goal.status === "met" ? "fill" : "regular"} aria-hidden="true" />
        <span className="composer-goal__headline">{headline}</span>
        <span className="composer-goal__condition">{goal.condition}</span>
        <span className="composer-goal__detail">{goalDetail(goal, now)}</span>
        {/* A met or cleared goal always shows its X; Clear opens on hover and pushes the goal left. */}
        <span className="composer-goal__actions">
          {active ? (
            <button type="button" className="composer-goal__action" onClick={onClear}>Clear</button>
          ) : (
            <button type="button" className="composer-goal__icon-button" onClick={onDismiss} aria-label="Dismiss goal"><X size={12} /></button>
          )}
        </span>
      </div>
    </section>
  );
}

/** Sits in the final reply's footer, after copy and branch, once the goal is met. */
export function GoalFooterNote({ goal }) {
  const text = goal ? goalFooterText(goal) : "";
  if (!text) return null;
  return (
    <span className="message__goal" title={goal.condition}>
      <CheckCircle size={14} aria-hidden="true" />
      <span>{text}</span>
    </span>
  );
}

/** Command confirmations share the attached event treatment; the active goal tab stays separate. */
export function GoalEventMessage({ message }) {
  return <InlineEvent label={message.text} className="goal-event" kind={message.text === "Goal cleared" ? "goal-cleared" : "goal"} />;
}
