import rough from "roughjs/bundled/rough.esm.js";
import { getStroke } from "perfect-freehand";
import fontUrl from "./fonts/Excalifont-Regular.woff2";
import { MARKUP_COLORS, MARKUP_OWNER, TEXT_SIZES, liveMarkupShapes, markupId, markupShapeBounds, resizedShape, textFontSize } from "./markupModel.js";
import { MARKUP_CSS } from "./markupStyles.js";

/**
 * A hand-drawn markup layer over a canvas, plus its tool rail and control bar. Plain DOM so Outpost
 * and the public share page run the same code.
 *
 * The host owns layout: `stage` is the unscaled box that holds the canvas
 * iframe (the host scales it with a CSS transform when the markup width and
 * the pane width differ). The board appends its SVG and text editor inside
 * `stage`, so they scale with it, and works in stage pixels.
 */

const SVG = "http://www.w3.org/2000/svg";
const TOOLS = [
  { id: "select", label: "Selection", keys: ["v", "1"] },
  { id: "rect", label: "Rectangle", keys: ["r", "2"] },
  { id: "diamond", label: "Diamond", keys: ["d", "3"] },
  { id: "ellipse", label: "Ellipse", keys: ["o", "4"] },
  { id: "arrow", label: "Arrow", keys: ["a", "5"] },
  { id: "line", label: "Line", keys: ["l", "6"] },
  { id: "pen", label: "Draw", keys: ["p", "7"] },
  { id: "text", label: "Text", keys: ["t", "8"] },
  { id: "eraser", label: "Eraser", keys: ["e", "0"] },
];
const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const HIT_WIDTH = 14;
const COLOR_NAMES = { ink: "Ink", "#e03131": "Red", "#1971c2": "Blue", "#2f9e44": "Green", "#f08c00": "Orange" };
const SIZE_NAMES = { 1: "Thin", 2: "Medium", 3: "Bold" };
const PEN_SIZE = { 1: 3, 2: 5, 3: 9 };
const STROKE = { 1: 1.4, 2: 2.4, 3: 4 };
const FONT = TEXT_SIZES;
const LINE_HEIGHT = 1.25;
const TEXT_EDGE = 8;
const MIN_TEXT_WIDTH = 120;

const ICONS = {
  user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  diamond: '<path d="M12 4l8 8-8 8-8-8z"/>',
  line: '<path d="M5 12h14"/>',
  unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.6-1.7"/>',
  select: '<path d="M6 4l12 7.2-5.4 1.4L10 18.5z"/>',
  markup: '<path d="M4 20l4.2-1 10.4-10.4a2.1 2.1 0 0 0-3-3L5.2 16 4 20z"/><path d="M13.5 7.5l3 3"/>',
  pen: '<path d="M4 17c2.5-4.5 4.5-8 6.5-8 2.4 0-.6 7 2 7 1.7 0 3-3.4 5.5-6"/>',
  arrow: '<path d="M5 19L19 5"/><path d="M10 5h9v9"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="8" ry="6"/>',
  rect: '<rect x="4" y="6" width="16" height="12" rx="1.5"/>',
  text: '<path d="M6 6h12"/><path d="M12 6v13"/><path d="M9.5 19h5"/>',
  eraser: '<path d="M9 19h11"/><path d="M5.2 14.8l7.6-7.6a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L11 19H9.4l-4.2-4.2z"/><path d="M8.5 11.5l4 4"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 1.5"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  people: '<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M15.5 5.6a3 3 0 0 1 0 5.8"/><path d="M20.5 19a5.5 5.5 0 0 0-3.5-5.1"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
};

