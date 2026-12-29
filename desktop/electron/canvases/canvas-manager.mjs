import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { cleanMarkupDocument, cleanMarkupWidth, hasLiveMarkup, liveMarkupShapes, mergeMarkupShapes } from "../../src/markup/markupModel.js";
import { CANVAS_SHAPES, datasetReferences, normalizeCanvasDatasets, normalizeDataSources } from "./canvas-data.mjs";

const currentDir = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
let compilers = null;

/**
 * TypeScript and esbuild cost over 100 ms to load and are only needed when a
 * canvas is validated or compiled, so they stay off the app's startup path.
 */
function loadCompilers() {
  compilers ??= {
    ts: require("typescript"),
    build: require(require.resolve("esbuild").replace(/\.asar([/\\])/, ".asar.unpacked$1")).build,
  };
  return compilers;
}
const sdkPath = join(currentDir, "canvas-sdk.jsx");
const sdkTypesPath = join(currentDir, "canvas-sdk.d.ts");
const runtimeModules = new Map([
  ["react", require.resolve("react")],
  ["react-dom", require.resolve("react-dom")],
  ["react-dom/client", require.resolve("react-dom/client")],
  ["react/jsx-runtime", require.resolve("react/jsx-runtime")],
]);
const repoNodeModules = join(currentDir, "..", "..", "node_modules");
const MAX_SOURCE_BYTES = 256 * 1024;
const MAX_STATE_BYTES = 128 * 1024;
const MAX_MARKED_VERSIONS = 20;
const MAX_INLINE_SOURCE_BYTES = 48 * 1024;
const MAX_INLINE_BUNDLES = 64;
const INLINE_DIR = "inline";
const UNAVAILABLE_MESSAGE = "This canvas source is unavailable or has not compiled successfully.";
const SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const FORBIDDEN_GLOBALS = new Map([
  ["fetch", "fetch"], ["XMLHttpRequest", "XMLHttpRequest"], ["WebSocket", "WebSocket"],
  ["EventSource", "EventSource"], ["Worker", "workers"], ["SharedWorker", "workers"],
  ["localStorage", "browser storage"], ["sessionStorage", "browser storage"],
  ["indexedDB", "browser storage"], ["caches", "browser storage"],
  ["eval", "eval"], ["Function", "Function constructors"], ["require", "require"],
]);
const FORBIDDEN_JSX = new Set(["a", "iframe", "object", "embed", "script", "link", "meta", "form"]);

function safeId(value) {
  const id = String(value || "").trim();
  if (!SAFE_ID.test(id)) throw new Error("Use a canvas id containing only letters, numbers, dots, underscores, or hyphens (80 characters maximum).");
  return id;
}

function pathsFor(rootDir, id) {
  const base = join(rootDir, safeId(id));
  return {
    source: `${base}.canvas.tsx`,
    bundle: `${base}.canvas.js`,
    manifest: `${base}.canvas.json`,
    state: `${base}.canvas.data.json`,
    markup: `${base}.canvas.markup.json`,
    datasets: `${base}.canvas.datasets.json`,
    versions: `${base}.canvas.versions`,
  };
}

/**
 * A canvas version counts agent rebuilds (each save), not SDK recompiles.
 * Manifests written before versions existed are version 1.
 */
function manifestVersion(manifest) {
  const version = Math.floor(Number(manifest?.version));
  if (Number.isFinite(version) && version > 0) return version;
  return manifest?.id ? 1 : 0;
}

function archivedVersions(manifest) {
  return (Array.isArray(manifest?.versions) ? manifest.versions : [])
    .map((entry) => ({ version: Math.floor(Number(entry?.version)), savedAt: String(entry?.savedAt || "") }))
    .filter((entry) => Number.isFinite(entry.version) && entry.version > 0);
}

function archivedPaths(paths, version) {
  return {
    bundle: join(paths.versions, `v${version}.canvas.js`),
    state: join(paths.versions, `v${version}.canvas.data.json`),
  };
}

function versionList(manifest) {
  const current = manifestVersion(manifest);
  const older = archivedVersions(manifest).filter((entry) => entry.version !== current).sort((a, b) => b.version - a.version);
  return [{ version: current, savedAt: String(manifest?.updatedAt || "") }, ...older];
}

async function readJson(path, fallback = null) {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return fallback; }
}

