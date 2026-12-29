import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { ArrowClockwise, ArrowSquareOut, CaretLeft, CaretRight, CheckCircle, ImageSquare, Warning, X } from "@phosphor-icons/react";
import { openPath } from "./canvasClient";
import { ImageLightbox, ThreadImageActions, useImageLightbox } from "./ImageLightbox.jsx";
import { MessageFileRootContext, useLocalImageSource } from "./MessageText";
import { DomeMark } from "./DomeMark.jsx";
import { formatElapsed, imageAspectRatio, imageGroupSummary, imageSizeLabel, isImageCallRunning } from "./generatedImages.js";
import "./generatedImages.css";

/** How long a finished picture takes to arrive: the mark lifts away and the picture opens out from its centre. */
export const ARRIVE_MS = 900;

/**
 * The loading art: the logo, small and faint, on a field of stars that
 * grows denser toward the edges like a vignette. `animate` false holds the mark
 * still, for gallery slides that are not on screen. `leaving` lifts it away as
 * the picture arrives. `small` is for the thumbnail strip.
 */
function CallMark({ animate = true, leaving = false, small = false }) {
  return (
    <div className={`image-job__mark${leaving ? " is-leaving" : ""}`} aria-hidden="true">
      <span className="image-job__stars" />
      <span className="image-job__stars is-mid" />
      <span className="image-job__stars is-edge" />
      <DomeMark small={small} working={animate} />
    </div>
  );
}

function problemLabel(call) {
  if (call.phase === "failed") return "Failed";
  if (call.phase === "cancelled") return Number.isFinite(call.elapsedMs) ? `Cancelled after ${formatElapsed(call.elapsedMs)}` : "Cancelled";
  if (call.phase === "stopped") return "Stopped";
  if (call.phase === "deleted") return "Image deleted";
  return "";
}

/** Phase only, so screen readers hear changes without a tick every second. */
function spokenStatus(call) {
  const what = imageSizeLabel(call.size).toLowerCase();
  if (isImageCallRunning(call)) return `Generating ${what} image`;
  if (call.phase === "done" || call.phase === "developing") return `${imageSizeLabel(call.size)} image ready`;
  if (call.phase === "failed") return `Image failed. ${call.message}`;
  if (call.phase === "cancelled") return "Image cancelled";
  if (call.phase === "stopped") return "Image stopped";
  if (call.phase === "deleted") return "Image deleted";
  return "";
}

/**
 * One call in its final shape: a frame in the requested aspect ratio that shows
 * the logo until the image is complete, then opens the picture out from
 * its centre as the mark lifts away. `onCancel` and `onRetry` are optional; a
 * real run cannot stop one tool call on its own, so the chat passes neither.
 */
export function GeneratedImageFrame({ call, source = "", onCancel, onRetry, fill = false, animate = true }) {
  const running = isImageCallRunning(call);
  const developing = call.phase === "developing";
  const ratio = imageAspectRatio(call.size);
  const problem = ["failed", "cancelled", "stopped", "deleted"].includes(call.phase);
  return (
    <div className={`image-job__frame is-${call.phase}${fill ? " is-fill" : ""}`} style={{ aspectRatio: ratio, "--image-job-ratio": ratio }} aria-busy={running}>
      {call.phase === "done" && source ? <img className="image-job__image" src={source} alt={call.prompt} /> : null}
      {running || developing ? <CallMark animate={animate} leaving={developing && Boolean(source)} /> : null}
      {developing && source ? <img className="image-job__image image-job__arrive" src={source} alt="" /> : null}
      {running && onCancel ? (
        <button type="button" className="image-job__cancel" aria-label="Cancel this image" title="Cancel this image" onClick={onCancel}>
          <X size={14} weight="bold" />
        </button>
      ) : null}
      {problem ? (
        <div className="image-job__problem">
          {call.phase === "failed" ? <Warning size={20} aria-hidden="true" /> : <ImageSquare size={20} aria-hidden="true" />}
          <strong>{problemLabel(call)}</strong>
          {call.message ? <p>{call.message}</p> : null}
          {onRetry ? (
            <button type="button" className="image-job__retry" onClick={onRetry}>
              <ArrowClockwise size={14} weight="bold" aria-hidden="true" />
              Retry
            </button>
          ) : null}
        </div>
      ) : null}
      <span className="image-job__sr" role="status">{spokenStatus(call)}</span>
    </div>
  );
}

