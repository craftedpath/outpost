import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowCounterClockwise, CaretRight, Clock, Folder } from "@phosphor-icons/react";
import { AgentIcon } from "./AgentIcon";
import { MotionPresence, useMotionOpen } from "./Motion";
import { PopupSurface } from "./PopupSurface";
import { ThreadStateRow, ThreadStatusMark } from "./ThreadStatusMark";
import { CloudMark } from "./CloudMark.jsx";
import { smartPopupPosition } from "./popupPlacement";
import { isCodebase } from "./codebases";
import { runningFolderColor } from "./runningFolderColor";
import { INDEFINITE, localDateTime, snoozeDeadline, snoozePresets } from "./threadSnooze";
import { formatElapsed } from "./workTranscript";
import "./threadShelf.css";

// Recompute the sidebar at the earliest deadline, including after the Mac wakes.
// Long snoozes can exceed the platform's signed 32-bit timeout range.
export function useSnoozeWakeup(snoozed, refresh) {
  const deadline = snoozeDeadline(snoozed[0]?.thread.snoozedUntil);
  useEffect(() => {
    if (!deadline || !Number.isFinite(deadline)) return;
    let timer;
    function schedule() {
      clearTimeout(timer);
      const remaining = deadline - Date.now();
      if (remaining <= 0) refresh();
      else timer = setTimeout(schedule, Math.min(remaining, 2147483647));
    }
    schedule();
    window.addEventListener("focus", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [deadline, refresh]);
}

function snoozeLabel(until, options) {
  if (until === INDEFINITE) return "Indefinitely";
  return new Date(until).toLocaleString(undefined, { ...options, hour: "numeric", minute: "2-digit" });
}

function SnoozeMenu({ anchor, close, choose }) {
  const popup = useRef(null);
  const open = useMotionOpen();
  const [custom, setCustom] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const presets = snoozePresets(now);
  useLayoutEffect(() => {
    if (!open) return;
    const element = popup.current;
    function position() {
      if (!anchor.current) return;
      Object.assign(element.style, smartPopupPosition(anchor.current.getBoundingClientRect(), {
        width: element.offsetWidth, height: element.scrollHeight,
      }, { placement: "bottom-start", viewportWidth: window.innerWidth, viewportHeight: window.innerHeight }));
    }
    position();
    element.querySelector("input,button")?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open, anchor, custom]);

  useEffect(() => {
    if (!open) return;
    function outside(event) {
      if (!popup.current?.contains(event.target) && !anchor.current?.contains(event.target)) close(false);
    }
    function escape(event) {
      if (event.key === "Escape") {
        event.stopPropagation();
        close(false);
        anchor.current?.focus();
      }
    }
    const timer = setInterval(() => setNow(new Date()), 10000);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      clearInterval(timer);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [anchor, close, open]);

  return createPortal(
    <PopupSurface ref={popup} className="thread-snooze-menu" role="dialog" aria-label="Snooze until"
      onRequestClose={() => close(false)} onClick={(event) => event.stopPropagation()}>
      {custom ? (
        <form onSubmit={(event) => {
          event.preventDefault();
          const input = event.currentTarget.elements.until;
          const time = new Date(input.value).getTime();
          if (time > Date.now()) choose(time);
          else {
            input.min = localDateTime(Date.now() + 60000);
            input.reportValidity();
          }
        }}>
          <label>Bring back on
            <input name="until" type="datetime-local" required min={localDateTime(+now + 60000)} defaultValue={localDateTime(presets[0].until)} />
          </label>
          <div>
            <button type="button" onClick={() => setCustom(false)}>Back</button>
            <button type="submit">Snooze</button>
          </div>
        </form>
      ) : <>
        {presets.map(({ label, until, weekday }) => (
          <button type="button" key={label} onClick={() => {
            const current = snoozePresets(new Date()).find((item) => item.label === label);
            if (current) choose(current.until);
            else setNow(new Date());
          }}>
            {label}
            {until !== INDEFINITE && <span>{snoozeLabel(until, weekday ? { weekday: "short" } : {})}</span>}
          </button>
        ))}
        <hr />
        <button type="button" onClick={() => setCustom(true)}>Custom…</button>
      </>}
    </PopupSurface>, document.body,
  );
}

export function SnoozeButton({ place, thread, onSnooze }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef(null);
  return <>
    <button type="button" ref={anchor} className="codebase-thread__archive thread-snooze"
      aria-label={`Snooze ${thread.title}`} aria-expanded={open} aria-haspopup="dialog" title="Snooze"
      onClick={() => setOpen(!open)}>
      <Clock size={16} />
    </button>
    <MotionPresence>{open && (
      <SnoozeMenu anchor={anchor} close={setOpen} choose={(until) => {
        setOpen(false);
        onSnooze(place, thread, until);
      }} />
    )}</MotionPresence>
  </>;
}

export function ShelfSection({ label, count, open, onToggle, children }) {
  const id = useId();
  return (
    <section className="bot-section t-acc" aria-label={label} data-open={open}>
      <button type="button" className="bot-section__title codebase-live-heading" aria-expanded={open} aria-controls={id} onClick={onToggle}>
        <span>{label}</span><span>{count}</span><CaretRight size={12} />
      </button>
      <div className="t-acc-panel" id={id} aria-hidden={!open} inert={!open}>
        <div className="t-acc-panel-inner">
          <MotionPresence exitToken="--duration-fast">{open && (
            <div className="thread-shelf__rows" role="list">
              {count ? children : <small>Nothing {label.toLowerCase()} yet</small>}
            </div>
          )}</MotionPresence>
        </div>
      </div>
    </section>
  );
}

function RunTime({ startedAt }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!startedAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  return <span className="thread-shelf__time">{startedAt ? formatElapsed(now - startedAt) : "Running"}</span>;
}

/**
 * A Running or Snoozed row. The title leads; under it, in gray, sit the folder and
 * the run's elapsed time, or the time a snoozed thread comes back.
 */
export function ShelfThread({ place, thread, selected, onOpen, onMenu, onSnooze, folderIcon }) {
  const asleep = !onSnooze;
  const folder = isCodebase(place);
  const name = folder ? place.name : "Agent";
  const wake = () => onOpen(place.id, thread);
  return (
    <ThreadStateRow state={asleep ? "" : "working"} role="listitem"
      className={`codebase-thread is-detailed thread-shelf__row${selected ? " is-selected" : ""}`}
      onContextMenu={onMenu && ((event) => onMenu(place, thread, event))}>
      <button type="button" className="codebase-thread__open" onClick={wake} title={`${name} · ${thread.title}`} aria-current={selected ? "page" : undefined}>
        <span className="thread-shelf__title">
          <span className="codebase-thread__title">{thread.title}</span>
          {thread.cloud && <CloudMark />}
          {!asleep && <ThreadStatusMark state="working" />}
        </span>
        <span className="thread-shelf__meta">
          {asleep ? <Clock size={12} /> : !folder ? <AgentIcon size={12} />
            : folderIcon ?? <Folder size={12} weight="fill" color={runningFolderColor(place)} />}
          <span>{asleep ? snoozeLabel(thread.snoozedUntil, { month: "short", day: "numeric" }) : name}</span>
          {!asleep && <RunTime startedAt={thread.startedAt} />}
        </span>
      </button>
      <div className="codebase-thread__actions">
        {asleep ? (
          <button type="button" className="codebase-thread__archive" title="Unsnooze" aria-label={`Unsnooze ${thread.title}`} onClick={wake}>
            <ArrowCounterClockwise size={16} />
          </button>
        ) : <SnoozeButton place={place} thread={thread} onSnooze={onSnooze} />}
      </div>
    </ThreadStateRow>
  );
}