async function atomicWrite(path, value) {
  const temporary = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`;
  await writeFile(temporary, value, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, path);
}

async function ensureCompileEnvironment(rootDir) {
  const declarations = await readFile(sdkTypesPath, "utf8");
  const config = {
    compilerOptions: {
      allowSyntheticDefaultImports: true,
      baseUrl: ".",
      jsx: "preserve",
      lib: ["ES2022"],
      module: "ESNext",
      moduleResolution: "Bundler",
      noEmit: true,
      paths: { "orbit/canvas": ["./orbit-canvas.d.ts"] },
      skipLibCheck: true,
      typeRoots: [],
      types: [],
      target: "ES2022",
    },
    include: ["*.canvas.tsx", "orbit-canvas.d.ts"],
  };
  await Promise.all([
    atomicWrite(join(rootDir, "orbit-canvas.d.ts"), declarations),
    atomicWrite(join(rootDir, "tsconfig.json"), `${JSON.stringify(config, null, 2)}\n`),
  ]);
}

export function validateCanvasSource(source) {
  const text = String(source || "").trim();
  if (!text) throw new Error("Include canvas_source with the complete TSX canvas.");
  if (Buffer.byteLength(text, "utf8") > MAX_SOURCE_BYTES) throw new Error("Keep the canvas source under 256 KB. Aggregate or trim inline data.");
  if (!/\bexport\s+default\b/.test(text)) throw new Error("The canvas must default-export one React component.");
  const { ts } = loadCompilers();
  const file = ts.createSourceFile("canvas.tsx", text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TSX);
  let violation = "";
  function visit(node) {
    if (violation) return;
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (node.moduleSpecifier.text !== "orbit/canvas") violation = `imports are closed. Import from “orbit/canvas”, not “${node.moduleSpecifier.text}”`;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      violation = "dynamic imports";
    } else if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && ts.isIdentifier(node.expression) && FORBIDDEN_GLOBALS.has(node.expression.text)) {
      violation = FORBIDDEN_GLOBALS.get(node.expression.text);
    } else if (ts.isIdentifier(node) && FORBIDDEN_GLOBALS.has(node.text)) {
      const parent = node.parent;
      const isPropertyName = (ts.isPropertyAccessExpression(parent) && parent.name === node)
        || (ts.isPropertyAssignment(parent) && parent.name === node)
        || (ts.isImportSpecifier(parent) && parent.name === node);
      if (!isPropertyName) violation = FORBIDDEN_GLOBALS.get(node.text);
    } else if (ts.isPropertyAccessExpression(node)) {
      const expression = node.expression.getText(file);
      const name = node.name.text;
      if (["window", "globalThis"].includes(expression) && FORBIDDEN_GLOBALS.has(name)) violation = FORBIDDEN_GLOBALS.get(name);
      else if (expression === "document" && name === "cookie") violation = "cookies";
      else if (expression === "window" && name === "open") violation = "new windows";
      else if (expression === "navigator" && name === "sendBeacon") violation = "sendBeacon";
      else if (["window", "document", "globalThis"].includes(expression) && name === "location") violation = "document navigation";
      else if ((expression === "location" || expression.endsWith(".location")) && ["href", "assign", "replace", "reload"].includes(name)) violation = "document navigation";
      else if (expression === "document" && name === "createElement") violation = "imperative DOM element creation";
    } else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(file);
      if (/^[a-z]/.test(tag) && FORBIDDEN_JSX.has(tag.toLowerCase())) violation = "raw loading or navigation elements";
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  if (violation) {
    const detail = violation.startsWith("imports are closed") ? violation : `cannot use ${violation}. Gather data first and inline the snapshot`;
    throw new Error(`Canvas source ${detail}.`);
  }
  return text;
}

let sdkExportNames = null;

/** The value exports of `orbit/canvas`, read from its declarations so bare inline JSX sees the same API a saved canvas imports. */
export function canvasSdkExports() {
  sdkExportNames ??= [...new Set(
    [...readFileSync(sdkTypesPath, "utf8").matchAll(/^\s*export\s+(?:declare\s+)?(?:function|const|class|let)\s+([A-Za-z_$][\w$]*)/gm)].map((match) => match[1]),
  )].filter((name) => !name.startsWith("__"));
  return sdkExportNames;
}

/**
 * The module for a canvas written inline in a chat reply. A reply can hold a
 * full module, the same as present_canvas takes, or bare JSX: bare JSX gets
 * every SDK export in scope and becomes the default export. Both go through
 * the same closed-module checks as a saved canvas.
 */
export function inlineCanvasModule(source) {
  return inlineCanvasWrap(source).module;
}

/** The inline module plus how many lines the wrapper adds above the agent's JSX, so type errors point at the agent's own lines. */
function inlineCanvasWrap(source) {
  const text = String(source || "").trim();
  if (!text) throw new Error("This inline canvas is empty.");
  if (Buffer.byteLength(text, "utf8") > MAX_INLINE_SOURCE_BYTES) throw new Error("Keep an inline canvas under 48 KB. Use present_canvas for anything larger.");
  if (/\bexport\s+default\b/.test(text)) return { module: validateCanvasSource(text), lineOffset: 0 };
  const header = `import { ${canvasSdkExports().join(", ")} } from "orbit/canvas";\n\nexport default function InlineCanvas() {\n  return (\n    <>\n`;
  return { module: validateCanvasSource(`${header}${text}\n    </>\n  );\n}\n`), lineOffset: header.split("\n").length - 1 };
}

/**
 * The SDK declarations for the components a block uses, plus the shared
 * types they reference, so a repair sees the real props instead of guessing.
 */
export function canvasDeclarationsFor(source) {
  const declarations = readFileSync(sdkTypesPath, "utf8");
  const moduleStart = declarations.indexOf('declare module "orbit/canvas"');
  const firstFunction = declarations.indexOf("export function", moduleStart);
  const shared = moduleStart >= 0 && firstFunction > moduleStart ? declarations.slice(moduleStart, firstFunction).trim() : "";
  const used = [...new Set([...String(source || "").matchAll(/<([A-Z][A-Za-z0-9]*)/g)].map((match) => match[1]))];
  const blocks = used.map((name) => declarations.match(new RegExp(`^[ \\t]*export function ${name}\\b[^]*?\\): [^;\\n]+;$`, "m"))?.[0]?.trim()).filter(Boolean);
  return [shared, ...blocks].filter(Boolean).join("\n\n");
}

/** The first esbuild error without the temporary file path, which means nothing to the reader. */
function compileErrorMessage(error) {
  const first = Array.isArray(error?.errors) ? error.errors[0] : null;
  return first?.text ? `This inline canvas did not compile: ${first.text}` : (error?.message || "This inline canvas did not compile.");
}

const FORMATTED_NUMBER = /^\s*[-+]?[$€£]?\s*\d[\d,]*(\.\d+)?\s*(%|x|k|K|M|B|pts)?\s*$/;
const NUMBERED_LIST = /(^|\s)1[.)]\s+\S[\s\S]*\s2[.)]\s+\S/;
const CHART_COMPONENTS = new Set([
  "LineChart", "AreaChart", "BarChart", "ComboChart", "WaterfallChart", "FunnelChart", "ScatterChart", "Heatmap",
  "PieChart", "DonutChart", "BarList", "ProgressToTarget", "Sparkline", "SparkChart", "UsageBar", "Matrix2x2", "FlowDiagram",
]);
const MAX_WARNINGS = 8;
const MAX_SERIES = 6;
const MAX_INLINE_ROWS = 40;
const MAX_TABLE_ROWS = 25;
const MAX_BOARD_LABEL_WORDS = 6;
const MAX_BOARD_NODES = 30;

export { CANVAS_SHAPES };

/** What each shape needs, checked against the components the canvas uses. */
const SHAPE_NEEDS = {
  report: [
    { any: ["Verdict", "PeriodReport"], advice: "A report leads with a Verdict that answers the question in one sentence, or uses PeriodReport with verdict." },
    { any: [...CHART_COMPONENTS, "PeriodReport"], advice: "A report needs the chart that explains the change, such as WaterfallChart, ComboChart, or LineChart, or PeriodReport." },
  ],
  decision: [
    { any: ["Recommendation", "Verdict"], advice: "A decision states the recommended option with Recommendation or a Verdict." },
    { any: ["Table", "Board", "Matrix2x2", "ScatterChart", "BarChart", "PeriodReport"], advice: "A decision shows the options side by side: a Table of options by criteria, a Board with layout=\"matrix\", or Matrix2x2." },
  ],
  plan: [{ any: ["Board", "Steps", "FlowDiagram"], advice: "A plan or flow shows its order and branches with Board layout=\"flow\" or Steps." }],
  map: [{ any: ["Board", "FlowDiagram"], advice: "A map shows what exists and how it connects with Board (layout=\"sitemap\" or \"flow\")." }],
  tool: [{ any: ["Slider", "TextInput", "Select", "Toggle", "Checkbox"], advice: "A tool needs inputs the reader changes, such as Slider or Select with useCanvasState, and Stats computed from them." }],
  queue: [{ any: ["ApprovalList"], advice: "A queue lets the reader pick items to hand back with ApprovalList and a prompt." }],
  brief: [{ any: ["Slides"], advice: "A brief for a call uses Slides, one finding per slide." }],
};
const ACTION_COMPONENTS = ["Recommendation", "ApprovalList", "AskButton", "Board", "CopyBlock"];
const ACTION_QUESTION = /\b(should|recommend|which|what to do|next steps?|prioriti[sz]e|decide|choose|fix|cut|pause|approve)\b/i;

/** Keeps the question and shape the agent planned, dropping anything malformed. */
export function planFields({ question, shape } = {}) {
  const fields = {};
  const text = String(question || "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (text) fields.question = text;
  if (CANVAS_SHAPES.includes(shape)) fields.shape = shape;
  return fields;
}

/**
 * Returns non-blocking advice: old habits (pre-formatted numbers, comparisons
 * written as text, numbered lists in one string, table-only memos), plus
 * checks that depend on the plan. `context` carries the canvas's `shape`,
 * `question`, and `datasets` from present_canvas. The agent gets these with
 * the present_canvas result and fixes them on the next save; the canvas
 * eval scores them.
 */
export function lintCanvasSource(source, context = {}) {
  const text = String(source || "");
  const { shape = "", question = "", datasets = {} } = context || {};
  const { ts } = loadCompilers();
  const file = ts.createSourceFile("canvas.tsx", text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TSX);
  const warnings = new Set();
  const counts = new Map();
  const firstAt = new Map();
  let inlineRows = 0;

  const tagName = (node) => node.tagName.getText(file);
  const attribute = (node, name) => node.attributes.properties.find((item) => ts.isJsxAttribute(item) && item.name.getText(file) === name);
  const literal = (node) => {
    if (!node) return null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node)) return node.text;
    if (ts.isJsxExpression(node)) return literal(node.expression);
    if (ts.isTemplateExpression(node)) return node.head.text;
    return null;
  };
  const strings = (node) => {
    const found = [];
    const walk = (child) => {
      const value = literal(child);
      if (value !== null && !ts.isJsxExpression(child) && !ts.isTemplateExpression(child)) found.push(value);
      ts.forEachChild(child, walk);
    };
    walk(node);
    return found;
  };
  const label = (node) => literal(attribute(node, "label")?.initializer) || "";
  /** The array literal an attribute holds, followed through a top-level const when it names one. */
  const arrayOf = (node, name) => {
    let expression = attribute(node, name)?.initializer;
    if (expression && ts.isJsxExpression(expression)) expression = expression.expression;
    if (expression && ts.isIdentifier(expression)) {
      const declaration = constants.get(expression.text);
      expression = declaration || null;
    }
    return expression && ts.isArrayLiteralExpression(expression) ? expression : null;
  };
  const constants = new Map();
  const collectConstants = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) constants.set(node.name.text, node.initializer);
    ts.forEachChild(node, collectConstants);
  };
  collectConstants(file);

  function visit(node) {
    if (ts.isArrayLiteralExpression(node) && node.elements.length && node.elements.every((element) => ts.isObjectLiteralExpression(element))) {
      inlineRows = Math.max(inlineRows, node.elements.length);
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = tagName(node);
      counts.set(tag, (counts.get(tag) || 0) + 1);
      if (!firstAt.has(tag)) firstAt.set(tag, node.getStart(file));
      if (tag === "Stat") {
        const value = literal(attribute(node, "value")?.initializer);
        const detail = literal(attribute(node, "detail")?.initializer);
        if (value !== null && FORMATTED_NUMBER.test(value)) {
          warnings.add(`Stat "${label(node)}" has value "${value}" as a string. Pass the raw number with format, for example value={62.3} format="currency".`);
        }
        if (detail && /\bvs\.?\s|\b(prior|previous)\b|\blast (week|month|quarter|year|period|\d+ days)\b|[+-]\d/i.test(detail) && !attribute(node, "previous")) {
          warnings.add(`Stat "${label(node)}" describes a comparison in detail ("${detail}"). Pass previous and goodDirection so Outpost computes and colors the change.`);
        } else if (shape === "report" && !attribute(node, "previous") && value === null) {
          warnings.add(`Stat "${label(node)}" has no previous. A report compares periods: pass previous and goodDirection.`);
        }
      }
      if (tag === "Table") {
        const rows = attribute(node, "rows");
        const formatted = rows ? strings(rows).filter((value) => FORMATTED_NUMBER.test(value) && /[$%,.x]/.test(value)).length : 0;
        if (formatted >= 3) {
          warnings.add("A Table has numbers pre-formatted as strings. Use columns with a type (currency, percent, number, delta) and raw numbers so they sort, total, and format consistently.");
        }
        const literalRows = arrayOf(node, "rows");
        if (literalRows && literalRows.elements.length > MAX_TABLE_ROWS && !attribute(node, "filterable")) {
          warnings.add(`A Table has ${literalRows.elements.length} rows. Add filterable, or show the top rows and put the rest behind Tabs.`);
        }
      }
      if (["LineChart", "AreaChart", "BarChart", "SparkChart"].includes(tag)) {
        const series = arrayOf(node, "series");
        if (series && series.elements.length > MAX_SERIES) {
          warnings.add(`A ${tag} has ${series.elements.length} series. Keep charts to ${MAX_SERIES} or fewer: show the top few and group the rest as Other, or split the chart.`);
        }
      }
      if (tag === "ComboChart") {
        const total = (arrayOf(node, "bars")?.elements.length || 0) + (arrayOf(node, "lines")?.elements.length || 0);
        if (total > MAX_SERIES) warnings.add(`A ComboChart has ${total} series. Keep it to one or two bars and one or two lines.`);
      }
      if (tag === "Board") {
        const nodes = arrayOf(node, "nodes");
        if (nodes) {
          if (nodes.elements.length > MAX_BOARD_NODES) warnings.add(`A Board has ${nodes.elements.length} nodes. Split it into smaller boards or group steps into frames.`);
          const long = nodes.elements
            .filter((element) => ts.isObjectLiteralExpression(element))
            .map((element) => element.properties.find((item) => ts.isPropertyAssignment(item) && item.name.getText(file) === "label"))
            .map((item) => (item ? literal(item.initializer) : null))
            .filter((value) => value && value.trim().split(/\s+/).length > MAX_BOARD_LABEL_WORDS);
          if (long.length) warnings.add(`Board labels should be ${MAX_BOARD_LABEL_WORDS} words or fewer: ${long.slice(0, 3).map((value) => `"${value}"`).join(", ")}. Move the rest into detail.`);
        }
      }
    }
    if (ts.isJsxElement(node)) {
      const tag = tagName(node.openingElement);
      const body = node.children.map(literal).filter((value) => value !== null).join(" ");
      if (["Callout", "Text", "Markdown"].includes(tag) && NUMBERED_LIST.test(body)) {
        warnings.add(`A numbered list is packed into ${tag}. Use Steps for a plan or Recommendation for each action.`);
      }
      if (tag === "Text" && /^\s*sources?\s*:/i.test(body)) {
        warnings.add("A source line is written as Text. Use Source under the chart or table, or Sources at the end.");
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);

  const has = (name) => (counts.get(name) || 0) > 0;
  const charts = [...CHART_COMPONENTS].reduce((sum, name) => sum + (counts.get(name) || 0), 0);
  if ((counts.get("Table") || 0) >= 2 && charts === 0 && !has("PeriodReport")) {
    warnings.add("This canvas is tables and text with no chart. Add the chart that explains the main change, such as ComboChart, WaterfallChart, or LineChart.");
  }
  if ((counts.get("Stat") || 0) >= 3 && (counts.get("Table") || 0) >= 1 && !has("Verdict")) {
    warnings.add("Lead with a Verdict that states the takeaway in one sentence.");
  }
  for (const need of SHAPE_NEEDS[shape] || []) {
    if (!need.any.some(has)) warnings.add(need.advice);
  }
  if (["report", "decision"].includes(shape) && has("Verdict")) {
    const verdictAt = firstAt.get("Verdict");
    const before = ["Table", ...CHART_COMPONENTS].filter((name) => firstAt.has(name) && firstAt.get(name) < verdictAt);
    if (before.length) warnings.add(`The Verdict comes after ${before[0]}. Put the answer first, then the evidence.`);
  }
  if ((ACTION_QUESTION.test(question) || shape === "decision") && !ACTION_COMPONENTS.some(has)) {
    warnings.add("The question asks what to do, but the canvas has nothing to act on. Add a Recommendation with a prompt, an ApprovalList, or an AskButton.");
  }
  const datasetNames = Object.keys(datasets || {});
  if (inlineRows > MAX_INLINE_ROWS) {
    warnings.add(`The source inlines an array of ${inlineRows} rows. Pass the rows in present_canvas datasets and read them with useDataset, so numbers are not copied by hand.`);
  }
  const unused = datasetNames.filter((name) => !text.includes(name));
  if (unused.length) warnings.add(`Dataset${unused.length === 1 ? "" : "s"} ${unused.map((name) => `"${name}"`).join(", ")} ${unused.length === 1 ? "is" : "are"} never read. Use useDataset or drop ${unused.length === 1 ? "it" : "them"}.`);
  return [...warnings].slice(0, MAX_WARNINGS);
}

async function typeCheck(sourcePath, rootDir, { lineOffset = 0 } = {}) {
  await new Promise((resolve) => setImmediate(resolve));
  const { ts } = loadCompilers();
  const options = {
    allowSyntheticDefaultImports: true,
    baseUrl: rootDir,
    jsx: ts.JsxEmit.Preserve,
    lib: ["lib.es2022.d.ts"],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    noImplicitAny: false,
    paths: { "orbit/canvas": [sdkTypesPath] },
    skipLibCheck: true,
    strict: false,
    types: [],
    target: ts.ScriptTarget.ES2022,
  };
  const program = ts.createProgram([sourcePath, sdkTypesPath], options);
  const diagnostics = ts.getPreEmitDiagnostics(program).filter((diagnostic) => diagnostic.file?.fileName === sourcePath);
  if (!diagnostics.length) return;
  const message = diagnostics.slice(0, 8).map((diagnostic) => {
    const position = diagnostic.file && Number.isInteger(diagnostic.start) ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start) : null;
    const line = position ? position.line + 1 - lineOffset : 0;
    const prefix = line > 0 ? `${line}:${position.character + 1} ` : "";
    return `${prefix}${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`;
  }).join("\n");
  throw new Error(`Canvas TypeScript check failed:\n${message}`);
}

/**
 * Datasets are baked into the bundle as a global set before the SDK loads, so
 * the canvas pane, the render check, archived versions, and published pages
 * all read the same numbers without another file to carry.
 */
async function compileCanvas(sourcePath, rootDir, datasets = {}) {
  const datasetModule = `globalThis.__ORBIT_CANVAS_DATASETS__ = ${JSON.stringify(datasets || {}).replace(/</g, "\\u003c")};`;
  const entry = `
    import "outpost:canvas-datasets";
    import React from "react";
    import { createRoot } from "react-dom/client";
    import Canvas from "outpost:canvas-source";
    import { __OutpostCanvasRuntime, __OUTPOST_CANVAS_CSS } from "orbit/canvas";
    const style = document.createElement("style");
    style.textContent = __OUTPOST_CANVAS_CSS;
    document.head.appendChild(style);
    createRoot(document.getElementById("root")).render(
      React.createElement(__OutpostCanvasRuntime, null, React.createElement(Canvas))
    );
  `;
  const result = await loadCompilers().build({
    absWorkingDir: rootDir,
    bundle: true,
    define: { "process.env.NODE_ENV": "\"production\"" },
    format: "iife",
    jsx: "automatic",
    logLevel: "silent",
    legalComments: "none",
    minify: true,
    nodePaths: [repoNodeModules],
    platform: "browser",
    plugins: [{
      name: "outpost-canvas-sdk",
      setup(buildApi) {
        buildApi.onResolve({ filter: /^outpost:canvas-entry$/ }, () => ({ path: "outpost:canvas-entry", namespace: "outpost-entry" }));
        buildApi.onLoad({ filter: /.*/, namespace: "outpost-entry" }, () => ({ contents: entry, loader: "jsx", resolveDir: rootDir }));
        buildApi.onResolve({ filter: /^outpost:canvas-datasets$/ }, () => ({ path: "outpost:canvas-datasets", namespace: "outpost-datasets" }));
        buildApi.onLoad({ filter: /.*/, namespace: "outpost-datasets" }, () => ({ contents: datasetModule, loader: "js" }));
        buildApi.onResolve({ filter: /^outpost:canvas-source$/ }, () => ({ path: sourcePath }));
        buildApi.onResolve({ filter: /^orbit\/canvas$/ }, () => ({ path: sdkPath, namespace: "outpost-runtime" }));
        buildApi.onResolve({ filter: /^(?:react|react-dom|react-dom\/client|react\/jsx-runtime)$/ }, (args) => ({ path: runtimeModules.get(args.path), namespace: "outpost-runtime" }));
        buildApi.onResolve({ filter: /.*/, namespace: "outpost-runtime" }, (args) => ({
          path: createRequire(args.importer).resolve(args.path),
          namespace: "outpost-runtime",
        }));
        buildApi.onLoad({ filter: /.*/, namespace: "outpost-runtime" }, async (args) => ({
          contents: await readFile(args.path, "utf8"),
          loader: args.path.endsWith(".json") ? "json" : "jsx",
          resolveDir: dirname(args.path),
        }));
      },
    }],
    sourcemap: false,
    stdin: undefined,
    target: ["es2022"],
    write: false,
    entryPoints: ["outpost:canvas-entry"],
  });
  const output = result.outputFiles?.[0]?.text || "";
  if (!output) throw new Error("Outpost could not compile the canvas.");
  return output;
}

/**
 * `renderCheck` renders a compiled bundle the way the canvas pane does and
 * returns { errors, warnings, screenshots }. Errors block the save.
 */
export function createCanvasManager({ rootDir, renderCheck = null }) {
  if (!rootDir) throw new Error("Canvas root directory is required.");
  const stateWrites = new Map();
  const markupWrites = new Map();
  const refreshes = new Map();
  const inlineBuilds = new Map();

  /** Serializes read-modify-write cycles on one canvas's markup file. */
  function withMarkup(canvasId, task) {
    const pending = (markupWrites.get(canvasId) || Promise.resolve()).then(async () => {
      const paths = pathsFor(rootDir, canvasId);
      const saved = await readJson(paths.markup, {});
      const file = { versions: saved?.versions && typeof saved.versions === "object" ? saved.versions : {} };
      const result = await task(file, paths);
      if (result?.write) await atomicWrite(paths.markup, JSON.stringify(file));
      return result?.value;
    });
    markupWrites.set(canvasId, pending.catch(() => {}));
    return pending;
  }

  /**
   * Before a rebuild replaces the bundle, keeps the outgoing version when it
   * has markup so the user can still open it from the version picker. A
   * version without markup is simply replaced.
   */
  async function archiveOutgoingVersion(canvasId, previous, paths) {
    const outgoing = manifestVersion(previous);
    let versions = archivedVersions(previous);
    if (!outgoing) return versions;
    await withMarkup(canvasId, async (file) => {
      if (!hasLiveMarkup(cleanMarkupDocument(file.versions[outgoing]))) {
        if (!(outgoing in file.versions)) return null;
        delete file.versions[outgoing];
        return { write: true };
      }
      const archive = archivedPaths(paths, outgoing);
      await mkdir(paths.versions, { recursive: true, mode: 0o700 });
      const copied = await copyFile(paths.bundle, archive.bundle).then(() => true, () => false);
      if (!copied) return null;
      await copyFile(paths.state, archive.state).catch(() => writeFile(archive.state, "{}", { mode: 0o600 }));
      versions = [...versions.filter((entry) => entry.version !== outgoing), { version: outgoing, savedAt: String(previous.updatedAt || new Date().toISOString()) }];
      const dropped = versions.slice(0, Math.max(0, versions.length - MAX_MARKED_VERSIONS));
      versions = versions.slice(-MAX_MARKED_VERSIONS);
      for (const entry of dropped) {
        const old = archivedPaths(paths, entry.version);
        await Promise.all([rm(old.bundle, { force: true }), rm(old.state, { force: true })]);
        delete file.versions[entry.version];
      }
      return { write: dropped.length > 0 };
    });
    return versions;
  }

  /**
   * Returns the canvas manifest, recompiling first when the source or SDK is
   * newer than the bundle. Concurrent callers for one canvas share a recompile.
   */
  function refreshManifest(canvasId) {
    if (refreshes.has(canvasId)) return refreshes.get(canvasId);
    const pending = (async () => {
      const paths = pathsFor(rootDir, canvasId);
      const manifest = await readJson(paths.manifest);
      const [sourceStats, bundleStats, sdkStats] = await Promise.all([
        stat(paths.source).catch(() => null),
        stat(paths.bundle).catch(() => null),
        stat(sdkPath).catch(() => null),
      ]);
      if (!manifest || !bundleStats) throw new Error(UNAVAILABLE_MESSAGE);
      const staleForSdk = Boolean(sdkStats && sdkStats.mtimeMs > bundleStats.mtimeMs);
      if (!sourceStats || (sourceStats.mtimeMs <= bundleStats.mtimeMs && !staleForSdk)) return manifest;
      validateCanvasSource(await readFile(paths.source, "utf8"));
      await typeCheck(paths.source, rootDir);
      await atomicWrite(paths.bundle, await compileCanvas(paths.source, rootDir, (await readJson(paths.datasets, {}))?.datasets || {}));
      const builtAt = new Date(Math.max(Date.now(), sourceStats.mtimeMs, sdkStats?.mtimeMs || 0));
      await utimes(paths.bundle, builtAt, builtAt);
      const refreshedManifest = {
        ...manifest,
        revision: Math.max(0, Number(manifest.revision) || 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      await atomicWrite(paths.manifest, JSON.stringify(refreshedManifest, null, 2));
      return refreshedManifest;
    })().finally(() => refreshes.delete(canvasId));
    refreshes.set(canvasId, pending);
    return pending;
  }

  /** Keeps the most recently used inline bundles and drops the rest with their sources. */
  async function pruneInlineBundles(directory) {
    const names = (await readdir(directory).catch(() => [])).filter((name) => name.endsWith(".canvas.js"));
    if (names.length <= MAX_INLINE_BUNDLES) return;
    const dated = await Promise.all(names.map(async (name) => ({ name, used: (await stat(join(directory, name)).catch(() => null))?.mtimeMs || 0 })));
    dated.sort((a, b) => b.used - a.used);
    await Promise.all(dated.slice(MAX_INLINE_BUNDLES).flatMap(({ name }) => {
      const base = name.slice(0, -".canvas.js".length);
      return [rm(join(directory, name), { force: true }), rm(join(directory, `${base}.canvas.tsx`), { force: true })];
    }));
  }

  /** A failed check (no window, crashed renderer) never blocks a save; it becomes a warning. */
  async function runRenderCheck(canvasId, bundle, paths) {
    if (!renderCheck) return { errors: [], warnings: [], screenshots: [] };
    try {
      const result = await renderCheck({ id: canvasId, bundle, state: await readJson(paths.state, {}) });
      return { errors: result?.errors || [], warnings: result?.warnings || [], screenshots: result?.screenshots || [], theme: result?.theme, width: result?.width };
    } catch (error) {
      return { errors: [], warnings: [`Outpost could not run the render check (${error.message || error}), so the layout is unverified.`], screenshots: [] };
    }
  }

  return {
    rootDir,
    /**
     * Saves and compiles a canvas. Omitting `datasets` keeps the datasets from
     * the last save, so a layout fix does not have to resend the data; pass
     * `{}` to clear them. `question` and `shape` are the plan the canvas was
     * built from, kept on the manifest for review and for the eval.
     */
    async save({ id, title, source, datasets, dataSources, question, shape }) {
      const canvasId = safeId(id);
      const text = validateCanvasSource(source);
      await mkdir(rootDir, { recursive: true, mode: 0o700 });
      await ensureCompileEnvironment(rootDir);
      const paths = pathsFor(rootDir, canvasId);
      const previous = await readJson(paths.manifest, {});
      const previousData = await readJson(paths.datasets, null);
      const data = datasets === undefined ? (previousData?.datasets || {}) : normalizeCanvasDatasets(datasets);
      const sources = dataSources === undefined ? (previousData?.sources || []) : normalizeDataSources(dataSources);
      const missing = datasetReferences(text).filter((name) => !Object.hasOwn(data, name));
      if (missing.length) {
        const available = Object.keys(data);
        throw new Error(`The canvas reads ${missing.map((name) => `"${name}"`).join(", ")} with useDataset, but ${available.length ? `the datasets are ${available.map((name) => `"${name}"`).join(", ")}` : "no datasets were passed"}. Pass ${missing.length === 1 ? "it" : "them"} in datasets or fix the name.`);
      }
      const previousSource = await readFile(paths.source, "utf8").catch(() => null);
      await atomicWrite(paths.source, `${text}\n`);
      let render = null;
      let versions = archivedVersions(previous);
      try {
        await typeCheck(paths.source, rootDir);
        const bundle = await compileCanvas(paths.source, rootDir, data);
        render = await runRenderCheck(canvasId, bundle, paths);
        if (render.errors.length) throw new Error(`Outpost rendered the canvas and it failed. Nothing was saved.\n${render.errors.join("\n")}`);
        versions = await archiveOutgoingVersion(canvasId, previous, paths);
        await atomicWrite(paths.bundle, bundle);
        if (Object.keys(data).length || sources.length) await atomicWrite(paths.datasets, JSON.stringify({ datasets: data, sources }));
        else await rm(paths.datasets, { force: true });
      } catch (error) {
        if (previousSource !== null) {
          await atomicWrite(paths.source, previousSource);
        } else {
          await rm(paths.source, { force: true });
        }
        throw error;
      }
      const manifest = {
        id: canvasId,
        title: String(title || "Canvas").trim().slice(0, 80),
        fileName: `${canvasId}.canvas.tsx`,
        revision: Math.max(0, Number(previous.revision) || 0) + 1,
        version: manifestVersion(previous) + 1,
        ...(versions.length ? { versions } : {}),
        ...planFields({ question: question ?? previous.question, shape: shape ?? previous.shape }),
        ...(Object.keys(data).length ? { datasets: Object.fromEntries(Object.entries(data).map(([name, rows]) => [name, rows.length])) } : {}),
        updatedAt: new Date().toISOString(),
      };
      await atomicWrite(paths.manifest, JSON.stringify(manifest, null, 2));
      const warnings = [...lintCanvasSource(text, { shape: manifest.shape, question: manifest.question, datasets: data }), ...render.warnings];
      return {
        ...manifest,
        warnings,
        ...(render.screenshots.length ? { screenshots: render.screenshots, renderCheck: { theme: render.theme, width: render.width } } : {}),
      };
    },
    /**
     * Compiles a canvas written inline in a chat reply and returns its bundle.
     * Bundles are keyed by the module's hash, so a reply that renders again
     * (scrolling, reopening the chat) reuses the build. Inline canvases have
     * no manifest, versions, datasets, or saved state.
     */
    compileInline(source) {
      let text;
      try {
        text = inlineCanvasWrap(source).module;
      } catch (error) {
        return Promise.reject(error);
      }
      const hash = createHash("sha256").update(text).digest("hex").slice(0, 24);
      if (inlineBuilds.has(hash)) return inlineBuilds.get(hash);
      const pending = (async () => {
        const directory = join(rootDir, INLINE_DIR);
        const sourcePath = join(directory, `${hash}.canvas.tsx`);
        const bundlePath = join(directory, `${hash}.canvas.js`);
        const id = `inline-${hash}`;
        const [bundleStats, sdkStats] = await Promise.all([stat(bundlePath).catch(() => null), stat(sdkPath).catch(() => null)]);
        if (bundleStats && !(sdkStats && sdkStats.mtimeMs > bundleStats.mtimeMs)) {
          const cached = await readFile(bundlePath, "utf8").catch(() => "");
          if (cached) {
            const now = new Date();
            await utimes(bundlePath, now, now).catch(() => {});
            return { id, bundle: cached };
          }
        }
        await mkdir(directory, { recursive: true, mode: 0o700 });
        await atomicWrite(sourcePath, `${text}\n`);
        let bundle;
        try {
          bundle = await compileCanvas(sourcePath, rootDir);
        } catch (error) {
          throw new Error(compileErrorMessage(error));
        }
        await atomicWrite(bundlePath, bundle);
        await pruneInlineBundles(directory);
        return { id, bundle };
      })().finally(() => inlineBuilds.delete(hash));
      inlineBuilds.set(hash, pending);
      return pending;
    },
    /**
     * Checks an inline canvas the way a saved canvas is checked: closed-module
     * rules, a TypeScript check against the SDK, a compile, and a render with
     * no screenshots. Returns { ok, errors } and never throws, so a reply
     * with a broken block still finishes.
     */
    async checkInline(source) {
      let wrapped;
      try {
        wrapped = inlineCanvasWrap(source);
      } catch (error) {
        return { ok: false, errors: [error.message] };
      }
      const hash = createHash("sha256").update(wrapped.module).digest("hex").slice(0, 24);
      const directory = join(rootDir, INLINE_DIR);
      const sourcePath = join(directory, `${hash}.canvas.tsx`);
      try {
        await mkdir(directory, { recursive: true, mode: 0o700 });
        await atomicWrite(sourcePath, `${wrapped.module}\n`);
        await typeCheck(sourcePath, rootDir, { lineOffset: wrapped.lineOffset });
      } catch (error) {
        return { ok: false, errors: [String(error.message || error).replace(/^Canvas TypeScript check failed:\n/, "")] };
      }
      let built;
      try {
        built = await this.compileInline(source);
      } catch (error) {
        return { ok: false, errors: [error.message] };
      }
      if (!renderCheck) return { ok: true, errors: [] };
      try {
        const result = await renderCheck({ id: built.id, bundle: built.bundle, state: {}, quick: true });
        const errors = result?.errors || [];
        return { ok: errors.length === 0, errors };
      } catch {
        return { ok: true, errors: [] };
      }
    },
    async revision(id) {
      const manifest = await refreshManifest(safeId(id));
      return { id: manifest.id, revision: Math.max(0, Number(manifest.revision) || 0), version: manifestVersion(manifest) };
    },
    /**
     * Loads the current bundle, or an archived one when `version` names an
     * earlier build that was kept for its markup.
     */
    async load(id, { version = null } = {}) {
      const canvasId = safeId(id);
      const paths = pathsFor(rootDir, canvasId);
      const manifest = await refreshManifest(canvasId);
      const current = manifestVersion(manifest);
      const requested = Math.floor(Number(version)) || current;
      const versions = versionList(manifest);
      if (requested !== current && !versions.some((entry) => entry.version === requested)) throw new Error("That version of the canvas is no longer kept.");
      const source = requested === current ? paths : archivedPaths(paths, requested);
      const [bundle, state] = await Promise.all([
        readFile(source.bundle, "utf8").catch(() => ""),
        readJson(source.state, {}),
      ]);
      if (!bundle) throw new Error(UNAVAILABLE_MESSAGE);
      return { canvas: { ...manifest, version: current, viewingVersion: requested }, bundle, state, versions };
    },
    /** The markup document for one version (the current one by default). */
    async markup(id, { version = null } = {}) {
      const canvasId = safeId(id);
      const manifest = await readJson(pathsFor(rootDir, canvasId).manifest, {});
      const target = Math.floor(Number(version)) || manifestVersion(manifest);
      return withMarkup(canvasId, async (file) => ({ value: { version: target, ...cleanMarkupDocument(file.versions[target]) } }));
    },
    /**
     * Merges changed shapes into one version's markup (newest edit per shape
     * wins). The markup width locks on the first shape and unlocks once every
     * shape is erased, so an empty canvas goes back to filling the pane.
     */
    async saveMarkup(id, { version, width = null, shapes = [] } = {}) {
      const canvasId = safeId(id);
      const target = Math.floor(Number(version));
      if (!Number.isFinite(target) || target <= 0) throw new Error("Markup needs a canvas version.");
      return withMarkup(canvasId, async (file) => {
        const existing = cleanMarkupDocument(file.versions[target]);
        const merged = mergeMarkupShapes(existing.shapes, Array.isArray(shapes) ? shapes : []);
        const live = liveMarkupShapes(merged.shapes).length > 0;
        const nextWidth = live ? (existing.width || cleanMarkupWidth(width)) : null;
        const next = { width: nextWidth, shapes: merged.shapes };
        const changed = merged.changed.length > 0 || nextWidth !== existing.width;
        if (changed) file.versions[target] = next;
        return { write: changed, value: { version: target, ...next, changed: merged.changed } };
      });
    },
    async source(id) {
      return readFile(pathsFor(rootDir, safeId(id)).source, "utf8");
    },
    /** The datasets and their sources from the last save: { datasets, sources }. */
    async data(id) {
      const saved = await readJson(pathsFor(rootDir, safeId(id)).datasets, null);
      return { datasets: saved?.datasets || {}, sources: saved?.sources || [] };
    },
    /** The persisted canvas state, such as table sorts and Board edits. */
    async state(id) {
      return readJson(pathsFor(rootDir, safeId(id)).state, {});
    },
    async manifest(id) {
      return readJson(pathsFor(rootDir, safeId(id)).manifest, null);
    },
    async setState(id, key, value) {
      const canvasId = safeId(id);
      const stateKey = String(key || "").trim().slice(0, 120);
      if (!stateKey) throw new Error("Canvas state needs a key.");
      const pending = (stateWrites.get(canvasId) || Promise.resolve()).then(async () => {
        const paths = pathsFor(rootDir, canvasId);
        const current = await readJson(paths.state, {});
        const next = { ...current, [stateKey]: value };
        const serialized = JSON.stringify(next, null, 2);
        if (Buffer.byteLength(serialized, "utf8") > MAX_STATE_BYTES) throw new Error("Canvas state is too large.");
        await atomicWrite(paths.state, serialized);
        return { saved: true };
      });
      stateWrites.set(canvasId, pending.catch(() => {}));
      return pending;
    },
    async remove(id) {
      const canvasId = safeId(id);
      const paths = pathsFor(rootDir, canvasId);
      await Promise.all(Object.values(paths).map((path) => rm(path, { force: true, recursive: true })));
      return { removed: true };
    },
  };
}
