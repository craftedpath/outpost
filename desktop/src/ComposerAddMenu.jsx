import { useEffect, useRef, useState } from "react";
import { Paperclip, Plus } from "@phosphor-icons/react";
import { MotionPresence } from "./Motion";
import { PopupSurface } from "./PopupSurface";
import { ComposerToolbarButton } from "./ComposerToolbarButton";

function MenuItem({ icon: Icon, label, onClick }) {
  return (
    <button type="button" onClick={onClick}>
      <Icon size={16} />
      <span><strong>{label}</strong></span>
    </button>
  );
}

export function ComposerAddMenu({ onFiles }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    function close(event) {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    }
    function escape(event) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  function select(action) {
    action();
    setOpen(false);
  }

  return (
    <div className={`composer-add-menu${open ? " is-open" : ""}`} ref={rootRef}>
      <ComposerToolbarButton className="composer__add" active={open} onClick={() => setOpen((current) => !current)} aria-label="Add" aria-haspopup="menu" aria-expanded={open}><Plus size={20} /></ComposerToolbarButton>

      <MotionPresence exitToken="--dropdown-close-dur">{open && <PopupSurface origin="bottom-left" className="composer-add-menu__popup" role="menu" aria-label="Add" onRequestClose={() => setOpen(false)}>
        <div className="composer-add-menu__items">
          <MenuItem icon={Paperclip} label="Attach files" onClick={() => select(onFiles)} />
        </div>
      </PopupSurface>}</MotionPresence>
    </div>
  );
}
