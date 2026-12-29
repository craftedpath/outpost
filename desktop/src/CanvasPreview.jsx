import { useId, useLayoutEffect, useRef, useState } from "react";
import { CaretDown, CaretUp, SidebarSimple } from "@phosphor-icons/react";
import { CanvasFrame } from "./CanvasFrame";
import { CanvasChip, CanvasInspector } from "./CanvasView";
import { readChatReadingState, rememberChatReadingState } from "./chatReadingState";
import "./canvasPreview.css";

const PREVIEW_HEIGHT = 340;

/** A saved canvas has just one running frame, either here or in the inspector. */
export function CanvasPreview({ message, active, onOpen, onAction, publication, controls }) {
  const { canvas } = message;
  const identity = `canvas-preview:${message.id}`;
  const [expanded, setExpanded] = useState(() => Boolean(readChatReadingState(identity)?.expanded));
  const [long, setLong] = useState(false);
  const content = useRef(null);
  const contentId = useId();

  useLayoutEffect(() => {
    const node = content.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setLong(entry.contentRect.height > PREVIEW_HEIGHT));
    observer.observe(node);
    return () => observer.disconnect();
  }, [active]);

  if (!canvas?.title) return null;
  if (active) return <CanvasChip message={message} active onOpen={onOpen} publication={publication} />;

  const collapsed = long && !expanded;
  function toggle() {
    rememberChatReadingState(identity, { expanded: !expanded });
    setExpanded(!expanded);
  }
  return (
    <article className="canvas-preview" aria-label={canvas.title}>
      <header className="canvas-preview__header">
        <div className="canvas-preview__title">
          <strong title={canvas.title}>{canvas.title}</strong>
          {canvas.timeRange && canvas.file?.id && <span>{canvas.timeRange}</span>}
        </div>
        <div className="canvas-preview__actions">
          {controls}
          <button type="button" className="icon-button" title="Open in side panel" aria-label={`Open ${canvas.title} in side panel`} onClick={() => onOpen(message)}>
            <SidebarSimple size={18} mirrored />
          </button>
        </div>
      </header>
      <div id={contentId} className={collapsed ? "canvas-preview__fade" : undefined} style={expanded ? undefined : { maxHeight: PREVIEW_HEIGHT, overflow: "clip" }}>
        <div ref={content}>
          {canvas.kind === "canvas" && canvas.file?.id
            ? <CanvasFrame preview canvas={canvas} onAction={onAction} />
            : <CanvasInspector canvas={canvas} onCanvasAction={onAction} markupTools={false} />}
        </div>
      </div>
      {long && <button type="button" className="canvas-preview__more" aria-expanded={expanded} aria-controls={contentId} onClick={toggle}>
        {expanded ? <>Show less <CaretUp /></> : <>Show more <CaretDown /></>}
      </button>}
    </article>
  );
}
