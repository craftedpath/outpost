import { useEffect, useState, useSyncExternalStore } from "react";
import { CheckCircle, Hand, Infinity as Loop, PauseCircle, Target, WarningCircle, X } from "@phosphor-icons/react";
import { DomeMark } from "./DomeMark";
import { InlineEvent } from "./InlineEvent";
import { goalFooterText } from "./goalStatus.js";
import { composerRunMarker, markerDuration } from "./composerRunMarker.js";

function MarkerTime({ start, end, running }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running, start]);
  if (!start || (!running && !end)) return null;
  return <span className="run-marker__time">{markerDuration((running ? now : end) - start)}</span>;
}

/** Keep draft and clock updates local to the composer. */
export function ComposerRunMarker({ draftStore, ...props }) {
  const draft = useSyncExternalStore(draftStore.subscribe, draftStore.get);
  return <ComposerGoal {...props} draft={draft} />;
}

export function ComposerGoal({ onClear, onDismiss, ...props }) {
  const marker = composerRunMarker(props);
  if (!marker) return null;
  const { mode, label, detail, state, start, end, action } = marker;
  const Icon = mode === "Persistent" ? Loop : Target;
  const running = state === "running";
  const Status = state === "waiting" ? Hand : ["met", "completed"].includes(state) ? CheckCircle
    : ["failed", "blocked", "usageLimited", "budgetLimited"].includes(state) ? WarningCircle : PauseCircle;
  return (
    <section className="run-marker" title={[detail, label].filter(Boolean).join("\n")} aria-label={detail || mode}>
      <span className="run-marker__badge"><Icon size={16} weight="bold" aria-hidden="true" />{mode}</span>
      {running ? <DomeMark working small /> : state !== "draft" && <Status size={14} aria-hidden="true" />}
      <span className="run-marker__label" role="status">{label}</span>
      <MarkerTime start={start} end={end} running={running || state === "waiting"} />
      {action === "clear" && <button type="button" onClick={onClear}>Clear</button>}
      {action === "dismiss" && <button type="button" aria-label={`Dismiss ${mode}`} onClick={() => onDismiss(mode)}><X size={12} /></button>}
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

/** Command confirmations share the attached event treatment; the activity line stays separate. */
export function GoalEventMessage({ message }) {
  return <InlineEvent label={message.text} className="goal-event" kind={message.text === "Goal cleared" ? "goal-cleared" : "goal"} />;
}
