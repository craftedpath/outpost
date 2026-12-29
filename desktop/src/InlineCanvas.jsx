import { createContext, useContext, useEffect, useRef, useState } from "react";
import { WarningCircle } from "@phosphor-icons/react";
import { canvasDocument, prepareCanvasFonts } from "./CanvasFrame";
import { compileInlineCanvas } from "./canvasClient";

/** Chat-level handler for actions from inline canvases: open a link, copy, or send a prompt to this chat. */
export const InlineCanvasActionContext = createContext(null);

/**
 * True while the reply's run is still going. Outpost checks and repairs inline
 * canvases before the run completes, so a block that fails to compile mid-run
 * waits for that repair instead of showing its error.
 */
export const InlineCanvasLiveContext = createContext(false);

const BUILD_CACHE_LIMIT = 24;
const MIN_HEIGHT = 40;
const MAX_HEIGHT = 2400;
const builds = new Map();
const heights = new Map();

/**
 * One compile per source for the whole window, so a reply that remounts
 * (scrolling, switching chats) reuses the build and its last height.
 */
function buildInlineCanvas(source) {
  if (!builds.has(source)) {
    const build = compileInlineCanvas(source);
    build.catch(() => builds.delete(source));
    builds.set(source, build);
    if (builds.size > BUILD_CACHE_LIMIT) builds.delete(builds.keys().next().value);
  }
  return builds.get(source);
}

/**
 * A canvas written in a chat reply as a ```canvas block. It compiles once the
 * block's closing fence arrives and renders in the same sandboxed frame as
 * the canvas pane, sized to its content. If it cannot compile, the reply
 * shows why and keeps the source.
 */
export function InlineCanvas({ source, complete, fallback = null }) {
  const onAction = useContext(InlineCanvasActionContext);
  const live = useContext(InlineCanvasLiveContext);
  const actionRef = useRef(onAction);
  actionRef.current = onAction;
  const iframeRef = useRef(null);
  const [build, setBuild] = useState({ source: "", document: "", error: "" });
  const [height, setHeight] = useState(() => heights.get(source) || 0);
  const [runtimeError, setRuntimeError] = useState("");

  useEffect(() => {
    if (!complete || !source.trim()) return undefined;
    let cancelled = false;
    setRuntimeError("");
    Promise.all([buildInlineCanvas(source), prepareCanvasFonts()]).then(
      ([{ id, bundle }]) => {
        if (!cancelled) setBuild({ source, document: canvasDocument(bundle, { id }, {}, { kind: "dark" }, { inline: true }), error: "" });
      },
      (error) => {
        if (!cancelled) setBuild({ source, document: "", error: error?.message || "This inline canvas did not compile." });
      },
    );
    return () => { cancelled = true; };
  }, [source, complete]);

  useEffect(() => {
    function handleMessage(event) {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const message = event.data || {};
      if (message.type === "orbit:canvas-resize") {
        const next = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.ceil(Number(message.height) || 0)));
        heights.set(source, next);
        setHeight(next);
      } else if (message.type === "orbit:canvas-error") {
        setRuntimeError(message.message || "This inline canvas could not render.");
      } else if (message.type === "orbit:canvas-action") {
        actionRef.current?.(message.action);
      }
    }
    globalThis.addEventListener("message", handleMessage);
    return () => globalThis.removeEventListener("message", handleMessage);
  }, [source]);

  const ready = complete && build.source === source;
  if (ready && build.error && !live) {
    return (
      <div className="message__inline-canvas is-failed">
        <div className="canvas-frame-status is-error"><WarningCircle size={16} weight="fill" />{build.error}</div>
        {fallback}
      </div>
    );
  }
  if (!ready || !build.document) {
    return (
      <div className="message__inline-canvas is-pending" style={height ? { minHeight: `${height}px` } : undefined}>
        <div className="canvas-frame-status"><span className="canvas-frame-loader" aria-hidden="true" />{!complete ? "Writing canvas…" : ready && build.error ? "Checking canvas…" : "Rendering canvas…"}</div>
      </div>
    );
  }
  return (
    <div className="message__inline-canvas">
      {runtimeError ? <div className="canvas-frame-status is-error"><WarningCircle size={16} weight="fill" />{runtimeError}</div> : null}
      <iframe
        ref={iframeRef}
        className="message__inline-canvas-frame"
        title="Inline canvas"
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        srcDoc={build.document}
        style={{ height: `${height || 120}px`, colorScheme: "dark" }}
      />
    </div>
  );
}
