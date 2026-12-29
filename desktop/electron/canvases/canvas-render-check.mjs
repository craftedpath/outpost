import { randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));
const fontFiles = [
  ["Manrope Variable", join(currentDir, "..", "..", "node_modules", "@fontsource-variable", "manrope", "files", "manrope-latin-wght-normal.woff2"), "200 800"],
  ["JetBrains Mono Variable", join(currentDir, "..", "..", "node_modules", "@fontsource-variable", "jetbrains-mono", "files", "jetbrains-mono-latin-wght-normal.woff2"), "100 800"],
];

/** Width of the canvas frame in the default canvas pane: 480 px less padding and the scrollbar gutter. */
export const CANVAS_CHECK_WIDTH = 440;
const SCREENSHOT_SCALE = 1.5;
/** Tiles stay under the 1568 px long edge that models downscale beyond. */
const TILE_HEIGHT = 1000;
const MAX_TILES = 4;
const MAX_HEIGHT = TILE_HEIGHT * MAX_TILES;
const MAX_ITEMS = 3;

function scriptSafe(value) {
  return String(value || "").replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
}

let fontCssPromise = null;

/** Inlines Outpost's fonts so text measures the way it does in the app. */
function loadFontCss() {
  fontCssPromise ??= Promise.all(fontFiles.map(async ([family, path, weight]) => {
    try {
      const data = (await readFile(path)).toString("base64");
      return `@font-face{font-family:"${family}";font-style:normal;font-display:block;font-weight:${weight};src:url(data:font/woff2;base64,${data}) format("woff2-variations")}`;
    } catch {
      return "";
    }
  })).then((rules) => rules.join("\n"));
  return fontCssPromise;
}

/**
 * The page Outpost renders for a check: the same canvas document the canvas
 * pane builds, plus a collector that records readiness and render errors.
 */
export function canvasCheckDocument({ id, bundle, state = {}, theme = "dark", fontCss = "" }) {
  const boot = scriptSafe(JSON.stringify({ canvasId: id, state: state || {}, theme: { kind: theme } }));
  const collector = `window.__outpostCheck={ready:false,errors:[]};
addEventListener("message",function(e){var d=e.data||{};if(d.type==="orbit:canvas-ready")__outpostCheck.ready=true;if(d.type==="orbit:canvas-error")__outpostCheck.errors.push(String(d.message||"The canvas could not render."));});
addEventListener("error",function(e){__outpostCheck.errors.push(String(e.message||"Script error"));});
addEventListener("unhandledrejection",function(e){__outpostCheck.errors.push(String((e.reason&&e.reason.message)||e.reason||"Unhandled rejection"));});`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'"><style>${scriptSafe(fontCss)}</style></head><body><div id="root"></div><script>${collector}</script><script>window.__ORBIT_CANVAS_BOOT__=${boot};</script><script>${scriptSafe(bundle)}</script></body></html>`;
}

/**
 * Runs inside the rendered canvas and measures what a reader would notice:
 * an empty render, content cut off at the pane edge, values spilling out of
 * grid cells, truncated text, empty tables, collapsed charts, and text too
 * faint to read against its background. Wide tables that scroll sideways are
 * counted but not reported; the screenshot shows them and they are often fine. It must stay self-contained because
 * it is serialized into the page.
 */
