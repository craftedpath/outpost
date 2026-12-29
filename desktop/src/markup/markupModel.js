/**
 * Canvas markup data shared by the Outpost renderer, the Electron main process,
 * the public share page, and the publish worker. Shapes are plain JSON so the
 * same document can live in a local sidecar file and in R2.
 *
 * Merging is last-writer-wins per shape id. Deleting a shape keeps a small
 * tombstone (`deleted: true`) so an erase on one side is not undone by a stale
 * copy on the other.
 */

export const MARKUP_TYPES = ["pen", "arrow", "line", "ellipse", "rect", "diamond", "text"];
const TWO_POINT_TYPES = new Set(["arrow", "line"]);
/** Font sizes for the three stroke sizes; scaling text with its handles sets `fontSize` instead. */
export const TEXT_SIZES = { 1: 16, 2: 22, 3: 32 };

export function textFontSize(shape) {
  const fontSize = Number(shape?.fontSize);
  return Number.isFinite(fontSize) && fontSize > 0 ? fontSize : TEXT_SIZES[shape?.size] || TEXT_SIZES[2];
}
export const MARKUP_COLORS = ["ink", "#e03131", "#1971c2", "#2f9e44", "#f08c00"];
export const MARKUP_OWNER = "owner";
export const MAX_MARKUP_SHAPES = 1500;
export const MAX_MARKUP_POINTS = 2000;
export const MAX_MARKUP_TEXT = 500;
export const MAX_MARKUP_BYTES = 768 * 1024;
const MIN_WIDTH = 240;
const MAX_WIDTH = 2400;
const SHAPE_ID = /^[A-Za-z0-9_-]{6,40}$/;
const AUTHOR = /^[A-Za-z0-9_-]{1,64}$/;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function coordinate(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.round(Math.min(100000, Math.max(-10000, number)) * 10) / 10;
}

function cleanColor(value) {
  const color = String(value || "").trim();
  if (color === "ink" || HEX_COLOR.test(color)) return color.toLowerCase();
  return "ink";
}

function cleanPoints(value, { limit = MAX_MARKUP_POINTS, pressure = false } = {}) {
  if (!Array.isArray(value)) return [];
  const points = [];
  for (const point of value.slice(0, limit)) {
    if (!Array.isArray(point)) continue;
    const x = coordinate(point[0]);
    const y = coordinate(point[1]);
    if (x === null || y === null) continue;
    const pressureValue = Number(point[2]);
    points.push(pressure && Number.isFinite(pressureValue) ? [x, y, Math.round(Math.min(1, Math.max(0, pressureValue)) * 100) / 100] : [x, y]);
  }
  return points;
}

/** Normalizes one shape from an untrusted source, or returns null when it cannot be drawn. */
export function cleanMarkupShape(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || "");
  if (!SHAPE_ID.test(id)) return null;
  const updatedAt = Math.floor(Number(raw.updatedAt));
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return null;
  const author = AUTHOR.test(String(raw.author || "")) ? String(raw.author) : MARKUP_OWNER;
  if (raw.deleted === true) return { id, deleted: true, author, updatedAt };
  const type = String(raw.type || "");
  if (!MARKUP_TYPES.includes(type)) return null;
  const size = [1, 2, 3].includes(Number(raw.size)) ? Number(raw.size) : 2;
  const seed = Math.abs(Math.floor(Number(raw.seed) || 1)) % 2147483647 || 1;
  const base = { id, type, color: cleanColor(raw.color), size, seed, author, updatedAt };
  if (type === "pen") {
    const points = cleanPoints(raw.points, { pressure: true });
    return points.length ? { ...base, points } : null;
  }
  if (TWO_POINT_TYPES.has(type)) {
    const points = cleanPoints(raw.points, { limit: 2 });
    return points.length === 2 ? { ...base, points } : null;
  }
  const x = coordinate(raw.x);
  const y = coordinate(raw.y);
  const w = coordinate(raw.w);
  const h = coordinate(raw.h);
  if ([x, y, w, h].includes(null)) return null;
  if (type === "text") {
    const text = String(raw.text || "").replace(/\r\n?/g, "\n").slice(0, MAX_MARKUP_TEXT);
    if (!text.trim()) return null;
    const fontSize = Number(raw.fontSize);
    return {
      ...base,
      x,
      y,
      w: Math.max(0, w),
      h: Math.max(0, h),
      text,
      ...(Number.isFinite(fontSize) && fontSize > 0 ? { fontSize: Math.round(Math.min(400, Math.max(6, fontSize)) * 10) / 10 } : {}),
    };
  }
  return { ...base, x, y, w, h };
}

export function cleanMarkupWidth(value) {
  const width = Math.round(Number(value));
  if (!Number.isFinite(width) || width < MIN_WIDTH) return null;
  return Math.min(MAX_WIDTH, width);
}

/** Normalizes a stored or received markup document for one canvas version. */
export function cleanMarkupDocument(raw) {
  const shapes = [];
  const seen = new Set();
  for (const item of Array.isArray(raw?.shapes) ? raw.shapes : []) {
    const shape = cleanMarkupShape(item);
    if (!shape || seen.has(shape.id)) continue;
    seen.add(shape.id);
    shapes.push(shape);
    if (shapes.length >= MAX_MARKUP_SHAPES) break;
  }
  return { width: cleanMarkupWidth(raw?.width), shapes };
}

export function liveMarkupShapes(shapes = []) {
  return shapes.filter((shape) => shape && !shape.deleted);
}