/** One status line over the images: "Generating 3 images · 26s", with Cancel all while two or more run and it is offered. */
function StatusLine({ calls, elapsedFor, onCancelAll }) {
  const running = calls.filter(isImageCallRunning);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running.length) return undefined;
    const timer = window.setInterval(() => setTick((tick) => tick + 1), 1000);
    return () => window.clearInterval(timer);
  }, [running.length]);
  const longest = Math.max(0, ...running.map(elapsedFor));
  const failed = calls.some((call) => call.phase === "failed");
  return (
    <div className="image-jobs-status">
      {running.length ? null
        : failed ? <Warning size={14} aria-hidden="true" />
          : <CheckCircle size={14} weight="fill" aria-hidden="true" />}
      <strong role="status" className={running.length ? "is-shimmer" : undefined}>{imageGroupSummary(calls)}</strong>
      {running.length ? <span className="image-jobs-status__time" aria-hidden="true">{formatElapsed(longest)}</span> : null}
      {running.length > 1 && onCancelAll ? <button type="button" className="image-jobs-status__cancel" onClick={onCancelAll}>Cancel all</button> : null}
    </div>
  );
}

function lightboxItem(call, source, element, fileRoot) {
  const shown = element?.currentSrc || element?.getAttribute?.("src") || source;
  return { src: shown, alt: call.prompt, localPath: call.src && !/^(data:|https?:|blob:)/i.test(call.src) ? call.src : "", fileRoot };
}

/**
 * One call in the lone-image view. While it runs it is a placeholder in the
 * requested shape; once done it is the same frame, Expand, and Copy that a
 * single markdown image gets.
 */
function SingleCall({ call, fileRoot, onCancel, onRetry }) {
  const lightbox = useImageLightbox();
  const { source } = useLocalImageSource(call.src, fileRoot);
  if (call.phase !== "done" || !source) {
    return (
      <div className="image-jobs-single" style={{ "--image-job-ratio": imageAspectRatio(call.size) }} title={call.prompt}>
        <GeneratedImageFrame call={call.phase === "done" ? { ...call, phase: "developing" } : call} source={source} onCancel={onCancel} onRetry={onRetry} />
      </div>
    );
  }
  const expand = () => lightbox.open(0);
  const item = () => lightboxItem(call, source, lightbox.getSource(0), fileRoot);
  return (
    <>
      <span className={`message__image-frame${lightbox.openIndex === 0 ? " is-lifted" : ""}`}>
        <button type="button" className="message__image-open" aria-label={`View ${call.prompt} full size`} onClick={expand}>
          <img ref={lightbox.register(0)} className="message__image image-jobs-single__image" src={source} alt={call.prompt} />
        </button>
        <ThreadImageActions onExpand={expand} image={() => ({ src: source, localPath: item().localPath, fileRoot })} />
      </span>
      {lightbox.openIndex === 0 ? <ImageLightbox images={[item()]} index={0} onIndex={() => {}} getSource={lightbox.getSource} onClose={lightbox.close} /> : null}
    </>
  );
}

/** A gallery slide: the picture once done, otherwise the call's frame in its own shape inside the stage. */
function GallerySlide({ call, fileRoot, active, lifted, register, onSource, onCancel, onRetry }) {
  const { source } = useLocalImageSource(call.src, fileRoot);
  useEffect(() => { onSource(call.id, call.phase === "done" ? source : ""); }, [call.id, call.phase, source, onSource]);
  if (call.phase === "done" && source) {
    return <img ref={register} className={`message__image${lifted ? " is-lifted" : ""}`} src={source} alt={call.prompt} />;
  }
  return (
    <div className="image-jobs-gallery__slot" title={call.prompt}>
      <GeneratedImageFrame call={call.phase === "done" ? { ...call, phase: "developing" } : call} source={source} fill animate={active} onCancel={onCancel} onRetry={onRetry} />
    </div>
  );
}

/** A thumbnail in the gallery strip, showing that call's own state. */
function GalleryThumb({ call, fileRoot }) {
  const { source } = useLocalImageSource(call.src, fileRoot);
  return (
    <>
      {call.phase === "done" && source ? (
        <img className="message__image message__gallery-thumb-image image-job__image" src={source} alt="" />
      ) : (
        <span className="image-jobs-thumb__blank">
          {call.phase === "generating" || call.phase === "developing" || call.phase === "done" ? <CallMark small leaving={call.phase !== "generating" && Boolean(source)} /> : null}
          {(call.phase === "developing" || call.phase === "done") && source ? <img className="image-job__image image-job__arrive" src={source} alt="" /> : null}
        </span>
      )}
      {call.phase === "failed" ? <span className="image-jobs-thumb__badge is-failed"><Warning size={12} weight="bold" aria-hidden="true" /></span> : null}
      {call.phase === "cancelled" || call.phase === "stopped" || call.phase === "deleted" ? <span className="image-jobs-thumb__badge"><ImageSquare size={12} aria-hidden="true" /></span> : null}
    </>
  );
}

