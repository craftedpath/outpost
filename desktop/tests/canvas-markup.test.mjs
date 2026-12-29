import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createCanvasManager } from "../electron/canvases/canvas-manager.mjs";
import { cleanMarkupShape, describeMarkup, mergeMarkupShapes, resizedShape } from "../src/markup/markupModel.js";

const SOURCE = (value) => `
  import { H1, Stack, Stat } from "orbit/canvas";
  export default function Report() {
    return <Stack><H1>Report</H1><Stat label="Leads" value={${value}} /></Stack>;
  }
`;

function circle(id, updatedAt, extra = {}) {
  return { id, type: "ellipse", x: 10, y: 20, w: 120, h: 60, color: "#e03131", size: 2, seed: 7, updatedAt, ...extra };
}

test("markup shapes are sanitized and merged newest edit first, keeping erase tombstones", () => {
  assert.equal(cleanMarkupShape({ id: "x", type: "ellipse", updatedAt: 1 }), null);
  assert.equal(cleanMarkupShape({ ...circle("shape-1", 1), type: "script" }), null);
  assert.equal(cleanMarkupShape({ id: "shape-1", type: "text", x: 0, y: 0, w: 0, h: 0, text: "   ", updatedAt: 1 }), null);
  assert.equal(cleanMarkupShape({ ...circle("shape-1", 1), color: "url(javascript:1)" }).color, "ink");

  const first = mergeMarkupShapes([], [circle("shape-1", 10)]);
  assert.equal(first.changed.length, 1);
  const stale = mergeMarkupShapes(first.shapes, [circle("shape-1", 5, { w: 999 })]);
  assert.equal(stale.changed.length, 0);
  assert.equal(stale.shapes[0].w, 120);
  const erased = mergeMarkupShapes(first.shapes, [{ id: "shape-1", deleted: true, updatedAt: 20 }]);
  assert.equal(erased.shapes[0].deleted, true);
  assert.equal(mergeMarkupShapes(erased.shapes, [circle("shape-1", 15)]).changed.length, 0);

  const guarded = mergeMarkupShapes([circle("owned-1", 1, { author: "owner" })], [circle("owned-1", 2, { w: 1 }), circle("mine-01", 2)], {
    canWrite: (existing) => !existing || existing.author === "visitor-a",
    author: "visitor-a",
  });
  assert.deepEqual(guarded.changed.map((shape) => [shape.id, shape.author]), [["mine-01", "visitor-a"]]);
  assert.deepEqual(describeMarkup({ width: 480, shapes: guarded.shapes })[0], { type: "ellipse", box: { x: 10, y: 20, w: 120, h: 60 }, color: "#e03131" });
});