export function hasLiveMarkup(document) {
  return liveMarkupShapes(document?.shapes).length > 0;
}

/**
 * Applies incoming shapes to the current list. A shape replaces the current one
 * only when it is newer. `canWrite(existing, incoming)` lets the worker refuse
 * edits to shapes a visitor did not draw; `author` (when set) is stamped on new
 * shapes so a visitor cannot claim someone else's.
 */
export function mergeMarkupShapes(current = [], incoming = [], { canWrite = () => true, author = "" } = {}) {
  const byId = new Map(current.map((shape) => [shape.id, shape]));
  const changed = [];
  for (const raw of incoming) {
    const shape = cleanMarkupShape(raw);
    if (!shape) continue;
    const existing = byId.get(shape.id);
    if (existing && existing.updatedAt >= shape.updatedAt) continue;
    if (!canWrite(existing || null, shape)) continue;
    const next = author ? { ...shape, author: existing?.author || author } : shape;
    byId.set(next.id, next);
    changed.push(next);
  }
  if (!changed.length) return { shapes: current, changed };
  let shapes = [...byId.values()];
  if (shapes.length > MAX_MARKUP_SHAPES) {
    const tombstones = shapes.filter((shape) => shape.deleted).sort((a, b) => a.updatedAt - b.updatedAt);
    const drop = new Set(tombstones.slice(0, shapes.length - MAX_MARKUP_SHAPES).map((shape) => shape.id));
    shapes = shapes.filter((shape) => !drop.has(shape.id)).slice(0, MAX_MARKUP_SHAPES);
  }
  return { shapes, changed };
}

/** Rough bounding box for hit testing and for describing markup to agents. */
export function markupShapeBounds(shape) {
  if (!shape || shape.deleted) return null;
  if (shape.points?.length) {
    const xs = shape.points.map((point) => point[0]);
    const ys = shape.points.map((point) => point[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  const x = Math.min(shape.x, shape.x + shape.w);
  const y = Math.min(shape.y, shape.y + shape.h);
  return { x, y, w: Math.abs(shape.w), h: Math.abs(shape.h) };
}

/**
 * Resizes a shape by dragging one of its selection handles by (dx, dy).
 * Boxes and ellipses change their frame; pen strokes scale their points into
 * the new frame; arrows move the dragged end. Shift keeps the proportions.
 */
export function resizedShape(shape, handle, dx, dy, { keepRatio = false } = {}) {
  if (shape.type === "text") keepRatio = true;
  if (TWO_POINT_TYPES.has(shape.type)) {
    const [start, end] = shape.points;
    return handle === "start"
      ? { ...shape, points: [[start[0] + dx, start[1] + dy], end] }
      : { ...shape, points: [start, [end[0] + dx, end[1] + dy]] };
  }
  const box = markupShapeBounds(shape);
  let left = box.x;
  let top = box.y;
  let right = box.x + box.w;
  let bottom = box.y + box.h;
  if (handle.includes("w")) left += dx;
  if (handle.includes("e")) right += dx;
  if (handle.includes("n")) top += dy;
  if (handle.includes("s")) bottom += dy;
  if (keepRatio && handle.length === 2 && box.w > 0 && box.h > 0) {
    const ratio = box.w / box.h;
    const width = Math.abs(right - left);
    const height = Math.abs(bottom - top);
    if (width / ratio > height) {
      const next = width / ratio;
      if (handle.includes("n")) top = bottom - Math.sign(bottom - top || 1) * next;
      else bottom = top + Math.sign(bottom - top || 1) * next;
    } else {
      const next = height * ratio;
      if (handle.includes("w")) left = right - Math.sign(right - left || 1) * next;
      else right = left + Math.sign(right - left || 1) * next;
    }
  }
  const x = Math.min(left, right);
  const y = Math.min(top, bottom);
  const w = Math.abs(right - left);
  const h = Math.abs(bottom - top);
  if (shape.type === "text") {
    // Text scales from its corners, like Excalidraw: the font grows with the frame.
    const factor = box.w > 0 ? w / box.w : box.h > 0 ? h / box.h : 1;
    return { ...shape, x, y, w: box.w * factor, h: box.h * factor, fontSize: Math.max(6, Math.min(400, textFontSize(shape) * factor)) };
  }
  if (shape.type === "pen") {
    const scaleX = box.w ? w / box.w : 1;
    const scaleY = box.h ? h / box.h : 1;
    const flipX = right < left;
    const flipY = bottom < top;
    return {
      ...shape,
      points: shape.points.map(([px, py, ...rest]) => [
        flipX ? x + w - (px - box.x) * scaleX : x + (px - box.x) * scaleX,
        flipY ? y + h - (py - box.y) * scaleY : y + (py - box.y) * scaleY,
        ...rest,
      ]),
    };
  }
  return { ...shape, x, y, w, h };
}

/** A compact, model-readable summary of the live markup on one version. */
export function describeMarkup(document) {
  return liveMarkupShapes(document?.shapes).map((shape) => {
    const bounds = markupShapeBounds(shape);
    const box = bounds ? { x: Math.round(bounds.x), y: Math.round(bounds.y), w: Math.round(bounds.w), h: Math.round(bounds.h) } : null;
    return {
      type: shape.type,
      ...(shape.type === "text" ? { text: shape.text } : {}),
      ...(TWO_POINT_TYPES.has(shape.type) ? { from: shape.points[0].map(Math.round), to: shape.points[1].map(Math.round) } : {}),
      ...(box ? { box } : {}),
      color: shape.color,
    };
  });
}

export function markupId() {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
