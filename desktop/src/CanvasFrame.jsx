import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { WarningCircle } from "@phosphor-icons/react";
import {
  canvasRevision,
  loadCanvas,
  loadCanvasMarkup,
  openExternal,
  saveCanvasMarkup,
  setCanvasState,
} from "./canvasClient";
import { createMarkupBoard } from "./markup/markupBoard.js";
import { hasLiveMarkup, mergeMarkupShapes } from "./markup/markupModel.js";
import { hostFontFaceCss, prepareCanvasFonts } from "./canvasFonts.js";

export { prepareCanvasFonts };

const MARKUP_SAVE_DELAY_MS = 300;
const MARKUP_POLL_MS = 5000;

/** The first opaque background behind `node`, so a pane canvas paints the same color as the pane it sits in. */
export function paneBackground(node) {
  for (let el = node; el && el.nodeType === 1; el = el.parentElement) {
    const color = getComputedStyle(el).backgroundColor;
    if (color && color !== "transparent" && !/(,|\/)\s*0\)$/.test(color)) return color;
  }
  return "";
}

function scriptSafe(value) {
  return String(value || "").replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
}

// Saved bundles can set an inline editor color on the outer layout.
// Override it in the host document so existing reports need no recompilation.
const INLINE_LAYOUT_CSS = `
  [data-canvas-inline] .orbit-canvas-root > :only-child:is(.orbit-stack, .orbit-row, .orbit-grid, div:not([class]), main, article, section),
  [data-canvas-inline] .outpost-canvas-root > :only-child:is(.outpost-stack, .outpost-row, .outpost-grid, div:not([class]), main, article, section) {
    background-color: transparent !important;
  }
`;

/**
 * The sandboxed document a canvas bundle runs in. `inline` marks a canvas
 * written in a chat reply: its background stays transparent from the first
 * paint so it sits on the chat surface.
 */
export function canvasDocument(bundle, canvas, state, theme, { inline = false } = {}) {
  const boot = scriptSafe(JSON.stringify({ canvasId: canvas.id, state: state || {}, theme: theme || {}, ...(inline ? { inline: true } : {}) }));
  const fonts = scriptSafe(hostFontFaceCss());
  const html = inline ? `<html data-canvas-inline style="background:transparent">` : "<html>";
  return `<!doctype html>${html}<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob: http: https: file:; connect-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'; navigate-to 'none'"><style>${fonts}${inline ? INLINE_LAYOUT_CSS : ""}</style></head><body><div id="root"></div><script>window.__ORBIT_CANVAS_BOOT__=${boot};</script><script>${scriptSafe(bundle)}</script></body></html>`;
}

/**
 * Hand-drawn markup over one canvas version. The markup width locks when
 * drawing starts, and the canvas then renders at that width and scales to
 * the pane, so every mark stays on the content it was drawn over.
 */
