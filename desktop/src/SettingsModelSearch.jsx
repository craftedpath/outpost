import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CaretDown, Check, MagnifyingGlass, X } from "@phosphor-icons/react";
import { ModelCatalog } from "./ModelCatalog";
import { MotionPresence } from "./Motion";
import { filterComposerModelGroups } from "./composerModelSearch";
import { Input } from "./Input";
import { PopupSurface } from "./PopupSurface";
import { ProviderIcon } from "./ProviderIcon";
import { SectionHeading } from "./SectionHeading";
import { smartPopupPosition } from "./popupPlacement";

function flattenModelGroups(groups = []) {
  return groups.flatMap((group) => (group.models || []).map((model) => ({
    ...model,
    providerId: group.id,
    providerLabel: group.label,
  })));
}

/**
 * A model picker for Settings. `variant="search"` is a search field that shows
 * the chosen model at rest. `variant="select"` is a select-style button (the
 * provider's icon and the model name) that opens the composer's model menu,
 * `ModelCatalog`. It sits in a settings row whose title names it, so its label
 * is for screen readers only. With `clearLabel`, the menu's first row clears
 * the choice; with `removeLabel` and `onRemove`, an X takes the caret's place
 * on hover; `defaultOpen` opens the menu on mount, for a picker just added.
 */
export function SettingsModelSearch({ variant = "search", ...props }) {
  return variant === "select" ? <ModelSelect {...props} /> : <ModelSearchField {...props} />;
}