test("a rebuild starts clean markup and keeps the marked version to reopen", async () => {
  const rootDir = await mkdtemp(join(tmpdir(), "orbit-canvas-markup-"));
  try {
    const manager = createCanvasManager({ rootDir });
    const first = await manager.save({ id: "report", title: "Report", source: SOURCE(12) });
    assert.equal(first.version, 1);
    const marked = await manager.saveMarkup("report", { version: 1, width: 480, shapes: [circle("shape-1", 10)] });
    assert.equal(marked.width, 480);

    const second = await manager.save({ id: "report", title: "Report", source: SOURCE(14) });
    assert.equal(second.version, 2);
    const current = await manager.load("report");
    assert.equal(current.canvas.version, 2);
    assert.match(current.bundle, /14/);
    assert.deepEqual(current.versions.map((entry) => entry.version), [2, 1]);
    assert.deepEqual((await manager.markup("report")).shapes, []);

    const earlier = await manager.load("report", { version: 1 });
    assert.equal(earlier.canvas.viewingVersion, 1);
    assert.match(earlier.bundle, /12/);
    assert.equal((await manager.markup("report", { version: 1 })).shapes.length, 1);

    await manager.save({ id: "report", title: "Report", source: SOURCE(16) });
    const third = await manager.load("report");
    assert.deepEqual(third.versions.map((entry) => entry.version), [3, 1], "a version with no markup is replaced, not kept");
    await assert.rejects(() => manager.load("report", { version: 2 }), /no longer kept/);

    const erased = await manager.saveMarkup("report", { version: 1, shapes: [{ id: "shape-1", deleted: true, updatedAt: 20 }] });
    assert.equal(erased.width, null, "erasing every mark unlocks the width");
    await manager.remove("report");
    await assert.rejects(() => manager.load("report"));
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
});

test("selection handles resize boxes, scale pen strokes, and move arrow ends", () => {
  const box = { id: "box-0001", type: "rect", x: 10, y: 10, w: 100, h: 50, color: "ink", size: 2, seed: 1, updatedAt: 1 };
  assert.deepEqual(pick(resizedShape(box, "se", 20, 10)), { x: 10, y: 10, w: 120, h: 60 });
  assert.deepEqual(pick(resizedShape(box, "nw", -10, -10)), { x: 0, y: 0, w: 110, h: 60 });
  assert.deepEqual(pick(resizedShape(box, "e", -150, 0)), { x: -40, y: 10, w: 50, h: 50 }, "dragging past the opposite edge flips the frame");
  const kept = resizedShape(box, "se", 100, 0, { keepRatio: true });
  assert.equal(kept.w / kept.h, 2, "Shift keeps the proportions");
  const pen = { id: "pen-0001", type: "pen", points: [[0, 0], [10, 10]], color: "ink", size: 2, seed: 1, updatedAt: 1 };
  assert.deepEqual(resizedShape(pen, "se", 10, 10).points, [[0, 0], [20, 20]]);
  const arrow = { id: "arrow-001", type: "arrow", points: [[0, 0], [50, 50]], color: "ink", size: 2, seed: 1, updatedAt: 1 };
  assert.deepEqual(resizedShape(arrow, "end", 5, -5).points, [[0, 0], [55, 45]]);
});

test("text scales from its corners, growing the font with the frame", () => {
  const note = { id: "text-0001", type: "text", x: 10, y: 10, w: 100, h: 20, text: "Check", color: "ink", size: 2, seed: 1, updatedAt: 1 };
  const bigger = resizedShape(note, "se", 100, 0);
  assert.deepEqual([bigger.x, bigger.y, bigger.w, bigger.h, bigger.fontSize], [10, 10, 200, 40, 44], "corners keep the text's proportions");
  const fromTopLeft = resizedShape(note, "nw", 50, 0);
  assert.deepEqual([fromTopLeft.x + fromTopLeft.w, fromTopLeft.y + fromTopLeft.h], [110, 30], "the opposite corner stays put");
  assert.equal(cleanMarkupShape({ ...bigger }).fontSize, 44, "the scaled size survives saving");
  assert.equal(cleanMarkupShape({ ...note, fontSize: 9999 }).fontSize, 400);
});

function pick(shape) {
  return { x: shape.x, y: shape.y, w: shape.w, h: shape.h };
}

test("in the app the markup tools show only in the full-screen canvas view", async () => {
  const { readFile } = await import("node:fs/promises");
  const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
  const [app, view, canvas, board] = await Promise.all([read("../src/App.jsx"), read("../src/CanvasView.jsx"), read("../src/CanvasFrame.jsx"), read("../src/markup/markupBoard.js")]);
  assert.equal((app.match(/<CanvasInspector [^>]*markupTools=\{canvasFocus\} \/>/g) || []).length, 2, "the side panel and the code pane draw only in full screen");
  assert.match(view, /export function CanvasInspector\(\{ canvas, onCanvasAction, markupTools = true \}\)/, "the full-page Canvases view keeps the tools");
  assert.match(canvas, /canDraw: canDrawRef\.current,/, "the board starts with the current setting");
  assert.match(canvas, /boardRef\.current\?\.setCanDraw\(canDraw\);/, "toggling full screen updates the board without rebuilding it");
  assert.match(board, /if \(!state\.canDraw\) \{\s*setEditing\(false\);\s*setSelection\(\[\]\);\s*\}/, "leaving full screen drops the tool and any selection");
  assert.match(board, /rail\.hidden = !state\.canDraw;/, "the rail hides without drawing");
});
