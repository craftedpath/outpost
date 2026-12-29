import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { canvasFontFaceCss, embeddableFontUrls } from "../src/canvasFonts.js";

const face = (family, url) => ({
  style: { getPropertyValue: (name) => (name === "font-family" ? `"${family}"` : "") },
  cssText: `@font-face { font-family: "${family}"; src: url("${url}") format("woff2-variations"); }`,
});

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("only the canvas families' Latin files are embedded", () => {
  const rules = [
    face("Manrope Variable", "/node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2"),
    face("Manrope Variable", "/node_modules/@fontsource-variable/manrope/files/manrope-latin-ext-wght-normal.woff2"),
    face("Manrope Variable", "/node_modules/@fontsource-variable/manrope/files/manrope-cyrillic-wght-normal.woff2"),
    face("JetBrains Mono Variable", "/assets/jetbrains-mono-latin-wght-normal.woff2"),
    face("Some Icon Font", "/assets/icons-latin.woff2"),
    face("Manrope Variable", "data:font/woff2;base64,AAAA"),
  ];
  assert.deepEqual(embeddableFontUrls(rules), [
    "/node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2",
    "/node_modules/@fontsource-variable/manrope/files/manrope-latin-ext-wght-normal.woff2",
    "/assets/jetbrains-mono-latin-wght-normal.woff2",
  ]);
});

test("a read file is written in as a data URL and an unread one keeps its address", () => {
  const rules = [face("Manrope Variable", "/a-latin.woff2"), face("Manrope Variable", "/b-latin.woff2")];
  const css = canvasFontFaceCss(rules, new Map([["/a-latin.woff2", "data:font/woff2;base64,QUJD"]]));
  assert.match(css, /url\("data:font\/woff2;base64,QUJD"\)/);
  assert.doesNotMatch(css, /\/a-latin\.woff2/);
  assert.match(css, /url\("\/b-latin\.woff2"\)/);
  assert.equal(canvasFontFaceCss(rules).split("\n").length, 2, "with nothing read, every face is kept as it was");
});

test("full and inline canvases wait for the fonts before building their document", async () => {
  const [frame, inline] = await Promise.all([read("../src/CanvasFrame.jsx"), read("../src/InlineCanvas.jsx")]);
  assert.match(frame, /import \{ hostFontFaceCss, prepareCanvasFonts \} from "\.\/canvasFonts\.js";/);
  assert.match(frame, /\[payload\] = await Promise\.all\(\[loadCanvas\(fileId, viewVersion\), prepareCanvasFonts\(\)\]\);/);
  assert.match(inline, /prepareCanvasFonts\(\)/);
});

test("inline canvases and markdown tables share one quiet table style", async () => {
  const [sdk, styles] = await Promise.all([read("../electron/canvases/canvas-sdk.jsx"), read("../src/styles.css")]);
  assert.match(sdk, /\[data-canvas-inline\] \.outpost-table-wrap th,\[data-canvas-inline\] \.outpost-table-wrap td\{padding:9px 14px 9px 0;vertical-align:middle;white-space:nowrap\}/, "names, numbers and pills stay on one line");
  assert.match(sdk, /\[data-canvas-inline\] \.outpost-table-wrap td\[data-type="text"\]:not\(:first-child\)\{min-width:64px;white-space:normal/, "longer text cells wrap so a table fits the chat column");
  assert.match(sdk, /<td key=\{`\$\{column\.label\}-\$\{index\}`\} data-type=\{column\.type\}/);
  assert.match(sdk, /\[data-canvas-inline\] \.outpost-table-wrap th\{[^}]*font-size:11px;[^}]*font-weight:500\}/, "the header is quieter than the data");
  assert.match(sdk, /\[data-canvas-inline\] \.outpost-table-wrap \.outpost-link\{color:var\(--canvas-ink\);/, "a linked row name reads as a name, not a blue web link");
  assert.match(sdk, /\[data-canvas-inline\] \.outpost-pill:is\(\.outpost-tone-success,/, "status pills show their tone");
  assert.match(sdk, /\[data-canvas-inline\] \.outpost-verdict-title\{font-size:16px;/);
  assert.match(styles, /\.message__markdown th, \.message__markdown td \{ padding: 9px 14px 9px 0; border-bottom: 1px solid color-mix\(in srgb, var\(--line\) 55%, transparent\);/);
  assert.doesNotMatch(styles, /\.message__markdown th, \.message__markdown td \{[^}]*border: 1px solid/, "no spreadsheet grid around markdown tables");
  assert.match(styles, /\.message__markdown td a \{ color: var\(--ink\);/);
});
