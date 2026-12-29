/**
 * The measured half of the UI score. `auditStylesheets` reads the production
 * CSS source, `pageAudit` runs inside a rendered QA screen, and `compareRuns`
 * decides whether a change kept or lost ground. Every metric is "lower is
 * better" except the hierarchy floors in `FLOORS`, which stop the loop from
 * flattening the type scale to win on vocabulary counts.
 */

/** Radii at or above this are pills and circles, not corner choices. */
const PILL_RADIUS = 999;

/** Metrics a change must not raise. Each maps to a one-line reading for reports. */
export const METRICS = {
  "css.rawRadiusDecls": "border-radius declarations with a raw px value instead of a token",
  "css.rawRadiusValues": "distinct raw px border-radius values in the CSS",
  "css.rawColorDecls": "raw hex or rgb() colors outside :root",
  "css.numericWeights": "numeric font-weight values outside :root",
  "css.rawFontSizes": "px font sizes outside :root",
  "jsx.iconSizes": "distinct Phosphor icon size props",
  "jsx.iconWeights": "distinct Phosphor icon weight props",
  "page.radii": "distinct corner radii rendered across all screens",
  "page.fontSizes": "distinct font sizes rendered across all screens",
  "page.typeStyles": "distinct size/weight/line-height combinations rendered",
  "page.textColors": "distinct text colors rendered",
  "page.fills": "distinct background fills rendered",
  "page.iconSizes": "distinct icon box sizes rendered",
  "page.spacingValues": "distinct padding and gap values rendered",
  "page.contrastFails": "text below WCAG AA contrast",
  "page.nearMissEdges": "text starts 1 to 3px apart in neighboring rows",
  "page.smallTargets": "controls smaller than 24px",
  "page.clippedText": "text cut off without an ellipsis",
  "page.horizontalOverflow": "screens that scroll sideways",
};

