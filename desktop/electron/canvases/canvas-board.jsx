import { useEffect, useMemo, useRef, useState } from "react";
import rough from "roughjs/bundled/rough.esm.js";
import excalifontUrl from "./fonts/excalifont.mjs";
import { computeDAGLayout, useCanvasAction, useCanvasState, useHostTheme } from "./canvas-sdk.jsx";

/**
 * Board: a diagram the agent writes as data (nodes, edges, frames, quadrants)
 * and the user rearranges, renames, connects, and annotates, drawn in the same
 * hand-drawn style as canvas markup. Edits persist in canvas state under
 * `board:<id>` with a plain-language change list that get_canvas returns to
 * the agent, and "Send to Outpost" posts that list to the chat.
 *
 * It imports the SDK's hooks and the SDK re-exports it. Nothing here runs at
 * module load except the rough generator, so the import cycle is safe.
 */

const generator = rough.generator();
// Published snapshots have no chat or full-screen pane, so those controls are hidden there.
const isPublic = () => Boolean(globalThis.__ORBIT_CANVAS_BOOT__?.public);
const TONE_COLORS = { info: "blue", success: "green", warning: "yellow", danger: "red", neutral: "gray" };
const EMPTY_EDITS = { pos: {}, text: {}, notes: [], links: [], removed: [] };
const NARROW_MAX_HEIGHT = 620;
const WIDE_MAX_HEIGHT = 860;
const WIDE_PANE = 760;
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;
const NOTE_SIZE = [150, 74];
const PAGE_WIDTH = 184;
const PAGE_TOP = 32;
const BLOCK_GAP = 6;
const BLOCK_HEIGHT = { nav: 10, hero: 48, text: 22, cards: 34, form: 46, image: 38, table: 36, cta: 16, footer: 10, list: 28, pricing: 44, chat: 44 };
const MATRIX_PLOT = { x: 72, y: 16, w: 700, h: 470 };

export const BOARD_CSS = `
@font-face{font-family:"Excalifont";src:url(${excalifontUrl}) format("woff2");font-display:swap}
.outpost-board{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;outline:none;user-select:none;-webkit-user-select:none}
.outpost-board__bar{display:flex;align-items:center;gap:6px;min-height:28px}
.outpost-board__bar h3{flex:1;min-width:0;margin:0;overflow:hidden;color:var(--canvas-ink);font-size:16px;font-weight:650;text-overflow:ellipsis;white-space:nowrap}
.outpost-board__seg{display:inline-flex;padding:2px;border:1px solid var(--canvas-line);border-radius:var(--canvas-radius-control)}
.outpost-board__seg button{height:22px;padding:0 8px;border:0;border-radius:calc(var(--canvas-radius-control) - 2px);background:transparent;color:var(--canvas-muted);font:inherit;font-size:11px;cursor:pointer}
.outpost-board__seg button[aria-pressed=true]{background:var(--canvas-fill);color:var(--canvas-ink)}
.outpost-board__bar .outpost-button{gap:6px;height:28px;padding:0 8px;font-size:13px}
.outpost-board__bar .outpost-button svg{width:14px;height:14px}
.outpost-board__zoom{min-width:40px;color:var(--canvas-muted);font-size:11px;font-variant-numeric:tabular-nums;text-align:center}
.outpost-board__viewport{position:relative;overflow:clip;background-image:radial-gradient(circle,var(--canvas-fill-soft) 0.8px,transparent 1px);touch-action:none;cursor:grab}
.outpost-board.is-panning .outpost-board__viewport{cursor:grabbing}
.outpost-board__world{position:absolute;top:0;left:0;transform-origin:0 0}
.outpost-board__layer{position:absolute;overflow:visible;pointer-events:none}
.outpost-board__layer .is-hit{pointer-events:stroke;cursor:pointer}
.outpost-board text{font-family:var(--canvas-sans)}
.outpost-board text.is-mono{font-family:var(--canvas-mono)}
.outpost-board.is-sketch text.is-hand{font-family:"Excalifont",var(--canvas-sans)}
.outpost-board__node{position:absolute;cursor:grab}
.outpost-board__node.is-dragging{z-index:3;cursor:grabbing}
.outpost-board__node.is-selected,.outpost-board__node.is-target{outline:1.5px solid var(--canvas-accent);outline-offset:6px;border-radius:10px}
.outpost-board__shape{position:absolute;inset:0;overflow:visible;pointer-events:none}
.outpost-board__label{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;padding:6px 12px;text-align:center;pointer-events:none}
.outpost-board__label strong{color:var(--canvas-ink);font-size:13px;font-weight:650;line-height:1.2}
.outpost-board__label small{color:var(--canvas-muted);font-size:11px;line-height:1.2}
.outpost-board.is-sketch .outpost-board__label strong,.outpost-board.is-sketch .outpost-board__label small{font-family:"Excalifont",var(--canvas-sans)}
.outpost-board.is-sketch .outpost-board__label strong{font-size:16px;font-weight:400}
.outpost-board.is-sketch .outpost-board__label small{font-size:13px}
.outpost-board__node.is-decision .outpost-board__label{padding:6px 22%}
.outpost-board.is-sketch .outpost-board__node.is-decision .outpost-board__label strong{font-size:13px}
.outpost-board__node.is-note .outpost-board__label{align-items:flex-start;justify-content:flex-start;padding:10px 12px;text-align:left}
.outpost-board__node.is-note .outpost-board__label strong{font-weight:500}
.outpost-board.is-sketch .outpost-board__node.is-note{transform:rotate(-1.2deg)}
.outpost-board__handle{position:absolute;top:50%;right:-6px;width:11px;height:11px;margin-top:-5.5px;border:1.5px solid var(--canvas-accent);border-radius:50%;background:var(--canvas-bg);cursor:crosshair}
.outpost-board__node textarea{position:absolute;inset:4px;z-index:2;padding:6px 8px;border:1px solid var(--canvas-accent);border-radius:var(--canvas-radius-control);background:var(--canvas-bg);color:var(--canvas-ink);font:inherit;font-size:13px;line-height:1.25;text-align:center;outline:none;resize:none}
.outpost-board__node.is-page textarea{bottom:auto;height:24px;padding:2px 8px;text-align:left}
.outpost-board__edge-label{fill:var(--canvas-muted);font-size:11px;text-anchor:middle;dominant-baseline:middle}
.outpost-board.is-sketch .outpost-board__edge-label{font-family:"Excalifont",var(--canvas-sans);font-size:13px}
.outpost-board__hint{display:flex;flex-wrap:wrap;gap:4px 14px;color:var(--canvas-faint);font-size:11px}
.outpost-board__changes{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:10px 12px;padding:10px 12px;border:1px solid var(--canvas-line);border-radius:var(--canvas-radius-surface);background:var(--canvas-fill-soft)}
.outpost-board__changes strong{color:var(--canvas-ink);font-size:13px;font-weight:650}
.outpost-board__changes ul{margin:4px 0 0;padding-left:16px;color:var(--canvas-soft);font-size:13px;line-height:1.5}
.outpost-board__changes > div:last-child{display:flex;flex-shrink:0;gap:6px}
`;

