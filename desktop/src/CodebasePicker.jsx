import { CaretUpDown, FolderOpen, MagnifyingGlass } from "@phosphor-icons/react";
import { useEffect, useId, useRef } from "react";
import { MotionPresence } from "./Motion";
import { PopupSurface } from "./PopupSurface";

/**
 * The sidebar holds one place at a time: Agent or a folder. This is its name at
 * the top of the sidebar; opening it shows a searchable list of Agent and every
 * folder, which the caller renders as children. A folder's right-click menu
 * shares `popupGroupId`, so the list stays open under it.
 */
export function CodebasePicker({ codebase, icon: Icon = FolderOpen, iconColor, name, marks = null, open, onOpenChange, query, onQueryChange, onSubmitQuery, onContextMenu, popupGroupId, children }) {
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const searchRef = useRef(null);
  const surfaceId = useId();

  useEffect(() => {
    if (!open) return undefined;
    searchRef.current?.focus();
    function closeOutside(event) {
      if (popupGroupId && event.target?.closest?.(`[data-popup-group="${popupGroupId}"]`)) return;
      if (!rootRef.current?.contains(event.target)) onOpenChange(false);
    }
    function closeOnEscape(event) {
      // Escape closes an open right-click menu first, then the list.
      if (popupGroupId && event.key === "Escape" && document.querySelector(`.context-menu[data-popup-group="${popupGroupId}"]`)) return;
      if (event.key !== "Escape") return;
      onOpenChange(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open, onOpenChange, popupGroupId]);

  return (
    <div className={`codebase-picker${open ? " is-open" : ""}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="codebase-picker__trigger"
        onClick={() => onOpenChange(!open)}
        onContextMenu={onContextMenu}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? surfaceId : undefined}
        aria-label={`${codebase.name}. Switch folder`}
        title={codebase.kind === "codebase" ? codebase.workspace || codebase.name : undefined}
      >
        <Icon size={14} {...(iconColor ? { weight: "fill", color: iconColor } : {})} aria-hidden="true" />
        {name}
        {marks}
        <CaretUpDown size={12} aria-hidden="true" />
      </button>
      <MotionPresence exitToken="--dropdown-close-dur">{open && (
        <PopupSurface
          className="codebase-picker__surface"
          id={surfaceId}
          groupId={popupGroupId}
          role="dialog"
          aria-label="Folders"
          onRequestClose={() => onOpenChange(false)}
        >
          <label className="codebase-picker__search">
            <MagnifyingGlass size={14} aria-hidden="true" />
            <input
              ref={searchRef}
              value={query}
              placeholder="Find a folder"
              aria-label="Find a folder"
              onChange={(event) => onQueryChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                onSubmitQuery?.();
              }}
            />
          </label>
          {children}
        </PopupSurface>
      )}</MotionPresence>
    </div>
  );
}
