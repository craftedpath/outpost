import { useId } from "react";
import { CaretRight, Check, CheckCircle, Circle, CircleDashed, HandPalm, StopCircle } from "@phosphor-icons/react";
import { DomeMark } from "./DomeMark.jsx";
import "./planCard.css";

const stepLabels = { done: "Completed", working: "In progress", pending: "Pending", waiting: "Waiting for you" };
const stepIcons = { done: Check, working: Circle, pending: CircleDashed, waiting: HandPalm };

/** One plan per turn. Finishing a response never checks off unreported work. */
export function PlanCard({ work, live, status, disclosures, onChange }) {
  const panelId = useId();
  const steps = work.plan.steps;
  const done = steps.filter((step) => step.status === "done").length;
  const current = steps.find((step) => step.status === "working");
  const finished = done === steps.length;
  const waiting = live && !finished && ["Waiting for your response", "Waiting for approval"].includes(work.phase);
  const running = live && !finished && !waiting;
  const stopped = !live && !finished && work.status !== "completed";
  const key = live && !finished ? "planLive" : "planHistory";
  const open = disclosures[key] ?? (running || waiting || stopped);
  const title = finished ? `Done · ${done} ${done === 1 ? "step" : "steps"}`
    : waiting ? work.phase : stopped ? "Plan stopped" : !running ? "Plan"
    : !open && current ? current.title : status?.icon ? status.text : "Working on it…";
  const Icon = finished ? CheckCircle : waiting ? HandPalm : StopCircle;
  return <section className="plan-card t-acc" data-open={open} aria-label="Outpost's plan">
    <button type="button" className="plan-card__head" aria-expanded={open} aria-controls={panelId} onClick={() => onChange(key, !open)}>
      {running ? <DomeMark small working className="plan-card__mark" />
        : <Icon size={16} weight={finished || waiting ? "fill" : "regular"} className={finished ? "is-done" : ""} />}
      <span aria-live="polite" className={`plan-card__title${running ? " is-shimmer" : ""}`} title={title}>{title}</span>
      {!finished && <span className="plan-card__count">{done} of {steps.length} done</span>}
      <CaretRight size={12} className="plan-card__caret" />
    </button>
    <div className="t-acc-panel" id={panelId} aria-hidden={!open} inert={!open || undefined}>
      <div className="t-acc-panel-inner">
        <ol className="plan-card__steps">
          {steps.map((step, index) => {
            const state = step.status !== "working" ? step.status : waiting ? "waiting" : running ? "working" : "pending";
            const StepIcon = stepIcons[state] || CircleDashed;
            return <li key={index} className={`plan-card__step is-${state}`} aria-current={state === "working" ? "step" : undefined}>
              <StepIcon size={14} weight={state === "done" ? "bold" : "regular"} role="img" aria-label={stepLabels[state]} />
              <span>{step.title}</span>
            </li>;
          })}
        </ol>
      </div>
    </div>
  </section>;
}
