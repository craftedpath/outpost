export const DRAG_THRESHOLD_PX = 3;

export function ColumnResizeHandle({
  className = "",
  label,
  disabled = false,
  onDragStart,
  onDrag,
  onDragEnd,
  onReset,
}) {
  if (disabled) return null;

  function handlePointerDown(event) {
    if (event.button !== 0 || event.detail > 1) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const startX = event.clientX;
    handle.setPointerCapture(event.pointerId);
    // A press only becomes a drag once it moves, so the clicks of a double-click
    // reset never enter the resizing state that turns the reset's animation off.
    let dragging = false;

    function move(nextEvent) {
      if (!dragging) {
        if (Math.abs(nextEvent.clientX - startX) < DRAG_THRESHOLD_PX) return;
        dragging = true;
        onDragStart?.(startX);
      }
      onDrag?.(nextEvent.clientX, startX);
    }

    function up() {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      if (dragging) onDragEnd?.();
    }

    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }

  return (
    <button
      type="button"
      className={`column-resize ${className}`.trim()}
      aria-label={label}
      onPointerDown={handlePointerDown}
      onDoubleClick={(event) => {
        event.preventDefault();
        onReset?.();
      }}
    />
  );
}