function icon(name) {
  return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

function injectStyles(documentRef) {
  if (documentRef.getElementById("outpost-markup-styles")) return;
  const style = documentRef.createElement("style");
  style.id = "outpost-markup-styles";
  style.textContent = `@font-face{font-family:"Excalifont";src:url("${fontUrl}") format("woff2");font-display:swap;}\n${MARKUP_CSS}`;
  documentRef.head.appendChild(style);
}

function element(documentRef, tag, className = "", attributes = {}) {
  const node = documentRef.createElement(tag);
  if (className) node.className = className;
  for (const [name, value] of Object.entries(attributes)) {
    if (value === true) node.setAttribute(name, "");
    else if (value !== false && value !== null && value !== undefined) node.setAttribute(name, String(value));
  }
  return node;
}

function svgElement(documentRef, tag, attributes = {}) {
  const node = documentRef.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function pathFromStroke(points) {
  if (!points.length) return "";
  const parts = ["M", points[0][0].toFixed(1), points[0][1].toFixed(1), "Q"];
  for (let index = 0; index < points.length; index += 1) {
    const [x0, y0] = points[index];
    const [x1, y1] = points[(index + 1) % points.length];
    parts.push(x0.toFixed(1), y0.toFixed(1), ((x0 + x1) / 2).toFixed(1), ((y0 + y1) / 2).toFixed(1));
  }
  parts.push("Z");
  return parts.join(" ");
}

function distanceToSegment(px, py, [x1, y1], [x2, y2]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / length)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** True when (x, y) is within `tolerance` stage pixels of the drawn shape. */
export function markupShapeHit(shape, x, y, tolerance = 8) {
  if (!shape || shape.deleted) return false;
  const reach = tolerance + (STROKE[shape.size] || 2);
  if (shape.type === "pen") {
    const points = shape.points;
    if (points.length === 1) return Math.hypot(x - points[0][0], y - points[0][1]) <= reach + PEN_SIZE[shape.size];
    for (let index = 1; index < points.length; index += 1) {
      if (distanceToSegment(x, y, points[index - 1], points[index]) <= reach + PEN_SIZE[shape.size] / 2) return true;
    }
    return false;
  }
  if (shape.type === "arrow" || shape.type === "line") return distanceToSegment(x, y, shape.points[0], shape.points[1]) <= reach;
  const box = markupShapeBounds(shape);
  if (shape.type === "text") return x >= box.x - reach && x <= box.x + box.w + reach && y >= box.y - reach && y <= box.y + box.h + reach;
  if (shape.type === "rect" || shape.type === "diamond") {
    const corners = shape.type === "diamond" ? diamondPoints(box) : [[box.x, box.y], [box.x + box.w, box.y], [box.x + box.w, box.y + box.h], [box.x, box.y + box.h]];
    return corners.some((corner, index) => distanceToSegment(x, y, corner, corners[(index + 1) % 4]) <= reach);
  }
  const rx = box.w / 2;
  const ry = box.h / 2;
  if (rx < 1 || ry < 1) return distanceToSegment(x, y, [box.x, box.y], [box.x + box.w, box.y + box.h]) <= reach;
  const dx = (x - (box.x + rx)) / rx;
  const dy = (y - (box.y + ry)) / ry;
  return Math.abs(Math.sqrt(dx * dx + dy * dy) - 1) * Math.min(rx, ry) <= reach;
}

function arrowHead([x1, y1], [x2, y2], size) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const length = Math.min(8 + size * 6, Math.hypot(x2 - x1, y2 - y1) * 0.45);
  const spread = Math.PI / 7;
  return [
    [x2 - length * Math.cos(angle - spread), y2 - length * Math.sin(angle - spread)],
    [x2, y2],
    [x2 - length * Math.cos(angle + spread), y2 - length * Math.sin(angle + spread)],
  ];
}

function diamondPoints(box) {
  return [[box.x + box.w / 2, box.y], [box.x + box.w, box.y + box.h / 2], [box.x + box.w / 2, box.y + box.h], [box.x, box.y + box.h / 2]];
}

function translatedShape(shape, dx, dy) {
  if (shape.points) return { ...shape, points: shape.points.map(([x, y, ...rest]) => [x + dx, y + dy, ...rest]) };
  return { ...shape, x: shape.x + dx, y: shape.y + dy };
}

export function createMarkupBoard({
  stage,
  railHost,
  barHost,
  captureHost = null,
  barPlacement = "top",
  accountName = "",
  author = MARKUP_OWNER,
  isOwner = true,
  canDraw = true,
  onChange = () => {},
  onEditingChange = () => {},
  onAccessChange = null,
  onOpenLink = null,
  onSignIn = null,
  onSignOut = null,
  onSelectVersion = null,
}) {
  const documentRef = stage.ownerDocument;
  const windowRef = documentRef.defaultView;
  injectStyles(documentRef);
  const generator = rough.generator();
  const drawCache = new Map();
  const state = {
    shapes: [],
    editing: false,
    tool: "select",
    color: "ink",
    size: 2,
    draft: null,
    erasing: null,
    textEditor: null,
    undo: [],
    redo: [],
    canDraw,
    access: { published: false, publicDrawing: false },
    versions: [],
    version: null,
    currentVersion: null,
    menu: "",
    selection: [],
    locked: false,
    transform: null,
    surfaceActive: false,
  };
  let measureContext = null;

  const svg = svgElement(documentRef, "svg", { class: "outpost-markup-layer", "aria-hidden": "true", tabindex: "-1" });
  // Text is measured with the handwriting font, so load it before anyone types.
  documentRef.fonts?.load?.(`${TEXT_SIZES[2]}px Excalifont`).catch(() => {});
  // Where each text mark actually drew, so its click area and selection frame
  // match the letters even when the stored size was estimated.
  const textBoxes = new Map();
  // Drawing works anywhere on the host surface (the whole share page, or the
  // whole canvas pane), not only over the canvas. Points stay relative to
  // the canvas, so marks in the margins keep their place.
  const capture = captureHost || stage;
  const PASS_THROUGH = ".outpost-markup-rail, .outpost-markup-bar, .outpost-markup-input, button, a, input, textarea, select, label, [role='menu'], [role='button'], [contenteditable='true']";
  const shapesGroup = svgElement(documentRef, "g");
  const draftGroup = svgElement(documentRef, "g");
  svg.append(shapesGroup, draftGroup);
  stage.appendChild(svg);

  const rail = element(documentRef, "div", "outpost-markup-rail", { role: "toolbar", "aria-label": "Markup tools", "aria-orientation": "vertical" });
  const bar = element(documentRef, "div", `outpost-markup-bar is-${barPlacement}`);
  railHost.appendChild(rail);
  barHost.appendChild(bar);

  function scale() {
    const rect = stage.getBoundingClientRect();
    return stage.offsetWidth ? rect.width / stage.offsetWidth : 1;
  }

  function localPoint(event) {
    const rect = stage.getBoundingClientRect();
    const factor = scale() || 1;
    return [(event.clientX - rect.left) / factor, (event.clientY - rect.top) / factor];
  }

  function canErase(shape) {
    return isOwner || shape.author === author;
  }

  // Rendering ---------------------------------------------------------------

  function roughPaths(drawable) {
    return generator.toPaths(drawable).map((path) => svgElement(documentRef, "path", {
      d: path.d,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": path.strokeWidth,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }));
  }

  function shapeNodes(shape) {
    const options = { seed: shape.seed, stroke: "currentColor", strokeWidth: STROKE[shape.size], roughness: 1.2, bowing: 1.1 };
    if (shape.type === "pen") {
      const outline = getStroke(shape.points, { size: PEN_SIZE[shape.size], thinning: 0.55, smoothing: 0.55, streamline: 0.45, simulatePressure: !shape.points.some((point) => point.length > 2) });
      return [svgElement(documentRef, "path", { d: pathFromStroke(outline), fill: "currentColor", stroke: "none" })];
    }
    if (shape.type === "arrow" || shape.type === "line") {
      const [start, end] = shape.points;
      const line = roughPaths(generator.line(start[0], start[1], end[0], end[1], options));
      return shape.type === "arrow" ? [...line, ...roughPaths(generator.linearPath(arrowHead(start, end, shape.size), options))] : line;
    }
    const box = markupShapeBounds(shape);
    if (shape.type === "rect") return roughPaths(generator.rectangle(box.x, box.y, box.w, box.h, options));
    if (shape.type === "diamond") return roughPaths(generator.polygon(diamondPoints(box), options));
    if (shape.type === "ellipse") return roughPaths(generator.ellipse(box.x + box.w / 2, box.y + box.h / 2, Math.max(box.w, 1), Math.max(box.h, 1), options));
    const fontSize = textFontSize(shape);
    const text = svgElement(documentRef, "text", { x: shape.x, y: shape.y, fill: "currentColor", "font-size": fontSize, class: "outpost-markup-text" });
    shape.text.split("\n").forEach((line, index) => {
      const span = svgElement(documentRef, "tspan", { x: shape.x, dy: index === 0 ? fontSize : fontSize * LINE_HEIGHT });
      span.textContent = line || " ";
      text.appendChild(span);
    });
    return [text];
  }

  /** An invisible, wider target so a mark is easy to click and drag. */
  function hitNode(shape) {
    const attributes = { class: "outpost-markup-hit", "stroke-width": HIT_WIDTH + (shape.type === "pen" ? PEN_SIZE[shape.size] : STROKE[shape.size]) };
    if (shape.points) return svgElement(documentRef, "polyline", { ...attributes, points: shape.points.map((point) => `${point[0]},${point[1]}`).join(" ") });
    const box = markupShapeBounds(shape);
    if (shape.type === "ellipse") return svgElement(documentRef, "ellipse", { ...attributes, cx: box.x + box.w / 2, cy: box.y + box.h / 2, rx: Math.max(box.w / 2, 1), ry: Math.max(box.h / 2, 1) });
    if (shape.type === "diamond") return svgElement(documentRef, "polygon", { ...attributes, points: diamondPoints(box).map((point) => point.join(",")).join(" ") });
    if (shape.type === "text") return svgElement(documentRef, "rect", { class: "outpost-markup-hit outpost-markup-hit--fill", x: box.x, y: box.y, width: Math.max(box.w, 8), height: Math.max(box.h, 8) });
    return svgElement(documentRef, "rect", { ...attributes, x: box.x, y: box.y, width: Math.max(box.w, 1), height: Math.max(box.h, 1) });
  }

  function shapeGroup(shape, { draft = false } = {}) {
    const key = `${shape.id}:${shape.updatedAt}:`;
    let group = draft ? null : drawCache.get(key);
    if (!group) {
      group = svgElement(documentRef, "g", { "data-shape": shape.id });
      group.style.color = shape.color === "ink" ? "var(--markup-ink, currentColor)" : shape.color;
      group.append(...shapeNodes(shape));
      if (!draft && canErase(shape)) group.appendChild(hitNode(shape));
      if (!draft) drawCache.set(key, group);
    }
    group.classList.toggle("is-erasing", Boolean(state.erasing?.has(shape.id)));
    group.classList.toggle("is-editing-text", state.textEditor?.shapeId === shape.id);
    return group;
  }

  function boundsOf(shape) {
    return (shape.type === "text" && textBoxes.get(shape.id)) || markupShapeBounds(shape);
  }

  /** Clicking a mark takes keyboard focus back from the canvas frame, so Delete and the arrows reach the board. */
  function takeFocus() {
    if (documentRef.activeElement !== svg) svg.focus({ preventScroll: true });
  }

  function measureText() {
    textBoxes.clear();
    for (const group of shapesGroup.querySelectorAll("g[data-shape]")) {
      const text = group.querySelector("text");
      if (!text) continue;
      let box;
      try {
        box = text.getBBox();
      } catch {
        continue;
      }
      if (!box.width || !box.height) continue;
      const bounds = { x: box.x, y: box.y, w: box.width, h: box.height };
      textBoxes.set(group.dataset.shape, bounds);
      const hit = group.querySelector(".outpost-markup-hit--fill");
      if (hit) {
        hit.setAttribute("x", bounds.x - 4);
        hit.setAttribute("y", bounds.y - 4);
        hit.setAttribute("width", bounds.w + 8);
        hit.setAttribute("height", bounds.h + 8);
      }
    }
  }

  function frameAround(boxes, pad) {
    const left = Math.min(...boxes.map((box) => box.x));
    const top = Math.min(...boxes.map((box) => box.y));
    const right = Math.max(...boxes.map((box) => box.x + box.w));
    const bottom = Math.max(...boxes.map((box) => box.y + box.h));
    return { x: left - pad, y: top - pad, w: right - left + pad * 2, h: bottom - top + pad * 2 };
  }

  /**
   * The selection frame. One mark gets resize handles (end handles for lines
   * and arrows); several marks get one dashed frame, like Excalidraw.
   */
  function selectionNodes(shapes) {
    const unit = 1 / (scale() || 1);
    const rect = (frame, className = "outpost-markup-selection") => svgElement(documentRef, "rect", { class: className, x: frame.x, y: frame.y, width: frame.w, height: frame.h, rx: 2 * unit, "stroke-width": unit });
    const handle = (name, cx, cy, round = false) => {
      const size = 9 * unit;
      return round
        ? svgElement(documentRef, "circle", { class: "outpost-markup-handle", "data-handle": name, cx, cy, r: size / 2, "stroke-width": unit })
        : svgElement(documentRef, "rect", { class: "outpost-markup-handle", "data-handle": name, x: cx - size / 2, y: cy - size / 2, width: size, height: size, rx: 2 * unit, "stroke-width": unit });
    };
    if (shapes.length > 1) {
      return [
        ...shapes.map((shape) => rect(frameAround([boundsOf(shape)], 4 * unit), "outpost-markup-selection outpost-markup-selection--member")),
        rect(frameAround(shapes.map(boundsOf), 8 * unit)),
      ];
    }
    const [shape] = shapes;
    if (shape.type === "arrow" || shape.type === "line") {
      return [handle("start", shape.points[0][0], shape.points[0][1], true), handle("end", shape.points[1][0], shape.points[1][1], true)];
    }
    const frame = frameAround([boundsOf(shape)], 6 * unit + (STROKE[shape.size] || 2) / 2);
    const nodes = [rect(frame)];
    const positions = {
      nw: [frame.x, frame.y], n: [frame.x + frame.w / 2, frame.y], ne: [frame.x + frame.w, frame.y], e: [frame.x + frame.w, frame.y + frame.h / 2],
      se: [frame.x + frame.w, frame.y + frame.h], s: [frame.x + frame.w / 2, frame.y + frame.h], sw: [frame.x, frame.y + frame.h], w: [frame.x, frame.y + frame.h / 2],
    };
    // Text scales from its corners only, like Excalidraw.
    for (const name of shape.type === "text" ? ["nw", "ne", "se", "sw"] : HANDLES) nodes.push(handle(name, ...positions[name]));
    return nodes;
  }

  function transformedShape(shape) {
    return state.transform?.previews?.get(shape.id) || shape;
  }

  function selectedShapes() {
    const ids = new Set(state.selection);
    return liveMarkupShapes(state.shapes).filter((shape) => ids.has(shape.id) && canErase(shape));
  }

  function render() {
    const live = liveMarkupShapes(state.shapes);
    const liveIds = new Set(live.map((shape) => shape.id));
    if (state.selection.some((id) => !liveIds.has(id))) state.selection = state.selection.filter((id) => liveIds.has(id));
    const keep = new Set(live.map((shape) => `${shape.id}:${shape.updatedAt}:`));
    for (const key of drawCache.keys()) if (!keep.has(key)) drawCache.delete(key);
    shapesGroup.replaceChildren(...live.map((shape) => {
      const shown = transformedShape(shape);
      return shown === shape ? shapeGroup(shape) : shapeGroup(shown, { draft: true });
    }));
    measureText();
    const selected = state.editing ? [] : selectedShapes().filter((shape) => state.textEditor?.shapeId !== shape.id).map(transformedShape);
    draftGroup.replaceChildren(...[state.draft ? shapeGroup(state.draft, { draft: true }) : null, ...(selected.length ? selectionNodes(selected) : [])].filter(Boolean));
    svg.classList.toggle("is-editing", state.editing);
    stage.classList.toggle("outpost-markup-stage--editing", state.editing);
    capture.classList.toggle("outpost-markup-capture--editing", state.editing);
    svg.dataset.tool = state.tool;
    if (state.editing) capture.dataset.markupTool = state.tool;
    else delete capture.dataset.markupTool;
  }

  // Changes -----------------------------------------------------------------

  function commit(entries, { record = true } = {}) {
    const changed = entries.map((entry) => entry.after);
    if (!changed.length) return;
    const byId = new Map(state.shapes.map((shape) => [shape.id, shape]));
    for (const shape of changed) byId.set(shape.id, shape);
    state.shapes = [...byId.values()];
    if (record) {
      state.undo.push(entries);
      if (state.undo.length > 100) state.undo.shift();
      state.redo = [];
    }
    render();
    renderDock();
    onChange(changed);
  }

  function stamp(shape) {
    return { ...shape, updatedAt: Math.max(Date.now(), (shape.updatedAt || 0) + 1) };
  }

  function tombstone(shape) {
    return { id: shape.id, deleted: true, author: shape.author, updatedAt: Math.max(Date.now(), shape.updatedAt + 1) };
  }

  function current(id) {
    return state.shapes.find((shape) => shape.id === id) || null;
  }

  function replay(stackFrom, stackTo, direction) {
    const entries = stackFrom.pop();
    if (!entries) return;
    const next = entries.map((entry) => {
      const target = direction === "undo" ? entry.before : entry.after;
      const now = current(entry.after.id);
      const after = target && !target.deleted ? stamp({ ...target, updatedAt: now?.updatedAt || 0 }) : tombstone(now || entry.after);
      return { before: now, after };
    });
    stackTo.push(entries);
    commit(next, { record: false });
  }

  // Selection ---------------------------------------------------------------

  function setSelection(ids) {
    const next = [...new Set(ids)];
    if (next.length === state.selection.length && next.every((id, index) => id === state.selection[index])) return;
    state.selection = next;
    render();
    renderDock();
  }

  function deleteSelected() {
    const entries = selectedShapes().map((shape) => ({ before: shape, after: tombstone(shape) }));
    state.selection = [];
    if (entries.length) commit(entries);
    else render();
  }

  function nudgeSelected(dx, dy) {
    const entries = selectedShapes().map((shape) => ({ before: shape, after: stamp(translatedShape(shape, dx, dy)) }));
    if (entries.length) commit(entries);
  }

  /** Cmd+D: copies the selection a little down and right, and selects the copies. */
  function duplicateSelected() {
    const copies = selectedShapes().map((shape) => stamp({ ...translatedShape(shape, 12, 12), id: markupId(), author, seed: Math.floor(Math.random() * 2147483646) + 1 }));
    if (!copies.length) return;
    commit(copies.map((after) => ({ before: null, after })));
    setSelection(copies.map((copy) => copy.id));
  }

  // Pointer tools -----------------------------------------------------------

  function newShape(type, extra) {
    return { id: markupId(), type, color: state.color, size: state.size, seed: Math.floor(Math.random() * 2147483646) + 1, author, updatedAt: Date.now(), ...extra };
  }

  function eraseAt(point) {
    const tolerance = 8 / (scale() || 1);
    for (const shape of liveMarkupShapes(state.shapes)) {
      if (!state.erasing.has(shape.id) && canErase(shape) && markupShapeHit(shape, point[0], point[1], tolerance)) state.erasing.add(shape.id);
    }
    render();
  }

  function startTransform(event, shapes, kind, handle = null) {
    event.preventDefault();
    capture.setPointerCapture?.(event.pointerId);
    // Text starts from the size it actually drew at, so its handles track the cursor.
    const measured = shapes.map((shape) => {
      const box = shape.type === "text" ? textBoxes.get(shape.id) : null;
      return box ? { ...shape, w: box.w, h: box.h } : shape;
    });
    state.transform = { kind, handle, origin: localPoint(event), originals: new Map(measured.map((shape) => [shape.id, shape])), previews: null };
    render();
  }

  /** Shift on a line or arrow snaps its angle to 15 degree steps, like Excalidraw. */
  function snapAngle(start, point) {
    const dx = point[0] - start[0];
    const dy = point[1] - start[1];
    const step = Math.PI / 12;
    const angle = Math.round(Math.atan2(dy, dx) / step) * step;
    const length = Math.hypot(dx, dy);
    return [start[0] + Math.cos(angle) * length, start[1] + Math.sin(angle) * length];
  }

  function pointerDown(event) {
    if (event.button > 0 || !state.canDraw) return;
    const target = event.target;
    if (target?.closest?.(PASS_THROUGH)) return;
    if (state.textEditor) {
      finishText();
      return;
    }
    if (!state.editing) {
      // Selection: marks and handles take the click; anything else clears the
      // selection and stays with the page, so the canvas remains usable.
      const handle = target?.closest?.("[data-handle]");
      const selected = selectedShapes();
      if (handle && selected.length === 1 && svg.contains(handle)) {
        takeFocus();
        startTransform(event, selected, "resize", handle.dataset.handle);
        return;
      }
      const group = target?.closest?.("[data-shape]");
      const shape = group && svg.contains(group) ? current(group.dataset.shape) : null;
      if (shape && !shape.deleted && canErase(shape)) {
        takeFocus();
        if (event.shiftKey) {
          setSelection(state.selection.includes(shape.id) ? state.selection.filter((id) => id !== shape.id) : [...state.selection, shape.id]);
          event.preventDefault();
          return;
        }
        if (!state.selection.includes(shape.id)) setSelection([shape.id]);
        startTransform(event, selectedShapes(), "move");
        return;
      }
      if (state.selection.length && !event.shiftKey) setSelection([]);
      return;
    }
    event.preventDefault();
    takeFocus();
    const point = localPoint(event);
    if (state.tool === "text") {
      const hit = liveMarkupShapes(state.shapes).find((shape) => shape.type === "text" && canErase(shape) && markupShapeHit(shape, point[0], point[1], 4));
      startText(hit ? { x: hit.x, y: hit.y, shape: hit } : { x: point[0], y: point[1] });
      return;
    }
    capture.setPointerCapture?.(event.pointerId);
    if (state.tool === "eraser") {
      state.erasing = new Set();
      eraseAt(point);
      return;
    }
    const pressure = event.pointerType === "pen" && event.pressure ? [point[0], point[1], event.pressure] : point;
    if (state.tool === "pen") state.draft = newShape("pen", { points: [pressure] });
    else if (state.tool === "arrow" || state.tool === "line") state.draft = newShape(state.tool, { points: [point, point] });
    else state.draft = newShape(state.tool, { x: point[0], y: point[1], w: 0, h: 0, origin: point });
    render();
  }

  function pointerMove(event) {
    const point = localPoint(event);
    const transform = state.transform;
    if (transform) {
      const dx = point[0] - transform.origin[0];
      const dy = point[1] - transform.origin[1];
      // A click without a drag is not an edit.
      if (!transform.moved && Math.hypot(dx, dy) < 2 / (scale() || 1)) return;
      transform.moved = true;
      transform.previews = new Map([...transform.originals.values()].map((shape) => [
        shape.id,
        transform.kind === "move" ? translatedShape(shape, dx, dy) : resizedShape(shape, transform.handle, dx, dy, { keepRatio: event.shiftKey }),
      ]));
      render();
      return;
    }
    if (!state.editing) return;
    if (state.erasing) {
      eraseAt(point);
      return;
    }
    const draft = state.draft;
    if (!draft) return;
    if (draft.type === "pen") {
      const events = event.getCoalescedEvents?.() || [event];
      for (const item of events) {
        const next = localPoint(item);
        draft.points.push(item.pointerType === "pen" && item.pressure ? [next[0], next[1], item.pressure] : next);
      }
      if (draft.points.length > 2000) draft.points = draft.points.filter((_, index) => index % 2 === 0);
    } else if (draft.type === "arrow" || draft.type === "line") {
      draft.points = [draft.points[0], event.shiftKey ? snapAngle(draft.points[0], point) : point];
    } else {
      let w = point[0] - draft.origin[0];
      let h = point[1] - draft.origin[1];
      if (event.shiftKey) {
        const side = Math.max(Math.abs(w), Math.abs(h));
        w = Math.sign(w || 1) * side;
        h = Math.sign(h || 1) * side;
      }
      Object.assign(draft, { x: draft.origin[0], y: draft.origin[1], w, h });
    }
    render();
  }

  function geometry(shape) {
    return JSON.stringify(shape?.points || [shape?.x, shape?.y, shape?.w, shape?.h]);
  }

  function pointerUp(event) {
    if ((state.draft || state.transform) && event?.type === "pointerup") pointerMove(event);
    if (state.transform) {
      const { previews, moved } = state.transform;
      state.transform = null;
      if (!moved) {
        render();
        return;
      }
      const entries = [...(previews?.entries() || [])]
        .map(([id, preview]) => ({ before: current(id), after: preview }))
        .filter(({ before, after }) => before && !before.deleted && geometry(before) !== geometry(after))
        .map(({ before, after }) => ({ before, after: stamp(after) }));
      if (entries.length) commit(entries);
      else render();
      return;
    }
    if (state.erasing) {
      const entries = [...state.erasing].map((id) => current(id)).filter(Boolean).map((shape) => ({ before: shape, after: tombstone(shape) }));
      state.erasing = null;
      if (entries.length) commit(entries);
      else render();
      return;
    }
    const draft = state.draft;
    if (!draft) return;
    state.draft = null;
    const { origin: _origin, ...shape } = draft;
    const bounds = markupShapeBounds(shape);
    const tiny = shape.type === "pen" ? false : Math.max(bounds.w, bounds.h) < 4;
    if (tiny) {
      render();
      return;
    }
    const created = stamp(shape);
    commit([{ before: null, after: created }]);
    // Like Excalidraw: a finished shape comes back selected with its handles,
    // unless the tool is locked. The pen keeps drawing.
    if (created.type !== "pen" && !state.locked) {
      setTool("select");
      setSelection([created.id]);
    }
  }

  // Text --------------------------------------------------------------------

  function textFont(fontSize) {
    return `${fontSize}px Excalifont, "Comic Sans MS", cursive`;
  }

  /**
   * Breaks text into lines no wider than `maxWidth`, the way the editor wraps
   * it, so the saved note keeps its shape wherever it renders.
   */
  function wrapText(text, fontSize, maxWidth) {
    measureContext ??= documentRef.createElement("canvas").getContext("2d");
    measureContext.font = textFont(fontSize);
    const measure = (value) => measureContext.measureText(value).width;
    const lines = [];
    for (const paragraph of text.split("\n")) {
      let line = "";
      for (const word of paragraph.split(/(\s+)/)) {
        const next = line + word;
        if (!line || measure(next) <= maxWidth) {
          line = next;
          continue;
        }
        lines.push(line.replace(/\s+$/, ""));
        line = word.replace(/^\s+/, "");
        while (line && measure(line) > maxWidth) {
          let cut = line.length - 1;
          while (cut > 1 && measure(line.slice(0, cut)) > maxWidth) cut -= 1;
          lines.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      }
      lines.push(line);
    }
    return { lines, width: Math.ceil(Math.max(0, ...lines.map(measure))) };
  }

  /** Text wraps at the right edge of the visible surface (page or pane), not the canvas, so notes can sit in the margins. */
  function textMaxWidth(x) {
    const stageRect = stage.getBoundingClientRect();
    const surfaceRect = capture.getBoundingClientRect();
    const right = (Math.min(surfaceRect.right, windowRef.innerWidth) - stageRect.left) / (scale() || 1);
    return Math.max(MIN_TEXT_WIDTH, right - x - TEXT_EDGE);
  }

  function startText({ x: rawX, y, shape = null }) {
    const input = element(documentRef, "textarea", "outpost-markup-input", { rows: 1, "aria-label": "Markup text", spellcheck: "false" });
    const size = shape?.size || state.size;
    const fontSize = shape ? textFontSize(shape) : FONT[size];
    const color = shape?.color || state.color;
    const x = rawX;
    const maxWidth = textMaxWidth(x);
    input.value = shape?.text || "";
    input.style.left = `${x}px`;
    input.style.top = `${y}px`;
    input.style.fontSize = `${fontSize}px`;
    input.style.maxWidth = `${maxWidth}px`;
    input.style.color = color === "ink" ? "var(--markup-ink, currentColor)" : color;
    state.textEditor = { input, x, y, size, fontSize, color, shapeId: shape?.id || null };
    const resize = () => {
      const longest = wrapText(input.value || " ", fontSize, Number.POSITIVE_INFINITY).width;
      input.style.width = `${Math.min(maxWidth, Math.max(24, longest + 6))}px`;
      input.style.height = "4px";
      input.style.height = `${input.scrollHeight}px`;
    };
    input.addEventListener("input", resize);
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Escape" || (event.key === "Enter" && (event.metaKey || event.ctrlKey))) {
        event.preventDefault();
        finishText();
      }
    });
    input.addEventListener("blur", () => finishText());
    stage.appendChild(input);
    resize();
    render();
    windowRef.requestAnimationFrame(() => input.focus({ preventScroll: true }));
  }

  function finishText() {
    const editor = state.textEditor;
    if (!editor) return;
    state.textEditor = null;
    const typed = editor.input.value.replace(/\s+$/g, "");
    editor.input.remove();
    const wrapped = wrapText(typed, editor.fontSize, textMaxWidth(editor.x));
    const text = typed ? wrapped.lines.join("\n") : "";
    const width = wrapped.width;
    const height = Math.ceil(wrapped.lines.length * editor.fontSize * LINE_HEIGHT);
    const existing = editor.shapeId ? current(editor.shapeId) : null;
    if (existing && !text) {
      commit([{ before: existing, after: tombstone(existing) }]);
      return;
    }
    if (!text) {
      render();
      return;
    }
    const after = existing
      ? stamp({ ...existing, text, w: width, h: height })
      : stamp(newShape("text", { x: editor.x, y: editor.y, w: width, h: height, text, size: editor.size, color: editor.color }));
    if (existing && existing.text === text) {
      render();
      return;
    }
    commit([{ before: existing, after }]);
    if (state.tool !== "select" && !state.locked) setTool("select");
    if (state.tool === "select") setSelection([after.id]);
  }

  // Dock --------------------------------------------------------------------

  function button(label, iconName, { pressed = null, className = "", text = "", disabled = false } = {}) {
    const node = element(documentRef, "button", `outpost-markup-button${className ? ` ${className}` : ""}`, {
      type: "button",
      title: label,
      "aria-label": label,
      "aria-pressed": pressed === null ? null : String(pressed),
      disabled,
    });
    node.innerHTML = `${iconName ? icon(iconName) : ""}${text ? `<span>${text}</span>` : ""}`;
    return node;
  }

  function versionLabel(entry) {
    if (!entry) return "Current";
    if (entry.version === state.currentVersion) return "Current";
    const date = entry.savedAt ? new Date(entry.savedAt) : null;
    return date && !Number.isNaN(date.valueOf())
      ? date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
      : `Version ${entry.version}`;
  }

  function menu(items) {
    const node = element(documentRef, "div", "outpost-markup-menu", { role: "menu" });
    for (const item of items) {
      if (item.node) {
        node.appendChild(item.node);
        continue;
      }
      if (item.heading) {
        const heading = element(documentRef, "div", "outpost-markup-menu__heading");
        heading.textContent = item.heading;
        node.appendChild(heading);
        continue;
      }
      const row = element(documentRef, "button", `outpost-markup-menu__item${item.selected ? " is-selected" : ""}`, { type: "button", role: item.selected === undefined ? "menuitem" : "menuitemradio", "aria-checked": item.selected === undefined ? null : String(Boolean(item.selected)), disabled: Boolean(item.disabled) });
      row.innerHTML = `${item.icon ? icon(item.icon) : ""}<span class="outpost-markup-menu__copy"><strong></strong>${item.detail ? "<small></small>" : ""}</span>${item.selected ? `<span class="outpost-markup-menu__check">${icon("check")}</span>` : ""}`;
      row.querySelector("strong").textContent = item.label;
      if (item.detail) row.querySelector("small").textContent = item.detail;
      row.addEventListener("click", (event) => {
        event.stopPropagation();
        if (!item.keepOpen) state.menu = "";
        renderDock();
        item.onSelect();
      });
      node.appendChild(row);
    }
    return node;
  }

  function toggleMenu(name) {
    state.menu = state.menu === name ? "" : name;
    renderDock();
  }

  function separator() {
    return element(documentRef, "span", "outpost-markup-rail__separator", { "aria-hidden": "true" });
  }

  /** The tool rail: always shown to people who can draw, Excalidraw style. */
  function renderRail() {
    rail.replaceChildren();
    rail.hidden = !state.canDraw;
    if (!state.canDraw) return;
    const lock = button(state.locked ? "Keep selected tool active after drawing: on (Q)" : "Keep selected tool active after drawing (Q)", state.locked ? "lock" : "unlock", { pressed: state.locked });
    lock.addEventListener("click", () => toggleLock());
    rail.append(lock, separator());
    for (const tool of TOOLS) {
      const label = `${tool.label} (${tool.keys.map((key) => key.toUpperCase()).join(" or ")})`;
      const node = button(label, tool.id, { pressed: state.tool === tool.id, className: "outpost-markup-tool" });
      const hint = element(documentRef, "span", "outpost-markup-key", { "aria-hidden": "true" });
      hint.textContent = tool.keys[0].toUpperCase();
      node.appendChild(hint);
      node.addEventListener("click", () => setTool(tool.id));
      rail.appendChild(node);
    }
    rail.appendChild(separator());

    const style = element(documentRef, "div", "outpost-markup-menu-wrap");
    const styleTrigger = element(documentRef, "button", "outpost-markup-button outpost-markup-style-trigger", {
      type: "button",
      title: `Color and stroke: ${COLOR_NAMES[state.color]}, ${SIZE_NAMES[state.size]}`,
      "aria-label": `Color and stroke: ${COLOR_NAMES[state.color]}, ${SIZE_NAMES[state.size]}`,
      "aria-pressed": String(state.menu === "style"),
    });
    styleTrigger.innerHTML = `<span style="--swatch:${state.color === "ink" ? "var(--markup-ink)" : state.color};--dot:${6 + state.size * 2}px"></span>`;
    styleTrigger.addEventListener("click", () => toggleMenu("style"));
    style.appendChild(styleTrigger);
    if (state.menu === "style") {
      const popover = menu([{ heading: "Color" }, { node: swatchRow() }, { heading: "Stroke" }, { node: sizeRow() }]);
      popover.classList.add("outpost-markup-menu--style");
      style.appendChild(popover);
    }
    rail.appendChild(style);
    rail.appendChild(separator());

    const undo = button("Undo (Cmd+Z)", "undo", { disabled: !state.undo.length });
    undo.addEventListener("click", () => replay(state.undo, state.redo, "undo"));
    const redo = button("Redo (Shift+Cmd+Z)", "redo", { disabled: !state.redo.length });
    redo.addEventListener("click", () => replay(state.redo, state.undo, "redo"));
    rail.append(undo, redo);
  }

  /** Versions, link access and sign-in, beside the page's own controls. */
  function renderBar() {
    bar.replaceChildren();
    const viewingOld = state.version !== null && state.currentVersion !== null && state.version !== state.currentVersion;

    if (state.versions.length > 1 && onSelectVersion) {
      const wrap = element(documentRef, "div", "outpost-markup-menu-wrap");
      const selected = state.versions.find((entry) => entry.version === state.version);
      const trigger = button("Markup versions", "clock", { text: viewingOld ? versionLabel(selected) : "Current", className: `outpost-markup-button--text${viewingOld ? " is-old" : ""}`, pressed: state.menu === "versions" });
      trigger.addEventListener("click", () => toggleMenu("versions"));
      wrap.appendChild(trigger);
      if (state.menu === "versions") {
        wrap.appendChild(menu([
          { heading: "Versions" },
          ...state.versions.map((entry) => ({
            label: entry.version === state.currentVersion ? "Current version" : versionLabel(entry),
            detail: entry.version === state.currentVersion ? "" : "Earlier build with markup",
            selected: entry.version === state.version,
            onSelect: () => onSelectVersion(entry.version),
          })),
        ]));
      }
      bar.appendChild(wrap);
    }

    if (isOwner && state.access.published && onAccessChange) {
      const open = state.access.publicDrawing;
      const wrap = element(documentRef, "div", "outpost-markup-menu-wrap");
      const trigger = button(open ? "Anyone with the link can draw" : "Only you can draw on the link", open ? "people" : "lock", { pressed: state.menu === "access" });
      trigger.addEventListener("click", () => toggleMenu("access"));
      wrap.appendChild(trigger);
      if (state.menu === "access") {
        wrap.appendChild(menu([
          { heading: "Drawing on the link" },
          { label: "Only you", detail: "Visitors see your markup", icon: "lock", selected: !open, onSelect: () => onAccessChange(false) },
          { label: "Anyone with the link", detail: "Visitors can add markup", icon: "people", selected: open, onSelect: () => onAccessChange(true) },
          ...(onOpenLink ? [{ label: "Open the link", detail: "Sign in there to draw in your browser", icon: "link", onSelect: () => onOpenLink() }] : []),
        ]));
      }
      bar.appendChild(wrap);
    }

    if (onSignIn) {
      const signIn = button("Sign in with Outpost to mark up", "user", { text: "Sign in", className: "outpost-markup-button--text" });
      signIn.addEventListener("click", () => onSignIn());
      bar.appendChild(signIn);
    } else if (onSignOut) {
      const wrap = element(documentRef, "div", "outpost-markup-menu-wrap");
      const trigger = button(accountName ? `Signed in as ${accountName}` : "Signed in", "user", { pressed: state.menu === "account" });
      trigger.addEventListener("click", () => toggleMenu("account"));
      wrap.appendChild(trigger);
      if (state.menu === "account") {
        wrap.appendChild(menu([
          { heading: accountName ? `Signed in as ${accountName}` : "Signed in with Outpost" },
          { label: "Sign out", detail: "Stop marking up as the owner here", icon: "lock", onSelect: () => onSignOut() },
        ]));
      }
      bar.appendChild(wrap);
    }
  }

  function renderDock() {
    renderRail();
    renderBar();
  }

  function swatchRow() {
    const row = element(documentRef, "div", "outpost-markup-style-row", { role: "group", "aria-label": "Color" });
    for (const color of MARKUP_COLORS) {
      const node = element(documentRef, "button", "outpost-markup-swatch", { type: "button", title: COLOR_NAMES[color], "aria-label": COLOR_NAMES[color], "aria-pressed": String(state.color === color) });
      node.style.setProperty("--swatch", color === "ink" ? "var(--markup-ink)" : color);
      node.addEventListener("click", () => {
        state.color = color;
        restyleSelected({ color });
        renderDock();
      });
      row.appendChild(node);
    }
    return row;
  }

  function sizeRow() {
    const row = element(documentRef, "div", "outpost-markup-style-row", { role: "group", "aria-label": "Stroke" });
    for (const size of [1, 2, 3]) {
      const node = element(documentRef, "button", "outpost-markup-button outpost-markup-size", { type: "button", title: SIZE_NAMES[size], "aria-label": SIZE_NAMES[size], "aria-pressed": String(state.size === size) });
      node.innerHTML = `<span style="--dot:${2 + size * 2}px"></span>`;
      node.addEventListener("click", () => {
        state.size = size;
        restyleSelected({ size });
        renderDock();
      });
      row.appendChild(node);
    }
    return row;
  }

  /** Picking a color or stroke with a mark selected changes that mark too. */
  function restyleSelected(change) {
    if (state.tool !== "select") return;
    const entries = selectedShapes()
      .filter((shape) => Object.entries(change).some(([key, value]) => shape[key] !== value))
      .map((shape) => {
        const next = { ...shape, ...change };
        if (shape.type === "text" && "size" in change) delete next.fontSize;
        return { before: shape, after: stamp(next) };
      });
    if (entries.length) commit(entries);
  }

  // Modes -------------------------------------------------------------------

  /**
   * Selection leaves the page usable: only marks and their handles take
   * clicks. Every other tool draws anywhere on the surface. The markup width
   * locks while drawing, so hosts hear when that changes.
   */
  function setTool(tool) {
    if (state.textEditor) finishText();
    const editing = tool !== "select" && state.canDraw;
    const changed = editing !== state.editing;
    state.tool = editing ? tool : "select";
    state.editing = editing;
    if (editing) state.selection = [];
    state.menu = "";
    if (changed) {
      state.draft = null;
      state.erasing = null;
      state.transform = null;
    }
    render();
    renderDock();
    if (changed) onEditingChange(editing);
  }

  function setEditing(editing) {
    setTool(editing ? (state.tool === "select" ? "pen" : state.tool) : "select");
  }

  /**
   * Shortcuts apply while the person is working on this surface (they last
   * clicked on it, its rail or its bar), so typing elsewhere in Outpost never
   * switches tools.
   */
  function toggleLock() {
    state.locked = !state.locked;
    renderDock();
  }

  /** Excalidraw's shortcuts for the tools and edits this board has. */
  function keyDown(event) {
    const hasSelection = state.selection.length > 0;
    if (!state.canDraw || !(state.surfaceActive || state.editing || hasSelection)) return;
    const target = event.target;
    if (target?.closest?.("input, textarea, [contenteditable='true'], select")) return;
    const key = event.key.toLowerCase();
    const command = event.metaKey || event.ctrlKey;
    if (command && key === "z") {
      event.preventDefault();
      if (event.shiftKey) replay(state.redo, state.undo, "redo");
      else replay(state.undo, state.redo, "undo");
      return;
    }
    if (command && key === "y") {
      event.preventDefault();
      replay(state.redo, state.undo, "redo");
      return;
    }
    if (command && key === "a" && state.surfaceActive) {
      event.preventDefault();
      if (state.editing) setTool("select");
      setSelection(liveMarkupShapes(state.shapes).filter(canErase).map((shape) => shape.id));
      return;
    }
    if (command && key === "d" && hasSelection) {
      event.preventDefault();
      duplicateSelected();
      return;
    }
    if (command || event.altKey) return;
    if (key === "escape") {
      if (state.menu) toggleMenu(state.menu);
      else if (hasSelection) setSelection([]);
      else if (state.editing) setTool("select");
      else return;
      event.preventDefault();
      return;
    }
    if (hasSelection && (key === "delete" || key === "backspace")) {
      event.preventDefault();
      deleteSelected();
      return;
    }
    const nudge = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
    if (hasSelection && nudge) {
      event.preventDefault();
      const step = event.shiftKey ? 5 : 1;
      nudgeSelected(nudge[0] * step, nudge[1] * step);
      return;
    }
    if (key === "enter" && state.selection.length === 1) {
      const shape = current(state.selection[0]);
      if (shape?.type === "text") {
        event.preventDefault();
        startText({ x: shape.x, y: shape.y, shape });
      }
      return;
    }
    if (!state.surfaceActive) return;
    if (key === "q") {
      event.preventDefault();
      toggleLock();
      return;
    }
    const tool = TOOLS.find((item) => item.keys.includes(key));
    if (tool) {
      event.preventDefault();
      setTool(tool.id);
    }
  }

  function outsideClick(event) {
    const target = event.target;
    state.surfaceActive = Boolean(capture.contains(target) || rail.contains(target) || bar.contains(target));
    if (state.menu && !rail.contains(target) && !bar.contains(target)) toggleMenu(state.menu);
  }

  /** A click inside the canvas iframe never reaches this page; focus moving there does. */
  function windowBlur() {
    windowRef.setTimeout(() => {
      const active = documentRef.activeElement;
      if (active?.tagName === "IFRAME" && stage.contains(active)) {
        state.surfaceActive = true;
        if (state.selection.length && !state.transform) setSelection([]);
      }
    }, 0);
  }

  function doubleClick(event) {
    if (state.editing) return;
    const group = event.target?.closest?.("[data-shape]");
    const shape = group && svg.contains(group) ? current(group.dataset.shape) : null;
    if (shape?.type === "text" && !shape.deleted && canErase(shape)) startText({ x: shape.x, y: shape.y, shape });
  }

  windowRef.addEventListener("blur", windowBlur);
  capture.addEventListener("dblclick", doubleClick);
  capture.addEventListener("pointerdown", pointerDown);
  capture.addEventListener("pointermove", pointerMove);
  capture.addEventListener("pointerup", pointerUp);
  capture.addEventListener("pointercancel", pointerUp);
  windowRef.addEventListener("keydown", keyDown);
  documentRef.addEventListener("pointerdown", outsideClick, true);
  render();
  renderDock();

  return {
    /** Replaces the shapes from storage, keeping a shape that is mid-draw. */
    setShapes(shapes) {
      state.shapes = Array.isArray(shapes) ? shapes : [];
      render();
    },
    shapes: () => state.shapes,
    setAccess(access) {
      state.access = { published: Boolean(access?.published), publicDrawing: Boolean(access?.publicDrawing) };
      renderDock();
    },
    setVersions(versions, { selected = null, current: currentVersion = null } = {}) {
      state.versions = Array.isArray(versions) ? versions : [];
      state.version = selected;
      state.currentVersion = currentVersion;
      renderDock();
    },
    setCanDraw(next) {
      state.canDraw = Boolean(next);
      if (!state.canDraw) {
        setEditing(false);
        setSelection([]);
      }
      renderDock();
    },
    setEditing,
    isEditing: () => state.editing,
    isBusy: () => Boolean(state.draft || state.erasing || state.textEditor || state.transform),
    resetHistory() {
      state.undo = [];
      state.redo = [];
      renderDock();
    },
    destroy() {
      if (state.textEditor) state.textEditor.input.remove();
      capture.removeEventListener("dblclick", doubleClick);
      windowRef.removeEventListener("blur", windowBlur);
      capture.removeEventListener("pointerdown", pointerDown);
      capture.removeEventListener("pointermove", pointerMove);
      capture.removeEventListener("pointerup", pointerUp);
      capture.removeEventListener("pointercancel", pointerUp);
      capture.classList.remove("outpost-markup-capture--editing");
      delete capture.dataset.markupTool;
      svg.remove();
      rail.remove();
      bar.remove();
      windowRef.removeEventListener("keydown", keyDown);
      documentRef.removeEventListener("pointerdown", outsideClick, true);
    },
  };
}
