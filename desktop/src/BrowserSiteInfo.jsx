import { useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, ArrowSquareOut, CaretRight, Cookie, Copy, Globe, LockSimple, LockSimpleOpen, ShieldCheck, SlidersHorizontal, X } from "@phosphor-icons/react";
import { MotionPresence } from "./Motion";
import { PopupSurface } from "./PopupSurface";
import { codeBrowserHostLabel, codeBrowserSiteConnection } from "./codeBrowser";

const CONNECTION_ICONS = { secure: LockSimple, local: Globe, insecure: LockSimpleOpen };

/** "Camera allowed, Location blocked", or "None set". */
export function sitePermissionSummary(permissions = []) {
  if (!permissions.length) return "None set";
  return permissions.map((item, index) => `${index ? item.name.toLowerCase() : item.name} ${item.value === "allow" ? "allowed" : "blocked"}`).join(", ");
}

/**
 * Chrome-style site info at the address field's left edge: the host, the
 * connection, cookies and site data (cleared for this site only), the site's
 * remembered permissions, then Open in default browser and Copy address.
 * Chevron rows open a detail view with a back arrow. Cookies and permissions
 * only appear in Outpost desktop, where the browser session lives.
 */
export function BrowserSiteInfo({ url, partition = "", onOpenExternal }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState("main");
  const [cookies, setCookies] = useState(null);
  const [permissions, setPermissions] = useState([]);
  const [clearing, setClearing] = useState(false);
  const [copied, setCopied] = useState(false);
  const buttonRef = useRef(null);
  const surfaceRef = useRef(null);
  const menuId = useId();
  const host = codeBrowserHostLabel(url);
  const connection = codeBrowserSiteConnection(url);
  const ConnectionIcon = CONNECTION_ICONS[connection.kind];
  const canReadSiteData = Boolean(window.outpost?.browserSiteData);
  const canReadPermissions = Boolean(window.outpost?.browserSitePermissions);

  useEffect(() => {
    if (!open) return undefined;
    function closeOutside(event) {
      if (!buttonRef.current?.contains(event.target) && !surfaceRef.current?.contains(event.target)) setOpen(false);
    }
    function closeOnEscape(event) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !canReadSiteData) return undefined;
    let current = true;
    window.outpost.browserSiteData(url, partition).then((data) => { if (current) setCookies(data?.cookies ?? 0); }).catch(() => {});
    window.outpost.browserSitePermissions?.(url).then((list) => { if (current) setPermissions(Array.isArray(list) ? list : []); }).catch(() => {});
    return () => { current = false; };
  }, [open, url, partition, canReadSiteData]);

  async function resetPermission(key) {
    const list = await window.outpost.resetBrowserSitePermission({ url, key }).catch(() => null);
    if (Array.isArray(list)) setPermissions(list);
  }

  useEffect(() => {
    setOpen(false);
  }, [url]);

  function toggle() {
    setView("main");
    setCopied(false);
    setCookies(null);
    setOpen((value) => !value);
  }

  async function clearSiteData() {
    setClearing(true);
    try {
      const data = await window.outpost.clearBrowserSiteData(url, partition);
      setCookies(data?.cookies ?? 0);
    } finally {
      setClearing(false);
    }
  }

  function copyAddress() {
    navigator.clipboard?.writeText(url).then(() => setCopied(true)).catch(() => {});
  }

  const cookieSummary = cookies == null ? "Checking…" : cookies ? `${cookies} cookie${cookies === 1 ? "" : "s"} in use` : "None in use";
  return (
    <span className="code-browser__site">
      <button
        ref={buttonRef}
        type="button"
        className={`code-browser__history-toggle code-browser__site-toggle${open ? " is-open" : ""}`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggle}
        aria-label="View site information"
        title="View site information"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
      ><SlidersHorizontal size={16} /></button>
      <MotionPresence exitToken="--dropdown-close-dur">{open && (
        <PopupSurface ref={surfaceRef} className="code-browser__site-menu" id={menuId} role="dialog" aria-label={`Site information for ${host}`} onRequestClose={() => setOpen(false)}>
          {view === "main" ? (
            <>
              <header className="code-browser__site-head">
                <strong>{host}</strong>
                <button type="button" className="code-browser__history-toggle" onClick={() => setOpen(false)} aria-label="Close"><X size={14} /></button>
              </header>
              <button type="button" className={`code-browser__site-row is-${connection.kind}`} onClick={() => setView("connection")}>
                <ConnectionIcon size={16} aria-hidden="true" /><span>{connection.label}</span><CaretRight size={14} aria-hidden="true" />
              </button>
              {canReadSiteData && (
                <button type="button" className="code-browser__site-row" onClick={() => setView("cookies")}>
                  <Cookie size={16} aria-hidden="true" /><span>Cookies and site data<small>{cookieSummary}</small></span><CaretRight size={14} aria-hidden="true" />
                </button>
              )}
              {canReadPermissions && (
                <button type="button" className="code-browser__site-row" onClick={() => setView("permissions")}>
                  <ShieldCheck size={16} aria-hidden="true" /><span>Permissions<small>{sitePermissionSummary(permissions)}</small></span><CaretRight size={14} aria-hidden="true" />
                </button>
              )}
              <hr />
              <button type="button" className="code-browser__site-row" onClick={() => { setOpen(false); onOpenExternal?.(url); }}>
                <ArrowSquareOut size={16} aria-hidden="true" /><span>Open in default browser</span>
              </button>
              <button type="button" className="code-browser__site-row" onClick={copyAddress}>
                <Copy size={16} aria-hidden="true" /><span>{copied ? "Copied" : "Copy address"}<small>{url}</small></span>
              </button>
            </>
          ) : (
            <>
              <header className="code-browser__site-head is-sub">
                <button type="button" className="code-browser__history-toggle" onClick={() => setView("main")} aria-label="Back"><ArrowLeft size={14} /></button>
                <strong>{view === "connection" ? connection.label : view === "permissions" ? "Permissions" : "Cookies and site data"}</strong>
                <button type="button" className="code-browser__history-toggle" onClick={() => setOpen(false)} aria-label="Close"><X size={14} /></button>
              </header>
              {view === "connection" ? (
                <p className="code-browser__site-note">{connection.detail}</p>
              ) : view === "permissions" ? (
                permissions.length ? (
                  <ul className="code-browser__site-permissions" aria-label={`Permissions for ${host}`}>
                    {permissions.map((item) => (
                      <li key={item.key}>
                        <span>{item.name}<small>{item.value === "allow" ? "Allowed" : "Blocked"}</small></span>
                        <button type="button" className="code-browser__site-action" onClick={() => resetPermission(item.key)} aria-label={`Reset ${item.name}`}>Reset</button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="code-browser__site-note">{host} has not asked for anything. When a site asks to use your camera, microphone, location or notifications, Outpost asks you first and remembers your answer here.</p>
                )
              ) : (
                <>
                  <p className="code-browser__site-note">
                    {cookies ? `${host} has ${cookies} cookie${cookies === 1 ? "" : "s"} in Outpost's browser. Clearing removes them and this site's stored data, which signs you out of it.` : `${host} has no cookies in Outpost's browser.`}
                  </p>
                  <button type="button" className="code-browser__site-action" disabled={!cookies || clearing} onClick={clearSiteData}>
                    {clearing ? "Clearing…" : "Clear cookies and site data"}
                  </button>
                </>
              )}
            </>
          )}
        </PopupSurface>
      )}</MotionPresence>
    </span>
  );
}
