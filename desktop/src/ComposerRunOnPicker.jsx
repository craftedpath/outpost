import { useEffect, useRef, useState } from "react";
import { CaretDown, Check, Cloud, Laptop } from "@phosphor-icons/react";
import { MotionPresence } from "./Motion";
import { PopupSurface } from "./PopupSurface";
import { ComposerToolbarButton } from "./ComposerToolbarButton";

const PLACES = [
  { cloud: false, label: "Local", detail: "Uses your folder, apps and local servers", Icon: Laptop },
  { cloud: true, label: "Cloud", detail: "Keeps working on Linux while your Mac sleeps", Icon: Cloud },
];

/** Where a thread in a folder works. A thread that has already started can move between turns. */
export function ComposerRunOnPicker({ cloud = false, disabled = false, lockedToLocal = false, onChange }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const selected = PLACES.find((place) => place.cloud === cloud);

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

  return (
    <div className={`composer-permissions${open ? " is-open" : ""}`} ref={rootRef}>
      <ComposerToolbarButton
        className="composer-model-picker__trigger"
        title={lockedToLocal ? "Start a new thread to use Cloud" : disabled ? "Change location after this turn finishes" : "Where this thread runs"}
        active={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        aria-label={`Run location, ${selected.label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <selected.Icon size={16} weight="regular" />
        <strong>{selected.label}</strong>
        {!disabled && <CaretDown size={14} weight="bold" />}
      </ComposerToolbarButton>

      <MotionPresence exitToken="--dropdown-close-dur">{open && (
        <PopupSurface origin="bottom-left" className="composer-permissions__menu" role="listbox" aria-label="Where should this thread work?" onRequestClose={() => setOpen(false)}>
          {PLACES.map(({ cloud: value, label, detail, Icon }) => (
            <button
              key={label}
              type="button"
              role="option"
              aria-selected={value === cloud}
              className={value === cloud ? "is-selected" : ""}
              onClick={() => {
                if (value !== cloud) onChange(value);
                setOpen(false);
              }}
            >
              <Icon className="composer-permissions__icon" size={18} weight="regular" />
              <span><strong>{label}</strong><small>{detail}</small></span>
              {value === cloud && <Check size={14} weight="bold" />}
            </button>
          ))}
        </PopupSurface>
      )}</MotionPresence>
    </div>
  );
}