function useCanvasMarkup({ fileId, version, currentVersion, versions, ready, stageRef, railRef, barRef, hostRef, onSelectVersion, canDraw = true }) {
  // Read when the board is built, then kept in step below, so toggling full screen never rebuilds it.
  const canDrawRef = useRef(canDraw);
  canDrawRef.current = canDraw;
  const [markupWidth, setMarkupWidth] = useState(null);
  const boardRef = useRef(null);
  const docRef = useRef({ width: null, shapes: [] });
  const accessRef = useRef({ published: false, publicDrawing: false });
  const linkRef = useRef(null);
  const lockedWidthRef = useRef(null);
  const selectVersionRef = useRef(onSelectVersion);
  selectVersionRef.current = onSelectVersion;

  useEffect(() => {
    if (!ready || !version || !stageRef.current || !railRef.current || !barRef.current) return undefined;
    let cancelled = false;
    let saveTimer = 0;
    let pollTimer = 0;
    let pending = new Map();
    docRef.current = { width: null, shapes: [] };
    lockedWidthRef.current = null;
    setMarkupWidth(null);

    function applyDocument(next) {
      if (cancelled || !next) return;
      docRef.current = {
        width: next.width || null,
        shapes: mergeMarkupShapes(docRef.current.shapes, next.shapes || []).shapes,
      };
      accessRef.current = { published: Boolean(next.published), publicDrawing: Boolean(next.publicDrawing) };
      linkRef.current = next.url || null;
      const board = boardRef.current;
      if (board && !board.isBusy()) board.setShapes(docRef.current.shapes);
      board?.setAccess(accessRef.current);
      setMarkupWidth(docRef.current.width || lockedWidthRef.current);
    }

    async function flush() {
      saveTimer = 0;
      if (!pending.size) return;
      const shapes = [...pending.values()];
      pending = new Map();
      try {
        applyDocument(await saveCanvasMarkup(fileId, { version, width: docRef.current.width || lockedWidthRef.current, shapes }));
      } catch {
        for (const shape of shapes) if (!pending.has(shape.id)) pending.set(shape.id, shape);
        saveTimer = globalThis.setTimeout(flush, MARKUP_SAVE_DELAY_MS * 10);
      }
    }

    async function poll() {
      pollTimer = 0;
      if (cancelled) return;
      const board = boardRef.current;
      if (accessRef.current.published && document.visibilityState === "visible" && !pending.size && board && !board.isBusy()) {
        try {
          applyDocument(await loadCanvasMarkup(fileId, version));
        } catch {
          // The next tick tries again.
        }
      }
      if (!cancelled) pollTimer = globalThis.setTimeout(poll, MARKUP_POLL_MS);
    }

    const board = createMarkupBoard({
      stage: stageRef.current,
      railHost: railRef.current,
      barHost: barRef.current,
      captureHost: stageRef.current.closest(".inspector__content--canvas") || stageRef.current.closest(".canvas-frame"),
      barPlacement: "bottom",
      canDraw: canDrawRef.current,
      onChange(changed) {
        docRef.current = { ...docRef.current, shapes: mergeMarkupShapes(docRef.current.shapes, changed).shapes };
        if (!docRef.current.width && hasLiveMarkup(docRef.current)) docRef.current.width = lockedWidthRef.current;
        for (const shape of changed) pending.set(shape.id, shape);
        globalThis.clearTimeout(saveTimer);
        saveTimer = globalThis.setTimeout(flush, MARKUP_SAVE_DELAY_MS);
      },
      onEditingChange(editing) {
        if (editing && !docRef.current.width) lockedWidthRef.current = Math.round(hostRef.current?.clientWidth || 0) || null;
        if (!editing && !hasLiveMarkup(docRef.current)) {
          docRef.current = { ...docRef.current, width: null };
          lockedWidthRef.current = null;
        }
        setMarkupWidth(docRef.current.width || lockedWidthRef.current);
      },
      onOpenLink: () => (linkRef.current ? openExternal(linkRef.current) : null),
      onSelectVersion: (next) => selectVersionRef.current?.(next),
    });
    boardRef.current = board;
    loadCanvasMarkup(fileId, version).then(applyDocument).catch(() => {});
    pollTimer = globalThis.setTimeout(poll, MARKUP_POLL_MS);

    return () => {
      cancelled = true;
      globalThis.clearTimeout(pollTimer);
      if (saveTimer) {
        globalThis.clearTimeout(saveTimer);
        flush();
      }
      board.destroy();
      boardRef.current = null;
    };
  }, [fileId, version, ready, stageRef, railRef, barRef, hostRef]);

  useEffect(() => {
    boardRef.current?.setVersions(versions, { selected: version, current: currentVersion });
  }, [versions, version, currentVersion, ready]);

  // Without the tools the rail and its shortcuts go away; existing marks still show on the canvas.
  useEffect(() => {
    boardRef.current?.setCanDraw(canDraw);
  }, [canDraw, ready, fileId, version]);

  return markupWidth;
}

