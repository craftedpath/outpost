import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CaretDown, Check, Flag, MagnifyingGlass } from "@phosphor-icons/react";
import { MotionPresence } from "./Motion";
import { Input } from "./Input";
import { smartPopupPosition } from "./popupPlacement";
import { PopupSurface } from "./PopupSurface";
import { SectionHeading } from "./SectionHeading";
import { ProviderIcon } from "./ProviderIcon";

const SEARCHABLE_OPTION_COUNT = 8;

export function filterSelectOptions(options = [], query = "") {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) {
    return options;
  }

  return options.filter((option) => [option.label, option.description, option.value].some((part) => String(part || "").toLowerCase().includes(needle)));
}

function OptionIcon({ icon, tone, providerId }) {
  // A model option shows the logo of the account it runs on.
  if (providerId) return <ProviderIcon providerId={providerId} className="custom-select__provider-icon" />;
  if (icon !== "flag") {
    return null;
  }
  return <Flag size={14} weight="fill" className={`ow-flag${tone ? ` is-${tone}` : ""}`} />;
}

export function CustomSelect({ label, value, options, onChange, variant = "default", searchable: searchableOption, disabled = false }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [portalPosition, setPortalPosition] = useState(null);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const selected = options.find((option) => option.value === value) || options[0];
  const plain = variant === "plain";
  const searchable = (searchableOption ?? !plain) && options.length >= SEARCHABLE_OPTION_COUNT;
  const visible = useMemo(() => filterSelectOptions(options, query), [options, query]);

  useEffect(() => {
    function close(event) {
      if (!rootRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false);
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

  useLayoutEffect(() => {
    if (!open) {
      setQuery("");
      return undefined;
    }

    function positionPortal() {
      const rect = triggerRef.current?.getBoundingClientRect();
      const menu = menuRef.current;
      if (!rect || !menu) return;
      const resolvedMaxHeight = plain ? 280 : 300;
      setPortalPosition({
        ...smartPopupPosition(rect, {
          width: rect.width,
          height: menu.scrollHeight || menu.getBoundingClientRect().height,
        }, {
          placement: "bottom-start",
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          maxHeight: resolvedMaxHeight,
        }),
        overflowY: "hidden",
      });
    }

    positionPortal();
    window.addEventListener("resize", positionPortal);
    window.addEventListener("scroll", positionPortal, true);
    return () => {
      window.removeEventListener("resize", positionPortal);
      window.removeEventListener("scroll", positionPortal, true);
    };
  }, [open, options.length, plain]);

  function choose(option) {
    onChange(option.value);
    setQuery("");
    setOpen(false);
  }

  const menu = <MotionPresence exitToken="--dropdown-close-dur">{open ? (
    <PopupSurface
      ref={menuRef}
      className={`custom-select__menu is-portaled${plain ? " custom-select__menu--plain" : ""}`}
      role="listbox"
      aria-label={label || "Options"}
      onRequestClose={() => setOpen(false)}
      style={portalPosition || { visibility: "hidden" }}
    >
      {searchable ? (
        <label className="custom-select__search">
          <MagnifyingGlass size={16} />
          <Input
            kind="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !visible[0]) {
                return;
              }
              event.preventDefault();
              choose(visible[0]);
            }}
            placeholder="Search"
            aria-label={label ? `Search ${label}` : "Search"}
            autoFocus
            autoComplete="off"
          />
        </label>
      ) : label ? <span className="custom-select__menu-title">{label}</span> : null}
      <div className="custom-select__options">
        {visible.map((option) => (
          <button
            key={option.value}
            type="button"
            role="option"
            aria-selected={option.value === selected.value}
            className={[option.value === selected.value ? "is-selected" : "", option.tone ? `is-${option.tone}` : "", option.icon ? "has-icon" : "", option.providerId ? "has-provider" : ""].filter(Boolean).join(" ")}
            onPointerDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              choose(option);
            }}
          >
            <span>
              {option.value ? <OptionIcon icon={option.icon} tone={option.tone} providerId={option.providerId} /> : null}
              <strong className={!option.value ? "is-empty" : ""}>{option.label}</strong>
              {option.description ? <small>{option.description}</small> : null}
            </span>
            {option.value === selected.value && !option.icon ? <Check size={14} weight="bold" /> : null}
          </button>
        ))}
        {searchable && !visible.length ? <p className="custom-select__empty">No matches</p> : null}
      </div>
    </PopupSurface>
  ) : null}</MotionPresence>;

  return (
    <div className={`custom-select__field${plain ? " custom-select__field--plain" : ""}`} ref={rootRef}>
      {label && !plain ? <SectionHeading as="span">{label}</SectionHeading> : null}
      <div className={`custom-select${open ? " is-open" : ""}${plain ? " custom-select--plain" : ""}`}>
        <button
          ref={triggerRef}
          type="button"
          className={`custom-select__trigger${selected?.providerId ? " has-provider" : ""}`}
          disabled={disabled}
          onClick={() => setOpen((current) => !current)}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={label || undefined}
        >
          <span>
            {selected?.value ? <OptionIcon icon={selected.icon} tone={selected.tone} providerId={selected.providerId} /> : null}
            <strong className={!selected?.value ? "is-empty" : ""}>{selected?.label}</strong>
            {selected.description ? <small>{selected.description}</small> : null}
          </span>
          <CaretDown size={plain ? 12 : 16} weight="bold" />
        </button>
        {menu ? createPortal(menu, document.body) : null}
      </div>
    </div>
  );
}
