import { createContext, forwardRef, useContext, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { observeHeaderContrast } from "./headerContrast";

/**
 * The window title band's header slot. The workspace provides it, so page and
 * chat headers render up beside Back / Forward, right of the inner sidebar.
 * Popup and form builder headers stay in their own surfaces.
 */
export const ShellTitlebarSlot = createContext(null);
/** The band's slot above the side panel. The inspector provides it, so its tabs sit up top too. */
export const ShellPaneTitlebarSlot = createContext(null);

export function movesToShellTitlebar(className = "", shellTitlebar = false) {
  const classes = String(className).split(/\s+/);
  return shellTitlebar || (classes.includes("workspace-header") && !classes.includes("workspace-form-builder__bar"));
}

export function movesToShellPaneTitlebar(className = "") {
  return String(className).split(/\s+/).includes("inspector__topbar");
}

export const AppHeader = forwardRef(function AppHeader({ className = "", shellTitlebar = false, children, ...props }, ref) {
  const workspaceSlot = useContext(ShellTitlebarSlot);
  const paneSlot = useContext(ShellPaneTitlebarSlot);
  const headerRef = useRef(null);
  const slot = paneSlot && movesToShellPaneTitlebar(className) ? paneSlot
    : workspaceSlot && movesToShellTitlebar(className, shellTitlebar) ? workspaceSlot
      : null;
  const inTitlebar = Boolean(slot);
  useImperativeHandle(ref, () => headerRef.current, []);
  useLayoutEffect(() => observeHeaderContrast(headerRef.current), [inTitlebar]);

  const header = (
    <header ref={headerRef} className={`app-header ${className}${inTitlebar ? " is-in-titlebar" : ""}`.trim()} {...props}>
      <span className="app-header__fade" aria-hidden="true" />
      {children}
    </header>
  );
  return inTitlebar ? createPortal(header, slot) : header;
});
