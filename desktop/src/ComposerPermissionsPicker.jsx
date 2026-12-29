import { useEffect, useRef, useState } from "react";
import { Check, HandPalm, ShieldCheck, ShieldWarning } from "@phosphor-icons/react";
import { MotionPresence } from "./Motion";
import { PopupSurface } from "./PopupSurface";
import { ComposerToolbarButton } from "./ComposerToolbarButton";
import { normalizeToolMode, TOOL_MODE_FULL, TOOL_MODE_REQUEST, TOOL_MODE_REVIEW } from "./toolMode";

const MODES = [
  {
    value: TOOL_MODE_REQUEST,
    label: "Ask for approval",
    detail: "Always ask to edit files and use the internet",
    Icon: HandPalm,
  },
  {
    value: TOOL_MODE_REVIEW,
    label: "Approve for me",
    detail: "Only ask for actions that look unsafe",
    Icon: ShieldCheck,
  },
  {
    value: TOOL_MODE_FULL,
    label: "Full access",
    detail: "Unrestricted access to files and the internet",
    Icon: ShieldWarning,
    tone: "full",
  },
];

export function ComposerPermissionsPicker({ value = TOOL_MODE_REVIEW, onChange }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const selected = MODES.find((mode) => mode.value === normalizeToolMode(value)) || MODES[1];
  const TriggerIcon = selected.Icon;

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
    <div className={`composer-permissions${open ? " is-open" : ""}${selected.tone === "full" ? " is-full" : ""}`} ref={rootRef}>
      <ComposerToolbarButton
        className="composer-permissions__trigger"
        active={open}
        onClick={() => setOpen((current) => !current)}
        aria-label={`Permissions, ${selected.label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <TriggerIcon size={18} weight="regular" />
      </ComposerToolbarButton>

      <MotionPresence exitToken="--dropdown-close-dur">{open && (
        <PopupSurface origin="bottom-left" className="composer-permissions__menu" role="listbox" aria-label="How should actions be approved?" onRequestClose={() => setOpen(false)}>
          {MODES.map((mode) => {
            const Icon = mode.Icon;
            return (
              <button
                key={mode.value}
                type="button"
                role="option"
                aria-selected={mode.value === selected.value}
                className={`${mode.value === selected.value ? "is-selected" : ""}${mode.tone === "full" ? " is-full" : ""}`.trim()}
                onClick={() => {
                  onChange(mode.value);
                  setOpen(false);
                }}
              >
                <Icon className="composer-permissions__icon" size={18} weight="regular" />
                <span><strong>{mode.label}</strong><small>{mode.detail}</small></span>
                {mode.value === selected.value && <Check size={14} weight="bold" />}
              </button>
            );
          })}
        </PopupSurface>
      )}</MotionPresence>
    </div>
  );
}
