import { forwardRef, useEffect, useId, useRef } from "react";
import { MotionSurface, useMotionOpen } from "./Motion";

const POPUP_OPEN_EVENT = "outpost:popup-open";

export const PopupSurface = forwardRef(function PopupSurface({ as: Component = "div", className = "", children, groupId, onRequestClose, variant = "dropdown", origin, ...props }, ref) {
  const open = useMotionOpen();
  const localGroupId = useId();
  const resolvedGroupId = groupId || localGroupId;
  const closeRef = useRef(onRequestClose);
  closeRef.current = onRequestClose;

  useEffect(() => {
    if (!open) return undefined;
    function closeOtherPopup(event) {
      if (event.detail?.groupId !== resolvedGroupId) closeRef.current?.();
    }
    document.addEventListener(POPUP_OPEN_EVENT, closeOtherPopup);
    document.dispatchEvent(new CustomEvent(POPUP_OPEN_EVENT, { detail: { groupId: resolvedGroupId } }));
    return () => document.removeEventListener(POPUP_OPEN_EVENT, closeOtherPopup);
  }, [open, resolvedGroupId]);

  return (
    <MotionSurface as={Component} variant={variant} ref={ref} className={`popup-surface ${className}`.trim()} data-origin={origin} data-popup-group={resolvedGroupId} {...props}>
      {children}
    </MotionSurface>
  );
});
