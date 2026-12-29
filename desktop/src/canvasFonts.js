/**
 * Fonts for canvases. A canvas runs in a sandboxed frame with an opaque
 * origin, and font requests need CORS, so a face that points at the app's own
 * font file never loads there and the canvas falls back to the system font.
 * These helpers write the canvas families' Latin files into the canvas as data URLs.
 */

/** The families a canvas sets in its stylesheet (`--canvas-sans`, `--canvas-mono` in canvas-sdk.jsx). Their Latin files are written into each canvas. */
const CANVAS_FONT_FAMILIES = ["Manrope Variable", "JetBrains Mono Variable"];
const FONT_URL = /url\(\s*["']?([^"')]+)["']?\s*\)/g;

const fontFamily = (rule) => String(rule.style?.getPropertyValue("font-family") || "").replace(/["']/g, "").trim();
const fontUrls = (rule) => [...String(rule.cssText || "").matchAll(FONT_URL)].map((match) => match[1]);

/** The font files worth embedding: the canvas families' Latin subsets. */
export function embeddableFontUrls(rules) {
  return [...new Set(rules.filter((rule) => CANVAS_FONT_FAMILIES.includes(fontFamily(rule))).flatMap(fontUrls).filter((url) => /latin/i.test(url) && !url.startsWith("data:")))];
}

function hostFontFaceRules() {
  const rules = [];
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules) {
        if (rule instanceof CSSFontFaceRule) rules.push(rule);
      }
    } catch {
      // Cross-origin sheets are not readable.
    }
  }
  return rules;
}

/**
 * The app's font faces as CSS, with each file in `files` (font URL to data
 * URL) written in. A face whose file was not read keeps its address.
 */
export function canvasFontFaceCss(rules, files = new Map()) {
  return rules
    .map((rule) => fontUrls(rule).reduce((css, url) => (files.has(url) ? css.split(url).join(files.get(url)) : css), String(rule.cssText || "")))
    .join("\n");
}

let embeddedFonts = null;
let embeddingFonts = null;

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Reads the canvas font files once per window. Resolves when they are ready, or with nothing if they cannot be read. */
export function prepareCanvasFonts() {
  if (!embeddingFonts) {
    embeddingFonts = (async () => {
      const rules = hostFontFaceRules();
      const files = new Map();
      await Promise.all(embeddableFontUrls(rules).map(async (url) => {
        try {
          const response = await fetch(new URL(url, fontBaseUrl(rules, url)));
          if (response.ok) files.set(url, await readAsDataUrl(await response.blob()));
        } catch {
          // A file that cannot be read keeps its address in the face, as before.
        }
      }));
      embeddedFonts = canvasFontFaceCss(rules, files);
    })().catch(() => {});
  }
  return embeddingFonts;
}

/** A font URL in a stylesheet resolves against that sheet's address, not the page's. */
function fontBaseUrl(rules, url) {
  const rule = rules.find((item) => fontUrls(item).includes(url));
  return rule?.parentStyleSheet?.href || document.baseURI;
}

export function hostFontFaceCss() {
  return embeddedFonts ?? canvasFontFaceCss(hostFontFaceRules());
}
