import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
const canvasSdk = await readFile(new URL("../electron/canvases/canvas-sdk.jsx", import.meta.url), "utf8");
const terminal = await readFile(new URL("../src/CodeTerminalPanel.jsx", import.meta.url), "utf8");
const root = styles.match(/:root \{[\s\S]*?\n\}/)?.[0] || "";
const rest = styles.slice(styles.indexOf(root) + root.length);

test("Outpost chrome is an eight-size type ladder with four weights", () => {
  assert.match(root, /--type-badge: 9px/, "badge counts only");
  assert.match(root, /--type-caption: 11px/);
  assert.match(root, /--type-body: 13px/);
  assert.match(root, /--type-prose: 15px/);
  assert.match(root, /--type-title: 16px/);
  assert.match(root, /--type-heading: 18px/);
  assert.match(root, /--type-display: 22px/);
  assert.match(root, /--type-page: 30px/);
  assert.match(root, /--weight-regular: 400/);
  assert.match(root, /--weight-medium: 500/);
  assert.match(root, /--weight-semibold: 650/);
  assert.match(root, /--weight-bold: 700/);
});

test("legacy --text-* names alias onto the type ladder", () => {
  assert.match(root, /--text-badge: var\(--type-badge\)/);
  assert.match(root, /--text-micro: var\(--type-caption\)/);
  assert.match(root, /--text-meta: var\(--type-caption\)/);
  assert.match(root, /--text-label: var\(--type-body\)/);
  assert.match(root, /--text-body: var\(--type-body\)/);
  assert.match(root, /--text-input: var\(--type-body\)/);
  assert.match(root, /--text-prose: var\(--type-prose\)/);
  assert.match(root, /--text-hero: var\(--type-display\)/);
  assert.match(root, /--text-code: var\(--type-body\)/);
  assert.match(root, /--text-cite: var\(--type-caption\)/);
});

test("chrome CSS does not hardcode font-size or numeric font-weight outside :root", () => {
  assert.doesNotMatch(rest, /font-size:\s*[0-9.]+px/);
  assert.doesNotMatch(rest, /font-weight:\s*[0-9]+/);
  assert.doesNotMatch(rest, /font:\s*[0-9]+ /);
});

test("sidebar rails and matching rows share the global --radius token", () => {
  assert.match(root, /--radius: 8px/);
  assert.match(root, /--br: var\(--radius\)/);
  assert.match(styles, /\.sidebar-rail \{[^}]*border-radius: var\(--radius\)/);
  assert.match(styles, /\.bot-row, \.bot-thread \{ border-radius: var\(--radius\)/);
  assert.match(styles, /\.codebase-row \{[^}]*border-radius: var\(--radius\)/);
  assert.match(styles, /\.codebase-thread \{[^}]*border-radius: var\(--radius\)/);
  assert.match(styles, /\.workspace-project-row \{[^}]*border-radius: var\(--radius\)/);
  assert.match(styles, /\.sidebar-foot__item \{[^}]*border-radius: var\(--radius\)/);
  assert.match(styles, /\.sidebar-mode-tabs button \{[^}]*border-radius: var\(--radius\)/);
  assert.doesNotMatch(styles, /\.sidebar-rail \{[^}]*border-radius: 1?4px/);
});

test("sidebar does not remap type tokens", () => {
  const sidebarRule = styles.match(/\n\.sidebar\s*\{([^}]*)\}/)?.[1] || "";
  assert.doesNotMatch(sidebarRule, /--text-/);
  assert.doesNotMatch(sidebarRule, /--type-/);
});

test("Terminal, Changes, and documents consume the body and page rungs", () => {
  assert.match(terminal, /getPropertyValue\("--font-mono"\)/, "the canvas terminal resolves the mono token to a real font stack");
  assert.match(terminal, /fontFamily: terminalFontFamily\(host\)/);
  assert.match(terminal, /fontSize: 13/);
  assert.match(styles, /\.code-changes__editor \{[^}]*font-size: var\(--text-body\)/);
  assert.match(styles, /\.code-changes__diff \{[^}]*font-size: var\(--text-body\)/);
  assert.match(styles, /\.workspace-document-canvas h1 \{[^}]*font-size: var\(--text-page\)/);
  assert.match(styles, /\.workspace-document-canvas h2 \{[^}]*font-size: var\(--text-display\)/);
  assert.match(styles, /\.workspace-document-canvas h3 \{[^}]*font-size: var\(--text-heading\)/);
  assert.match(styles, /\.activity-stack__summary \{[^}]*line-height: 1\.2;/);
});

test("canvases use the same seven sizes as px", () => {
  const sizes = [...canvasSdk.matchAll(/font-size:([0-9.]+)px/g)].map((match) => Number(match[1]));
  const allowed = new Set([11, 13, 16, 18, 22]);
  for (const size of sizes) {
    assert.ok(allowed.has(size), `canvas font-size ${size}px is off the type ladder`);
  }
  assert.doesNotMatch(canvasSdk, /font-size:10px/);
  assert.doesNotMatch(canvasSdk, /font-size:12px/);
  assert.match(canvasSdk, /font-size:13px/);
  assert.match(canvasSdk, /font-size:11px/);
});

test("canvas surfaces and controls share two radius variables", () => {
  assert.match(canvasSdk, /--canvas-radius-surface:11px;/);
  assert.match(canvasSdk, /--canvas-radius-control:8px;/);
  assert.match(canvasSdk, /\.outpost-card\{[^}]*border-radius:var\(--canvas-radius-surface\)/);
  assert.match(canvasSdk, /\.outpost-button,\.outpost-icon-button\{[^}]*border-radius:var\(--canvas-radius-control\)/);
  assert.doesNotMatch(canvasSdk, /border-radius:(11|8)px/, "surface and control radii go through the shared variables");
  assert.match(canvasSdk, /canvasRadius = \{[^}]*control: 8, surface: 11/);
});
