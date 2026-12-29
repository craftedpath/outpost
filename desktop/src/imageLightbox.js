/**
 * Layout math for the thread image lightbox (`ImageLightbox.jsx`), the
 * Filmstrip design chosen at `/__qa/lightbox`.
 */

/** Room around the image: the top bar above, the thumbnail strip below, the arrows at the sides. */
export const LIGHTBOX_INSETS = { top: 64, right: 72, bottom: 112, left: 72 };

/** Room when there is no thumbnail strip. */
export const LIGHTBOX_INSETS_SINGLE = { ...LIGHTBOX_INSETS, bottom: 48 };

/** Extra room under the image for a one-line caption. */
export const LIGHTBOX_CAPTION_SPACE = 36;

/** How long the zoom into and out of the thread takes. */
export const LIGHTBOX_ZOOM_MS = 320;

/**
 * The box an image of `width` by `height` fills inside `box` with
 * `object-fit: contain`, never scaled past its natural size when `upscale` is false.
 */
export function containedRect(box, width, height, { upscale = true } = {}) {
  if (!(width > 0 && height > 0)) return { left: box.left, top: box.top, width: box.width, height: box.height };
  const fit = Math.min(box.width / width, box.height / height);
  const scale = upscale ? fit : Math.min(fit, 1);
  const w = width * scale;
  const h = height * scale;
  return { left: box.left + (box.width - w) / 2, top: box.top + (box.height - h) / 2, width: w, height: h };
}

/** Where the image sits in a `viewport`-sized window. */
export function lightboxTargetRect(viewport, width, height, { strip = false, caption = false, upscale = true } = {}) {
  const inset = strip ? LIGHTBOX_INSETS : LIGHTBOX_INSETS_SINGLE;
  const bottom = inset.bottom + (caption ? LIGHTBOX_CAPTION_SPACE : 0);
  const box = {
    left: inset.left,
    top: inset.top,
    width: Math.max(viewport.width - inset.left - inset.right, 1),
    height: Math.max(viewport.height - inset.top - bottom, 1),
  };
  return containedRect(box, width, height, { upscale });
}

/** The transform that puts an element laid out at `to` over `from`, with a top-left origin. */
export function flipTransform(from, to) {
  if (!from || !to || !(to.width > 0)) return "none";
  const scale = from.width / to.width;
  return `translate(${round(from.left - to.left)}px, ${round(from.top - to.top)}px) scale(${round(scale, 4)})`;
}

function round(value, places = 2) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

/** Next index, wrapping at both ends. */
export function stepIndex(index, step, count) {
  if (count < 1) return 0;
  return (((index + step) % count) + count) % count;
}

/** True when part of `rect` is inside a `viewport`-sized window. */
export function rectOnScreen(rect, viewport) {
  return Boolean(rect && rect.width > 0 && rect.bottom > 0 && rect.top < viewport.height && rect.right > 0 && rect.left < viewport.width);
}

/** A short title for an image: its alt text, else the last segment of its path or URL. */
export function lightboxImageName(image = {}) {
  if (image.name) return String(image.name);
  if (image.alt) return String(image.alt);
  const source = String(image.path || image.src || "");
  if (!source || source.startsWith("data:")) return "Image";
  const segment = source.split(/[?#]/)[0].split(/[\\/]/).filter(Boolean).pop() || "";
  try {
    return decodeURIComponent(segment) || "Image";
  } catch {
    return segment || "Image";
  }
}