function thumbLabel(call, index) {
  const what = `image ${index + 1}`;
  if (isImageCallRunning(call)) return `Show ${what}, generating`;
  if (call.phase === "failed") return `Show ${what}, failed`;
  if (call.phase === "cancelled" || call.phase === "stopped" || call.phase === "deleted") return `Show ${what}, ${call.phase}`;
  return `Show ${call.prompt}`;
}

const GALLERY_KEYS = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

/**
 * The message gallery's layout and classes, with a slide and thumbnail per call
 * from the moment it starts. New calls join at the end, so the selected slide
 * never moves. The lightbox steps through finished pictures only.
 */
function GalleryCalls({ calls, fileRoot, onCancel, onRetry }) {
  const [selected, setSelected] = useState(0);
  const strip = useRef(null);
  const thumbs = useRef([]);
  const lightbox = useImageLightbox();
  const [shown, setShown] = useState([]);
  // Loaded pictures by call, so Expand, Copy, and the lightbox act on what the slides show.
  const [sources, setSources] = useState(() => new Map());
  const onSource = useCallback((id, source) => setSources((current) => {
    if ((current.get(id) || "") === source) return current;
    const next = new Map(current);
    if (source) next.set(id, source);
    else next.delete(id);
    return next;
  }), []);
  const index = Math.min(selected, calls.length - 1);
  const current = calls[index];

  function revealThumb(thumbIndex) {
    const list = strip.current;
    const thumb = thumbs.current[thumbIndex];
    if (!list || !thumb) return;
    const top = thumb.offsetTop;
    const bottom = top + thumb.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }

  function select(next, { focus = false } = {}) {
    const wrapped = (next + calls.length) % calls.length;
    setSelected(wrapped);
    revealThumb(wrapped);
    if (focus) thumbs.current[wrapped]?.focus({ preventScroll: true });
  }

  const finished = () => calls
    .map((call, slideIndex) => ({ call, slideIndex, source: sources.get(call.id) }))
    .filter(({ call, source }) => call.phase === "done" && source)
    .map(({ call, slideIndex, source }) => ({ slideIndex, image: lightboxItem(call, source, lightbox.getSource(slideIndex), fileRoot) }));
  function expand(slideIndex) {
    const list = finished();
    const position = list.findIndex((item) => item.slideIndex === slideIndex);
    if (position < 0) return;
    setShown(list);
    lightbox.open(position);
  }
  const currentSource = current.phase === "done" ? sources.get(current.id) : "";
  const currentPath = current.src && current.src.startsWith("/") ? current.src : "";

  return (
    <div
      className="message__gallery image-jobs-gallery"
      role="group"
      aria-label={`${calls.length} images`}
      onKeyDown={(event) => {
        const step = GALLERY_KEYS[event.key];
        if (!step) return;
        event.preventDefault();
        select(index + step, { focus: event.target?.getAttribute?.("role") === "tab" });
      }}
    >
      <div className="message__gallery-stage">
        {calls.map((call, slideIndex) => (
          <div key={call.id} className={`message__gallery-slide${slideIndex === index ? " is-active" : ""}`} aria-hidden={slideIndex !== index}>
            <GallerySlide
              call={call}
              fileRoot={fileRoot}
              active={slideIndex === index}
              lifted={Boolean(shown.length) && shown[lightbox.openIndex]?.slideIndex === slideIndex}
              register={lightbox.register(slideIndex)}
              onSource={onSource}
              onCancel={onCancel ? () => onCancel(call.id) : undefined}
              onRetry={onRetry ? () => onRetry(call.id) : undefined}
            />
          </div>
        ))}
        {currentSource ? <button type="button" className="message__gallery-open" aria-label="View full size" tabIndex={-1} onClick={() => expand(index)} /> : null}
        {calls.length > 1 ? (
          <>
            <button type="button" className="message__gallery-nav message__gallery-nav--prev" aria-label="Previous image" onClick={() => select(index - 1)}>
              <CaretLeft size={16} weight="bold" />
            </button>
            <button type="button" className="message__gallery-nav message__gallery-nav--next" aria-label="Next image" onClick={() => select(index + 1)}>
              <CaretRight size={16} weight="bold" />
            </button>
          </>
        ) : null}
        <span className="message__gallery-count" aria-live="polite">{index + 1} / {calls.length}</span>
        {currentSource ? (
          <ThreadImageActions onExpand={() => expand(index)} image={() => ({ src: currentSource, localPath: currentPath, fileRoot })}>
            {currentPath ? (
              <button type="button" className="message__gallery-action" aria-label="Open image" title="Open image" onClick={() => openPath(currentPath).catch(() => {})}>
                <ArrowSquareOut size={16} />
              </button>
            ) : null}
          </ThreadImageActions>
        ) : null}
      </div>
      <div className="message__gallery-strip">
        <div ref={strip} className="message__gallery-thumbs" role="tablist" aria-orientation="vertical">
          {calls.map((call, thumbIndex) => (
            <button
              key={call.id}
              ref={(element) => { thumbs.current[thumbIndex] = element; }}
              type="button"
              role="tab"
              className={`message__gallery-thumb image-jobs-thumb is-${call.phase}`}
              aria-selected={thumbIndex === index}
              aria-label={thumbLabel(call, thumbIndex)}
              tabIndex={thumbIndex === index ? 0 : -1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => select(thumbIndex)}
            >
              <GalleryThumb call={call} fileRoot={fileRoot} />
            </button>
          ))}
        </div>
      </div>
      {lightbox.openIndex >= 0 && shown.length ? (
        <ImageLightbox
          images={shown.map((item) => item.image)}
          index={lightbox.openIndex}
          onIndex={(next) => {
            select(shown[next].slideIndex);
            lightbox.open(next);
          }}
          getSource={(position) => lightbox.getSource(shown[position]?.slideIndex ?? -1)}
          onClose={lightbox.close}
        />
      ) : null}
    </div>
  );
}

