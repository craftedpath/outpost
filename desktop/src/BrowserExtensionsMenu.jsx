import { useEffect, useId, useRef, useState } from "react";
import { GearSix, Plus, PuzzlePiece } from "@phosphor-icons/react";
import { MotionPresence } from "./Motion";
import { PopupSurface } from "./PopupSurface";
import { browserExtensionItems, webStoreListingId } from "./browserExtensions";

/**
 * Chrome-style Extensions button for the browser toolbar. Choosing an extension opens
 * its popup for this tab; right-click shows its Options menu. The last row opens
 * Settings > Browser Use, where extensions are added and removed.
 */
export function BrowserExtensionsMenu({ tabId = 0, pageUrl = "", disabled = false, onManage }) {
  const [extensions, setExtensions] = useState([]);
  const [actions, setActions] = useState({ actions: [] });
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const buttonRef = useRef(null);
  const surfaceRef = useRef(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return undefined;
    function closeOutside(event) {
      if (!buttonRef.current?.contains(event.target) && !surfaceRef.current?.contains(event.target)) setOpen(false);
    }
    function closeOnEscape(event) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  useEffect(() => {
    if (!window.outpost?.listBrowserExtensions) return undefined;
    let mounted = true;
    const apply = (state) => { if (mounted) setExtensions(state?.extensions || []); };
    window.outpost.listBrowserExtensions().then(apply).catch(() => {});
    const unsubscribe = window.outpost.onBrowserExtensions?.(apply);
    return () => { mounted = false; unsubscribe?.(); };
  }, []);
  useEffect(() => {
    if (!window.outpost?.browserExtensionActions) return undefined;
    let mounted = true;
    const refresh = () => window.outpost.browserExtensionActions()
      .then((state) => { if (mounted) setActions(state || { actions: [] }); })
      .catch(() => {});
    void refresh();
    const unsubscribe = window.outpost.onBrowserExtensionActions?.(refresh);
    return () => { mounted = false; unsubscribe?.(); };
  }, [extensions]);

  const items = browserExtensionItems(extensions, actions, tabId);
  // On a Web Store listing, offer to add that extension; install still verifies it and asks first.
  const listingId = webStoreListingId(pageUrl);
  const canAddListing = Boolean(listingId) && !extensions.some((extension) => extension.id === listingId);

  async function addListing() {
    setOpen(false);
    setError("");
    try {
      await window.outpost.installBrowserExtension(pageUrl);
    } catch (failure) {
      setError(String(failure?.message || failure).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
      setOpen(true);
    }
  }
  if (!window.outpost?.listBrowserExtensions) return null;

  async function activate(item, eventType, anchor = buttonRef.current) {
    const rect = anchor?.getBoundingClientRect();
    setOpen(false);
    setError("");
    try {
      await window.outpost.activateBrowserExtension({
        eventType,
        extensionId: item.id,
        tabId: tabId || -1,
        anchorRect: rect ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height } : { x: 0, y: 0, width: 0, height: 0 },
      });
    } catch {
      setError(`${item.name} could not open. Load a page in this tab, then try again.`);
      setOpen(true);
    }
  }

  return (
    <span className="code-browser__extensions">
      <button
        ref={buttonRef}
        type="button"
        className={`icon-button code-browser__desktop${open ? " is-active" : ""}`}
        onClick={() => { setError(""); setOpen((value) => !value); }}
        disabled={disabled}
        aria-label="Extensions"
        title={error || "Extensions"}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
      >
        <PuzzlePiece size={16} />
        <span className="workspace-header__action-label">Extensions</span>
      </button>
      <MotionPresence exitToken="--dropdown-close-dur">{open && (
        <PopupSurface ref={surfaceRef} className="code-browser__extensions-menu" id={menuId} role="menu" aria-label="Extensions" onRequestClose={() => setOpen(false)}>
          {canAddListing ? (
            <button type="button" role="menuitem" className="code-browser__extension" onClick={addListing}>
              <Plus size={16} aria-hidden="true" />
              <span>Add this extension</span>
            </button>
          ) : null}
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className="code-browser__extension"
              title={item.title}
              disabled={!tabId}
              onClick={() => activate(item, "click")}
              onContextMenu={(event) => { event.preventDefault(); void activate(item, "contextmenu"); }}
            >
              {item.icon ? <img src={item.icon} alt="" width={16} height={16} /> : <PuzzlePiece size={16} aria-hidden="true" />}
              <span>{item.name}</span>
              {item.badge ? <small style={item.badgeColor ? { background: item.badgeColor } : undefined}>{item.badge}</small> : null}
            </button>
          ))}
          {error ? <p className="code-browser__extensions-empty" role="alert">{error}</p> : null}
          {!items.length && !canAddListing ? <p className="code-browser__extensions-empty">No extensions yet.</p> : null}
          {onManage ? (
            <button type="button" role="menuitem" className="code-browser__extension" onClick={() => { setOpen(false); onManage(); }}>
              <GearSix size={16} aria-hidden="true" />
              <span>{items.length ? "Manage extensions" : "Add extensions"}</span>
            </button>
          ) : null}
        </PopupSurface>
      )}</MotionPresence>
    </span>
  );
}
