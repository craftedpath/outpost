import { useEffect, useId, useRef, useState } from "react";
import { Check, DownloadSimple, FileArrowDown, FolderOpen, X } from "@phosphor-icons/react";
import { MotionPresence } from "./Motion";
import { PopupSurface } from "./PopupSurface";
import { browserDownloadProgress, browserDownloadStatus, onBrowserBridge } from "./browserPage";

/**
 * Chrome's download bubble for the browser toolbar. The button appears once
 * something downloads and opens by itself when a new download starts in the
 * tab on screen. Finished files open on click; Show in Finder and Cancel sit
 * on each row. A download an agent's page started waits on its row with
 * Allow and Cancel, so it can be answered after the agent's tab closes.
 */
export function BrowserDownloads({ active = true }) {
  const [downloads, setDownloads] = useState([]);
  const [open, setOpen] = useState(false);
  const known = useRef(null);
  const buttonRef = useRef(null);
  const surfaceRef = useRef(null);
  const menuId = useId();
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    if (!window.outpost?.browserDownloads) return undefined;
    let mounted = true;
    const apply = (list) => {
      if (!mounted || !Array.isArray(list)) return;
      const ids = new Set(list.map((item) => item.id));
      if (known.current && activeRef.current && list.some((item) => !known.current.has(item.id))) setOpen(true);
      known.current = ids;
      setDownloads(list);
    };
    window.outpost.browserDownloads().then(apply).catch(() => {});
    const unsubscribe = onBrowserBridge("onBrowserDownloads", apply);
    return () => { mounted = false; unsubscribe(); };
  }, []);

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

  if (!downloads.length) return null;
  const running = downloads.filter((item) => item.state === "progressing");
  const totals = running.reduce((sum, item) => ({ received: sum.received + item.receivedBytes, total: sum.total + item.totalBytes }), { received: 0, total: 0 });
  const progress = running.length && totals.total ? totals.received / totals.total : null;
  const act = (id, action) => window.outpost.browserDownloadAction({ id, action }).then(setDownloads).catch(() => {});

  return (
    <span className="code-browser__downloads">
      <button
        ref={buttonRef}
        type="button"
        className={`icon-button code-browser__desktop${open ? " is-active" : ""}${running.length ? " is-downloading" : ""}`}
        style={progress != null ? { "--download-progress": progress } : undefined}
        onClick={() => setOpen((value) => !value)}
        aria-label={running.length ? `Downloads, ${running.length} in progress` : "Downloads"}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
      >
        <DownloadSimple size={16} />
        <span className="workspace-header__action-label">Downloads</span>
      </button>
      <MotionPresence exitToken="--dropdown-close-dur">{open && (
        <PopupSurface ref={surfaceRef} className="code-browser__downloads-menu" id={menuId} role="menu" aria-label="Downloads" onRequestClose={() => setOpen(false)}>
          <header className="code-browser__downloads-head">
            <strong>Downloads</strong>
            {downloads.some((item) => item.state !== "progressing") ? (
              <button type="button" className="code-browser__downloads-clear" onClick={() => window.outpost.clearBrowserDownloads().then(setDownloads).catch(() => {})}>Clear</button>
            ) : null}
          </header>
          {downloads.map((item) => {
            const done = item.state === "completed" && !item.awaitingApproval;
            const itemProgress = browserDownloadProgress(item);
            return (
              <div key={item.id} className={`code-browser__download is-${item.state}`}>
                <button
                  type="button"
                  role="menuitem"
                  className="code-browser__download-open"
                  disabled={!done}
                  onClick={() => { setOpen(false); void act(item.id, "open"); }}
                  title={done ? `Open ${item.filename}` : item.filename}
                >
                  <FileArrowDown size={18} aria-hidden="true" />
                  <span>
                    {item.filename}
                    <small>{browserDownloadStatus(item)}</small>
                    {item.state === "progressing" && !item.awaitingApproval ? <i className="code-browser__download-bar" style={{ "--download-progress": itemProgress ?? 0 }} data-indeterminate={itemProgress == null || undefined} aria-hidden="true" /> : null}
                  </span>
                </button>
                {item.awaitingApproval ? (
                  <>
                    <button type="button" className="code-browser__history-toggle" onClick={() => act(item.id, "allow")} aria-label={`Allow ${item.filename}`} title="Allow"><Check size={16} /></button>
                    <button type="button" className="code-browser__history-toggle" onClick={() => act(item.id, "cancel")} aria-label={`Cancel ${item.filename}`} title="Cancel"><X size={16} /></button>
                  </>
                ) : done ? (
                  <button type="button" className="code-browser__history-toggle" onClick={() => act(item.id, "show")} aria-label={`Show ${item.filename} in Finder`} title="Show in Finder"><FolderOpen size={16} /></button>
                ) : item.state === "progressing" ? (
                  <button type="button" className="code-browser__history-toggle" onClick={() => act(item.id, "cancel")} aria-label={`Cancel ${item.filename}`} title="Cancel"><X size={16} /></button>
                ) : (
                  <button type="button" className="code-browser__history-toggle" onClick={() => act(item.id, "remove")} aria-label={`Remove ${item.filename} from the list`} title="Remove from list"><X size={16} /></button>
                )}
              </div>
            );
          })}
        </PopupSurface>
      )}</MotionPresence>
    </span>
  );
}