function ModelSelect({ label, providerId, value, groups = [], favoriteModels = [], onToggleFavorite = null, modelMenuActions = null, onChange, onClear, clearLabel = "", removeLabel = "", onRemove, placeholder = "Choose a model", defaultOpen = false, disabled = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const [portalPosition, setPortalPosition] = useState(null);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const labelId = useId();
  const popupGroupId = useId();
  const selected = useMemo(() => flattenModelGroups(groups).find((model) => model.providerId === providerId && model.value === value) || null, [groups, providerId, value]);

  useEffect(() => {
    function close(event) {
      if (event.target?.closest?.(`[data-popup-group="${popupGroupId}"]`)) return;
      if (!rootRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false);
    }
    function escape(event) {
      if (event.key !== "Escape") return;
      if (document.querySelector(`.context-menu[data-popup-group="${popupGroupId}"]`)) return;
      setOpen(false);
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [popupGroupId]);

  useLayoutEffect(() => {
    if (!open) return undefined;

    function place() {
      const rect = triggerRef.current?.getBoundingClientRect();
      const menu = menuRef.current;
      if (!rect || !menu) return;
      setPortalPosition(smartPopupPosition(rect, {
        width: Math.max(rect.width, menu.offsetWidth),
        height: menu.offsetHeight,
      }, {
        placement: "bottom-end",
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      }));
    }

    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  function finish() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <div className={`settings-model-search settings-model-search--select${open ? " is-open" : ""}${onRemove ? " has-remove" : ""}`} ref={rootRef}>
      <SectionHeading as="label" id={`${labelId}-label`}>{label}</SectionHeading>
      <button
        ref={triggerRef}
        type="button"
        className={`settings-model-search__trigger${selected ? "" : " is-empty"}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-labelledby={`${labelId}-label ${labelId}-value`}
        disabled={disabled || !groups.length}
        onClick={() => setOpen((current) => !current)}
      >
        {selected ? <ProviderIcon providerId={selected.providerId} /> : null}
        <span id={`${labelId}-value`}><strong>{selected?.label || placeholder}</strong></span>
        <CaretDown size={12} weight="bold" aria-hidden="true" />
      </button>
      {onRemove ? (
        <button type="button" className="settings-model-search__remove" aria-label={removeLabel || `Remove ${label}`} disabled={disabled} onClick={onRemove}>
          <X size={12} weight="bold" aria-hidden="true" />
        </button>
      ) : null}
      {createPortal(<MotionPresence exitToken="--dropdown-close-dur">{open ? (
        <PopupSurface
          ref={menuRef}
          className="settings-model-search__menu settings-model-search__menu--select"
          role="dialog"
          aria-label={`${label} models`}
          groupId={popupGroupId}
          onRequestClose={() => setOpen(false)}
          style={portalPosition || { visibility: "hidden" }}
        >
          <ModelCatalog
            groups={groups}
            providerId={providerId}
            value={value}
            favoriteModels={favoriteModels}
            onToggleFavorite={onToggleFavorite}
            modelMenuActions={modelMenuActions}
            popupGroupId={popupGroupId}
            onSelect={(nextProviderId, nextModel) => { onChange(nextProviderId, nextModel); finish(); }}
            clearOption={clearLabel ? { label: clearLabel, onSelect: () => { onClear?.(); finish(); } } : null}
          />
        </PopupSurface>
      ) : null}</MotionPresence>, document.body)}
    </div>
  );
}

function ModelSearchField({
  label,
  providerId,
  value,
  groups = [],
  onChange,
  onClear,
  placeholder = "Search models",
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [portalPosition, setPortalPosition] = useState(null);
  const rootRef = useRef(null);
  const inputRef = useRef(null);
  const menuRef = useRef(null);
  const listboxId = useId();
  const selected = useMemo(() => flattenModelGroups(groups).find((model) => model.providerId === providerId && model.value === value) || null, [groups, providerId, value]);
  const visibleGroups = useMemo(() => filterComposerModelGroups(groups, query), [groups, query]);
  const visibleModels = useMemo(() => flattenModelGroups(visibleGroups), [visibleGroups]);
  const visibleModelIndexes = useMemo(() => new Map(visibleModels.map((model, index) => [`${model.providerId}:${model.value}`, index])), [visibleModels]);
  const activeModel = visibleModels[activeIndex] || null;

  useEffect(() => {
    function close(event) {
      if (!rootRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) {
      setQuery("");
    }
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return undefined;

    function place() {
      const rect = rootRef.current?.getBoundingClientRect();
      const menu = menuRef.current;
      if (!rect || !menu) return;
      setPortalPosition({
        ...smartPopupPosition(rect, {
          width: rect.width,
          height: menu.scrollHeight || menu.getBoundingClientRect().height,
        }, {
          placement: "bottom-start",
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          maxHeight: 360,
        }),
        overflowY: "hidden",
      });
    }

    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, visibleModels.length]);

  function choose(model) {
    if (!model) return;
    onChange(model.providerId, model.value);
    setOpen(false);
    inputRef.current?.blur();
  }

  function openSearch() {
    if (disabled) return;
    setOpen(true);
    setQuery("");
  }

  const menu = <MotionPresence exitToken="--dropdown-close-dur">{open ? (
    <PopupSurface
      ref={menuRef}
      className="settings-model-search__menu"
      role="listbox"
      id={listboxId}
      aria-label={`${label} models`}
      onRequestClose={() => setOpen(false)}
      style={portalPosition || { visibility: "hidden" }}
    >
      <div className="settings-model-search__results">
        {visibleGroups.map((group) => (
          <section key={group.id} aria-labelledby={`${listboxId}-${group.id}`}>
            <strong id={`${listboxId}-${group.id}`}>{group.label}</strong>
            {group.models.map((model) => {
              const modelIndex = visibleModelIndexes.get(`${group.id}:${model.value}`);
              const isSelected = group.id === providerId && model.value === value;
              return (
                <button
                  key={`${group.id}:${model.value}`}
                  id={`${listboxId}-option-${modelIndex}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`${isSelected ? "is-selected" : ""}${modelIndex === activeIndex ? " is-active" : ""}`}
                  onPointerEnter={() => setActiveIndex(modelIndex)}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => choose({ ...model, providerId: group.id })}
                >
                  <span><strong>{model.label}</strong>{model.description ? <small>{model.description}</small> : null}</span>
                  {isSelected ? <Check size={16} weight="bold" /> : null}
                </button>
              );
            })}
          </section>
        ))}
        {!visibleModels.length ? <p className="settings-model-search__empty" role="status">No models found</p> : null}
      </div>
    </PopupSurface>
  ) : null}</MotionPresence>;

  return (
    <div className={`settings-model-search${open ? " is-open" : ""}${onClear && selected ? " has-clear" : ""}`} ref={rootRef}>
      <SectionHeading as="label" id={`${listboxId}-label`}>{label}</SectionHeading>
      <div className="settings-model-search__input">
        <MagnifyingGlass size={16} aria-hidden="true" />
        <Input
          ref={inputRef}
          kind="search"
          value={open ? query : selected?.label || ""}
          onFocus={openSearch}
          onClick={openSearch}
          onChange={(event) => {
            if (!open) setOpen(true);
            setQuery(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              inputRef.current?.blur();
              return;
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const direction = event.key === "ArrowDown" ? 1 : -1;
              setActiveIndex((current) => Math.min(Math.max(current + direction, 0), Math.max(visibleModels.length - 1, 0)));
              return;
            }
            if (event.key === "Enter" && activeModel) {
              event.preventDefault();
              choose(activeModel);
            }
          }}
          placeholder={placeholder}
          aria-labelledby={`${listboxId}-label`}
          aria-controls={listboxId}
          aria-expanded={open}
          aria-autocomplete="list"
          aria-activedescendant={open && activeModel ? `${listboxId}-option-${activeIndex}` : undefined}
          role="combobox"
          autoComplete="off"
          disabled={disabled || !groups.length}
        />
        {!open && selected ? <span className="settings-model-search__provider">{selected.providerLabel}</span> : null}
        {onClear && selected ? (
          <button type="button" className="settings-model-search__clear" aria-label={`Remove ${label}`} onClick={onClear} disabled={disabled}>
            <X size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {menu ? createPortal(menu, document.body) : null}
    </div>
  );
}
