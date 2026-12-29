import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compositeHeaderBackground, headerContrastTone, observeHeaderContrast, parseHeaderColor } from "../src/headerContrast.js";

const bundle = await build({
  stdin: {
    contents: 'export { AppHeader } from "./AppHeader.jsx"; export { RoutinesPage } from "./RoutinesPage.jsx";',
    resolveDir: new URL("../src/", import.meta.url).pathname,
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  loader: { ".svg": "dataurl" },
  mainFields: ["module", "main"],
  external: ["react", "react/*", "react-dom", "react-dom/*"],
});
const module = { exports: {} };
runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: createRequire(import.meta.url) });
const { AppHeader, RoutinesPage } = module.exports;

test("contrast reads computed RGB and color-mix output including alpha", () => {
  assert.deepEqual(parseHeaderColor("rgb(255, 255, 255)"), [1, 1, 1, 1]);
  assert.deepEqual(parseHeaderColor("rgba(0, 0, 0, 0.5)"), [0, 0, 0, 0.5]);
  assert.deepEqual(parseHeaderColor("color(srgb 0.2 0.4 0.6 / 0.8)"), [0.2, 0.4, 0.6, 0.8]);
  assert.equal(parseHeaderColor("invalid"), null);
});

test("contrast accounts for transparent layers and a control's own fill", () => {
  assert.deepEqual(compositeHeaderBackground([[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 1]]), [1, 1, 1]);
  assert.deepEqual(compositeHeaderBackground([[0, 0, 0, 0.5], [1, 1, 1, 1]]), [0.5, 0.5, 0.5]);
  assert.equal(headerContrastTone([compositeHeaderBackground([[0.1, 0.1, 0.1, 1], [1, 1, 1, 1]])]), "light");
  assert.equal(headerContrastTone([[0.92, 0.91, 0.89]]), "dark");
  assert.equal(headerContrastTone([[0.03, 0.03, 0.03]]), "light");
  assert.equal(headerContrastTone([[1, 1, 0]]), "dark");
  assert.equal(headerContrastTone([[0, 0, 1]]), "light");
});

test("header contrast updates independently, coalesces scrolling, and cleans up pending work", async () => {
  const frames = new Map();
  const listeners = new Map();
  let nextFrame = 0;
  let fontsReady;
  const events = {
    addEventListener: (name, listener) => listeners.set(name, listener),
    removeEventListener: (name) => listeners.delete(name),
  };
  const observers = [];
  class Observer {
    constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); }
    observe(target, options) { this.targets.push({ target, options }); }
    disconnect() { this.disconnected = true; }
  }
  function node(left, text = "", background = "rgba(0, 0, 0, 0)") {
    return {
      dataset: {}, background,
      childNodes: text ? [{ nodeType: 3, textContent: text }] : [],
      getBoundingClientRect: () => ({ left, width: 20, height: 20, top: 16, bottom: 36 }),
      closest: () => null,
      contains(other) { return other === this; },
      matches: () => !text,
    };
  }
  const title = node(10, "Maven");
  const icon = node(70);
  const avatar = node(40);
  avatar.closest = () => avatar;
  const dark = node(0, "", "rgb(7, 8, 8)");
  const bubble = node(0, "", "rgb(233, 232, 227)");
  const header = {
    ...events, background: "rgba(0, 0, 0, 0)", parentElement: {},
    getBoundingClientRect: () => ({ top: 0, bottom: 54 }),
    querySelectorAll: () => [title, icon, avatar],
    contains: (element) => [title, icon, avatar, header].includes(element),
    closest: () => null,
  };
  const window = {
    ...events, innerWidth: 100,
    ResizeObserver: Observer, MutationObserver: Observer,
    getComputedStyle: (element) => ({ backgroundColor: element.background }),
    requestAnimationFrame: (callback) => { frames.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame: (id) => frames.delete(id),
  };
  header.ownerDocument = {
    ...events, defaultView: window,
    fonts: { ready: new Promise((resolve) => { fontsReady = resolve; }) },
    elementsFromPoint: (x) => x < 50 ? [title, header, dark] : [icon, header, bubble, dark],
  };
  const cleanup = observeHeaderContrast(header);
  const mutations = observers.find((observer) => observer.targets.some((entry) => entry.options));
  assert.equal(title.dataset.headerContrast, "light");
  assert.equal(icon.dataset.headerContrast, "dark");
  assert.equal(avatar.dataset.headerContrast, undefined);
  assert.equal(mutations.targets.length, 1);
  assert.equal(mutations.targets[0].target, header);
  assert.equal(mutations.targets[0].options.subtree, true);
  assert.equal(mutations.targets[0].options.characterData, undefined);
  assert.deepEqual(mutations.targets[0].options.attributeFilter, ["class", "style", "hidden", "aria-hidden", "aria-selected", "aria-expanded"]);

  bubble.background = "rgba(0, 0, 0, 0)";
  listeners.get("scroll")();
  listeners.get("scroll")();
  assert.equal(frames.size, 1);
  const callback = [...frames.values()][0];
  frames.clear();
  callback();
  assert.equal(icon.dataset.headerContrast, "light");

  listeners.get("scroll")();
  cleanup();
  fontsReady();
  await Promise.resolve();
  assert.equal(frames.size, 0);
  assert.equal(listeners.size, 0);
  assert.ok(observers.every((observer) => observer.disconnected));
  assert.equal(icon.dataset.headerContrast, undefined);
});

