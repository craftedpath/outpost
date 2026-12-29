import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile } from "node:fs/promises";
import { cssTimeMs, scheduleMotionExit } from "../src/motionTiming.js";
import { matrixDotDelay, matrixDotIsGap, MATRIX_CYCLE_MS } from "../src/motionMatrix.js";
import { smartPopupPosition } from "../src/popupPlacement.js";

function clock({ duration = "150ms", reduced = false } = {}) {
  let now = 0;
  const pending = new Map();
  const listeners = new Set();
  const media = {
    matches: reduced,
    addEventListener: (name, listener) => listeners.add(listener),
    removeEventListener: (name, listener) => listeners.delete(listener),
  };
  return {
    pending,
    listeners,
    document: { documentElement: {} },
    matchMedia: () => media,
    getComputedStyle: () => ({ getPropertyValue: () => duration }),
    setTimeout(callback, delay) { const id = Symbol(); pending.set(id, { at: now + delay, callback }); return id; },
    clearTimeout: (id) => pending.delete(id),
    advance(ms) { now += ms; for (const [id, timer] of pending) if (timer.at <= now) { pending.delete(id); timer.callback(); } },
    reduce() { media.matches = true; for (const listener of [...listeners]) listener(media); },
  };
}

test("motion cleanup reads CSS seconds and milliseconds without inventing a fallback delay", () => {
  assert.equal(cssTimeMs(" 150ms "), 150);
  assert.equal(cssTimeMs("0.35s"), 350);
  for (const invalid of ["", "auto", "-1s", "150"]) assert.equal(cssTimeMs(invalid), 0);
});

test("closing content remains mounted until its CSS duration elapses", () => {
  const environment = clock({ duration: "0.35s" });
  let calls = 0;
  scheduleMotionExit(() => calls++, "--panel-close-dur", environment);
  environment.advance(349);
  assert.equal(calls, 0);
  environment.advance(1);
  assert.equal(calls, 1);
  assert.equal(environment.pending.size, 0);
  assert.equal(environment.listeners.size, 0);
});

test("reopening or unmounting cancels the old close callback", () => {
  const environment = clock();
  let calls = 0;
  const cancel = scheduleMotionExit(() => calls++, "--modal-close-dur", environment);
  environment.advance(75);
  cancel();
  environment.advance(1000);
  assert.equal(calls, 0);
  assert.equal(environment.pending.size, 0);
  assert.equal(environment.listeners.size, 0);
});

test("reduced motion and zero durations unmount immediately without leaving timers", () => {
  for (const options of [{ reduced: true }, { duration: "0ms" }, { duration: "" }]) {
    const environment = clock(options);
    let calls = 0;
    scheduleMotionExit(() => calls++, "--modal-close-dur", environment);
    assert.equal(calls, 1);
    assert.equal(environment.pending.size, 0);
    assert.equal(environment.listeners.size, 0);
  }
});

test("enabling reduced motion during an exit finishes it exactly once", () => {
  const environment = clock();
  let calls = 0;
  scheduleMotionExit(() => calls++, "--modal-close-dur", environment);
  environment.advance(50);
  environment.reduce();
  environment.advance(1000);
  assert.equal(calls, 1);
  assert.equal(environment.pending.size, 0);
  assert.equal(environment.listeners.size, 0);
});

test("popup origins follow a flipped placement and alignment", () => {
  const trigger = { left: 100, right: 180, top: 650, bottom: 680, width: 80 };
  const popup = { width: 200, height: 220 };
  const viewport = { viewportWidth: 900, viewportHeight: 720 };
  assert.equal(smartPopupPosition(trigger, popup, { ...viewport, placement: "bottom-start" }).transformOrigin, "bottom left");
  assert.equal(smartPopupPosition({ ...trigger, top: 10, bottom: 40 }, popup, { ...viewport, placement: "top-end" }).transformOrigin, "top right");
});