export function CanvasFrame({ canvas, onAction, markupTools = true, preview = false }) {
  const iframeRef = useRef(null);
  const actionRef = useRef(onAction);
  actionRef.current = onAction;
  const hostRef = useRef(null);
  const stageRef = useRef(null);
  const railRef = useRef(null);
  const barRef = useRef(null);
  const fileId = canvas?.file?.id || canvas?.id || "";
  const revision = canvas?.file?.revision || 0;
  // Chromium paints an opaque frame when its color scheme differs from the document inside.
  const themeKind = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  const [viewVersion, setViewVersion] = useState(null);
  const [hostWidth, setHostWidth] = useState(0);
  const [renderState, setRenderState] = useState({ loading: true, error: "", document: "", height: 260, canvas: null, versions: [] });
  const currentVersion = renderState.canvas?.version || null;
  const shownVersion = renderState.canvas?.viewingVersion || currentVersion;

  useEffect(() => {
    let cancelled = false;
    let loadedRevision = null;
    let checking = false;
    const background = paneBackground(hostRef.current?.parentElement);
    const theme = { kind: themeKind, ...(background ? { background } : {}) };
    setRenderState((current) => ({ ...current, loading: !current.document, error: "" }));
    async function load() {
      let payload;
      try {
        [payload] = await Promise.all([loadCanvas(fileId, viewVersion), prepareCanvasFonts()]);
      } catch (error) {
        if (!viewVersion) throw error;
        // The earlier version is gone; fall back to the current one.
        if (!cancelled) setViewVersion(null);
        return;
      }
      if (cancelled) return;
      loadedRevision = payload.canvas?.revision ?? null;
      setRenderState({
        loading: false,
        error: "",
        document: canvasDocument(payload.bundle, payload.canvas, payload.state, theme, { inline: preview }),
        height: 260,
        canvas: payload.canvas,
        versions: Array.isArray(payload.versions) ? payload.versions : [],
      });
    }
    async function refresh(initial = false) {
      if (checking) return;
      checking = true;
      try {
        if (initial) {
          await load();
        } else {
          const { revision: latest } = await canvasRevision(fileId);
          if (!cancelled && latest !== loadedRevision) await load();
        }
      } catch (error) {
        if (!cancelled) setRenderState((current) => ({ ...current, loading: false, error: error.message || "This canvas could not be loaded." }));
      } finally {
        checking = false;
      }
    }
    refresh(true);
    // Chat receives new revisions through canvas.presented. Only the open pane
    // polls the file for edits made outside the conversation.
    if (preview) return () => { cancelled = true; };
    const interval = globalThis.setInterval(() => { if (document.visibilityState === "visible") refresh(false); }, 1500);
    return () => { cancelled = true; globalThis.clearInterval(interval); };
  }, [fileId, revision, viewVersion, preview, themeKind]);

  useEffect(() => {
    function handleMessage(event) {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const message = event.data;
      if (!message || message.canvasId !== fileId) return;
      if (message.type === "orbit:canvas-resize") {
        const height = Math.max(preview ? 40 : 120, Math.min(preview ? 50000 : 5000, Math.ceil(Number(message.height) || 260)));
        setRenderState((current) => current.height === height ? current : { ...current, height });
      } else if (message.type === "orbit:canvas-error") {
        setRenderState((current) => ({ ...current, error: message.message || "This canvas could not render." }));
      } else if (message.type === "orbit:canvas-state") {
        setCanvasState(fileId, message.key, message.value).catch(() => {});
      } else if (message.type === "orbit:canvas-action") {
        actionRef.current?.(message.action, canvas);
      }
    }
    globalThis.addEventListener("message", handleMessage);
    return () => globalThis.removeEventListener("message", handleMessage);
  }, [canvas, fileId, preview]);

  const ready = !preview && Boolean(renderState.document);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const update = () => setHostWidth(host.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(host);
    return () => observer.disconnect();
  }, [ready]);

  const markupWidth = useCanvasMarkup({
    fileId,
    version: shownVersion,
    currentVersion,
    versions: renderState.versions,
    ready,
    stageRef,
    railRef,
    barRef,
    hostRef,
    onSelectVersion: (next) => setViewVersion(next === currentVersion ? null : next),
    canDraw: markupTools,
  });

  if (renderState.loading) return <div className="canvas-frame-status"><span className="canvas-frame-loader" aria-hidden="true" />Loading canvas…</div>;
  if (renderState.error && !renderState.document) return <div className="canvas-frame-status is-error"><WarningCircle size={16} weight="fill" />{renderState.error}</div>;
  const frame = (
    <iframe
      ref={iframeRef}
      className={preview ? "message__inline-canvas-frame" : "canvas-frame__frame"}
      title={canvas.title || "Canvas"}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={renderState.document}
      style={{ height: `${renderState.height}px`, colorScheme: preview ? themeKind : undefined }}
    />
  );
  if (preview) return renderState.error
    ? <div className="canvas-frame-status is-error"><WarningCircle size={16} weight="fill" />{renderState.error}</div>
    : frame;
  // Never scale up: a wider pane centers the canvas at the width it was marked at.
  const scale = markupWidth && hostWidth ? Math.min(1, hostWidth / markupWidth) : 1;
  return (
    <div className="canvas-frame">
      <div className="canvas-frame__rail-anchor"><div className="canvas-frame__rail" ref={railRef} /></div>
      {renderState.error ? <div className="canvas-frame-status is-error"><WarningCircle size={16} weight="fill" />{renderState.error}</div> : null}
      <div className="canvas-frame__host" ref={hostRef} style={markupWidth ? { height: `${Math.ceil(renderState.height * scale)}px` } : undefined}>
        <div
          className="canvas-frame__stage"
          ref={stageRef}
          style={markupWidth ? { width: `${markupWidth}px`, transform: scale === 1 ? undefined : `scale(${scale})` } : undefined}
        >
          {frame}
        </div>
      </div>
      <div className="canvas-frame__bar-anchor"><div className="canvas-frame__bar" ref={barRef} /></div>
    </div>
  );
}