export function probeCanvasLayout() {
  const width = document.documentElement.clientWidth;
  const root = document.querySelector(".outpost-canvas-root");
  const snippet = (element) => String(element.innerText || element.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const describe = (element) => {
    const owner = element.closest("[class*='outpost-']");
    const name = owner ? [...owner.classList].find((item) => item.startsWith("outpost-")) : element.tagName.toLowerCase();
    const text = snippet(element);
    return text ? `${name} "${text}"` : name;
  };
  const visible = (element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const style = getComputedStyle(element);
    return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0.05;
  };
  const clips = (element) => ["auto", "scroll", "hidden", "clip"].includes(getComputedStyle(element).overflowX);
  const elements = root ? [...root.querySelectorAll("*")] : [];

  const offscreen = [];
  const sideScroll = [];
  const spills = [];
  const truncated = [];
  for (const element of elements) {
    if (!visible(element)) continue;
    const style = getComputedStyle(element);
    if (clips(element) && element.scrollWidth > element.clientWidth + 1) {
      const scrolls = style.overflowX === "auto" || style.overflowX === "scroll";
      if (scrolls && !sideScroll.some((item) => item.contains(element) || element.contains(item))) sideScroll.push(element);
      else if (!scrolls && (style.textOverflow === "ellipsis" || element.children.length === 0) && snippet(element)) truncated.push(element);
    }
    let parent = element.parentElement;
    let insideClip = false;
    while (parent && parent !== root) {
      if (clips(parent)) { insideClip = true; break; }
      parent = parent.parentElement;
    }
    const rect = element.getBoundingClientRect();
    // Chart axis labels may overhang the plot by a few pixels; that is the chart's job, not the author's.
    const inChart = Boolean(element.closest("svg, .outpost-chart-stage"));
    if (!insideClip && !inChart && (rect.right > width + 4 || rect.left < -4) && !offscreen.some((item) => item.contains(element))) offscreen.push(element);
    if (element.parentElement?.classList.contains("outpost-grid") && element.scrollWidth > element.clientWidth + 1) spills.push(element);
  }

  const parse = (value) => {
    const match = String(value || "").match(/rgba?\(([^)]+)\)/);
    if (!match) return null;
    const [r, g, b, a = 1] = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [r, g, b, a];
  };
  const blend = (top, bottom) => {
    const alpha = top[3];
    return [0, 1, 2].map((index) => top[index] * alpha + bottom[index] * (1 - alpha)).concat(1);
  };
  const luminance = (color) => {
    const [r, g, b] = color.slice(0, 3).map((channel) => {
      const value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const pageBackground = parse(getComputedStyle(document.body).backgroundColor) || [12, 12, 12, 1];
  const backgroundOf = (element) => {
    const layers = [];
    for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
      const color = parse(getComputedStyle(node).backgroundColor);
      if (color && color[3] > 0) {
        layers.push(color);
        if (color[3] >= 1) break;
      }
    }
    return layers.reverse().reduce((under, layer) => blend(layer, under), pageBackground[3] >= 1 ? pageBackground : [12, 12, 12, 1]);
  };
  const faint = [];
  for (const element of elements) {
    if (faint.length >= 6) break;
    const ownText = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
    if (!ownText || !visible(element) || element.closest("svg")) continue;
    const color = parse(getComputedStyle(element).color);
    if (!color) continue;
    const background = backgroundOf(element);
    const foreground = blend(color, background);
    const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    const ratio = (light + 0.05) / (dark + 0.05);
    if (ratio < 2.6) faint.push({ text: describe(element), ratio: Math.round(ratio * 10) / 10 });
  }

  return {
    height: Math.ceil(root ? root.getBoundingClientRect().bottom + window.scrollY : document.documentElement.scrollHeight),
    textLength: root ? String(root.innerText || "").trim().length : 0,
    crashed: Boolean(document.querySelector(".outpost-canvas-crash")),
    offscreen: offscreen.slice(0, 6).map(describe),
    sideScroll: sideScroll.slice(0, 6).map(describe),
    spills: spills.slice(0, 6).map(describe),
    truncated: truncated.slice(0, 6).map(describe),
    emptyTables: [...document.querySelectorAll(".outpost-table-empty")].length,
    collapsedCharts: [...document.querySelectorAll(".recharts-responsive-container")].filter((element) => element.getBoundingClientRect().height < 8).length,
    // Tables fed from datasets can be long in ways the source never shows; past 25 rows a reader needs a filter.
    longTables: [...document.querySelectorAll(".outpost-table-block")]
      .filter((block) => !block.querySelector(".outpost-table-tools input") && block.querySelectorAll("tbody > tr:not(.outpost-row-detail)").length > 25)
      .map((block) => block.querySelectorAll("tbody > tr:not(.outpost-row-detail)").length),
    faint,
  };
}

function list(items) {
  const shown = items.slice(0, MAX_ITEMS).join("; ");
  return items.length > MAX_ITEMS ? `${shown}; and ${items.length - MAX_ITEMS} more` : shown;
}

/**
 * Turns per-theme probe results into blocking errors and advisory warnings.
 * Layout is theme-independent, so it is read from the first probe; contrast
 * is reported per theme.
 */
export function summarizeCanvasProbe(results = [], { width = CANVAS_CHECK_WIDTH } = {}) {
  const errors = [];
  const warnings = [];
  const runtimeErrors = [...new Set(results.flatMap((result) => result.errors || []).map((message) => String(message).trim()).filter(Boolean))];
  if (runtimeErrors.length) errors.push(`The canvas threw while rendering: ${list(runtimeErrors)}. Fix the code and present again.`);
  if (results.some((result) => result.timedOut)) errors.push("The canvas did not finish rendering within the check's time limit. Look for an infinite loop or a state update during render.");
  const layout = results.find((result) => result.probe)?.probe;
  if (!errors.length && layout) {
    if (layout.crashed && !runtimeErrors.length) errors.push("The canvas showed its render-error notice. Fix the code and present again.");
    else if (layout.textLength === 0) errors.push("The canvas rendered nothing visible. Check that the default export returns content and that the data arrays are not empty.");
  }
  if (layout) {
    if (layout.offscreen.length) warnings.push(`At the ${width} px pane width, content runs past the right edge and is cut off: ${list(layout.offscreen)}. Use fewer Grid columns, shorter labels, or Stack instead of Row.`);
    if (layout.spills.length) warnings.push(`At the ${width} px pane width, these overflow their grid cells: ${list(layout.spills)}. Use fewer Grid columns or a shorter format, such as { type: "currency", compact: true }.`);
    if (layout.truncated.length) warnings.push(`This text is truncated: ${list(layout.truncated)}. Shorten it or give it more room.`);
    if (layout.emptyTables) warnings.push(`${layout.emptyTables} table${layout.emptyTables === 1 ? " renders" : "s render"} with no rows. Omit sections that have no data.`);
    if (layout.longTables?.length) warnings.push(`A table renders ${layout.longTables[0]} rows with no filter. Add filterable, or show the top rows and put the rest behind Tabs.`);
    if (layout.collapsedCharts) warnings.push(`${layout.collapsedCharts} chart${layout.collapsedCharts === 1 ? " has" : "s have"} no height. Give the chart a height or put it in a container with width.`);
  }
  for (const result of results) {
    const faint = result.probe?.faint || [];
    if (faint.length) warnings.push(`In the ${result.theme} theme, this text is hard to read against its background: ${list(faint.map((item) => `${item.text} (contrast ${item.ratio}:1)`))}. Use Text tones and useHostTheme() tokens instead of fixed colors.`);
  }
  return { errors, warnings };
}

async function waitFor(contents, expression, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (contents.isDestroyed()) return false;
    if (await contents.executeJavaScript(expression, true).catch(() => false)) return true;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  return false;
}

/**
 * Renders a compiled canvas offscreen, in the canvas pane's width and both
 * themes, and reports what a reader would see. Checks run one at a time; each
 * gets a fresh hidden window with no network access.
 */
export function createCanvasRenderCheck({ BrowserWindow, screenshotTheme = () => "dark", timeoutMs = 8000, width = CANVAS_CHECK_WIDTH } = {}) {
  if (!BrowserWindow) return null;
  let queue = Promise.resolve();

  async function renderOnce({ id, bundle, state, theme, screenshot }) {
    const window = new BrowserWindow({
      show: false,
      width,
      height: 900,
      useContentSize: true,
      webPreferences: {
        partition: "outpost-canvas-check",
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        backgroundThrottling: false,
        spellcheck: false,
        // Hidden windows never paint, so screenshots need offscreen rendering.
        offscreen: true,
      },
    });
    const contents = window.webContents;
    const page = join(tmpdir(), `outpost-canvas-check-${randomUUID()}.html`);
    const pageUrl = pathToFileURL(page).href;
    try {
      contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      contents.session.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*", "file://*/*"] }, (details, callback) => callback({ cancel: details.url !== pageUrl }));
      contents.setWindowOpenHandler(() => ({ action: "deny" }));
      contents.on("will-navigate", (event) => event.preventDefault());
      await contents.loadURL("about:blank");
      // CDP commands wait for a renderer, so attach after the first page exists.
      contents.debugger.attach("1.3");
      const send = (method, params = {}) => contents.debugger.sendCommand(method, params);
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: theme }] });
      await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: screenshot ? SCREENSHOT_SCALE : 1, mobile: false });
      await writeFile(page, canvasCheckDocument({ id, bundle, state, theme, fontCss: await loadFontCss() }), { encoding: "utf8", mode: 0o600 });
      await contents.loadFile(page);
      const ready = await waitFor(contents, "Boolean(window.__outpostCheck && (window.__outpostCheck.ready || window.__outpostCheck.errors.length))", timeoutMs);
      const collected = await contents.executeJavaScript("window.__outpostCheck || { ready: false, errors: [] }", true).catch(() => ({ ready: false, errors: [] }));
      if (!ready) return { theme, timedOut: true, errors: collected.errors || [] };
      await contents.executeJavaScript("document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))", true).catch(() => {});
      // Recharts sizes itself from a ResizeObserver after mount.
      await new Promise((resolve) => setTimeout(resolve, 150));
      const probe = await contents.executeJavaScript(`(${probeCanvasLayout.toString()})()`, true);
      const errors = (await contents.executeJavaScript("window.__outpostCheck.errors", true).catch(() => [])) || [];
      const images = [];
      if (screenshot && !errors.length) {
        const height = Math.max(1, Math.min(probe.height, MAX_HEIGHT));
        await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: SCREENSHOT_SCALE, mobile: false });
        await new Promise((resolve) => setTimeout(resolve, 80));
        for (let top = 0; top < height; top += TILE_HEIGHT) {
          const { data } = await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: top, width, height: Math.min(TILE_HEIGHT, height - top), scale: 1 } });
          images.push(`data:image/png;base64,${data}`);
        }
      }
      return { theme, probe, errors, images, truncatedHeight: probe.height > MAX_HEIGHT ? probe.height : 0 };
    } finally {
      if (contents.debugger.isAttached()) {
        try { contents.debugger.detach(); } catch {}
      }
      if (!window.isDestroyed()) window.destroy();
      await rm(page, { force: true });
    }
  }

  async function check({ id, bundle, state = {}, quick = false }) {
    const primary = screenshotTheme() === "light" ? "light" : "dark";
    // Inline canvases only need to know whether they render: one theme, no screenshots.
    if (quick) {
      const result = await renderOnce({ id, bundle, state, theme: primary, screenshot: false });
      return { errors: summarizeCanvasProbe([result], { width }).errors, warnings: [], screenshots: [], theme: primary, width };
    }
    const secondary = primary === "dark" ? "light" : "dark";
    const first = await renderOnce({ id, bundle, state, theme: primary, screenshot: true });
    const results = [first];
    if (!first.timedOut && !(first.errors || []).length) results.push(await renderOnce({ id, bundle, state, theme: secondary, screenshot: false }));
    const { errors, warnings } = summarizeCanvasProbe(results, { width });
    if (first.truncatedHeight) warnings.push(`The canvas is ${first.truncatedHeight} px tall at pane width; the screenshots cover the first ${MAX_HEIGHT} px. Consider Tabs or trimming detail.`);
    return { errors, warnings, screenshots: first.images || [], theme: primary, width };
  }

  return (input) => {
    const run = queue.then(() => check(input));
    queue = run.catch(() => {});
    return run;
  };
}