const bundle = await build({
  entryPoints: [new URL("../src/Motion.jsx", import.meta.url).pathname],
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  external: ["react", "react/*"],
});
const module = { exports: {} };
runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: createRequire(import.meta.url) });
const { MotionPresence, MotionSurface, MotionToggle, MotionTabs, MotionMatrix } = module.exports;

test("closed presence adds no wrappers or focus targets on initial render", () => {
  assert.equal(renderToStaticMarkup(createElement(MotionPresence, null, false)), "");
  const markup = renderToStaticMarkup(createElement(MotionPresence, null, createElement(MotionSurface, { variant: "modal", role: "dialog" }, "Content")));
  assert.match(markup, /t-modal is-open/);
  assert.doesNotMatch(markup, /inert|aria-hidden/);
  assert.equal((markup.match(/<div/g) || []).length, 1);
});

test("switches expose the live state and never play their return animation on mount", () => {
  const markup = renderToStaticMarkup(createElement(MotionToggle, { className: "toggle is-on", "aria-label": "Notifications", "aria-pressed": true }));
  assert.match(markup, /role="switch"/);
  assert.match(markup, /aria-checked="true"/);
  assert.match(markup, /data-on="true"/);
  assert.doesNotMatch(markup, /is-init|aria-pressed/);
});

test("every on switch uses the accent color from the shared toggle tokens", async () => {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(styles, /--toggle-on: var\(--accent\);/);
  assert.match(styles, /--toggle-on-thumb: var\(--accent-ink\);/);
  assert.match(styles, /\.toggle\.is-on \{ background: var\(--toggle-on\); \}/);
  assert.match(styles, /\.toggle\.is-on span \{[^}]*background: var\(--toggle-on-thumb\);/);
  assert.doesNotMatch(styles, /\.routine-editor \.toggle\.is-on/);
});

test("large surfaces keep motion on transform and opacity", async () => {
  const css = await readFile(new URL("../src/motion.css", import.meta.url), "utf8");
  const panel = css.slice(css.indexOf(".t-panel-slide {"), css.indexOf(".t-icon-swap"));
  const toast = css.slice(css.indexOf(".t-toast {"), css.indexOf(".t-toggle {"));
  const accordion = css.slice(css.indexOf(".t-acc-panel-inner {"), css.indexOf(".t-acc-chevron {"));
  for (const block of [panel, toast, accordion]) {
    assert.match(block, /transition:/);
    assert.doesNotMatch(block, /filter|will-change/);
  }
});

