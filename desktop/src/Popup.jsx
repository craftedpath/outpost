import { useEffect, useId } from "react";
import { X } from "@phosphor-icons/react";
import { MotionBackdrop, MotionPresence, MotionSurface, useMotionOpen } from "./Motion";

export function Popup({ open = false, title = "Dialog", className = "", children = null, onClose = () => {}, showTitle = false }) {
  return <MotionPresence exitToken="--modal-close-dur">{open && <PopupContent title={title} className={className} onClose={onClose} showTitle={showTitle}>{children}</PopupContent>}</MotionPresence>;
}

function PopupContent({ title, className, children, onClose, showTitle }) {
  const titleId = useId();
  const open = useMotionOpen();

  useEffect(() => {
    if (!open) return undefined;
    function handleKeyDown(event) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  return (
    <MotionBackdrop className="popup-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <MotionSurface as="section" variant="modal" className={`popup ${className}`.trim()} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={showTitle ? "popup__title" : "sr-only"}>{title}</h2>
        <button className="icon-button popup__close" onClick={onClose} aria-label={`Close ${title}`}><X size={20} /></button>
        {children}
      </MotionSurface>
    </MotionBackdrop>
  );
}
