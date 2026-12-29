import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MotionPresence } from "./Motion";
import { PopupSurface } from "./PopupSurface";
import { selectedChatQuote, selectionFocusPoint, selectionMenuPosition } from "./chatSelection.js";
import "./chatSelection.css";

function SelectionAction({ selection, onAdd, onClose }) {
  const popupRef = useRef(null);
  const [position, setPosition] = useState(null);
  useLayoutEffect(() => {
    const popup = popupRef.current;
    setPosition(selectionMenuPosition(selection.point, { width: popup.offsetWidth, height: popup.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }));
  }, [selection]);
  return (
    <PopupSurface ref={popupRef} className="chat-selection-action" role="group" aria-label="Selected text actions" onRequestClose={onClose}
      style={{ left: position?.left ?? 0, top: position?.top ?? 0, visibility: position ? "visible" : "hidden" }}>
      <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => onAdd(selection.quote)}>Add to chat</button>
    </PopupSurface>
  );
}

/** Mounted once per open transcript. Selection never sends a message by itself. */
export function ChatSelectionAction({ rootRef, onAdd, disabled = false }) {
  const [selection, setSelection] = useState(null);
  const addRef = useRef(onAdd);
  addRef.current = onAdd;

  useEffect(() => {
    if (disabled) {
      setSelection(null);
      return undefined;
    }
    let dragging = false;
    let pointerEnd = null;
    function readSelection() {
      if (dragging) return;
      const selected = document.getSelection();
      const quote = selectedChatQuote(selected, rootRef.current);
      setSelection(quote ? { quote, point: pointerEnd || selectionFocusPoint(selected) } : null);
    }
    function pointerDown(event) {
      if (event.target.closest?.(".chat-selection-action")) return;
      dragging = event.button === 0 && rootRef.current?.contains(event.target);
      pointerEnd = null;
      setSelection(null);
    }
    function pointerUp(event) {
      if (!dragging) return;
      pointerEnd = { x: event.clientX, y: event.clientY };
      dragging = false;
      readSelection();
    }
    function dismiss() { setSelection(null); }
    function cancelSelection() {
      dragging = false;
      pointerEnd = null;
      dismiss();
    }
    function keyDown(event) {
      if (["Shift", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) pointerEnd = null;
      if (event.key !== "Escape") return;
      dismiss();
      if (selectedChatQuote(document.getSelection(), rootRef.current)) document.getSelection()?.removeAllRanges();
    }
    document.addEventListener("selectionchange", readSelection);
    document.addEventListener("pointerdown", pointerDown);
    document.addEventListener("pointerup", pointerUp);
    document.addEventListener("pointercancel", cancelSelection);
    document.addEventListener("keydown", keyDown);
    document.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", cancelSelection);
    return () => {
      document.removeEventListener("selectionchange", readSelection);
      document.removeEventListener("pointerdown", pointerDown);
      document.removeEventListener("pointerup", pointerUp);
      document.removeEventListener("pointercancel", cancelSelection);
      document.removeEventListener("keydown", keyDown);
      document.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", cancelSelection);
    };
  }, [rootRef, disabled]);

  function add(quote) {
    if (disabled) return;
    setSelection(null);
    document.getSelection()?.removeAllRanges();
    addRef.current?.(quote);
  }

  return createPortal(<MotionPresence>{!disabled && selection && <SelectionAction selection={selection} onAdd={add} onClose={() => setSelection(null)} />}</MotionPresence>, document.body);
}