test("sliding tabs preserve their labels and accessible selection", async () => {
  const markup = renderToStaticMarkup(createElement(MotionTabs, { role: "tablist" },
    createElement("button", { role: "tab", "aria-selected": true }, "General"),
    createElement("button", { role: "tab", "aria-selected": false }, "Skills"),
  ));
  assert.match(markup, /t-tabs-pill" aria-hidden="true"/);
  assert.equal((markup.match(/role="tab"/g) || []).length, 2);
  assert.match(markup, /aria-selected="true" class=" t-tab">General/);
  const motion = await readFile(new URL("../src/Motion.jsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/motion.css", import.meta.url), "utf8");
  assert.match(motion, /translate\(\$\{tab\.offsetLeft\}px, \$\{tab\.offsetTop\}px\)/);
  assert.match(css, /height\s+var\(--tabs-dur\) var\(--tabs-ease\)/);
});

test("matrix loaders assign scan, orbit, and pulse delays to sixteen dots", () => {
  assert.equal(matrixDotDelay(0, "scan"), 0);
  assert.equal(matrixDotDelay(3, "scan"), 3 * (MATRIX_CYCLE_MS / 10));
  assert.equal(matrixDotDelay(1, "orbit"), 0);
  assert.equal(matrixDotDelay(4, "orbit"), 7 * (MATRIX_CYCLE_MS / 8));
  assert.equal(matrixDotDelay(5, "orbit"), null);
  assert.equal(matrixDotDelay(5, "pulse"), 0);
  assert.equal(matrixDotDelay(0, "pulse"), MATRIX_CYCLE_MS * 0.16);
  assert.equal(matrixDotIsGap(0, true), true);
  assert.equal(matrixDotIsGap(1, true), false);
  const markup = renderToStaticMarkup(createElement(MotionMatrix, { variant: "orbit", "aria-label": "Working" }));
  assert.match(markup, /class="t-matrix" data-variant="orbit"/);
  assert.equal((markup.match(/<i/g) || []).length, 16);
  assert.match(markup, /class="is-steady"/);
  assert.match(markup, /--d:0/);
});

test("the logo pulses from its door while work runs, and the phone draws the same one", async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
  const [mark, css, phone] = await Promise.all([read("../src/DomeMark.jsx"), read("../src/styles.css"), read("../../iOS/src/components/DomeMark.tsx")]);
  const desktopTiles = await import("../src/domeTiles.js");
  const phoneTiles = await import("../../iOS/src/lib/domeTiles.ts");
  assert.deepEqual({ ...phoneTiles }, { ...desktopTiles }, "both apps draw one logo");
  for (const waves of Object.values(desktopTiles.DOME_WAVES)) {
    const first = waves.reduce((soonest, wave) => (wave.delay < soonest.delay ? wave : soonest));
    assert.equal(first.door, true, "the door lights first");
    assert.ok(waves.length < 32, "tiles animate in shared waves, not one by one");
    assert.ok(waves.every((wave) => wave.delay < desktopTiles.PULSE_MS / 2), "every wave lands within half a pulse");
  }
  assert.match(mark, /animationDelay: `\$\{wave\.delay\}ms`/);
  assert.deepEqual([...css.matchAll(/animation: dome-mark-(?:dome|door) (\d+)ms/g)].map((match) => Number(match[1])), [desktopTiles.PULSE_MS, desktopTiles.PULSE_MS]);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.dome-mark\.is-working \.dome-mark__dome, \.dome-mark\.is-working \.dome-mark__door \{ animation: none; \}/);
  assert.match(phone, /const animate = working && !reduced;/);
});

test("the app icons are drawn from the logo's tiles", async () => {
  const { DOME_WAVES } = await import("../src/domeTiles.js");
  const corners = (paths) => paths.map((d) => d.match(/-?[\d.]+/g).map(Number));
  const logo = corners(DOME_WAVES.small.flatMap((wave) => wave.tiles.map((tile) => tile.d)));
  const xs = logo.flatMap((tile) => tile.filter((_, index) => index % 2 === 0));
  const scale = (512 * 0.78) / (Math.max(...xs) - Math.min(...xs));
  for (const name of ["app-icon", "app-icon-light"]) {
    const svg = await readFile(new URL(`../src/assets/${name}.svg`, import.meta.url), "utf8");
    const icon = corners([...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]));
    assert.equal(icon.length, logo.length, `${name}: run scripts/make-icons.py after changing the tiles`);
    icon.forEach((tile, index) => tile.forEach((value, corner) => {
      const moved = (logo[index][corner] - logo[index][corner % 2]) * scale;
      assert.ok(Math.abs(value - tile[corner % 2] - moved) < 0.2, `${name}: run scripts/make-icons.py after changing the tiles`);
    }));
  }
});

test("the iPhone widget draws the logo's small layout", async () => {
  const tiles = await readFile(new URL("../src/domeTiles.js", import.meta.url), "utf8");
  const widget = await readFile(new URL("../../iOS/native/Widget.swift", import.meta.url), "utf8");
  const [, rows, door, gap] = tiles.match(/small: \{ rows: ([\d.]+), door: ([\d.]+), gap: ([\d.]+) \}/);
  const [, floor] = tiles.match(/const FLOOR = (-[\d.]+);/);
  const [, arch] = tiles.match(/const arch = (-[\d.]+);/);
  assert.ok(widget.includes(`let floor = ${floor}, rows = ${rows}, half = ${door}, gap = ${gap}, arch = ${arch}`));
  assert.doesNotMatch(widget, /OrbitMark/);
});
