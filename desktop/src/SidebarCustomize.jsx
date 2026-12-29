import { useEffect, useRef, useState } from "react";
import { Check, DotsSixVertical } from "@phosphor-icons/react";
import { moveSidebarPage, toggleSidebarPage } from "./sidebarPageLayout";

/**
 * Replaces the page rows while someone chooses them: a check for each page the
 * sidebar shows, and a grip to drag it (or move it with the arrow keys).
 * Changes apply at once; Done or Escape closes it.
 */
export function SidebarCustomize({ pages, layout, onChange, onDone }) {
  const [drag, setDrag] = useState(null);
  const listRef = useRef(null);
  const doneRef = useRef(null);
  const stopDragRef = useRef(null);

  useEffect(() => {
    doneRef.current?.focus();
    return () => stopDragRef.current?.();
  }, []);

  function startDrag(event, from) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    const rows = listRef.current.children;
    const step = rows.length > 1 ? rows[1].offsetTop - rows[0].offsetTop : rows[0].offsetHeight;
    const startY = event.clientY;
    let index = from;
    function move(moveEvent) {
      const dy = Math.max(-from * step, Math.min((layout.length - 1 - from) * step, moveEvent.clientY - startY));
      index = from + Math.round(dy / step);
      setDrag({ from, index, dy, step });
    }
    function stop() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", stop);
      stopDragRef.current = null;
      setDrag(null);
    }
    function drop() {
      stop();
      if (index !== from) onChange(moveSidebarPage(layout, from, index));
    }
    stopDragRef.current?.();
    stopDragRef.current = stop;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", stop);
  }

  function offset(position) {
    if (!drag) return 0;
    if (position === drag.from) return drag.dy;
    if (position > drag.from && position <= drag.index) return -drag.step;
    if (position < drag.from && position >= drag.index) return drag.step;
    return 0;
  }

  function onKeyDown(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (stopDragRef.current) stopDragRef.current();
    else onDone();
  }

  function onGripKeyDown(event, position) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const grip = event.currentTarget;
    onChange(moveSidebarPage(layout, position, position + (event.key === "ArrowUp" ? -1 : 1)));
    requestAnimationFrame(() => grip.focus());
  }

  return (
    <section className="sidebar-customize" aria-label="Customize sidebar" onKeyDown={onKeyDown}>
      <header className="sidebar-customize__head">
        <span>Customize sidebar</span>
        <button ref={doneRef} type="button" onClick={onDone}>Done</button>
      </header>
      <ul className={`sidebar-customize__list${drag ? " is-reordering" : ""}`} ref={listRef}>
        {layout.map(({ id, shown }, position) => {
          const page = pages.find((candidate) => candidate.id === id);
          if (!page) return null;
          const { label, Icon } = page;
          // Always set, even at 0: a cleared transform can stay painted at its last shift after a drop.
          const shift = offset(position);
          return (
            <li key={id} className={`sidebar-customize__row${drag?.from === position ? " is-dragging" : ""}`} style={{ transform: `translateY(${shift}px)` }}>
              <button type="button" role="checkbox" aria-checked={shown} className="sidebar-customize__toggle" onClick={() => onChange(toggleSidebarPage(layout, id))}>
                <span className="sidebar-customize__check" aria-hidden="true">{shown ? <Check size={10} weight="bold" /> : null}</span>
                <Icon size={16} aria-hidden="true" />
                <span>{label}</span>
              </button>
              <button type="button" className="sidebar-customize__grip" aria-label={`Move ${label}`} title="Drag to reorder" onPointerDown={(event) => startDrag(event, position)} onKeyDown={(event) => onGripKeyDown(event, position)}>
                <DotsSixVertical size={16} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