function classNames(...values) {
  return values.filter(Boolean).join(" ");
}

function seedFor(text) {
  let hash = 2166136261;
  for (const char of String(text)) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 2147483646) + 1;
}

function alpha(hex, amount) {
  if (!/^#[0-9a-f]{6}$/i.test(hex || "")) return hex;
  return `${hex}${Math.round(amount * 255).toString(16).padStart(2, "0")}`;
}

function edgeId(edge) {
  return `${edge.from}>${edge.to}`;
}

function boardColors(theme) {
  const light = theme.kind === "light";
  return {
    ink: theme.text.secondary,
    strong: theme.text.primary,
    muted: theme.text.tertiary,
    faint: theme.text.quaternary,
    line: light ? "rgba(22,22,22,0.3)" : "rgba(240,240,240,0.3)",
    soft: theme.fill.tertiary,
    card: light ? "#ffffff" : "#161616",
    bg: theme.bg.editor,
    accent: theme.accent.primary,
    category: theme.category,
  };
}

function toneColor(colors, tone) {
  return colors.category[TONE_COLORS[tone] || tone] || null;
}

/* ---------- Shape specs: one description, drawn sketchy or clean ---------- */

function roundedPath(x, y, w, h, radius) {
  const r = Math.min(radius, w / 2, h / 2);
  return `M${x + r} ${y} H${x + w - r} Q${x + w} ${y} ${x + w} ${y + r} V${y + h - r} Q${x + w} ${y + h} ${x + w - r} ${y + h} H${x + r} Q${x} ${y + h} ${x} ${y + h - r} V${y + r} Q${x} ${y} ${x + r} ${y} Z`;
}

function pointsPath(points, closed = false) {
  return `${points.map((point, index) => `${index ? "L" : "M"}${point[0]} ${point[1]}`).join(" ")}${closed ? " Z" : ""}`;
}

/** Quadratic path that passes through `through` at its midpoint. */
function throughPath(start, through, end) {
  const control = [2 * through[0] - (start[0] + end[0]) / 2, 2 * through[1] - (start[1] + end[1]) / 2];
  return `M${start[0]} ${start[1]} Q${control[0]} ${control[1]} ${end[0]} ${end[1]}`;
}

function drawText(spec, key) {
  return (
    <text
      key={key}
      x={spec.x}
      y={spec.y}
      fontSize={spec.size || 12}
      fill={spec.fill}
      fontWeight={spec.weight || 400}
      textAnchor={spec.anchor || "start"}
      dominantBaseline="middle"
      transform={spec.rotate ? `rotate(${spec.rotate} ${spec.x} ${spec.y})` : undefined}
      className={spec.mono ? "is-mono" : "is-hand"}
    >
      {spec.text}
    </text>
  );
}

function drawClean(spec, key) {
  const common = { stroke: spec.stroke || "none", strokeWidth: spec.width || 1.2, fill: spec.fill || "none", strokeDasharray: spec.dash ? "5 5" : undefined, strokeLinecap: "round", strokeLinejoin: "round" };
  if (spec.t === "rect") return <path key={key} d={roundedPath(spec.x, spec.y, spec.w, spec.h, spec.r ?? 6)} {...common} />;
  if (spec.t === "line") return <path key={key} d={pointsPath([[spec.x1, spec.y1], [spec.x2, spec.y2]])} {...common} fill="none" />;
  if (spec.t === "polyline") return <path key={key} d={pointsPath(spec.points)} {...common} fill="none" />;
  if (spec.t === "polygon") return <path key={key} d={pointsPath(spec.points, true)} {...common} />;
  if (spec.t === "circle") return <circle key={key} cx={spec.cx} cy={spec.cy} r={spec.d / 2} {...common} />;
  if (spec.t === "curve") return <path key={key} d={throughPath(...spec.points)} {...common} fill="none" />;
  return null;
}

function drawSketch(spec, key, seed) {
  const options = {
    seed,
    roughness: spec.roughness ?? 1.1,
    bowing: 0.8,
    stroke: spec.stroke || "none",
    strokeWidth: spec.width || 1.4,
    fill: spec.fill,
    fillStyle: spec.fillStyle || "solid",
    hachureGap: 6,
    hachureAngle: -41,
    fillWeight: 0.8,
    disableMultiStroke: spec.single,
  };
  let drawable = null;
  if (spec.t === "rect") drawable = spec.r ? generator.path(roundedPath(spec.x, spec.y, spec.w, spec.h, spec.r), options) : generator.rectangle(spec.x, spec.y, spec.w, spec.h, options);
  if (spec.t === "line") drawable = generator.line(spec.x1, spec.y1, spec.x2, spec.y2, options);
  if (spec.t === "polyline") drawable = generator.linearPath(spec.points, options);
  if (spec.t === "polygon") drawable = generator.polygon(spec.points, options);
  if (spec.t === "circle") drawable = generator.circle(spec.cx, spec.cy, spec.d, options);
  if (spec.t === "curve") drawable = generator.curve(spec.points, options);
  if (!drawable) return null;
  return (
    <g key={key}>
      {generator.toPaths(drawable).map((path, index) => (
        <path key={index} d={path.d} stroke={path.stroke} strokeWidth={path.strokeWidth} fill={path.fill || "none"} strokeDasharray={spec.dash && !path.fill ? "6 6" : undefined} strokeLinecap="round" />
      ))}
    </g>
  );
}

function drawSpecs(specs, look, seedKey) {
  return specs.filter(Boolean).map((spec, index) => {
    if (spec.t === "text") return drawText(spec, index);
    return look === "sketch" ? drawSketch(spec, index, seedFor(`${seedKey}:${index}`)) : drawClean(spec, index);
  });
}

/* ---------- Wireframe blocks for site map pages ---------- */

function normalizeBlock(block) {
  return typeof block === "string" ? { type: block } : block;
}

function pageHeight(blocks = []) {
  return PAGE_TOP + blocks.reduce((total, block) => total + (BLOCK_HEIGHT[normalizeBlock(block).type] || 20) + BLOCK_GAP, 0) + 4;
}

function blockSpecs(block, x, y, w, colors) {
  const line = colors.line;
  const soft = colors.soft;
  const accentFill = alpha(colors.accent, 0.22);
  const third = (w - 12) / 3;
  switch (block.type) {
    case "nav":
      return [{ t: "rect", x, y, w, h: 10, r: 3, stroke: line, fill: soft }, ...[0, 1, 2].map((index) => ({ t: "line", x1: x + w - 46 + index * 14, y1: y + 5, x2: x + w - 38 + index * 14, y2: y + 5, stroke: line }))];
    case "hero":
      return [
        { t: "rect", x, y, w, h: 48, r: 4, stroke: line, fill: soft },
        block.label ? { t: "text", x: x + 8, y: y + 13, text: block.label, size: 9.5, fill: colors.strong } : { t: "line", x1: x + 8, y1: y + 13, x2: x + w * 0.7, y2: y + 13, stroke: line },
        { t: "line", x1: x + 8, y1: y + 26, x2: x + w * 0.6, y2: y + 26, stroke: line },
        { t: "rect", x: x + 8, y: y + 33, w: 44, h: 9, r: 4.5, stroke: colors.accent, fill: accentFill },
      ];
    case "text":
      return [0, 1, 2].map((index) => ({ t: "line", x1: x, y1: y + 4 + index * 7, x2: x + w * (1 - index * 0.2), y2: y + 4 + index * 7, stroke: line }));
    case "cards":
      return [0, 1, 2].map((index) => ({ t: "rect", x: x + index * (third + 6), y, w: third, h: 34, r: 4, stroke: line, fill: soft }));
    case "form":
      return [
        { t: "rect", x, y, w, h: 10, r: 3, stroke: line },
        { t: "rect", x, y: y + 15, w, h: 10, r: 3, stroke: line },
        { t: "rect", x, y: y + 31, w: 78, h: 13, r: 6, stroke: colors.accent, fill: accentFill },
        block.label ? { t: "text", x: x + 39, y: y + 37.5, text: block.label, size: 8, fill: colors.strong, anchor: "middle" } : null,
      ];
    case "image":
      return [{ t: "rect", x, y, w, h: 38, r: 4, stroke: line }, { t: "line", x1: x, y1: y, x2: x + w, y2: y + 38, stroke: line }, { t: "line", x1: x + w, y1: y, x2: x, y2: y + 38, stroke: line }];
    case "table":
      return [
        { t: "rect", x, y, w, h: 36, r: 3, stroke: line },
        { t: "line", x1: x, y1: y + 12, x2: x + w, y2: y + 12, stroke: line },
        { t: "line", x1: x, y1: y + 24, x2: x + w, y2: y + 24, stroke: line },
        { t: "line", x1: x + w / 3, y1: y, x2: x + w / 3, y2: y + 36, stroke: line },
        { t: "line", x1: x + (2 * w) / 3, y1: y, x2: x + (2 * w) / 3, y2: y + 36, stroke: line },
      ];
    case "cta":
      return [
        { t: "rect", x: x + w / 2 - 38, y, w: 76, h: 16, r: 8, stroke: colors.accent, fill: accentFill },
        block.label ? { t: "text", x: x + w / 2, y: y + 8.5, text: block.label, size: 8.5, fill: colors.strong, anchor: "middle" } : null,
      ];
    case "footer":
      return [{ t: "rect", x, y, w, h: 10, r: 2, stroke: line, fill: soft }];
    case "list":
      return [0, 1, 2].flatMap((index) => [
        { t: "circle", cx: x + 4, cy: y + 4 + index * 10, d: 5, stroke: line, single: true },
        { t: "line", x1: x + 12, y1: y + 4 + index * 10, x2: x + w * (0.8 - index * 0.12), y2: y + 4 + index * 10, stroke: line },
      ]);
    case "pricing":
      return [0, 1, 2].map((index) => ({ t: "rect", x: x + index * (third + 6), y, w: third, h: 44, r: 4, stroke: index === 1 ? colors.accent : line, fill: index === 1 ? accentFill : soft }));
    case "chat":
      return [
        { t: "rect", x, y, w: w * 0.62, h: 12, r: 6, stroke: line, fill: soft },
        { t: "rect", x: x + w * 0.34, y: y + 16, w: w * 0.66, h: 12, r: 6, stroke: colors.accent, fill: accentFill },
        { t: "rect", x, y: y + 32, w: w * 0.5, h: 12, r: 6, stroke: line, fill: soft },
      ];
    default:
      return [{ t: "rect", x, y, w, h: 20, r: 3, stroke: line }];
  }
}

/** The page path as it fits beside the title in the browser bar: whole, shortened to its last segment, or dropped. */
function fittedPath(title, path, width) {
  const room = width - 44 - String(title).length * 7;
  const fits = (text) => text.length * 5.5 <= room;
  if (fits(path)) return path;
  const short = `…/${path.split("/").filter(Boolean).pop() || ""}`;
  return fits(short) ? short : "";
}

function nodeSpecs(item, colors, look) {
  const { w, h } = item;
  const tone = toneColor(colors, item.tone);
  const stroke = tone || colors.ink;
  const fill = tone ? alpha(tone, look === "sketch" ? 0.3 : 0.14) : look === "clean" ? colors.card : undefined;
  const fillStyle = "hachure";
  if (item.kind === "decision") return [{ t: "polygon", points: [[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]], stroke, fill, fillStyle }];
  if (item.kind === "terminal") return [{ t: "rect", x: 0, y: 0, w, h, r: h / 2, stroke, fill, fillStyle }];
  if (item.kind === "note") {
    const yellow = colors.category.yellow;
    return [{ t: "rect", x: 0, y: 0, w, h, r: 3, stroke: alpha(yellow, 0.9), fill: alpha(yellow, look === "sketch" ? 0.26 : 0.18), fillStyle: "solid" }];
  }
  if (item.kind === "page") {
    const specs = [
      { t: "rect", x: 0, y: 0, w, h, r: 8, stroke: colors.ink, fill: colors.card, fillStyle: "solid" },
      { t: "line", x1: 0, y1: 24, x2: w, y2: 24, stroke: colors.line },
      ...[9, 17, 25].map((cx) => ({ t: "circle", cx, cy: 12, d: 5, stroke: colors.line, single: true })),
      { t: "text", x: 35, y: 12.5, text: item.label, size: 12, fill: colors.strong, weight: look === "sketch" ? 400 : 600 },
      item.path ? { t: "text", x: w - 9, y: 12.5, text: fittedPath(item.label, item.path, w), size: 9, fill: colors.faint, anchor: "end", mono: true } : null,
    ];
    let y = PAGE_TOP;
    for (const raw of item.blocks || []) {
      const block = normalizeBlock(raw);
      specs.push(...blockSpecs(block, 10, y, w - 20, colors));
      y += (BLOCK_HEIGHT[block.type] || 20) + BLOCK_GAP;
    }
    return specs;
  }
  return [{ t: "rect", x: 0, y: 0, w, h, r: 10, stroke, fill, fillStyle }];
}

/* ---------- Layout ---------- */

function findBackEdges(nodes, edges) {
  const outgoing = new Map(nodes.map((node) => [node.id, []]));
  const incoming = new Map(nodes.map((node) => [node.id, 0]));
  edges.forEach((edge) => {
    outgoing.get(edge.from)?.push(edge);
    incoming.set(edge.to, (incoming.get(edge.to) || 0) + 1);
  });
  const state = new Map();
  const back = new Set();
  const visit = (id) => {
    state.set(id, 1);
    for (const edge of outgoing.get(id) || []) {
      const seen = state.get(edge.to);
      if (seen === 1) back.add(edgeId(edge));
      else if (!seen) visit(edge.to);
    }
    state.set(id, 2);
  };
  nodes.filter((node) => !incoming.get(node.id)).forEach((node) => state.get(node.id) || visit(node.id));
  nodes.forEach((node) => state.get(node.id) || visit(node.id));
  return back;
}

function baseLayout({ layout, direction, nodes, edges }) {
  if (layout === "matrix") {
    const [w, h] = [140, 50];
    const pos = {};
    nodes.forEach((node) => {
      const [ax, ay] = node.at || [0.5, 0.5];
      pos[node.id] = [MATRIX_PLOT.x + ax * MATRIX_PLOT.w - w / 2, MATRIX_PLOT.y + (1 - ay) * MATRIX_PLOT.h - h / 2];
    });
    return { pos, size: [w, h], back: new Set(), vertical: false, extent: { minX: 0, minY: 0, maxX: MATRIX_PLOT.x + MATRIX_PLOT.w + 16, maxY: MATRIX_PLOT.y + MATRIX_PLOT.h + 54 } };
  }
  const isSitemap = layout === "sitemap";
  const size = isSitemap ? [PAGE_WIDTH, Math.max(...nodes.map((node) => pageHeight(node.blocks)))] : [168, 60];
  const back = findBackEdges(nodes, edges);
  const result = computeDAGLayout({
    nodes,
    edges: edges.filter((edge) => !back.has(edgeId(edge)) && !edge.crossLink),
    direction,
    nodeWidth: size[0],
    nodeHeight: size[1],
    rankGap: isSitemap ? 60 : 76,
    nodeGap: 28,
    padding: 48,
  });
  const vertical = result.direction === "vertical";
  const cross = (rank) => (vertical ? rank.width : rank.height);
  const widest = Math.max(...result.ranks.map(cross));
  const byId = new Map(result.nodes.map((node) => [node.id, node]));
  const pos = {};
  result.ranks.forEach((rank) => {
    const shift = (widest - cross(rank)) / 2;
    rank.nodeIds.forEach((id) => {
      const node = byId.get(id);
      pos[id] = vertical ? [node.x + shift, node.y] : [node.x, node.y + shift];
    });
  });
  return { pos, size, back, vertical, extent: null };
}

function matrixQuadrantIndex(center) {
  const right = center[0] >= MATRIX_PLOT.x + MATRIX_PLOT.w / 2;
  const top = center[1] < MATRIX_PLOT.y + MATRIX_PLOT.h / 2;
  return (top ? 0 : 2) + (right ? 1 : 0);
}

/** Matrix cards take their quadrant's tone, so dragging a card recolors it. */
function matrixQuadrantTone(center, quadrants = []) {
  const quadrant = quadrants[matrixQuadrantIndex(center)];
  return typeof quadrant === "string" ? undefined : quadrant?.tone;
}

function matrixQuadrant(center, quadrants = []) {
  const index = matrixQuadrantIndex(center);
  const quadrant = quadrants[index];
  return typeof quadrant === "string" ? quadrant : quadrant?.label || ["Top left", "Top right", "Bottom left", "Bottom right"][index];
}

function buildScene({ nodes, edges, frames, layout, quadrants }, base, edits, dragging) {
  const removed = new Set(edits.removed);
  const items = [];
  const place = (id, fallback) => (dragging?.id === id ? [dragging.x, dragging.y] : edits.pos[id] || fallback);
  nodes.forEach((node) => {
    if (removed.has(node.id)) return;
    const [x, y] = place(node.id, base.pos[node.id] || [0, 0]);
    const kind = layout === "sitemap" ? "page" : node.shape || "box";
    const [w, h] = base.size;
    const tone = layout === "matrix" ? matrixQuadrantTone([x + w / 2, y + h / 2], quadrants) : node.tone;
    items.push({ ...node, kind, tone, label: edits.text[node.id] ?? node.label, x, y, w, h });
  });
  edits.notes.forEach((note) => {
    const [x, y] = place(note.id, note.at);
    items.push({ id: note.id, kind: "note", label: note.label, x, y, w: NOTE_SIZE[0], h: NOTE_SIZE[1], isNote: true });
  });
  const byId = new Map(items.map((item) => [item.id, item]));
  const lines = [
    ...edges.map((edge) => ({ ...edge, id: edgeId(edge), back: base.back.has(edgeId(edge)) })),
    ...edits.links.map((link) => ({ ...link, isLink: true })),
  ].filter((edge) => !removed.has(edge.id) && byId.has(edge.from) && byId.has(edge.to));
  const boxes = frames.map((frame) => {
    const members = items.filter((item) => item.frame === frame.id);
    if (!members.length) return null;
    const minX = Math.min(...members.map((item) => item.x)) - 18;
    const minY = Math.min(...members.map((item) => item.y)) - 34;
    const maxX = Math.max(...members.map((item) => item.x + item.w)) + 18;
    const maxY = Math.max(...members.map((item) => item.y + item.h)) + 18;
    return { ...frame, x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }).filter(Boolean);
  const centers = items.map(center);
  const middle = centers.length ? [(Math.min(...centers.map((point) => point[0])) + Math.max(...centers.map((point) => point[0]))) / 2, (Math.min(...centers.map((point) => point[1])) + Math.max(...centers.map((point) => point[1]))) / 2] : [0, 0];
  return { items, byId, lines, frames: boxes, middle };
}

function sceneBounds(scene, base) {
  // Curved links bulge past the boxes they join, so their bend points count toward the bounds.
  const bends = scene.lines.filter((line) => line.back || line.crossLink).map((line) => edgeGeometry(line, scene, base.vertical).through).map(([x, y]) => ({ x: x - 40, y: y - 12, w: 80, h: 24 }));
  const boxes = [...scene.items, ...scene.frames, ...bends];
  let minX = Math.min(...boxes.map((box) => box.x)) - 24;
  let minY = Math.min(...boxes.map((box) => box.y)) - 24;
  let maxX = Math.max(...boxes.map((box) => box.x + box.w)) + 24;
  let maxY = Math.max(...boxes.map((box) => box.y + box.h)) + 24;
  if (base.extent) {
    minX = Math.min(minX, base.extent.minX);
    minY = Math.min(minY, base.extent.minY);
    maxX = Math.max(maxX, base.extent.maxX);
    maxY = Math.max(maxY, base.extent.maxY);
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

/* ---------- Edges ---------- */

function center(item) {
  return [item.x + item.w / 2, item.y + item.h / 2];
}

/** Where a ray from the item's center toward `toward` leaves its outline, pushed out by `gap`. */
function clip(item, toward, gap = 4) {
  const [cx, cy] = center(item);
  const dx = toward[0] - cx;
  const dy = toward[1] - cy;
  const length = Math.hypot(dx, dy) || 1;
  const hw = item.w / 2;
  const hh = item.h / 2;
  const t = item.kind === "decision" ? 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh || 1) : Math.min(hw / Math.abs(dx || 1e-6), hh / Math.abs(dy || 1e-6));
  return [cx + dx * t + (dx / length) * gap, cy + dy * t + (dy / length) * gap];
}

function arrowHead(tip, from, size = 10) {
  const angle = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  const wing = (offset) => [tip[0] - size * Math.cos(angle + offset), tip[1] - size * Math.sin(angle + offset)];
  return [wing(0.45), tip, wing(-0.45)];
}

function edgeGeometry(edge, scene, vertical) {
  const from = scene.byId.get(edge.from);
  const to = scene.byId.get(edge.to);
  const a = center(from);
  const b = center(to);
  if (edge.crossLink) {
    // Links between pages in the same row dip below them instead of hiding behind their fills.
    const drop = vertical ? [0, 1] : [1, 0];
    const reach = Math.max(from.h, to.h) / 2 + 48;
    const through = [(a[0] + b[0]) / 2 + drop[0] * reach, (a[1] + b[1]) / 2 + drop[1] * reach];
    const start = clip(from, through);
    const end = clip(to, through);
    return { start, end, through, labelAt: through, hit: throughPath(start, through, end), head: arrowHead(end, through) };
  }
  if (edge.back) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const length = Math.hypot(dx, dy) || 1;
    let perp = [-dy / length, dx / length];
    // Loop back around the outside: toward the side the source sits on, away from the middle of the board.
    const side = vertical ? Math.sign(a[0] - scene.middle[0]) || 1 : Math.sign(a[1] - scene.middle[1]) || 1;
    if (Math.sign(vertical ? perp[0] : perp[1]) !== side) perp = [-perp[0], -perp[1]];
    const bend = Math.max(80, Math.min(200, length * 0.45));
    const through = [(a[0] + b[0]) / 2 + perp[0] * bend, (a[1] + b[1]) / 2 + perp[1] * bend];
    const start = clip(from, through);
    const end = clip(to, through);
    return { start, end, through, labelAt: through, hit: throughPath(start, through, end), head: arrowHead(end, through) };
  }
  const start = clip(from, b);
  const end = clip(to, a);
  const mid = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  return { start, end, through: null, labelAt: mid, hit: pointsPath([start, end]), head: arrowHead(end, start) };
}

function describeBoardChanges(board, edits) {
  const { nodes, edges, layout, quadrants } = board;
  const base = baseLayout(board);
  const scene = buildScene({ ...board, frames: [] }, base, edits, null);
  const original = new Map(nodes.map((node) => [node.id, node]));
  const labelOf = (id) => scene.byId.get(id)?.label || original.get(id)?.label || id;
  const removed = new Set(edits.removed);
  const changes = [];
  nodes.forEach((node) => {
    if (removed.has(node.id)) return;
    const text = edits.text[node.id];
    if (text !== undefined && text !== node.label) changes.push(`Renamed "${node.label}" to "${text}"`);
    if (layout === "matrix" && edits.pos[node.id]) {
      const item = scene.byId.get(node.id);
      const before = matrixQuadrant([base.pos[node.id][0] + item.w / 2, base.pos[node.id][1] + item.h / 2], quadrants);
      const after = matrixQuadrant(center(item), quadrants);
      if (before !== after) changes.push(`Moved "${labelOf(node.id)}" from ${before} to ${after}`);
    }
  });
  edits.notes.forEach((note) => {
    const item = scene.byId.get(note.id);
    if (!item) return;
    if (layout === "matrix") {
      changes.push(`Added a note in ${matrixQuadrant(center(item), quadrants)}: "${note.label}"`);
      return;
    }
    const nearest = scene.items.filter((other) => !other.isNote).sort((p, q) => Math.hypot(...center(p).map((v, i) => v - center(item)[i])) - Math.hypot(...center(q).map((v, i) => v - center(item)[i])))[0];
    changes.push(nearest ? `Added a note next to "${nearest.label}": "${note.label}"` : `Added a note: "${note.label}"`);
  });
  edits.links.forEach((link) => changes.push(`Connected "${labelOf(link.from)}" to "${labelOf(link.to)}"`));
  edits.removed.forEach((id) => {
    if (original.has(id)) changes.push(`Removed "${original.get(id).label}"`);
    else {
      const edge = edges.find((item) => edgeId(item) === id);
      if (edge && !removed.has(edge.from) && !removed.has(edge.to)) changes.push(`Removed the arrow from "${labelOf(edge.from)}" to "${labelOf(edge.to)}"`);
    }
  });
  return changes;
}

/* ---------- Icons ---------- */

function ExpandIcon() {
  return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" /></svg>;
}


function matrixSpecs(axes = {}, quadrants = [], colors) {
  const { x, y, w, h } = MATRIX_PLOT;
  const midX = x + w / 2;
  const midY = y + h / 2;
  const cells = [[x, y], [midX, y], [x, midY], [midX, midY]];
  const specs = cells.map(([cx, cy], index) => {
    const tone = toneColor(colors, quadrants[index]?.tone);
    return tone ? { t: "rect", x: cx, y: cy, w: w / 2, h: h / 2, r: 0, stroke: "none", fill: alpha(tone, 0.07), fillStyle: "solid", roughness: 0 } : null;
  });
  specs.push(
    { t: "rect", x, y, w, h, r: 14, stroke: colors.line, roughness: 0.7 },
    { t: "line", x1: midX, y1: y + 8, x2: midX, y2: y + h - 8, stroke: colors.line, dash: true, roughness: 0.6 },
    { t: "line", x1: x + 8, y1: midY, x2: x + w - 8, y2: midY, stroke: colors.line, dash: true, roughness: 0.6 },
  );
  const corners = [[x + 16, y + 22, "start"], [x + w - 16, y + 22, "end"], [x + 16, y + h - 20, "start"], [x + w - 16, y + h - 20, "end"]];
  quadrants.forEach((quadrant, index) => {
    const [qx, qy, anchor] = corners[index];
    const label = typeof quadrant === "string" ? quadrant : quadrant.label;
    const tone = toneColor(colors, quadrant?.tone);
    specs.push({ t: "text", x: qx, y: qy, text: label, size: 16, fill: tone || colors.faint, anchor });
  });
  if (axes.x) {
    specs.push(
      { t: "text", x: midX, y: y + h + 26, text: axes.x.label, size: 14, fill: colors.muted, anchor: "middle" },
      { t: "text", x, y: y + h + 26, text: axes.x.low || "Low", size: 12, fill: colors.faint },
      { t: "text", x: x + w, y: y + h + 26, text: axes.x.high || "High", size: 12, fill: colors.faint, anchor: "end" },
    );
  }
  if (axes.y) {
    specs.push(
      { t: "text", x: x - 30, y: midY, text: axes.y.label, size: 14, fill: colors.muted, anchor: "middle", rotate: -90 },
      { t: "text", x: x - 30, y: y + h - 10, text: axes.y.low || "Low", size: 12, fill: colors.faint, anchor: "start", rotate: -90 },
      { t: "text", x: x - 30, y: y + 10, text: axes.y.high || "High", size: 12, fill: colors.faint, anchor: "end", rotate: -90 },
    );
  }
  return specs;
}
function FitIcon() {
  return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" /></svg>;
}

/** Keeps a Board's edits in canvas state with the change list the agent reads. */
function useBoardState(id, board) {
  const [saved, setSaved] = useCanvasState(`board:${id}`, null);
  const edits = { ...EMPTY_EDITS, ...(saved?.edits || {}) };
  const savedRef = useRef(edits);
  savedRef.current = edits;
  const update = (change) => {
    const next = change(savedRef.current);
    savedRef.current = next;
    const empty = !Object.keys(next.pos).length && !Object.keys(next.text).length && !next.notes.length && !next.links.length && !next.removed.length;
    setSaved(empty ? null : { title: board.title || "", edits: next, changes: describeBoardChanges(board, next) });
  };
  return [edits, update];
}

/**
 * An editable diagram. `layout` picks the arrangement: "flow" (steps,
 * decisions, and branches, grouped by `frames`), "matrix" (a 2x2 with `axes`
 * and `quadrants`, nodes placed by `at: [x, y]` from 0 to 1), or "sitemap"
 * (pages drawn as wireframes from named `blocks`). Users drag, rename,
 * connect, annotate, and send their changes back to the agent.
 */
export function Board(props) {
  const { id, title, layout = "flow", direction = "vertical", nodes = [], edges = [], frames = [], axes, quadrants = [], look: initialLook = "sketch", style } = props;
  const theme = useHostTheme();
  const colors = useMemo(() => boardColors(theme), [theme.kind]);
  const dispatch = useCanvasAction();
  const board = { title, nodes, edges, frames, layout, direction, quadrants };
  const [edits, updateEdits] = useBoardState(id || title || "board", board);
  const [look, setLook] = useState(initialLook);
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(null);
  const [hovered, setHovered] = useState(null);
  const [gesture, setGesture] = useState(null);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState(null);
  const rootRef = useRef(null);
  const viewportRef = useRef(null);
  const boundsRef = useRef(null);

  const base = useMemo(() => baseLayout(board), [layout, direction, nodes, edges]);
  const dragging = gesture?.mode === "node" ? { id: gesture.id, x: gesture.x, y: gesture.y } : null;
  const scene = useMemo(() => buildScene(board, base, edits, dragging), [base, edits, dragging?.id, dragging?.x, dragging?.y, frames]);
  const liveBounds = useMemo(() => sceneBounds(scene, base), [scene, base]);
  if (!gesture || !boundsRef.current) boundsRef.current = liveBounds;
  const bounds = gesture ? boundsRef.current : liveBounds;
  const changes = useMemo(() => describeBoardChanges(board, edits), [edits, nodes, edges]);

  useEffect(() => {
    const element = rootRef.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);

  // The board fits the pane width and stops growing at a height that suits the pane, wider when the canvas is full screen.
  const paneWidth = width || 440;
  const maxHeight = paneWidth >= WIDE_PANE ? WIDE_MAX_HEIGHT : NARROW_MAX_HEIGHT;
  const fitZoom = Math.min(1, paneWidth / bounds.width, maxHeight / bounds.height);
  const fitView = { zoom: fitZoom, x: (paneWidth - bounds.width * fitZoom) / 2 - bounds.minX * fitZoom, y: -bounds.minY * fitZoom };
  const viewportHeight = Math.max(160, Math.ceil(bounds.height * fitZoom));
  const current = view || fitView;
  const currentRef = useRef(current);
  currentRef.current = current;

  const toWorld = (event) => {
    const rect = viewportRef.current.getBoundingClientRect();
    return [(event.clientX - rect.left - current.x) / current.zoom, (event.clientY - rect.top - current.y) / current.zoom];
  };

  const zoomBy = (factor, px = paneWidth / 2, py = viewportHeight / 2) => {
    const now = currentRef.current;
    const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, now.zoom * factor));
    const scale = zoom / now.zoom;
    setView({ zoom, x: px - (px - now.x) * scale, y: py - (py - now.y) * scale });
  };

  // Pinch and Cmd+scroll zoom around the pointer; plain scrolling still scrolls the canvas.
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return undefined;
    const onWheel = (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      zoomBy(Math.exp(-event.deltaY * 0.01), event.clientX - rect.left, event.clientY - rect.top);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [paneWidth, viewportHeight]);

  const clampMatrix = (x, y, w, h) => layout === "matrix"
    ? [Math.max(MATRIX_PLOT.x - w / 2, Math.min(MATRIX_PLOT.x + MATRIX_PLOT.w - w / 2, x)), Math.max(MATRIX_PLOT.y - h / 2, Math.min(MATRIX_PLOT.y + MATRIX_PLOT.h - h / 2, y))]
    : [x, y];

  const commitText = (itemId, value) => {
    const text = value.trim();
    setEditing(null);
    updateEdits((state) => {
      if (state.notes.some((note) => note.id === itemId)) {
        if (!text) return { ...state, notes: state.notes.filter((note) => note.id !== itemId) };
        return { ...state, notes: state.notes.map((note) => (note.id === itemId ? { ...note, label: text } : note)) };
      }
      const original = nodes.find((node) => node.id === itemId)?.label;
      const nextText = { ...state.text };
      if (!text || text === original) delete nextText[itemId];
      else nextText[itemId] = text;
      return { ...state, text: nextText };
    });
  };

  const addNote = (at) => {
    const noteId = `note-${Date.now().toString(36)}`;
    updateEdits((state) => ({ ...state, notes: [...state.notes, { id: noteId, label: "New note", at: [Math.round(at[0] - NOTE_SIZE[0] / 2), Math.round(at[1] - NOTE_SIZE[1] / 2)] }] }));
    setSelected({ type: "node", id: noteId });
    setEditing(noteId);
  };

  const removeSelected = () => {
    if (!selected) return;
    const { type, id: targetId } = selected;
    updateEdits((state) => {
      if (type === "node" && state.notes.some((note) => note.id === targetId)) {
        const pos = { ...state.pos };
        delete pos[targetId];
        return { ...state, pos, notes: state.notes.filter((note) => note.id !== targetId), links: state.links.filter((link) => link.from !== targetId && link.to !== targetId) };
      }
      if (type === "edge" && state.links.some((link) => link.id === targetId)) return { ...state, links: state.links.filter((link) => link.id !== targetId) };
      return { ...state, removed: [...new Set([...state.removed, targetId])] };
    });
    setSelected(null);
  };

  const onKeyDown = (event) => {
    if (event.target instanceof HTMLTextAreaElement) return;
    if ((event.key === "Backspace" || event.key === "Delete") && selected) {
      event.preventDefault();
      removeSelected();
    }
    if (event.key === "Escape") setSelected(null);
  };

  const startNodeDrag = (event, item) => {
    if (editing === item.id || event.button !== 0) return;
    event.stopPropagation();
    rootRef.current?.focus({ preventScroll: true });
    setSelected({ type: "node", id: item.id });
    const [wx, wy] = toWorld(event);
    setGesture({ mode: "node", id: item.id, dx: wx - item.x, dy: wy - item.y, x: item.x, y: item.y, w: item.w, h: item.h, moved: false });
  };

  const startConnect = (event, item) => {
    event.stopPropagation();
    setGesture({ mode: "connect", from: item.id, point: toWorld(event), target: null });
  };

  const onPointerDown = (event) => {
    if (event.button !== 0) return;
    rootRef.current?.focus({ preventScroll: true });
    setSelected(null);
    setGesture({ mode: "pan", startX: event.clientX, startY: event.clientY, view: current });
  };

  const onPointerMove = (event) => {
    if (!gesture) return;
    if (gesture.mode === "pan") {
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      if (Math.hypot(dx, dy) > 2) setView({ ...gesture.view, x: gesture.view.x + dx, y: gesture.view.y + dy });
    } else if (gesture.mode === "node") {
      const [wx, wy] = toWorld(event);
      const [x, y] = clampMatrix(wx - gesture.dx, wy - gesture.dy, gesture.w, gesture.h);
      setGesture({ ...gesture, x, y, moved: gesture.moved || Math.hypot(x - gesture.x, y - gesture.y) > 2 });
    } else if (gesture.mode === "connect") {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-node-id]")?.dataset.nodeId || null;
      setGesture({ ...gesture, point: toWorld(event), target: target !== gesture.from ? target : null });
    }
  };

  const onPointerUp = () => {
    if (gesture?.mode === "node" && gesture.moved) {
      updateEdits((state) => ({ ...state, pos: { ...state.pos, [gesture.id]: [Math.round(gesture.x), Math.round(gesture.y)] } }));
    }
    if (gesture?.mode === "connect" && gesture.target) {
      const exists = scene.lines.some((line) => line.from === gesture.from && line.to === gesture.target);
      if (!exists) updateEdits((state) => ({ ...state, links: [...state.links, { id: `link-${Date.now().toString(36)}`, from: gesture.from, to: gesture.target }] }));
    }
    setGesture(null);
  };

  // Drags listen on the window instead of capturing the pointer, so double-clicks still reach the node.
  const handlersRef = useRef({});
  handlersRef.current = { move: onPointerMove, up: onPointerUp };
  const gestureActive = Boolean(gesture);
  useEffect(() => {
    if (!gestureActive) return undefined;
    const move = (event) => handlersRef.current.move(event);
    const up = (event) => handlersRef.current.up(event);
    globalThis.addEventListener("pointermove", move);
    globalThis.addEventListener("pointerup", up);
    globalThis.addEventListener("pointercancel", up);
    return () => {
      globalThis.removeEventListener("pointermove", move);
      globalThis.removeEventListener("pointerup", up);
      globalThis.removeEventListener("pointercancel", up);
    };
  }, [gestureActive]);

  const sendChanges = () => {
    dispatch({ type: "send", prompt: `I edited the board "${title}":\n${changes.map((change) => `- ${change}`).join("\n")}\nUpdate the plan to match.` });
  };

  const margin = 800;
  const layerStyle = { left: bounds.minX - margin, top: bounds.minY - margin, width: bounds.width + margin * 2, height: bounds.height + margin * 2 };
  const viewBox = `${bounds.minX - margin} ${bounds.minY - margin} ${bounds.width + margin * 2} ${bounds.height + margin * 2}`;
  const isSelected = (type, itemId) => selected?.type === type && selected.id === itemId;

  return (
    <section ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown} className={classNames("outpost-board", `is-${look}`, gesture?.mode === "pan" && view && "is-panning")} aria-label={title} style={style}>
      <header className="outpost-board__bar">
        <h3>{title}</h3>
        <div className="outpost-board__seg" role="group" aria-label="Look">
          {["sketch", "clean"].map((option) => <button type="button" key={option} aria-pressed={look === option} onClick={() => setLook(option)}>{option === "sketch" ? "Sketch" : "Clean"}</button>)}
        </div>
        {view ? <button type="button" className="outpost-button is-ghost" aria-label="Fit to view" title="Fit to view" onClick={() => setView(null)}><FitIcon /></button> : null}
        {isPublic() ? null : <button type="button" className="outpost-button is-ghost" aria-label="Full screen" title="Full screen" onClick={() => dispatch({ type: "toggle-focus" })}><ExpandIcon /></button>}
      </header>
      <div
        ref={viewportRef}
        className="outpost-board__viewport"
        style={{ height: viewportHeight, backgroundSize: `${24 * current.zoom}px ${24 * current.zoom}px`, backgroundPosition: `${current.x}px ${current.y}px` }}
        onPointerDown={onPointerDown}
        onDoubleClick={(event) => {
          if (event.target === viewportRef.current) addNote(toWorld(event));
        }}
      >
        <div className="outpost-board__world" style={{ transform: `translate(${current.x}px, ${current.y}px) scale(${current.zoom})` }}>
          <svg className="outpost-board__layer" style={layerStyle} viewBox={viewBox} aria-hidden="true">
            {layout === "matrix" ? drawSpecs(matrixSpecs(axes, quadrants, colors), look, `${id}:axes`) : null}
            {scene.frames.map((frame) => (
              <g key={frame.id}>
                {drawSpecs([
                  { t: "rect", x: frame.x, y: frame.y, w: frame.w, h: frame.h, r: 16, stroke: colors.line, fill: alpha(toneColor(colors, frame.tone) || colors.category.gray, 0.05), roughness: 0.6 },
                  { t: "text", x: frame.x + 16, y: frame.y + 17, text: frame.label, size: 13, fill: colors.muted, weight: look === "sketch" ? 400 : 600 },
                ], look, `${id}:frame:${frame.id}`)}
              </g>
            ))}
            {scene.lines.map((line) => {
              const geometry = edgeGeometry(line, scene, base.vertical);
              const active = isSelected("edge", line.id);
              const stroke = active ? colors.accent : toneColor(colors, line.tone) || colors.ink;
              const specs = [
                geometry.through ? { t: "curve", points: [geometry.start, geometry.through, geometry.end], stroke, dash: line.dashed, roughness: 0.9 } : { t: "line", x1: geometry.start[0], y1: geometry.start[1], x2: geometry.end[0], y2: geometry.end[1], stroke, dash: line.dashed, roughness: 0.9 },
                { t: "polyline", points: geometry.head, stroke, roughness: 0.6 },
              ];
              return (
                <g key={line.id} onPointerDown={(event) => { event.stopPropagation(); rootRef.current?.focus({ preventScroll: true }); setSelected({ type: "edge", id: line.id }); }}>
                  <path className="is-hit" d={geometry.hit} stroke="transparent" strokeWidth={14} fill="none" />
                  {drawSpecs(specs, look, `${id}:edge:${line.id}`)}
                  {line.label ? <text className="outpost-board__edge-label" x={geometry.labelAt[0]} y={geometry.labelAt[1]} stroke={colors.bg} strokeWidth={6} paintOrder="stroke" strokeLinejoin="round">{line.label}</text> : null}
                </g>
              );
            })}
            {gesture?.mode === "connect" ? (() => {
              const from = scene.byId.get(gesture.from);
              const target = gesture.target ? scene.byId.get(gesture.target) : null;
              const end = target ? clip(target, center(from)) : gesture.point;
              const start = clip(from, end);
              return <path d={pointsPath([start, end])} stroke={colors.accent} strokeWidth={1.6} strokeDasharray="5 5" fill="none" />;
            })() : null}
          </svg>
          {scene.items.map((item) => (
            <div
              key={item.id}
              data-node-id={item.id}
              className={classNames("outpost-board__node", `is-${item.kind}`, isSelected("node", item.id) && "is-selected", gesture?.target === item.id && "is-target", dragging?.id === item.id && "is-dragging")}
              style={{ left: item.x, top: item.y, width: item.w, height: item.h }}
              onPointerDown={(event) => startNodeDrag(event, item)}
              onPointerEnter={() => setHovered(item.id)}
              onPointerLeave={() => setHovered((value) => (value === item.id ? null : value))}
              onDoubleClick={(event) => { event.stopPropagation(); setEditing(item.id); }}
            >
              <svg className="outpost-board__shape" viewBox={`0 0 ${item.w} ${item.h}`} aria-hidden="true">{drawSpecs(nodeSpecs(item, colors, look), look, `${id}:node:${item.id}`)}</svg>
              {item.kind !== "page" ? (
                <div className="outpost-board__label">
                  <strong>{item.label}</strong>
                  {item.detail ? <small>{item.detail}</small> : null}
                </div>
              ) : null}
              {editing === item.id ? (
                <textarea
                  ref={(element) => { if (element && document.activeElement !== element) { element.focus({ preventScroll: true }); element.select(); } }}
                  defaultValue={item.label}
                  aria-label={`Rename ${item.label}`}
                  onPointerDown={(event) => event.stopPropagation()}
                  onBlur={(event) => commitText(item.id, event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.blur(); }
                    if (event.key === "Escape") { event.preventDefault(); setEditing(null); }
                  }}
                />
              ) : null}
              {(hovered === item.id || isSelected("node", item.id)) && editing !== item.id && !gesture ? <span className="outpost-board__handle" title="Drag to connect" onPointerDown={(event) => startConnect(event, item)} /> : null}
            </div>
          ))}
        </div>
      </div>
      {changes.length
        ? <BoardChanges changes={changes} onSend={sendChanges} onReset={() => updateEdits(() => EMPTY_EDITS)} />
        : <div className="outpost-board__hint"><span>Drag to move</span><span>Double-click to rename or add a note</span><span>Drag the dot to connect</span><span>Pinch to zoom</span></div>}
    </section>
  );
}

function BoardChanges({ changes, onSend, onReset }) {
  const shown = changes.slice(0, 4);
  const more = changes.length - shown.length;
  return (
    <footer className="outpost-board__changes">
      <div>
        <strong>{changes.length === 1 ? "1 change for Outpost" : `${changes.length} changes for Outpost`}</strong>
        <ul>
          {shown.map((change) => <li key={change}>{change}</li>)}
          {more > 0 ? <li>{`${more} more`}</li> : null}
        </ul>
      </div>
      <div>
        <button type="button" className="outpost-button is-ghost" onClick={onReset}>Reset</button>
        {isPublic() ? null : <button type="button" className="outpost-button is-primary" onClick={onSend}>Send to Outpost</button>}
      </div>
    </footer>
  );
}
