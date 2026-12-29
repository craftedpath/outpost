import { HandPalm } from "@phosphor-icons/react";
import { AgentCursorIcon } from "./agentCursorDesigns.jsx";
import { AGENT_PILL_COPY } from "./agentPill.js";

/**
 * Covers a page a run is using. While the run acts there: a light veil that holds the
 * person's clicks and a breathing frame in the run's color, so their input never collides
 * with the agent's. While it waits on the person: an amber frame only, and the page stays
 * usable. Held or idle: nothing. It stays mounted and fades between states.
 */
export function AgentUseVeil({ state = "", runClass = "" }) {
  return (
    <div
      className={`agent-use__veil${state ? ` is-${state}` : ""}${runClass ? ` ${runClass}` : ""}`}
      aria-hidden="true"
    />
  );
}

/**
 * The sign that a run has the page in front of the person: a pill at the bottom centre of
 * the page. Outpost's pointer with its moving dot while it works there, the same pointer faded
 * while it holds the tab and works elsewhere, a raised hand while it waits on the person.
 * Take over stops the run; Done tells the waiting run to carry on.
 */
export function AgentUsePill({ state = "", runClass = "", label = "Outpost", onTakeOver, onDone }) {
  const copy = AGENT_PILL_COPY[state];
  if (!copy) return null;
  return (
    <div className={`agent-use__pill is-${state}${runClass ? ` ${runClass}` : ""}`} role="status">
      <span className="agent-use__pill-mark" aria-hidden="true">
        {state === "waiting" ? <HandPalm size={14} weight="fill" /> : <AgentCursorIcon size={14} dot={state === "acting"} />}
      </span>
      <span className="agent-use__pill-text">{copy.text(label)}</span>
      <button type="button" onClick={state === "waiting" ? onDone : onTakeOver}>{copy.action}</button>
    </div>
  );
}
