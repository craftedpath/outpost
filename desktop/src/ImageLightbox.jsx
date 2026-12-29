import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowSquareOut, ArrowsOut, CaretLeft, CaretRight, Check, Copy, X } from "@phosphor-icons/react";
import { openPath } from "./canvasClient";
import { copyThreadImage } from "./imageClipboard";
import { LIGHTBOX_ZOOM_MS, flipTransform, lightboxImageName, lightboxTargetRect, rectOnScreen, stepIndex } from "./imageLightbox.js";

function prefersReducedMotion() {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

function viewportSize() {
  return { width: window.innerWidth, height: window.innerHeight };
}

function useViewport() {
  const [viewport, setViewport] = useState(viewportSize);
  useEffect(() => {
    const update = () => setViewport(viewportSize());
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return viewport;
}

function useCopyImage(image) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  async function copy() {
    if (await copyThreadImage(image())) setCopied(true);
  }
  return [copied, copy];
}

/**
 * Expand and Copy, in the top-right corner of every thread image while it is
 * hovered or focused. `image()` returns `{src, localPath, fileRoot}` at click time.
 */
export function ThreadImageActions({ onExpand, image, children }) {
  const [copied, copy] = useCopyImage(image);
  return (
    <span className="message__gallery-actions">
      <button type="button" className="message__gallery-action" aria-label="View full size" title="View full size" onClick={onExpand}>
        <ArrowsOut size={16} />
      </button>
      <button type="button" className="message__gallery-action" aria-label={copied ? "Copied" : "Copy image"} title="Copy image" onClick={copy}>
        {copied ? <Check size={16} /> : <Copy size={16} />}
      </button>
      {children}
    </span>
  );
}

/**
 * Opens and closes a lightbox for one message's images. `sources` maps an
 * image index to its thread element so the zoom starts and ends there.
 */
export function useImageLightbox() {
  const [openIndex, setOpenIndex] = useState(-1);
  const sources = useRef([]);
  const register = useCallback((index) => (element) => {
    sources.current[index] = element;
  }, []);
  const getSource = useCallback((index) => sources.current[index] || null, []);
  return {
    openIndex,
    open: setOpenIndex,
    close: useCallback(() => setOpenIndex(-1), []),
    register,
    getSource,
  };
}

function sourceRect(element, viewport) {
  if (!element) return null;
  const box = element.getBoundingClientRect();
  if (!rectOnScreen(box, viewport)) return null;
  const width = element.naturalWidth;
  const height = element.naturalHeight;
  if (!(width > 0 && height > 0)) return { left: box.left, top: box.top, width: box.width, height: box.height };
  const fit = Math.min(box.width / width, box.height / height);
  const w = width * fit;
  const h = height * fit;
  return { left: box.left + (box.width - w) / 2, top: box.top + (box.height - h) / 2, width: w, height: h };
}

function sourceSize(element) {
  return element?.naturalWidth > 0 ? { width: element.naturalWidth, height: element.naturalHeight } : null;
}

/**
 * Full-window image viewer, the Filmstrip design chosen at `/__qa/lightbox`:
 * a top bar with the name, size, Copy, Open and Close, the image as large as
 * fits in the window, quiet arrows, and thumbnails when there are several.
 * The image zooms out of its thread spot on open and back on close. Escape or
 * a click outside the image closes it, arrow keys step, and clicking a large
 * image zooms to actual size, panning with the pointer.
 *
 * `images` are `{src, alt?, name?, localPath?, fileRoot?, meta?, caption?}`
 * with `src` already displayable; `getSource(index)` returns the thread
 * `<img>` for that image. `meta` joins the size line in the bar and `caption`
 * shows one line under the image. `actions(image, index)` adds bar buttons
 * before Copy; give them the `image-lightbox__icon` class.
 */
export function ImageLightbox({ images, index, onIndex, getSource, onClose, actions, topLayer = true, upscale = true }) {
  const Layer = topLayer ? "dialog" : "div";
  const viewport = useViewport();
  const image = images[index];
  const many = images.length > 1;
  const reduced = prefersReducedMotion();
  const [sizes, setSizes] = useState(() => images.map((_, imageIndex) => sourceSize(getSource(imageIndex))));
  const size = sizes[index];
  const captioned = images.some((item) => item.caption);
  const target = lightboxTargetRect(viewport, size?.width || viewport.width, size?.height || viewport.height, {
    strip: many, caption: captioned, upscale,
  });
  const [phase, setPhase] = useState("from");
  const [from] = useState(() => (reduced ? null : sourceRect(getSource(index), viewport)));
  const [closeTo, setCloseTo] = useState(null);
  const [zoom, setZoom] = useState(null);
  const closeButton = useRef(null);
  const strip = useRef(null);
  const root = useRef(null);
  const opener = useRef(document.activeElement);
  const closeTimer = useRef(0);
  const [copied, copy] = useCopyImage(() => ({ src: image.src, localPath: image.localPath, fileRoot: image.fileRoot }));
  const canZoom = Boolean(size && size.width > target.width * 1.15);
  const name = lightboxImageName(image);
  const openable = String(image.localPath || "").startsWith("/");

  useLayoutEffect(() => {
    const dialog = topLayer ? root.current : null;
    dialog?.showModal();
    closeButton.current?.focus({ preventScroll: true });
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setPhase("open"));
    });
    return () => {
      dialog?.close();
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [topLayer]);

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  // Long strips scroll, so keep the selected thumbnail in view as the arrows step.
  useEffect(() => {
    strip.current?.children[index]?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [index, reduced]);

  const close = useCallback(() => {
    if (phase === "closing") return;
    setZoom(null);
    setCloseTo(reduced ? null : sourceRect(getSource(index), viewportSize()));
    setPhase("closing");
    closeTimer.current = window.setTimeout(() => {
      root.current?.close?.();
      onClose();
      opener.current?.focus?.({ preventScroll: true });
    }, reduced ? 120 : LIGHTBOX_ZOOM_MS);
  }, [phase, reduced, getSource, index, onClose]);

  const go = useCallback((step) => {
    setZoom(null);
    onIndex(stepIndex(index, step, images.length));
  }, [index, images.length, onIndex]);

  useEffect(() => {
    // Capture phase, so the app's own Escape and arrow shortcuts never see these keys.
    function onKey(event) {
      // A dialog opened over the lightbox, such as a delete confirmation, keeps its own keys.
      const focused = document.activeElement;
      if (focused && focused !== document.body && !root.current?.contains(focused)) return;
      let handled = true;
      if (event.key === "Escape") {
        if (zoom) setZoom(null);
        else close();
      } else if (many && event.key === "ArrowRight") go(1);
      else if (many && event.key === "ArrowLeft") go(-1);
      else handled = false;
      if (!handled) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close, go, many, zoom]);

  function zoomOrigin(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.min(Math.max(((event.clientX - rect.left) / rect.width) * 100, 0), 100);
    const y = Math.min(Math.max(((event.clientY - rect.top) / rect.height) * 100, 0), 100);
    return `${x}% ${y}%`;
  }

  const closing = phase === "closing";
  let transform = "none";
  if (phase === "from" && from) transform = flipTransform(from, target);
  if (closing && closeTo) transform = flipTransform(closeTo, target);
  if (!closing && zoom && size) transform = `scale(${size.width / target.width})`;
  const faded = (phase === "from" && !from) || (closing && !closeTo);
  const classes = ["image-lightbox", phase === "open" ? "is-shown" : "", closing ? "is-closing" : "", zoom ? "is-zoomed" : ""].filter(Boolean).join(" ");

  return createPortal(
    <Layer
      ref={root}
      className={classes}
      role="dialog"
      aria-modal="true"
      aria-label={name}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <img
        key={`${index}:${image.src}`}
        className={["image-lightbox__image", faded ? "is-faded" : "", phase === "from" ? "is-instant" : "", canZoom ? "can-zoom" : ""].filter(Boolean).join(" ")}
        src={image.src}
        alt={image.alt || name}
        draggable={false}
        style={{
          left: target.left,
          top: target.top,
          width: target.width,
          height: target.height,
          transform,
          transformOrigin: zoom && !closing ? zoom : "0 0",
        }}
        onLoad={(event) => {
          const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
          if (!(width > 0) || (size?.width === width && size?.height === height)) return;
          setSizes((current) => current.map((item, itemIndex) => (itemIndex === index ? { width, height } : item)));
        }}
        onClick={(event) => {
          if (canZoom) setZoom(zoom ? null : zoomOrigin(event));
        }}
        onMouseMove={(event) => {
          if (zoom) setZoom(zoomOrigin(event));
        }}
      />

      <header className="image-lightbox__bar">
        <span className="image-lightbox__title">
          <strong title={name}>{name}</strong>
          <small>
            {[image.meta, size ? `${size.width} × ${size.height}` : "", many ? `${index + 1} of ${images.length}` : ""].filter(Boolean).join(" · ")}
          </small>
        </span>
        <span className="image-lightbox__actions">
          {actions?.(image, index)}
          <button type="button" className="image-lightbox__icon" aria-label={copied ? "Copied" : "Copy image"} title="Copy image" onClick={copy}>
            {copied ? <Check size={16} /> : <Copy size={16} />}
          </button>
          {openable ? (
            <button type="button" className="image-lightbox__icon" aria-label="Open image" title="Open image" onClick={() => openPath(image.localPath).catch(() => {})}>
              <ArrowSquareOut size={16} />
            </button>
          ) : null}
          <span className="image-lightbox__divider" aria-hidden="true" />
          <button ref={closeButton} type="button" className="image-lightbox__icon" aria-label="Close" title="Close" onClick={close}>
            <X size={18} />
          </button>
        </span>
      </header>

      {image.caption ? (
        <p className="image-lightbox__caption" style={{ top: target.top + target.height + 12 }} title={image.caption}>{image.caption}</p>
      ) : null}

      {many ? (
        <>
          <button type="button" className="image-lightbox__nav is-prev" aria-label="Previous image" onClick={() => go(-1)}>
            <CaretLeft size={20} />
          </button>
          <button type="button" className="image-lightbox__nav is-next" aria-label="Next image" onClick={() => go(1)}>
            <CaretRight size={20} />
          </button>
          <div ref={strip} className="image-lightbox__strip" role="tablist" aria-label="Images">
            {images.map((item, itemIndex) => (
              <button
                key={`${itemIndex}:${item.src}`}
                type="button"
                role="tab"
                aria-selected={itemIndex === index}
                aria-label={`Show ${lightboxImageName(item)}`}
                onClick={() => {
                  setZoom(null);
                  onIndex(itemIndex);
                }}
              >
                <img src={item.src} alt="" draggable={false} />
              </button>
            ))}
          </div>
        </>
      ) : null}
    </Layer>,
    document.body,
  );
}
