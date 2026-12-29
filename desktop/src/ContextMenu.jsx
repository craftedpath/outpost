import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CaretRight } from "@phosphor-icons/react";
import { MotionPresence, useMotionOpen } from "./Motion";
import { MenuPickList } from "./MenuPickList";
import { PopupSurface } from "./PopupSurface";

const MENU_WIDTH = 200;
const VIEWPORT_GAP = 8;

function menuItemsOf(root) {
  return [...root?.querySelectorAll('[role="menuitem"]') || []];
}

export function ContextMenu(props) {
  return <MotionPresence>{props.point && <ContextMenuContent {...props} />}</MotionPresence>;
}

function ContextMenuContent({ label, point, items, onRequestClose, groupId }) {
  const motionOpen = useMotionOpen();
  const menuRef = useRef(null);
  const submenuRef = useRef(null);
  const menuId = useId();
  const localPopupGroupId = useId();
  const popupGroupId = groupId || localPopupGroupId;
  const [openSubmenuId, setOpenSubmenuId] = useState(null);
  const [submenuTop, setSubmenuTop] = useState(null);
  // Read through a ref: a parent that re-renders mid-click must not swap out the
  // listeners below before they see that click.
  const closeRef = useRef(onRequestClose);
  closeRef.current = onRequestClose;
  const submenu = items.find((item) => item.id === openSubmenuId && item.submenu?.length) || null;

  useEffect(() => {
    setOpenSubmenuId(null);
  }, [point]);

  // Once per open: focusing the first row again would close an open submenu.
  useEffect(() => {
    if (!point || !motionOpen) return undefined;
    const frame = requestAnimationFrame(() => menuRef.current?.querySelector('[role="menuitem"]')?.focus());
    return () => cancelAnimationFrame(frame);
  }, [point, motionOpen]);

  useEffect(() => {
    if (!point || !motionOpen) return undefined;
    function closeOutside(event) {
      if (menuRef.current?.contains(event.target) || submenuRef.current?.contains(event.target)) return;
      closeRef.current?.();
    }
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (openSubmenuId) {
          setOpenSubmenuId(null);
          menuRef.current?.querySelector(`[data-menu-id="${openSubmenuId}"]`)?.focus();
          return;
        }
        closeRef.current?.();
        return;
      }
      if (event.key === "ArrowRight" && document.activeElement?.dataset.hasSubmenu === "true") {
        event.preventDefault();
        setOpenSubmenuId(document.activeElement.dataset.menuId);
        focusSubmenu();
        return;
      }
      if (event.key === "ArrowLeft" && submenuRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        setOpenSubmenuId(null);
        menuRef.current?.querySelector(`[data-menu-id="${openSubmenuId}"]`)?.focus();
        return;
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const root = submenuRef.current?.contains(document.activeElement) ? submenuRef.current : menuRef.current;
      const menuItems = menuItemsOf(root);
      if (!menuItems.length) return;
      const current = menuItems.indexOf(document.activeElement);
      const next = event.key === "Home"
        ? 0
        : event.key === "End"
          ? menuItems.length - 1
          : event.key === "ArrowDown"
            ? (current + 1) % menuItems.length
            : (current - 1 + menuItems.length) % menuItems.length;
      menuItems[next]?.focus();
    }

    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openSubmenuId, point, motionOpen]);

  useLayoutEffect(() => {
    if (!submenu || !menuRef.current) {
      setSubmenuTop(null);
      return;
    }
    const trigger = menuRef.current.querySelector(`[data-menu-id="${submenu.id}"]`);
    const triggerTop = trigger?.getBoundingClientRect().top;
    if (triggerTop == null) return;
    const submenuHeight = submenuRef.current?.offsetHeight
      || submenu.submenu.length * 30 + submenu.submenu.filter((item) => item.separatorBefore).length * 8 + 8;
    setSubmenuTop(Math.min(Math.max(VIEWPORT_GAP, triggerTop), window.innerHeight - submenuHeight - VIEWPORT_GAP));
  }, [submenu]);

  if (!point) return null;
  const left = Math.min(Math.max(VIEWPORT_GAP, point.x), window.innerWidth - MENU_WIDTH - VIEWPORT_GAP);
  const estimatedHeight = items.length * 30 + items.filter((item) => item.separatorBefore).length * 8 + 8;
  const top = Math.min(Math.max(VIEWPORT_GAP, point.y), window.innerHeight - estimatedHeight - VIEWPORT_GAP);
  const submenuLeft = Math.min(left + MENU_WIDTH - 4, window.innerWidth - MENU_WIDTH - VIEWPORT_GAP);

  function focusSubmenu() {
    requestAnimationFrame(() => submenuRef.current?.querySelector('input, [role="menuitem"]')?.focus());
  }

  function renderItems(list, { inSubmenu = false } = {}) {
    return list.map(({ id, label: itemLabel, icon: Icon, danger, disabled, separatorBefore, submenu: childMenu, searchLabel, hint, onSelect }) => (
      <div key={id} className={separatorBefore ? "context-menu__group" : undefined}>
        <button
          type="button"
          className={`context-menu__item${danger ? " is-danger" : ""}${hint ? " has-hint" : ""}${childMenu?.length ? " has-submenu" : ""}${openSubmenuId === id ? " is-open" : ""}`}
          role="menuitem"
          data-menu-id={id}
          data-has-submenu={childMenu?.length ? "true" : undefined}
          aria-haspopup={childMenu?.length ? "menu" : undefined}
          aria-expanded={childMenu?.length ? openSubmenuId === id : undefined}
          disabled={disabled}
          onMouseEnter={() => {
            if (inSubmenu) return;
            setOpenSubmenuId(childMenu?.length && !disabled ? id : null);
          }}
          onFocus={() => {
            if (inSubmenu) return;
            setOpenSubmenuId(childMenu?.length && !disabled ? id : null);
          }}
          onClick={() => {
            if (disabled) return;
            if (childMenu?.length) {
              setOpenSubmenuId(id);
              if (searchLabel) focusSubmenu();
              return;
            }
            onRequestClose?.();
            onSelect?.();
          }}
        >
          {Icon && <Icon size={16} aria-hidden="true" />}
          <span>{itemLabel}</span>
          {hint ? <kbd className="context-menu__hint" aria-hidden="true">{hint}</kbd> : null}
          {childMenu?.length ? <CaretRight className="context-menu__caret" size={12} weight="bold" aria-hidden="true" /> : null}
        </button>
      </div>
    ));
  }

  return createPortal(
    <>
      <PopupSurface
        ref={menuRef}
        id={menuId}
        className="context-menu"
        role="menu"
        aria-label={label}
        groupId={popupGroupId}
        onRequestClose={onRequestClose}
        style={{ position: "fixed", left, top, width: MENU_WIDTH }}
      >
        {renderItems(items)}
      </PopupSurface>
      <MotionPresence exitToken="--dropdown-close-dur">{submenu && (
        <PopupSurface
          ref={submenuRef}
          className="context-menu context-menu--submenu"
          role={submenu.searchLabel ? "dialog" : "menu"}
          aria-label={submenu.label}
          groupId={popupGroupId}
          onMouseEnter={() => setOpenSubmenuId(submenu.id)}
          onRequestClose={onRequestClose}
          style={{ position: "fixed", left: submenuLeft, top: submenuTop ?? top, width: MENU_WIDTH }}
        >
          {submenu.searchLabel
            ? <MenuPickList items={submenu.submenu} searchLabel={submenu.searchLabel} onPick={(item, query) => { onRequestClose?.(); item.onSelect?.(query); }} />
            : renderItems(submenu.submenu, { inSubmenu: true })}
        </PopupSurface>
      )}</MotionPresence>
    </>,
    document.body,
  );
}
