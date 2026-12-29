import { useEffect, useRef, useState } from "react";
import { CaretRight, Check, CheckCircle, Circle, HandPalm, StopCircle, WarningCircle } from "@phosphor-icons/react";
import { DomeMark } from "../src/DomeMark.jsx";

/** What the muted working head rotates through when the run has no status line yet. */
const WORKING_WORDS = ["Working on it", "Following the thread", "Checking the page"];
const WORD_MS = 2800;
const WORD_FADE_MS = 180;

/**
 * The card's state for a reply's work, or null when there is nothing to show.
 * Steps are the run's tool groups, oldest first; the newest one is the step in
 * progress while the run works. `waiting` means the thread is stopped on the
 * user (a question or a permission).
 */
export function workCardState(work, { waiting = false } = {}) {
  if (!work) return null;
  const groups = (work.groups || []).filter((group) => ["tools", "images", "generated"].includes(group.kind));
  const working = work.state === "working";
  if (!groups.length && !working) return null;
  const state = working ? (waiting ? "waiting" : "working") : work.error || work.state === "failed" ? "failed" : work.state === "stopped" ? "stopped" : "done";
  const steps = groups.map((group, index) => {
    const last = index === groups.length - 1;
    const status = group.failed ? "failed" : last && state === "working" ? "working" : last && state === "waiting" ? "needs" : "done";
    return { id: group.id, title: group.summary || "Step", status, count: group.count || 0 };
  });
  return {
    state,
    steps,
    total: steps.length,
    now: state === "working" ? work.statusText || "" : state === "waiting" ? "Waiting for your answer" : "",
  };
}

function headline(card) {
  if (card.state === "done") return `Done · ${card.total} ${card.total === 1 ? "step" : "steps"}`;
  if (card.state === "waiting") return "Waiting for you";
  if (card.state === "failed") return "Stopped with an error";
  if (card.state === "stopped") return `Stopped · ${card.total} ${card.total === 1 ? "step" : "steps"}`;
  return WORKING_WORDS[0];
}

/** Muted words that fade to the next phrase while a highlight sweeps across them. */
function WorkingWords({ text }) {
  const [index, setIndex] = useState(0);
  const [shown, setShown] = useState(true);
  useEffect(() => {
    if (text) return undefined;
    let fade = 0;
    const timer = window.setInterval(() => {
      setShown(false);
      fade = window.setTimeout(() => {
        setIndex((current) => (current + 1) % WORKING_WORDS.length);
        setShown(true);
      }, WORD_FADE_MS);
    }, WORD_MS);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(fade);
    };
  }, [text]);
  const words = text || `${WORKING_WORDS[index]}…`;
  return <span key={words} className={`work-card__title work-card__sweep is-muted${shown ? "" : " is-fading"}`} data-text={words}>{words}</span>;
}

function StepIcon({ status }) {
  if (status === "done") return <Check size={12} weight="bold" />;
  if (status === "needs") return <HandPalm size={12} weight="fill" />;
  if (status === "failed") return <WarningCircle size={12} weight="fill" />;
  if (status === "working") return <DomeMark small working className="work-card__step-mark" />;
  return <Circle size={12} />;
}

/**
 * A reply's work as one outlined card, after Envoy's plan card: the edge
 * carries a moving gleam while Outpost works, it turns amber while Outpost waits
 * on you, and it folds to one line once the run ends.
 */
export function WorkCard({ work, waiting = false, live = false }) {
  const card = workCardState(work, { waiting });
  const ended = card && card.state !== "working" && card.state !== "waiting";
  const [open, setOpen] = useState(!ended);
  const entering = useRef(live).current;
  useEffect(() => setOpen(!ended), [ended]);
  if (!card) return null;
  const { state } = card;
  return (
    <section className={`work-card is-${state}${entering ? " is-entering" : ""}`} aria-label="Outpost's work">
      <button type="button" className="work-card__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        {state === "working" && <DomeMark small working className="work-card__mark" />}
        {state === "waiting" && <HandPalm size={14} weight="fill" className="work-card__icon is-waiting" />}
        {state === "done" && <CheckCircle size={14} weight="fill" className="work-card__icon is-done" />}
        {state === "stopped" && <StopCircle size={14} className="work-card__icon is-stopped" />}
        {state === "failed" && <WarningCircle size={14} weight="fill" className="work-card__icon is-failed" />}
        {state === "working" ? <WorkingWords text={card.now} /> : <span key={`title:${state}`} className="work-card__title">{headline(card)}</span>}
        {(state === "working" || state === "waiting") && card.total ? <span className="work-card__count">{card.total}</span> : null}
        <CaretRight size={12} className="work-card__caret" aria-hidden="true" />
      </button>
      <div className={`work-card__fold${open ? " is-open" : ""}`}>
        <div className="work-card__fold-inner">
          {card.steps.length ? (
            <ol className="work-card__steps">
              {card.steps.map((step, index) => (
                <li key={step.id} className={`work-card__step is-${step.status}`} style={{ "--i": index }}>
                  <span key={step.status} className="work-card__step-icon"><StepIcon status={step.status} /></span>
                  <span className={`work-card__step-title${step.status === "working" ? " is-shimmer" : ""}`}>{step.title}</span>
                </li>
              ))}
            </ol>
          ) : null}
          {state === "waiting" ? (
            <div className="work-card__now is-waiting">
              <span className="work-card__activity">{card.now}</span>
            </div>
          ) : null}
          {work.error ? <p className="work-card__error">{work.error}</p> : null}
        </div>
      </div>
    </section>
  );
}
