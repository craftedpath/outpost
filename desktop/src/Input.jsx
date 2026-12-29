import { forwardRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarBlank, CaretLeft, CaretRight } from "@phosphor-icons/react";
import { MotionPresence } from "./Motion";
import { smartPopupPosition } from "./popupPlacement";
import { PopupSurface } from "./PopupSurface";

const KIND_TAGS = {
  short: "input",
  long: "textarea",
  title: "input",
  search: "input",
};

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function parseDateValue(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) {
    return null;
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function toDateValue(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatDateValue(value) {
  const date = parseDateValue(value);
  if (!date) {
    return "";
  }
  return date.toLocaleDateString(undefined, date.getFullYear() === new Date().getFullYear()
    ? { month: "short", day: "numeric" }
    : { month: "short", day: "numeric", year: "numeric" });
}

function monthLabel(date) {
  return date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function monthCells(month) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const blanks = first.getDay();
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  return [...Array(blanks).fill(null), ...Array.from({ length: last }, (_, index) => new Date(month.getFullYear(), month.getMonth(), index + 1))];
}

function emitValue(onChange, value) {
  onChange?.({ target: { value } });
}

function DateField({
  value = "",
  onChange,
  size = "md",
  className = "",
  placeholder = "Empty",
  disabled = false,
  ...props
}) {
  const [open, setOpen] = useState(false);
  const selected = parseDateValue(value);
  const [month, setMonth] = useState(() => selected || new Date());
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const [portalPosition, setPortalPosition] = useState(null);
  const classes = [
    "ow-input",
    "ow-input--short",
    "ow-input--date",
    `ow-input--${size}`,
    className,
  ].filter(Boolean).join(" ");

  useEffect(() => {
    const date = parseDateValue(value);
    if (date) {
      setMonth(new Date(date.getFullYear(), date.getMonth(), 1));
    }
  }, [value]);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    function close(event) {
      if (!rootRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) {
        setOpen(false);
      }
    }
    function escape(event) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    function place() {
      const rect = triggerRef.current?.getBoundingClientRect();
      const menu = menuRef.current;
      if (!rect || !menu) return;
      setPortalPosition(smartPopupPosition(rect, {
        width: 232,
        height: menu.scrollHeight || menu.getBoundingClientRect().height,
      }, {
        placement: "bottom-start",
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        maxHeight: 360,
      }));
    }
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, month]);

  const cells = useMemo(() => monthCells(month), [month]);
  const today = toDateValue(new Date());
  const selectedValue = selected ? toDateValue(selected) : "";

  function choose(date) {
    emitValue(onChange, toDateValue(date));
    setOpen(false);
  }

  return (
    <div className={`ow-date${open ? " is-open" : ""}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={classes}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        {...props}
      >
        <span className={selectedValue ? "" : "is-empty"}>{formatDateValue(value) || placeholder}</span>
        <CalendarBlank size={size === "sm" ? 14 : 16} />
      </button>
      <MotionPresence exitToken="--dropdown-close-dur">{open ? createPortal((
        <PopupSurface ref={menuRef} className="ow-date__menu" role="dialog" aria-label="Choose a date" onPointerDown={(event) => event.stopPropagation()} onRequestClose={() => setOpen(false)} style={portalPosition || { visibility: "hidden" }}>
          <div className="ow-date__nav">
            <button type="button" className="icon-button" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
              <CaretLeft size={14} weight="bold" />
            </button>
            <strong>{monthLabel(month)}</strong>
            <button type="button" className="icon-button" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>
              <CaretRight size={14} weight="bold" />
            </button>
          </div>
          <div className="ow-date__week">
            {WEEKDAYS.map((day) => <span key={day}>{day}</span>)}
          </div>
          <div className="ow-date__grid">
            {cells.map((date, index) => date ? (
              <button
                key={toDateValue(date)}
                type="button"
                className={[
                  toDateValue(date) === selectedValue ? "is-selected" : "",
                  toDateValue(date) === today ? "is-today" : "",
                ].filter(Boolean).join(" ")}
                onClick={() => choose(date)}
              >
                {date.getDate()}
              </button>
            ) : <span key={`empty-${index}`} />)}
          </div>
          {selectedValue ? (
            <button type="button" className="ow-date__clear" onClick={() => { emitValue(onChange, ""); setOpen(false); }}>
              Clear
            </button>
          ) : null}
        </PopupSurface>
      ), document.body) : null}</MotionPresence>
    </div>
  );
}

export const Input = forwardRef(function Input({
  kind = "short",
  size,
  mono = false,
  className = "",
  type,
  rows,
  ...props
}, ref) {
  const resolvedKind = kind === "short" && type === "date" ? "date" : kind;
  if (resolvedKind === "date") {
    return <DateField size={size || "md"} className={className} {...props} />;
  }

  const Tag = KIND_TAGS[resolvedKind] || "input";
  const resolvedSize = size || (resolvedKind === "title" ? "title" : resolvedKind === "long" ? "lg" : "md");
  const classes = [
    "ow-input",
    `ow-input--${resolvedKind}`,
    `ow-input--${resolvedSize}`,
    mono ? "ow-input--mono" : "",
    className,
  ].filter(Boolean).join(" ");

  return (
    <Tag
      ref={ref}
      className={classes}
      {...(Tag === "input" ? { type: type || "text" } : { rows: rows || 4 })}
      {...props}
    />
  );
});

export function Field({ label, className = "", children }) {
  return (
    <label className={["ow-field", className].filter(Boolean).join(" ")}>
      {label ? <span className="ow-field__label">{label}</span> : null}
      {children}
    </label>
  );
}
