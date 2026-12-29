import { useEffect, useRef, useState } from "react";
import { HandPalm } from "@phosphor-icons/react";
import { DomeMark } from "./DomeMark.jsx";
import { resolveThreadStatus } from "./threadStatus.js";

const ARRIVAL_MS = 820;

/**
 * A sidebar thread's state, most urgent first (matching `resolveThreadStatus`):
 * "approval" / "input" (waits on a permission or ask_user question), "working",
 * "failed" (its last turn failed and is unread), "finished" (an unread result),
 * or "" for a quiet thread.
 */
export function threadRowState(thread) {
  if (!thread) return "";
  if (typeof thread.rowState === "string") return thread.rowState;
  if ("awaiting" in thread || "working" in thread || "failed" in thread) {
    if (thread.awaiting) return thread.awaiting === "approval" ? "approval" : "input";
    if (thread.working) return "working";
    if (thread.failed && thread.unread) return "failed";
    if (thread.unread) return "finished";
    return "";
  }
  return resolveThreadStatus(thread, { unread: typeof thread.unread === "boolean" ? thread.unread : undefined }).rowState;
}

const LABELS = { failed: "Failed", approval: "Needs approval", input: "Needs input", working: "Working", finished: "Finished responding" };

/** The row classes for a state, plus `is-just-<state>` for a moment after the row arrives in it. */
export function threadRowClasses(state, arrived) {
  if (!state) return "";
  const tone = state === "approval" || state === "input" ? "waiting" : state;
  return ` has-state is-${tone}${arrived ? ` is-just-${tone}` : ""}`;
}

/**
 * True for a moment after `state` changes into a resting state other than working, so the row
 * plays its arrival once (edge flash, sheen, badge pop) and then rests. Mounting does not count:
 * a chat opened later shows its state settled.
 */
export function useThreadArrival(state) {
  const [arrived, setArrived] = useState(false);
  const previous = useRef(state);
  useEffect(() => {
    const before = previous.current;
    previous.current = state;
    if (!state || state === "working" || before === state) return undefined;
    setArrived(true);
    const timer = window.setTimeout(() => setArrived(false), ARRIVAL_MS);
    return () => window.clearTimeout(timer);
  }, [state]);
  return arrived;
}

function BadgeCheck() {
  return (
    <svg className="thread-status__check" viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path d="M2.0 5.15L4.05 7.1L8.0 2.9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function BadgeExclamation() {
  return (
    <svg className="thread-status__excl" viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path d="M5 2.15V5.5" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
      <circle cx="5" cy="7.75" r="0.9" fill="currentColor" />
    </svg>
  );
}

/**
 * The status mark at the right of a sidebar thread row, from Envoy's chat sidebar: the logo,
 * pulsing from its door while the thread works, otherwise still with a badge (a hand while it waits
 * on the user, an exclamation when it failed, a check for an unread result).
 */
export function ThreadStatusMark({ state }) {
  if (!state) return null;
  const tone = state === "approval" || state === "input" ? "waiting" : state;
  return (
    <span className={`thread-status is-${tone}`} role="status" aria-label={LABELS[state]} title={LABELS[state]}>
      {state === "working" ? <DomeMark small working className="thread-status__mark" /> : (
        <span className="thread-status__wrap">
          <DomeMark small className="thread-status__mark" />
          <span className={`thread-status__badge is-${tone}`} aria-hidden="true">
            {tone === "failed" ? <BadgeExclamation /> : tone === "waiting" ? <HandPalm size={10} weight="fill" className="thread-status__hand" /> : <BadgeCheck />}
          </span>
        </span>
      )}
    </span>
  );
}

/**
 * A sidebar thread row's outer element, tinted by its state: accent with an edge gleam and sheen
 * while working, amber while it waits on the user, red when it failed, an accent tint for an
 * unread result. It plays the arrival once when the state changes.
 */
export function ThreadStateRow({ state, className = "", children, ...props }) {
  const arrived = useThreadArrival(state);
  return <div className={`${className}${threadRowClasses(state, arrived)}`} {...props}>{children}</div>;
}
