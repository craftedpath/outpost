import { useEffect, useRef, useState } from "react";
import { DEFAULT_AGENT_CURSOR_DESIGN, agentCursorDesign } from "./agentCursorDesigns.jsx";

/** How long the cursor stays after its last move before it fades out. */
const AGENT_CURSOR_IDLE_MS = 1600;

/**
 * Draws the agent's cursor over an inline browser page. The browser host sends
 * each pointer target with its travel time and fires the real input when the
 * cursor lands, so the animation and the page stay in step. X and Y ease on
 * different curves, which bends the path into a short arc. `subscribe` receives
 * this page's pointer events and returns an unsubscribe function. `design`
 * picks a look from agentCursorDesigns.jsx; preview them at /__qa/cursor.
 * `engaged` is true while a run is using this page: the cursor then rests,
 * dimmed, where it last landed and fades out once the run lets go. Otherwise
 * (the sandbox, or before the run is known) it fades after each move settles.
 * `runClass` and `label` come from useAgentRunSlot, so each live run has its own color and name.
 */
export function AgentCursor({ subscribe, design = DEFAULT_AGENT_CURSOR_DESIGN, engaged, runClass = "", label }) {
  const [pointer, setPointer] = useState(null);
  const idleTimerRef = useRef(0);
  const rootRef = useRef(null);
  useEffect(() => {
    const stop = subscribe?.((next) => {
      setPointer((current) => ({ ...next, sequence: (current?.sequence || 0) + 1, idle: false }));
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = setTimeout(
        () => setPointer((current) => current && { ...current, idle: true }),
        next.durationMs + AGENT_CURSOR_IDLE_MS,
      );
    });
    return () => {
      stop?.();
      clearTimeout(idleTimerRef.current);
    };
  }, [subscribe]);
  if (!pointer) return null;
  const look = agentCursorDesign(design);
  const travel = `${pointer.durationMs}ms`;
  const clicked = pointer.kind === "click" || pointer.kind === "double";
  const hidden = pointer.idle && !engaged;
  const resting = pointer.idle && Boolean(engaged);
  const position = (duration) => [
    { transform: `translateX(${pointer.x}px)`, transitionDuration: duration },
    { transform: `translateY(${pointer.y}px)`, transitionDuration: duration },
  ];
  return (
    <div
      ref={rootRef}
      className={`agent-cursor agent-cursor--${look.id}${runClass ? ` ${runClass}` : ""}${hidden ? " is-idle" : resting ? " is-resting" : ""}${pointer.x > (rootRef.current?.clientWidth ?? Infinity) - 90 ? " is-flip-x" : ""}${pointer.y > (rootRef.current?.clientHeight ?? Infinity) - 48 ? " is-flip-y" : ""}`}
      aria-hidden="true"
    >
      {Array.from({ length: look.trail || 0 }, (_, index) => {
        const lag = `${Math.round(pointer.durationMs * (1.06 + index * 0.07))}ms`;
        const [x, y] = position(lag);
        return (
          <div key={`trail-${index}`} className="agent-cursor__x" style={x}>
            <div className="agent-cursor__y" style={y}>
              <span key={pointer.sequence} className={`agent-cursor__trail agent-cursor__trail--${index}`} style={{ animationDuration: lag }} />
            </div>
          </div>
        );
      })}
      <div className="agent-cursor__x" style={position(travel)[0]}>
        <div className="agent-cursor__y" style={position(travel)[1]}>
          {clicked && <span key={pointer.sequence} className="agent-cursor__ripple" style={{ animationDelay: travel }} />}
          <look.Glyph label={label} />
        </div>
      </div>
    </div>
  );
}