test("shared headers keep their labels and controls outside the hidden backdrop", () => {
  const markup = renderToStaticMarkup(createElement(AppHeader, {
    className: "workspace-header", "aria-label": "Project controls",
  }, createElement("button", { type: "button", "aria-label": "Refresh project" }, "Refresh")));

  assert.match(markup, /^<header class="app-header workspace-header" aria-label="Project controls">/);
  assert.match(markup, /<span class="app-header__fade" aria-hidden="true"><\/span><button type="button" aria-label="Refresh project">Refresh<\/button><\/header>$/);
  assert.doesNotMatch(markup, /tabindex|disabled|inert/);
});

test("header contrast leaves authored change-stat colors alone", async () => {
  const source = await import("node:fs/promises").then((fs) => fs.readFile(new URL("../src/headerContrast.js", import.meta.url), "utf8"));
  assert.match(source, /workspace-header__change-stats/);
  assert.doesNotMatch(source, /code-git-action/, "the muted git action follows header contrast like Terminal");
});

test("sidebar hide and show controls do not overlap while the sidebar closes", async () => {
  const { readFile } = await import("node:fs/promises");
  const [app, styles] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);
  assert.match(app, /aria-label=\{sidebarToggle\.hidden \? "Show sidebar" : "Hide sidebar"\}/, "one button toggles the sidebar, so hide and show never overlap");
  assert.equal(app.match(/<WindowNavControls\s/g).length, 1, "one set of controls lives in the title band");
  assert.doesNotMatch(styles, /sidebar__titlebar/);
});

test("workspace chat headers hug their title while truncating long titles", async () => {
  const { readFile } = await import("node:fs/promises");
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.workspace-header__identity > strong \{[^}]*text-overflow: ellipsis; white-space: nowrap;/);
  assert.match(styles, /\.workspace-header__identity > \.chat-history \{ flex: 0 1 auto; width: fit-content; min-width: 0; max-width: 100%;/);
  assert.match(styles, /\.chat-history__trigger \{ width: fit-content;[^}]*max-width: min\(420px, 60vw\);/);
  assert.match(styles, /\.chat-history__trigger strong \{[^}]*flex: 1 1 auto;[^}]*text-overflow: ellipsis; white-space: nowrap;/);
  assert.match(styles, /\.workspace-header__actions \{ display: flex; align-items: center; flex: 0 0 auto;[^}]*min-width: max-content;/);
});

test("Schedules uses the same header while preserving its navigation and empty state", () => {
  const markup = renderToStaticMarkup(createElement(RoutinesPage, {
    sidebarToggle: createElement("button", { "aria-label": "Show sidebar" }, "Sidebar"),
    onAddRoutine: () => {},
  }));

  assert.match(markup, /<header class="app-header workspace-header">/);
  assert.match(markup, /<button aria-label="Show sidebar">Sidebar<\/button>/);
  assert.match(markup, /<strong>Schedules<\/strong>/);
  assert.match(markup, /aria-label="New schedule"/);
  assert.match(markup, /<section class="routines-page is-blank" aria-label="Schedules">/);
  assert.match(markup, /<strong>No schedules yet<\/strong>/);
  assert.match(markup, /class="ow-button ow-button--secondary ow-button--md"[^>]*>.*New schedule<\/button>/, "the empty page has a New schedule button");
});

test("Schedules edits a schedule on the page instead of in the agent chat", () => {
  const routine = { id: "r1", name: "Morning digest", prompt: "Summarize", enabled: true, cron: "0 9 * * *", schedule: { kind: "daily", time: "09:00" } };
  const markup = renderToStaticMarkup(createElement(RoutinesPage, {
    editing: { bot: { id: "orbit" }, routine },
  }));

  assert.match(markup, /aria-label="Back to schedules"/);
  assert.match(markup, /<strong>Morning digest<\/strong>/);
  assert.match(markup, /<section class="routines-page routines-page--editor" aria-label="Schedule">/);
  assert.match(markup, /class="routine-editor routine-editor--page"/);

  const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(app, /openRoutinesInspector|inspectorMode === "routines"|setInspectorMode\("routines"\)/, "the chat header has no schedules inspector");
});

test("shared headers fade content with an alpha overlay instead of a backdrop blur", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  const fade = css.match(/\.app-header__fade \{([^}]*)\}/);
  assert.ok(fade, "header fade rule exists");
  assert.match(fade[1], /background: linear-gradient\(to bottom, var\(--app-header-fade, var\(--surface\)\) 0%,[^;]*transparent 100%\);/);
  assert.doesNotMatch(css, /app-header__blur/);
  assert.doesNotMatch(fade[1], /backdrop-filter/);
});

test("the conversation header is a solid bar instead of an alpha fade", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /\) : selected \? <>\s*<AppHeader className="workspace-header is-solid">/);
  const solid = css.match(/\.app-header\.is-solid \.app-header__fade \{([^}]*)\}/);
  assert.ok(solid, "solid header rule exists");
  assert.match(solid[1], /inset: 0;/, "the fill stops at the header edge");
  assert.match(solid[1], /background: var\(--app-header-fade, var\(--surface\)\);/);
  assert.doesNotMatch(solid[1], /transparent|gradient/);
});