/**
 * Remembers which calls were seen generating, when each was first seen, and
 * which finished while on screen, so a finished call arrives once with the
 * develop animation. Calls that were already done when the turn loaded, such as
 * history, show as plain pictures and never animate.
 */
function useArrivals(calls) {
  const seen = useRef(new Map());
  const arrived = useRef(new Set());
  const [arriving, setArriving] = useState(() => new Set());
  const timers = useRef(new Set());
  const now = performance.now();
  for (const call of calls) {
    if (call.phase === "generating" && !seen.current.has(call.id)) seen.current.set(call.id, now);
  }
  const finishing = calls.filter((call) => call.phase === "done" && seen.current.has(call.id) && !arrived.current.has(call.id)).map((call) => call.id);
  // Each arrival owns its timer until unmount. Clearing it when `finishing` changes would cancel it on the
  // very next render, since marking the calls arrived empties `finishing`, and leave them developing for good.
  useEffect(() => {
    if (!finishing.length) return;
    const ids = [...finishing];
    ids.forEach((id) => arrived.current.add(id));
    setArriving((current) => new Set([...current, ...ids]));
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      setArriving((current) => new Set([...current].filter((id) => !ids.includes(id))));
    }, ARRIVE_MS);
    timers.current.add(timer);
  }, [finishing.join("|")]);
  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);
  const shownCalls = calls.map((call) => (
    call.phase === "done" && (arriving.has(call.id) || finishing.includes(call.id)) ? { ...call, phase: "developing" } : call
  ));
  const elapsedFor = (call) => (Number.isFinite(call.elapsedMs) && call.phase !== "generating" ? call.elapsedMs : Number.isFinite(call.liveElapsedMs) ? call.liveElapsedMs : performance.now() - (seen.current.get(call.id) ?? performance.now()));
  return { shownCalls, elapsedFor };
}

/**
 * The images one turn made with `generate_image`, from the moment each call
 * starts: the lone-image view for one call and the message gallery for several,
 * under one status line. While a call runs its frame shows the logo;
 * when it finishes the mark lifts away and the picture arrives.
 *
 * `calls` come from `generatedImageCalls`: `{ id, prompt, size, src, phase,
 * message }`, where `src` is the saved file's path (or any image URL) once done.
 * `onCancel`, `onRetry`, and `onCancelAll` are for the QA page; the chat leaves
 * them out.
 */
export function GeneratedImages({ calls, onCancel, onRetry, onCancelAll }) {
  const fileRoot = useContext(MessageFileRootContext);
  const { shownCalls, elapsedFor } = useArrivals(calls);
  if (!calls.length) return null;
  return (
    <div className="image-jobs-images">
      <StatusLine calls={shownCalls} elapsedFor={elapsedFor} onCancelAll={onCancelAll} />
      {shownCalls.length === 1
        ? <SingleCall call={shownCalls[0]} fileRoot={fileRoot} onCancel={onCancel ? () => onCancel(shownCalls[0].id) : undefined} onRetry={onRetry ? () => onRetry(shownCalls[0].id) : undefined} />
        : <GalleryCalls calls={shownCalls} fileRoot={fileRoot} onCancel={onCancel} onRetry={onRetry} />}
    </div>
  );
}