/** Hierarchy floors: the loop may not go below these. */
export const FLOORS = {
  "page.fontSizes": 4,
  "page.typeStyles": 6,
};

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Remove every `:root { … }` block, where tokens are allowed to hold raw values. */
function withoutRoot(css) {
  let output = "";
  let index = 0;
  const pattern = /(^|[\s,}])((?:html[^{]*)?:root[^{]*)\{/g;
  let match;
  while ((match = pattern.exec(css))) {
    const start = match.index + match[1].length;
    output += css.slice(index, start);
    let depth = 0;
    let cursor = css.indexOf("{", start);
    for (; cursor < css.length; cursor += 1) {
      if (css[cursor] === "{") depth += 1;
      if (css[cursor] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    index = cursor + 1;
    pattern.lastIndex = index;
  }
  return output + css.slice(index);
}

/** Values of every declaration whose property matches, read only from innermost rule bodies. */
function declarations(css, property) {
  const name = new RegExp(`^(?:${property})$`);
  const values = [];
  for (const [, body] of css.matchAll(/\{([^{}]*)\}/g)) {
    for (const declaration of body.split(";")) {
      const colon = declaration.indexOf(":");
      if (colon < 0) continue;
      if (name.test(declaration.slice(0, colon).trim())) values.push(declaration.slice(colon + 1).trim());
    }
  }
  return values;
}

/**
 * @param {Array<{ path: string, css: string }>} files
 * @returns {Record<string, number> & { details: Record<string, unknown> }}
 */
export function auditStylesheets(files) {
  const rawRadius = new Map();
  let rawRadiusDecls = 0;
  let rawColorDecls = 0;
  let numericWeights = 0;
  let rawFontSizes = 0;
  for (const { css } of files) {
    const body = withoutRoot(stripComments(css));
    for (const value of declarations(body, "border(?:-(?:top|bottom)-(?:left|right))?-radius|--[a-z-]*radius")) {
      for (const [, amount] of value.matchAll(/(?<![\w-])(\d+(?:\.\d+)?)px/g)) {
        const px = Number(amount);
        if (px === 0 || px >= PILL_RADIUS) continue;
        rawRadiusDecls += 1;
        rawRadius.set(px, (rawRadius.get(px) || 0) + 1);
      }
    }
    for (const value of declarations(body, "[a-z-]+")) {
      rawColorDecls += (value.match(/#[0-9a-f]{3,8}\b|\brgba?\(\s*\d/gi) || []).length;
    }
    numericWeights += declarations(body, "font-weight").filter((value) => /^\d/.test(value)).length;
    rawFontSizes += declarations(body, "font-size").filter((value) => /^\d+(?:\.\d+)?px/.test(value)).length;
  }
  return {
    "css.rawRadiusDecls": rawRadiusDecls,
    "css.rawRadiusValues": rawRadius.size,
    "css.rawColorDecls": rawColorDecls,
    "css.numericWeights": numericWeights,
    "css.rawFontSizes": rawFontSizes,
    details: { rawRadius: Object.fromEntries([...rawRadius].sort((a, b) => b[1] - a[1])) },
  };
}

/**
 * Phosphor icons take `size` and `weight` props. Count the distinct literal
 * values so icon sizing converges on a small set.
 * @param {Array<{ path: string, source: string }>} files
 */
export function auditIconProps(files) {
  const sizes = new Map();
  const weights = new Map();
  for (const { source } of files) {
    if (!/@phosphor-icons\/react/.test(source)) continue;
    for (const tag of source.matchAll(/<([A-Z][A-Za-z0-9]*)\b([^>]*?)\/?>/g)) {
      const attributes = tag[2];
      const size = attributes.match(/\bsize=\{?["']?(\d+(?:\.\d+)?)/);
      const weight = attributes.match(/\bweight=["']([a-z]+)["']/);
      if (size) sizes.set(size[1], (sizes.get(size[1]) || 0) + 1);
      if (weight) weights.set(weight[1], (weights.get(weight[1]) || 0) + 1);
    }
  }
  return {
    "jsx.iconSizes": sizes.size,
    "jsx.iconWeights": weights.size,
    details: {
      iconSizes: Object.fromEntries([...sizes].sort((a, b) => b[1] - a[1])),
      iconWeights: Object.fromEntries([...weights].sort((a, b) => b[1] - a[1])),
    },
  };
}

/**
 * Runs inside the rendered page. Kept self-contained because Playwright
 * serializes it. Returns raw sets per screen; `summarizePages` unions them.
 */
export function pageAudit() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // Computed colors arrive as rgb()/rgba(), or as color(srgb r g b / a) with
  // 0 to 1 channels when they come from color-mix().
  const parse = (value) => {
    const srgb = /color\(srgb ([^)]+)\)/.exec(value || "");
    if (srgb) {
      const parts = srgb[1].split(/[\s/]+/).filter(Boolean).map(Number);
      return { r: parts[0] * 255, g: parts[1] * 255, b: parts[2] * 255, a: parts.length > 3 ? parts[3] : 1 };
    }
    const match = /rgba?\(([^)]+)\)/.exec(value || "");
    if (!match) return null;
    const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  };
  const over = (top, bottom) => ({
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: 1,
  });
  const luminance = ({ r, g, b }) => {
    const channel = (value) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const ratio = (a, b) => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
  };
  const label = (element) => {
    const className = typeof element.className === "string" ? element.className.trim().split(/\s+/)[0] : "";
    return `${element.tagName.toLowerCase()}${className ? `.${className}` : ""}`;
  };
  const shown = (element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return null;
    if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= vh || rect.left >= vw) return null;
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
    // A collapsed overflow container (hover-only actions at width 0) hides
    // its children without changing their own boxes.
    for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
      const overflow = getComputedStyle(node);
      if (!/hidden|clip/.test(overflow.overflowX + overflow.overflowY)) continue;
      const clip = node.getBoundingClientRect();
      const width = Math.min(rect.right, clip.right) - Math.max(rect.left, clip.left);
      const height = Math.min(rect.bottom, clip.bottom) - Math.max(rect.top, clip.top);
      if (width < rect.width / 2 || height < rect.height / 2) return null;
    }
    return rect;
  };
  // Sandbox scaffolding (control bars, captions, design-study mockups) uses
  // qa/sandbox class names. Score only elements styled by product classes:
  // an element counts when its nearest classed node carries one.
  const scaffold = /(^|[-_])(qa|sandbox)([-_]|$)|^runqa|^lq($|-)|^sa-|^pcard|^idle-qa|^gitbtn/;
  const scaffolding = (element) => {
    for (let node = element; node && node !== document.body; node = node.parentElement) {
      const names = typeof node.className === "string" ? node.className.trim().split(/\s+/).filter(Boolean) : [];
      const product = names.filter((name) => !/^is-|^has-/.test(name));
      if (product.length) return product.every((name) => scaffold.test(name));
    }
    return true;
  };
  const ownText = (element) => [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
  const backdrop = (element) => {
    const layers = [];
    let opacity = 1;
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      const style = getComputedStyle(node);
      opacity *= Number(style.opacity);
      if (style.backgroundImage !== "none" && !/url\(/.test(style.backgroundImage)) return null;
      const fill = parse(style.backgroundColor);
      if (fill && fill.a > 0) layers.push(fill);
      if (fill && fill.a >= 1) break;
    }
    let base = { r: 12, g: 12, b: 12, a: 1 };
    for (const layer of layers.reverse()) base = over(layer, base);
    return { base, opacity };
  };

  const radii = {};
  const fontSizes = {};
  const typeStyles = {};
  const textColors = {};
  const fills = {};
  const iconSizes = {};
  const spacing = {};
  const lefts = {};
  const contrastFails = [];
  const smallTargets = [];
  const clipped = [];
  const bump = (bucket, key) => { bucket[key] = (bucket[key] || 0) + 1; };

  for (const element of document.body.querySelectorAll("*")) {
    if (element.closest("svg") && element.tagName.toLowerCase() !== "svg") continue;
    if (element.closest("iframe, webview, canvas, .xterm, [data-ui-score-ignore]")) continue;
    const svgRoot = element.tagName.toLowerCase() === "svg" ? element.parentElement : element;
    if (scaffolding(svgRoot)) continue;
    const rect = shown(element);
    if (!rect) continue;
    const style = getComputedStyle(element);
    const tag = element.tagName.toLowerCase();

    if (tag === "svg") {
      bump(iconSizes, `${Math.round(rect.width)}x${Math.round(rect.height)}`);
      continue;
    }

    const fill = parse(style.backgroundColor);
    const hasFill = fill && fill.a > 0;
    const hasBorder = ["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(style[`border${side}Width`]) > 0 && style[`border${side}Style`] !== "none");
    if (hasFill) bump(fills, `${Math.round(fill.r)},${Math.round(fill.g)},${Math.round(fill.b)},${fill.a.toFixed(2)}`);
    if (hasFill || hasBorder || style.boxShadow !== "none") {
      const radius = style.borderTopLeftRadius;
      const px = radius.endsWith("%") ? Infinity : parseFloat(radius);
      if (px > 0) bump(radii, px >= Math.min(rect.width, rect.height) / 2 - 0.5 ? "pill" : String(Math.round(px * 2) / 2));
    }

    for (const property of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "rowGap", "columnGap"]) {
      const px = parseFloat(style[property]);
      if (px > 0) bump(spacing, String(Math.round(px * 2) / 2));
    }

    const interactive = element.matches("button, [role=button], [role=menuitem], [role=tab], [role=switch], [role=checkbox], select, input:not([type=hidden]), a[href]");
    if (interactive && !(tag === "a" && style.display === "inline") && (rect.width < 24 || rect.height < 24)) {
      smallTargets.push(`${label(element)} ${Math.round(rect.width)}x${Math.round(rect.height)}`);
    }

    if (!ownText(element)) continue;
    const size = parseFloat(style.fontSize);
    bump(fontSizes, String(size));
    bump(typeStyles, `${size}/${style.fontWeight}/${style.lineHeight}`);
    const ink = parse(style.color);
    if (ink) bump(textColors, `${Math.round(ink.r)},${Math.round(ink.g)},${Math.round(ink.b)},${ink.a.toFixed(2)}`);

    const range = document.createRange();
    const firstText = [...element.childNodes].find((node) => node.nodeType === 3 && node.textContent.trim());
    range.selectNodeContents(firstText);
    const textRect = range.getClientRects()[0];
    if (textRect && textRect.width > 0) (lefts[Math.round(textRect.left)] ||= []).push(textRect.top + textRect.height / 2);

    const disabled = element.closest("[disabled], [aria-disabled=true]");
    const back = backdrop(element);
    if (ink && back && !disabled) {
      const text = over({ ...ink, a: ink.a * back.opacity }, back.base);
      const value = ratio(text, back.base);
      const weight = Number(style.fontWeight);
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      if (value < (large ? 3 : 4.5)) contrastFails.push(`${label(element)} ${value.toFixed(2)} "${element.textContent.trim().slice(0, 32)}"`);
    }

    const visuallyHidden = style.clip !== "auto" || /inset\(50%/.test(style.clipPath);
    if (!visuallyHidden && /hidden|clip/.test(style.overflowX) && element.scrollWidth > element.clientWidth + 1 && style.textOverflow !== "ellipsis") {
      clipped.push(`${label(element)} "${element.textContent.trim().slice(0, 32)}"`);
    }
  }

  // A near miss is two text starts 1 to 3px apart in neighboring rows (centers
  // within 40px), where the eye reads them as one edge. Distant lines that
  // happen to land close are not counted.
  const leftValues = Object.keys(lefts).map(Number).sort((a, b) => a - b);
  const nearMiss = [];
  for (let index = 0; index < leftValues.length; index += 1) {
    for (let next = index + 1; next < leftValues.length && leftValues[next] - leftValues[index] <= 3; next += 1) {
      const [x, y] = [leftValues[index], leftValues[next]];
      if (y - x < 1) continue;
      const close = lefts[x].some((top) => lefts[y].some((other) => Math.abs(top - other) <= 40));
      if (close) nearMiss.push(`${x}/${y}`);
    }
  }

  return {
    radii, fontSizes, typeStyles, textColors, fills, iconSizes, spacing,
    contrastFails, smallTargets, clippedText: clipped, nearMissEdges: nearMiss,
    horizontalOverflow: document.documentElement.scrollWidth > vw + 1,
  };
}

/**
 * Union the per-screen sets into app-wide vocabulary counts and sum the
 * per-screen defects.
 * @param {Array<{ id: string, audit: ReturnType<typeof pageAudit> }>} pages
 */
export function summarizePages(pages) {
  const union = (key) => {
    const all = {};
    for (const { audit } of pages) {
      for (const [value, count] of Object.entries(audit[key])) {
        if (key === "radii" && value === "pill") continue;
        all[value] = (all[value] || 0) + count;
      }
    }
    return all;
  };
  const vocabulary = {
    radii: union("radii"),
    fontSizes: union("fontSizes"),
    typeStyles: union("typeStyles"),
    textColors: union("textColors"),
    fills: union("fills"),
    iconSizes: union("iconSizes"),
    spacing: union("spacing"),
  };
  const sum = (key) => pages.reduce((total, { audit }) => total + audit[key].length, 0);
  return {
    "page.radii": Object.keys(vocabulary.radii).length,
    "page.fontSizes": Object.keys(vocabulary.fontSizes).length,
    "page.typeStyles": Object.keys(vocabulary.typeStyles).length,
    "page.textColors": Object.keys(vocabulary.textColors).length,
    "page.fills": Object.keys(vocabulary.fills).length,
    "page.iconSizes": Object.keys(vocabulary.iconSizes).length,
    "page.spacingValues": Object.keys(vocabulary.spacing).length,
    "page.contrastFails": sum("contrastFails"),
    "page.nearMissEdges": sum("nearMissEdges"),
    "page.smallTargets": sum("smallTargets"),
    "page.clippedText": sum("clippedText"),
    "page.horizontalOverflow": pages.filter(({ audit }) => audit.horizontalOverflow).length,
    vocabulary,
  };
}

/**
 * Compare two runs. A change is kept only when no metric rises and no floor
 * is crossed; `improved` lists what moved down.
 * @param {{ metrics: Record<string, number> }} before
 * @param {{ metrics: Record<string, number> }} after
 */
export function compareRuns(before, after) {
  const rows = [];
  for (const key of Object.keys(METRICS)) {
    const from = before.metrics[key];
    const to = after.metrics[key];
    if (from === undefined || to === undefined) continue;
    rows.push({ key, from, to, delta: to - from });
  }
  const regressions = rows.filter((row) => row.delta > 0).map((row) => row.key);
  const floorBreaks = Object.entries(FLOORS)
    .filter(([key, floor]) => after.metrics[key] !== undefined && after.metrics[key] < floor && after.metrics[key] < before.metrics[key])
    .map(([key]) => key);
  return {
    rows,
    regressions,
    floorBreaks,
    improved: rows.filter((row) => row.delta < 0).map((row) => row.key),
    keep: regressions.length === 0 && floorBreaks.length === 0,
  };
}
