import { MotionPresence } from "./Motion";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { CaretRight } from "@phosphor-icons/react";
import { createPortal } from "react-dom";
import { MenuPickList } from "./MenuPickList";
import { smartPopupPosition } from "./popupPlacement";
import { PopupSurface } from "./PopupSurface";

const HOVER_CLOSE_DELAY = 180;
const FIRST_FOCUS = 'input, [role="menuitem"]';

/**
 * `openOnHover` opens the menu while the pointer rests on the trigger or the
 * menu, and closes it shortly after the pointer leaves both. Clicking and the
 * keyboard still work, and a hover-opened menu does not take focus.
 *
 * `searchLabel` turns a menu that can grow long into a searchable, scrolling
 * list (see MenuPickList). Clicking its trigger focuses the search.
 */
export function PopupMenu({ label = "Menu", items = [], portal = false, placement = "top-end", surfaceClassName = "", openOnHover = false, searchLabel = "", trigger = () => null }) {
  const [open, setOpen] = useState(false);
  const [openSubmenuId, setOpenSubmenuId] = useState(null);
  const [portalPosition, setPortalPosition] = useState(null);
  const [submenuPosition, setSubmenuPosition] = useState(null);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const submenuRef = useRef(null);
  const submenuTriggerRefs = useRef(new Map());
  const hoverCloseTimer = useRef(null);
  const openedByHover = useRef(false);
  const menuId = useId();
  const popupGroupId = useId();
  const activeSubmenu = items.find((item) => item.id === openSubmenuId && item.submenu?.length) || null;

  useEffect(() => {
    if (!open) return undefined;
    if (!openedByHover.current) menuRef.current?.querySelector(FIRST_FOCUS)?.focus();

    function closeOutside(event) {
      if (
        !rootRef.current?.contains(event.target)
        && !menuRef.current?.contains(event.target)
        && !submenuRef.current?.contains(event.target)
      ) setOpen(false);
    }
    function closeOnEscape(event) {
      if (event.key !== "Escape") return;
      setOpen(false);
      setOpenSubmenuId(null);
      triggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !portal) return undefined;

    function positionPortal() {
      const rect = triggerRef.current?.getBoundingClientRect();
      const menu = menuRef.current;
      if (!rect || !menu) return;
      setPortalPosition(smartPopupPosition(rect, {
        width: menu.offsetWidth,
        height: menu.scrollHeight || menu.offsetHeight,
      }, {
        placement,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      }));
    }

    positionPortal();
    window.addEventListener("resize", positionPortal);
    window.addEventListener("scroll", positionPortal, true);
    return () => {
      window.removeEventListener("resize", positionPortal);
      window.removeEventListener("scroll", positionPortal, true);
    };
  }, [items.length, open, placement, portal]);

  useLayoutEffect(() => {
    if (!open || !portal || !activeSubmenu) return undefined;

    function positionSubmenu() {
      const trigger = submenuTriggerRefs.current.get(activeSubmenu.id);
      const submenu = submenuRef.current;
      if (!trigger || !submenu) return;
      const triggerRect = trigger.getBoundingClientRect();
      const submenuWidth = submenu.offsetWidth;
      const submenuHeight = submenu.offsetHeight;
      const gap = 6;
      const opensLeft = triggerRect.left >= submenuWidth + gap + 8;
      const left = opensLeft ? triggerRect.left - submenuWidth - gap : triggerRect.right + gap;
      const top = Math.min(
        Math.max(8, triggerRect.top),
        Math.max(8, window.innerHeight - submenuHeight - 8),
      );
      setSubmenuPosition({
        position: "fixed",
        left: `${Math.round(Math.max(8, Math.min(left, window.innerWidth - submenuWidth - 8)))}px`,
        top: `${Math.round(top)}px`,
        right: "auto",
        bottom: "auto",
        maxHeight: `${Math.max(0, window.innerHeight - 16)}px`,
      });
    }

    positionSubmenu();
    window.addEventListener("resize", positionSubmenu);
    window.addEventListener("scroll", positionSubmenu, true);
    return () => {
      window.removeEventListener("resize", positionSubmenu);
      window.removeEventListener("scroll", positionSubmenu, true);
    };
  }, [activeSubmenu?.id, open, portal]);

  function moveFocus(event) {
    if (event.key === "ArrowRight" && document.activeElement?.dataset.hasSubmenu === "true") {
      event.preventDefault();
      const parentId = document.activeElement.dataset.menuId;
      setOpenSubmenuId(parentId);
      requestAnimationFrame(() => submenuRef.current?.querySelector(FIRST_FOCUS)?.focus());
      return;
    }
    if ((event.key === "ArrowLeft" || event.key === "Escape") && openSubmenuId && submenuRef.current?.contains(document.activeElement)) {
      event.preventDefault();
      event.stopPropagation();
      const parentId = openSubmenuId;
      setOpenSubmenuId(null);
      if (event.key === "ArrowLeft") menuRef.current?.querySelector(`[data-menu-id="${parentId}"]`)?.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const scope = openSubmenuId && submenuRef.current?.contains(document.activeElement) ? submenuRef.current : menuRef.current;
    const buttons = [...scope.querySelectorAll('[role="menuitem"]')];
    if (!buttons.length) return;
    const current = buttons.indexOf(document.activeElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : event.key === "ArrowDown" ? (current + 1) % buttons.length : (current - 1 + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }

  useEffect(() => () => clearTimeout(hoverCloseTimer.current), []);

  function hoverEnter() {
    if (!openOnHover) return;
    clearTimeout(hoverCloseTimer.current);
    if (!open) {
      openedByHover.current = true;
      setOpen(true);
    }
  }

  function hoverLeave() {
    if (!openOnHover) return;
    clearTimeout(hoverCloseTimer.current);
    // Someone typing in the search keeps the menu open until Escape or a click elsewhere.
    if (searchLabel && menuRef.current?.contains(document.activeElement)) return;
    hoverCloseTimer.current = setTimeout(() => {
      setOpen(false);
      setOpenSubmenuId(null);
    }, HOVER_CLOSE_DELAY);
  }

  const hoverHandlers = openOnHover ? { onPointerEnter: hoverEnter, onPointerLeave: hoverLeave } : {};

  function select(item, query) {
    setOpen(false);
    setOpenSubmenuId(null);
    item.onSelect?.(query);
  }

  function renderItem(item) {
    const node = renderItemButton(item);
    return item.separatorBefore ? <div key={item.id} className="popup-menu__group">{node}</div> : node;
  }

  function renderItemButton({ id, label: itemLabel, icon: Icon, onSelect, disabled, hint, submenu }) {
    if (!submenu?.length) {
      return (
        <button
          key={id}
          type="button"
          className={`popup-menu__item${hint ? " has-hint" : ""}`}
          role="menuitem"
          disabled={disabled}
          onMouseEnter={() => setOpenSubmenuId(null)}
          onFocus={() => setOpenSubmenuId(null)}
          onClick={() => !disabled && select({ onSelect })}
        >
          {Icon && <span className="popup-menu__icon"><Icon size={16} /></span>}
          <span><strong>{itemLabel}</strong></span>
          {hint ? <kbd className="popup-menu__hint" aria-hidden="true">{hint}</kbd> : null}
        </button>
      );
    }
    const expanded = openSubmenuId === id;
    return (
      <div key={id} className="popup-menu__item-wrap">
        <button
          type="button"
          className={`popup-menu__item has-submenu${expanded ? " is-open" : ""}`}
          role="menuitem"
          data-menu-id={id}
          data-has-submenu="true"
          aria-haspopup="menu"
          aria-expanded={expanded}
          disabled={disabled}
          ref={(node) => {
            if (node) submenuTriggerRefs.current.set(id, node);
            else submenuTriggerRefs.current.delete(id);
          }}
          onMouseEnter={() => !disabled && setOpenSubmenuId(id)}
          onClick={() => !disabled && setOpenSubmenuId(id)}
        >
          {Icon && <span className="popup-menu__icon"><Icon size={16} /></span>}
          <span><strong>{itemLabel}</strong></span>
          <CaretRight className="popup-menu__caret" size={12} weight="bold" aria-hidden="true" />
        </button>
      </div>
    );
  }

  const menu = <MotionPresence exitToken="--dropdown-close-dur">{open && (
    <PopupSurface
      className={`popup-menu__surface${portal ? " is-portaled" : ""}${surfaceClassName ? ` ${surfaceClassName}` : ""}`}
      id={menuId}
      ref={menuRef}
      role={searchLabel ? "dialog" : "menu"}
      aria-label={label}
      groupId={popupGroupId}
      onKeyDown={moveFocus}
      onRequestClose={() => setOpen(false)}
      style={portal ? (portalPosition || { visibility: "hidden" }) : undefined}
      {...hoverHandlers}
    >
      {searchLabel ? <MenuPickList items={items} searchLabel={searchLabel} onPick={select} /> : items.map((item) => renderItem(item))}
    </PopupSurface>
  )}</MotionPresence>;

  const submenu = portal ? createPortal(
    <MotionPresence exitToken="--dropdown-close-dur">{open && activeSubmenu && (
      <PopupSurface
        ref={submenuRef}
        className="popup-menu__surface popup-menu__submenu"
        role="menu"
        aria-label={activeSubmenu.label}
        groupId={popupGroupId}
        onKeyDown={moveFocus}
        onRequestClose={() => setOpenSubmenuId(null)}
        style={submenuPosition || { visibility: "hidden" }}
        {...hoverHandlers}
      >
        {activeSubmenu.submenu.map((child) => {
          const ChildIcon = child.icon;
          return (
            <button key={child.id} type="button" className={`popup-menu__item popup-menu__submenu-item${ChildIcon ? " has-icon" : ""}`} role="menuitem" disabled={child.disabled} onClick={() => !child.disabled && select(child)}>
              {ChildIcon && <span className="popup-menu__icon"><ChildIcon size={16} /></span>}
              <span><strong>{child.label}</strong></span>
            </button>
          );
        })}
      </PopupSurface>
    )}</MotionPresence>,
    document.body,
  ) : null;

  return (
    <div className={`popup-menu${open ? " is-open" : ""}`} ref={rootRef}>
      {trigger({
        ref: triggerRef,
        onClick: () => {
          setOpenSubmenuId(null);
          // A click on a hover-opened menu keeps it open instead of closing it under the pointer.
          if (open && openedByHover.current) {
            openedByHover.current = false;
            menuRef.current?.querySelector(FIRST_FOCUS)?.focus();
            return;
          }
          openedByHover.current = false;
          setOpen((current) => !current);
        },
        ...hoverHandlers,
        "aria-haspopup": searchLabel ? "dialog" : "menu",
        "aria-expanded": open,
        "aria-controls": open ? menuId : undefined,
      }, open)}
      {portal ? (menu && createPortal(menu, document.body)) : menu}
      {submenu}
    </div>
  );
}
