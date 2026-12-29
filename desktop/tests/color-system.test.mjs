import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

function lin(channel) {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(hex) {
  const value = hex.replace("#", "");
  const rgb = value.length === 3
    ? value.split("").map((digit) => digit + digit).join("")
    : value;
  const r = Number.parseInt(rgb.slice(0, 2), 16);
  const g = Number.parseInt(rgb.slice(2, 4), 16);
  const b = Number.parseInt(rgb.slice(4, 6), 16);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(foreground, background) {
  const high = Math.max(luminance(foreground), luminance(background));
  const low = Math.min(luminance(foreground), luminance(background));
  return (high + 0.05) / (low + 0.05);
}

function rgb(hex) {
  const value = hex.replace("#", "");
  return {
    r: Number.parseInt(value.slice(0, 2), 16),
    g: Number.parseInt(value.slice(2, 4), 16),
    b: Number.parseInt(value.slice(4, 6), 16),
  };
}

function channelSpread(hex) {
  const { r, g, b } = rgb(hex);
  return Math.max(r, g, b) - Math.min(r, g, b);
}

function isTrueNeutral(hex) {
  return channelSpread(hex) === 0;
}

const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
const canvasSdk = await readFile(new URL("../electron/canvases/canvas-sdk.jsx", import.meta.url), "utf8");
const terminal = await readFile(new URL("../src/CodeTerminalPanel.jsx", import.meta.url), "utf8");
const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
const indexHtml = await readFile(new URL("../index.html", import.meta.url), "utf8");

const FLOOR = "#0c0c0c";
const TINT = "#f0f0f0";
const INK = "#f0f0f0";
const INK_SOFT = "#cecece";
const MUTED = "#adadad";
const QUIET = "#888888";
const PAPER = "#efefef";
const DOCUMENT_INK = "#252525";
const DOCUMENT_MUTED = "#767676";

test("Outpost chrome is a Material-style elevation stack on one charcoal base", () => {
  assert.match(styles, /--surface-base: #0c0c0c/);
  assert.match(styles, /--surface-tint: #f0f0f0/);
  assert.match(styles, /--surface-0: var\(--surface-base\)/);
  assert.match(styles, /--surface-1: color-mix\(in srgb, var\(--surface-tint\) 9%, var\(--surface-base\)\)/);
  assert.match(styles, /--surface-2: color-mix\(in srgb, var\(--surface-tint\) 16%, var\(--surface-base\)\)/);
  assert.match(styles, /--surface-3: color-mix\(in srgb, var\(--surface-tint\) 22%, var\(--surface-base\)\)/);
  assert.match(styles, /--surface-4: color-mix\(in srgb, var\(--surface-tint\) 26%, var\(--surface-base\)\)/);
  assert.match(styles, /--surface-5: color-mix\(in srgb, var\(--surface-tint\) 30%, var\(--surface-base\)\)/);
  assert.match(styles, /--bg: var\(--surface-0\)/);
  assert.match(styles, /--surface: var\(--surface-0\)/);
  assert.match(styles, /--sidebar: var\(--surface-1\)/);
  assert.match(styles, /--surface-raised: var\(--surface-2\)/);
  assert.match(styles, /--surface-popup: color-mix\(in srgb, var\(--surface-tint\) 12%, var\(--surface-base\)\)/);
  assert.match(styles, /--surface-input: var\(--surface-4\)/);
  assert.match(styles, /--surface-modal: color-mix\(in srgb, var\(--surface-tint\) 6%, var\(--surface-base\)\)/);
});

test("modals sit below their input wells, not on the lightest elevation", () => {
  assert.match(styles, /\.popup \{[^}]*background: var\(--surface-modal\)/);
  assert.match(styles, /\.create-modal \{[^}]*background: var\(--surface-modal\)/);
  assert.doesNotMatch(styles, /\.popup \{[^}]*background: var\(--surface-5\)/);
  assert.match(styles, /\.popup \{[^}]*border: 0; border-radius: var\(--radius-md\);/);
  assert.match(styles, /\.create-modal \{[^}]*border: 0; border-radius: var\(--radius-md\);/);
  assert.match(styles, /--backdrop: rgba\(4, 5, 4, 0\.62\);/);
  assert.match(styles, /\.popup-backdrop \{[^}]*background: var\(--backdrop\)/);
  assert.doesNotMatch(styles, /\.popup__close \{[^}]*rgba\(23,24,21/);
});

test("chrome and document neutrals are true gray, not cool slate or cream", () => {
  for (const hex of [FLOOR, TINT, INK, INK_SOFT, MUTED, QUIET, PAPER, DOCUMENT_INK, DOCUMENT_MUTED, "#e6e6e6", "#181818", "#595959"]) {
    assert.ok(isTrueNeutral(hex), `${hex} should be true gray`);
  }
  assert.match(styles, /--inverse: #e6e6e6/);
  assert.match(styles, /--on-inverse: #181818/);
  assert.match(styles, /--on-inverse-muted: #595959/);
  assert.match(styles, /--document-paper: #efefef/);
  assert.match(styles, /--document-ink: #252525/);
  assert.match(styles, /--document-muted: #767676/);
  assert.doesNotMatch(styles, /--surface-tint: #eef0f4/);
  assert.doesNotMatch(styles, /--surface-tint: #f4f1ea/);
  assert.doesNotMatch(styles, /--surface-base: #0b0c0e/);
  assert.doesNotMatch(styles, /--surface-base: #0c0d0b/);
  assert.doesNotMatch(styles, /--document-paper: #f1efe8/);
});

test("ink on the floor layer meets WCAG AA, and body ink meets AAA", () => {
  assert.ok(contrast(INK, FLOOR) >= 12, "primary ink is AAA on surface-0");
  assert.ok(contrast(INK_SOFT, FLOOR) >= 7, "secondary ink is AAA on surface-0");
  assert.ok(contrast(MUTED, FLOOR) >= 4.5, "captions meet AA on surface-0");
  assert.ok(contrast(QUIET, FLOOR) >= 4.5, "quiet chrome still meets AA on surface-0");
  assert.match(styles, /--ink: #f0f0f0/);
  assert.match(styles, /--ink-soft: #cecece/);
  assert.match(styles, /--muted: #adadad/);
  assert.match(styles, /--quiet: #888888/);
});

test("state layers and hairlines are ink overlays, not one-off white rgba", () => {
  assert.match(styles, /--fill-quiet: color-mix\(in srgb, var\(--ink\) 4%, transparent\)/);
  assert.match(styles, /--fill: color-mix\(in srgb, var\(--ink\) 8%, transparent\)/);
  assert.match(styles, /--fill-strong: color-mix\(in srgb, var\(--ink\) 12%, transparent\)/);
  assert.match(styles, /--ring: color-mix\(in srgb, var\(--ink\) 32%, transparent\)/);
  assert.match(styles, /--line: color-mix\(in srgb, var\(--ink\) 14%, transparent\)/);
  assert.match(styles, /--line-strong: var\(--line\)/);
  assert.doesNotMatch(styles, /rgba\(\s*255\s*,\s*255\s*,\s*255/);
});

test("styles.css does not mint charcoal hex outside the token block", () => {
  const root = styles.match(/:root \{[\s\S]*?\n\}/)?.[0] || "";
  // Outpost Browser's light theme is the other token block.
  const light = styles.match(/:root\[data-theme="light"\] \{[\s\S]*?\n\}/)?.[0] || "";
  const rest = styles.slice(styles.indexOf(root) + root.length).replace(light, "");
  assert.doesNotMatch(rest.replace(/#000\b/g, ""), /#[0-9a-fA-F]{3,8}\b/);
});

test("application Settings occupies the Work/Code sidebar, not a modal", () => {
  assert.doesNotMatch(styles, /\.app-settings-popup/);
  assert.match(styles, /\.app-settings-nav \{[^}]*flex: 1/);
  assert.doesNotMatch(styles, /\.app-settings-nav \{[^}]*border-right/);
  assert.match(styles, /\.app-settings-content \{[^}]*grid-area: 1 \/ 1 \/ -1/);
  assert.match(styles, /\.app-settings-content \{[^}]*background: var\(--surface-0\)/);
  assert.match(styles, /\.plugins-popup \{[\s\S]*?background: var\(--surface-1\)/);
});

test("application Settings nav groups pages without a Settings heading", () => {
  const nav = styles.match(/\.app-settings-nav nav \{[^}]+\}/)?.[0] || "";
  const heading = styles.match(/\.app-settings-nav__heading \{[^}]+\}/)?.[0] || "";
  assert.match(nav, /\.app-settings-nav nav \{/);
  assert.doesNotMatch(nav, /border-top/);
  assert.match(heading, /\.app-settings-nav__heading \{/);
  assert.doesNotMatch(heading, /border/);
  assert.doesNotMatch(styles, /\.app-settings-nav__brand/);
});

test("guest canvas and terminal sit on the same floor layer", () => {
  assert.match(canvasSdk, /editor: "#0c0c0c"/);
  assert.match(canvasSdk, /primary: "#f0f0f0"/);
  assert.match(canvasSdk, /tertiary: "#adadad"/);
  assert.match(canvasSdk, /--canvas-line:rgba\(240,240,240,\.18\)/);
  assert.match(terminal, /background: "#0c0c0c"/);
  assert.match(terminal, /foreground: "#f0f0f0"/);
  assert.match(main, /backgroundColor: "#101010"/);
  assert.match(indexHtml, /theme-color" content="#0c0c0c"/);
});
