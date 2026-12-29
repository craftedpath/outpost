import { ClockCounterClockwise } from "@phosphor-icons/react";
import { InlineEvent } from "./InlineEvent";

export function RoutineEventMessage({ message, working = false, onStop }) {
  if (!working) return <InlineEvent label={message.test ? "Tested" : "Ran"} value={message.text} className="routine-event" kind="routine" />;
  return (
    <article className={`handoff-source${working ? " handoff-source--running" : ""}`}>
      <div className="handoff-source__event">
        <span className="handoff-provenance">
          <ClockCounterClockwise size={16} />
          <span className="handoff-provenance__copy">{working ? (message.test ? "Testing " : "Running ") : (message.test ? "Tested" : "Ran ")}<strong>{message.text}</strong></span>
        </span>
        {working && onStop ? <button type="button" className="message__stop" onClick={onStop} aria-label="Stop run"><span>Stop</span></button> : null}
      </div>
    </article>
  );
}
