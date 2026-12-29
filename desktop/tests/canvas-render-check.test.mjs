import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createCanvasManager } from "../electron/canvases/canvas-manager.mjs";
import { CANVAS_CHECK_WIDTH, canvasCheckDocument, createCanvasRenderCheck, summarizeCanvasProbe } from "../electron/canvases/canvas-render-check.mjs";
import { createTeammateToolRuntime } from "../electron/workspace/teammate-tools.mjs";

const require = createRequire(import.meta.url);
const SOURCE = `import { H1, Stack } from "orbit/canvas";
export default function Report() { return <Stack><H1>Report</H1></Stack>; }`;

const cleanProbe = { height: 600, textLength: 120, crashed: false, offscreen: [], sideScroll: [], spills: [], truncated: [], emptyTables: 0, collapsedCharts: 0, faint: [] };

/** Bundles a module that imports the real SDK and renders it to static HTML in Node. */
async function renderSdk(body) {
  const dir = await mkdtemp(join(tmpdir(), "orbit-sdk-render-"));
  try {
    const sdk = new URL("../electron/canvases/canvas-sdk.jsx", import.meta.url).pathname;
    const entry = `import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as Outpost from ${JSON.stringify(sdk)};
export function render() { const { Stat, Table, Delta } = Outpost; return renderToStaticMarkup(${body}); }`;
    const { build } = require("esbuild");
    const out = join(dir, "render.cjs");
    await build({ stdin: { contents: entry, loader: "jsx", resolveDir: dir }, bundle: true, format: "cjs", platform: "node", jsx: "automatic", outfile: out, logLevel: "silent", nodePaths: [new URL("../node_modules", import.meta.url).pathname] });
    return require(out).render();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("Stat writes absolute and percent change, reads New for a zero prior, and offers a tile", async () => {
  const both = await renderSdk(`<Stat variant="tile" label="Conversions" value={77} previous={61} format="number" change="both" />`);
  assert.match(both, /outpost-stat is-tile/);
  assert.match(both, /16 \(26\.2%\)/);
  assert.match(both, /tone-success/);

  const cost = await renderSdk(`<Stat label="Cost / conv" value={177.02} previous={259.27} format={{ type: "currency", decimals: 2 }} change="both" goodDirection="down" />`);
  assert.match(cost, /\$82\.25 \(31\.7%\)/);
  assert.match(cost, /tone-success/, "a falling cost is good when goodDirection is down");

  const rate = await renderSdk(`<Stat label="CTR" value={0.057} previous={0.0445} format={{ type: "percent", decimals: 2 }} change="both" />`);
  assert.match(rate, /1\.25 pts \(28\.1%\)/);

  const fresh = await renderSdk(`<Stat label="Phone" value={12} previous={0} format="number" />`);
  assert.match(fresh, />New</);
  assert.doesNotMatch(fresh, /tone-success|tone-danger/);

  const plain = await renderSdk(`<Stat label="Leads" value={120} previous={92} format="number" />`);
  assert.match(plain, />30%</, "the default stays a rounded percent");
  assert.doesNotMatch(plain, /is-tile/);
});

test("a Table change column compares two columns, totals them, and right-aligns numbers", async () => {
  const html = await renderSdk(`<Table
    columns={[
      { key: "id", label: "Campaign" },
      { key: "conv", label: "Conv.", type: "number" },
      { key: "prior", label: "Prior", type: "number" },
      { key: "change", label: "Change", type: "change", current: "conv", previous: "prior" },
      { key: "cpl", label: "CPL", type: "currency", total: "none", placeholder: "N/A" },
    ]}
    rows={[
      { id: "Arc Flash", conv: 23, prior: 15, cpl: 158.95 },
      { id: "NFPA 70E Online", conv: 10, prior: 0, cpl: 129.02 },
      { id: "IR Scanning", conv: 0, prior: 3, cpl: null },
    ]}
    totals
    totalsLabel="Total CP"
  />`);
  assert.match(html, /8 \(53\.3%\)/);
  assert.match(html, />New</);
  assert.match(html, /3 \(100\.0%\)/);
  assert.match(html, />N\/A</);
  assert.match(html, /Total CP/);
  assert.match(html, /<tfoot>[\s\S]*15 \(83\.3%\)/, "the total change compares 33 with 18");
  assert.doesNotMatch(html.slice(html.indexOf("<tfoot>")), /N\/A/, "a total of none stays blank");
  assert.match(html, /<th style="text-align:right"><button type="button">Conv\./, "number columns right-align without columnAlign");
});

test("Delta with show reads the metric format, and keyed components typecheck", async () => {
  const html = await renderSdk(`<Delta current={45} previous={28} format="number" show="both" />`);
  assert.match(html, /17 \(60\.7%\)/);
  const root = await mkdtemp(join(tmpdir(), "orbit-canvas-key-"));
  try {
    const manager = createCanvasManager({ rootDir: root });
    const saved = await manager.save({
      id: "keyed",
      title: "Keyed",
      source: `import { Card, CardBody, Stack } from "orbit/canvas";
export default function K() { return <Stack>{[1, 2].map((n) => <Card key={n}><CardBody>{n}</CardBody></Card>)}</Stack>; }`,
    });
    assert.equal(saved.revision, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("render errors block the save and keep the last working canvas", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-canvas-check-"));
  let fail = false;
  const manager = createCanvasManager({
    rootDir: root,
    renderCheck: async () => fail
      ? { errors: ["The canvas threw while rendering: rows is undefined."], warnings: [], screenshots: [] }
      : { errors: [], warnings: ["This text is truncated: outpost-stat \"$13,630.\"."], screenshots: ["data:image/png;base64,AAAA"], theme: "dark", width: 440 },
  });
  try {
    const saved = await manager.save({ id: "report", title: "Report", source: SOURCE });
    assert.deepEqual(saved.screenshots, ["data:image/png;base64,AAAA"]);
    assert.deepEqual(saved.renderCheck, { theme: "dark", width: 440 });
    assert.ok(saved.warnings.some((warning) => /truncated/.test(warning)));
    const bundle = await readFile(join(root, "report.canvas.js"), "utf8");

    fail = true;
    await assert.rejects(
      () => manager.save({ id: "report", title: "Report", source: SOURCE.replace("Report</H1>", "Changed</H1>") }),
      /Nothing was saved[\s\S]*rows is undefined/,
    );
    assert.match(await manager.source("report"), /Report<\/H1>/);
    assert.equal(await readFile(join(root, "report.canvas.js"), "utf8"), bundle);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a render check that cannot run warns instead of blocking", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-canvas-check-"));
  try {
    const manager = createCanvasManager({ rootDir: root, renderCheck: async () => { throw new Error("GPU process crashed"); } });
    const saved = await manager.save({ id: "report", title: "Report", source: SOURCE });
    assert.equal(saved.revision, 1);
    assert.ok(saved.warnings.some((warning) => /could not run the render check \(GPU process crashed\)/.test(warning)));
    assert.equal(saved.screenshots, undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("probe results become blocking errors and specific warnings", () => {
  assert.deepEqual(summarizeCanvasProbe([{ theme: "dark", probe: cleanProbe, errors: [] }, { theme: "light", probe: cleanProbe, errors: [] }]), { errors: [], warnings: [] });

  const thrown = summarizeCanvasProbe([{ theme: "dark", probe: cleanProbe, errors: ["boom", "boom"] }]);
  assert.equal(thrown.errors.length, 1);
  assert.match(thrown.errors[0], /threw while rendering: boom\./);

  assert.match(summarizeCanvasProbe([{ theme: "dark", probe: { ...cleanProbe, textLength: 0 }, errors: [] }]).errors[0], /rendered nothing visible/);
  assert.match(summarizeCanvasProbe([{ theme: "dark", timedOut: true, errors: [] }]).errors[0], /did not finish rendering/);

  const layout = summarizeCanvasProbe([
    { theme: "dark", probe: { ...cleanProbe, spills: ["outpost-stat \"$13,630.87\""], offscreen: ["outpost-row \"a\"", "outpost-row \"b\"", "outpost-row \"c\"", "outpost-row \"d\""], sideScroll: ["outpost-table-wrap \"Campaign\""], emptyTables: 1 }, errors: [] },
    { theme: "light", probe: { ...cleanProbe, faint: [{ text: "outpost-text \"Note\"", ratio: 1.4 }] }, errors: [] },
  ]);
  assert.deepEqual(layout.errors, []);
  assert.ok(layout.warnings.some((warning) => warning.includes(`${CANVAS_CHECK_WIDTH} px`) && warning.includes("$13,630.87")));
  assert.ok(layout.warnings.some((warning) => /cut off: .*and 1 more/.test(warning)));
  assert.ok(layout.warnings.some((warning) => /1 table renders with no rows/.test(warning)));
  assert.ok(layout.warnings.some((warning) => /In the light theme, .*contrast 1\.4:1/.test(warning)));
  assert.ok(!layout.warnings.some((warning) => /sideways/.test(warning)), "wide tables are left to the screenshot");
});

test("the check document collects errors before the bundle runs and escapes script content", () => {
  const html = canvasCheckDocument({ id: "report", bundle: "console.log('</script>')", state: { a: 1 }, theme: "light", fontCss: "" });
  assert.ok(html.indexOf("__outpostCheck") < html.indexOf("__ORBIT_CANVAS_BOOT__"));
  assert.match(html, /"theme":\{"kind":"light"\}/);
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(html, /console\.log\('<\/script>'\)/);
  assert.equal(createCanvasRenderCheck({}), null, "no BrowserWindow means no check");
});

test("present_canvas hands the screenshots to the agent without storing them on the card", async () => {
  const mutations = [];
  const runtime = createTeammateToolRuntime({
    teammates: [],
    modelCatalog: [],
    conversationId: "chat-1",
    onMutation: (mutation) => mutations.push(mutation),
    canvasManager: {
      async save({ id, title }) {
        return { id, title, fileName: `${id}.canvas.tsx`, revision: 1, updatedAt: "2026-10-16T12:00:00.000Z", warnings: [], screenshots: ["data:image/png;base64,AAAA", "data:image/png;base64,BBBB"], renderCheck: { theme: "dark", width: 440 } };
      },
    },
  });
  const result = await runtime.executeTool("present_canvas", { question: "What changed this month?", shape: "report", title: "Report", id: "report", canvas_source: SOURCE });
  assert.deepEqual(result.imageDataUrls, ["data:image/png;base64,AAAA", "data:image/png;base64,BBBB"]);
  const payload = JSON.parse(result.text);
  assert.match(payload.message, /screenshots show the canvas at the 440 px canvas pane width in the dark theme/);
  const presented = mutations.find((mutation) => mutation.type === "canvas_presented");
  assert.equal(presented.canvas.file.screenshots, undefined);
  assert.equal(presented.canvas.file.renderCheck, undefined);
});

test("the render check module is wired into the desktop canvas manager", async () => {
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.match(main, /renderCheck: createCanvasRenderCheck\(\{ BrowserWindow \}\)/);
});

test("inline canvas checks use the quick render and fail on render errors", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-canvas-check-"));
  const calls = [];
  let fail = true;
  try {
    const manager = createCanvasManager({
      rootDir: root,
      renderCheck: async (input) => {
        calls.push(input);
        return fail ? { errors: ["The canvas threw while rendering: series is undefined."], warnings: [] } : { errors: [], warnings: [] };
      },
    });
    const source = '<Stat label="Leads" value={4} />';
    assert.deepEqual(await manager.checkInline(source), { ok: false, errors: ["The canvas threw while rendering: series is undefined."] });
    assert.equal(calls[0].quick, true);
    assert.match(calls[0].id, /^inline-/);
    fail = false;
    assert.deepEqual(await manager.checkInline(source), { ok: true, errors: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
