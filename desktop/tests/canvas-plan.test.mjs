import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CANVAS_SHAPES, createCanvasManager, lintCanvasSource } from "../electron/canvases/canvas-manager.mjs";
import { boardEditsFromState, createTeammateToolRuntime } from "../electron/workspace/teammate-tools.mjs";

async function withManager(run) {
  const rootDir = await mkdtemp(join(tmpdir(), "orbit-canvas-plan-"));
  try {
    await run(createCanvasManager({ rootDir }));
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
}

const ROWS = [
  { campaign: "Brand", period: "current", spend: 410, leads: 22 },
  { campaign: "Brand", period: "previous", spend: 380, leads: 19 },
  { campaign: "NFPA 70E Training", period: "current", spend: 3120, leads: 52 },
  { campaign: "NFPA 70E Training", period: "previous", spend: 3300, leads: 40 },
];

const DATA_SOURCE = `
  import { Stack, Stat, Table, Verdict, WaterfallChart, comparePeriods, useDataset } from "orbit/canvas";
  export default function Report() {
    const { totals, rows } = comparePeriods(useDataset("campaigns"), { by: "campaign", metrics: ["spend", "leads"] });
    return <Stack>
      <Verdict title="Leads rose while spend fell." />
      <Stat label="Leads" value={totals.current.leads} previous={totals.previous.leads} format="number" />
      <WaterfallChart start={{ label: "Prior", value: totals.previous.leads }} steps={rows.map((row) => ({ label: row.campaign, value: row.leads - row.leads_previous }))} end={{ label: "Now" }} />
      <Table columns={[{ key: "campaign", label: "Campaign" }, { key: "leads", label: "Leads", type: "number" }, { key: "change", label: "vs prior", type: "change", current: "leads", previous: "leads_previous" }]} rows={rows} />
    </Stack>;
  }
`;

test("datasets are validated, baked into the bundle, and kept on the manifest", async () => {
  await withManager(async (manager) => {
    const saved = await manager.save({
      id: "ads",
      title: "Ads",
      source: DATA_SOURCE,
      datasets: { campaigns: ROWS },
      dataSources: [{ dataset: "campaigns", tool: "google_ads_performance", arguments: { date_from: "2026-10-01" } }],
      question: "Why did leads rise?",
      shape: "report",
    });
    assert.equal(saved.question, "Why did leads rise?");
    assert.equal(saved.shape, "report");
    assert.deepEqual(saved.datasets, { campaigns: 4 });
    assert.deepEqual(saved.warnings, []);
    const loaded = await manager.load("ads");
    assert.match(loaded.bundle, /__ORBIT_CANVAS_DATASETS__/);
    assert.match(loaded.bundle, /NFPA 70E Training/);
    assert.ok(loaded.bundle.indexOf("__ORBIT_CANVAS_DATASETS__") < loaded.bundle.indexOf("No dataset named"), "datasets are set before the SDK reads them");
    const data = await manager.data("ads");
    assert.equal(data.datasets.campaigns.length, 4);
    assert.equal(data.sources[0].tool, "google_ads_performance");

    const relaid = await manager.save({ id: "ads", title: "Ads", source: DATA_SOURCE.replace("Leads rose", "Leads are up") });
    assert.deepEqual(relaid.datasets, { campaigns: 4 }, "omitting datasets keeps the last ones");
    assert.equal(relaid.shape, "report", "the plan carries over too");

    await assert.rejects(
      () => manager.save({ id: "ads", title: "Ads", source: DATA_SOURCE, datasets: {} }),
      /reads "campaigns" with useDataset, but no datasets were passed/,
    );
    await assert.rejects(
      () => manager.save({ id: "ads", title: "Ads", source: DATA_SOURCE, datasets: { campaign: ROWS } }),
      /the datasets are "campaign"/,
    );
    assert.match((await manager.load("ads")).bundle, /Leads are up/, "a rejected save keeps the last working canvas");
  });
});

test("shape checks ask each kind of canvas for what its first screen needs", () => {
  const tableOnly = `import { Stack, Table } from "orbit/canvas";
    export default function A() { return <Stack><Table rows={[]} /></Stack>; }`;
  const report = lintCanvasSource(tableOnly, { shape: "report", question: "What changed?" }).join("\n");
  assert.match(report, /leads with a Verdict/);
  assert.match(report, /chart that explains the change/);
  assert.match(lintCanvasSource(tableOnly, { shape: "plan" }).join("\n"), /Board layout="flow" or Steps/);
  assert.match(lintCanvasSource(tableOnly, { shape: "queue" }).join("\n"), /ApprovalList/);
  assert.match(lintCanvasSource(tableOnly, { shape: "brief" }).join("\n"), /Slides/);
  assert.match(lintCanvasSource(tableOnly, { shape: "tool" }).join("\n"), /Slider/);
  assert.match(lintCanvasSource(tableOnly, { shape: "other", question: "Which campaign should we pause?" }).join("\n"), /nothing to act on/);
  assert.deepEqual(lintCanvasSource(tableOnly, { shape: "other", question: "How many rows are there?" }), []);
  assert.deepEqual(CANVAS_SHAPES, ["report", "decision", "plan", "map", "tool", "queue", "brief", "other"]);
});

test("content checks catch answers buried below evidence, crowded charts, and hand-copied data", () => {
  const late = `import { Stack, Table, Verdict, LineChart } from "orbit/canvas";
    export default function A() { return <Stack><Table rows={[]} /><Verdict title="Up" /><LineChart categories={["a"]} series={[{name:"1",data:[1]},{name:"2",data:[1]},{name:"3",data:[1]},{name:"4",data:[1]},{name:"5",data:[1]},{name:"6",data:[1]},{name:"7",data:[1]}]} /></Stack>; }`;
  const warnings = lintCanvasSource(late, { shape: "report", question: "What changed?" }).join("\n");
  assert.match(warnings, /Verdict comes after Table/);
  assert.match(warnings, /LineChart has 7 series/);
  const rows = Array.from({ length: 45 }, (_, index) => `{ name: "Row ${index}", value: ${index} }`).join(",");
  const inline = `import { Stack, Table } from "orbit/canvas";
    const ROWS = [${rows}];
    export default function A() { return <Stack><Table rows={ROWS} /></Stack>; }`;
  const inlineWarnings = lintCanvasSource(inline, { shape: "other", datasets: { unused: [] } }).join("\n");
  assert.match(inlineWarnings, /inlines an array of 45 rows/);
  assert.match(inlineWarnings, /Table has 45 rows. Add filterable/);
  assert.match(inlineWarnings, /"unused" is never read/);
  const board = `import { Board } from "orbit/canvas";
    export default function A() { return <Board id="b" title="Flow" nodes={[{ id: "a", label: "This label is much too long for a board step" }]} edges={[]} />; }`;
  assert.match(lintCanvasSource(board, { shape: "plan" }).join("\n"), /6 words or fewer/);
});

test("present_canvas requires a plan and passes datasets through; get_canvas returns data and board edits", async () => {
  const saves = [];
  const runtime = createTeammateToolRuntime({
    teammates: [],
    modelCatalog: [],
    conversationId: "chat-1",
    onMutation: () => {},
    canvasManager: {
      async save(input) {
        saves.push(input);
        return { id: input.id, title: input.title, fileName: `${input.id}.canvas.tsx`, revision: 1, updatedAt: "2026-11-05T12:00:00.000Z", warnings: [] };
      },
      async source() { return DATA_SOURCE; },
      async data() { return { datasets: { campaigns: ROWS }, sources: [{ dataset: "campaigns", tool: "google_ads_performance" }] }; },
      async state() {
        return {
          "board:onboarding": { title: "Onboarding", changes: ["Renamed \"Use sample Todos\" to \"Try a sample project\""], edits: {} },
          "board:empty": { changes: [] },
          table: { sort: "spend" },
        };
      },
    },
  });
  await assert.rejects(() => runtime.executeTool("present_canvas", { title: "Ads", canvas_source: DATA_SOURCE }), /Include question/);
  await assert.rejects(() => runtime.executeTool("present_canvas", { title: "Ads", question: "Why?", shape: "dashboard", canvas_source: DATA_SOURCE }), /Include shape/);
  await runtime.executeTool("present_canvas", {
    id: "ads",
    title: "Ads",
    question: "Why did leads rise?",
    shape: "report",
    canvas_source: DATA_SOURCE,
    datasets: { campaigns: ROWS },
    data_sources: [{ dataset: "campaigns", tool: "google_ads_performance" }],
  });
  assert.equal(saves[0].question, "Why did leads rise?");
  assert.equal(saves[0].shape, "report");
  assert.equal(saves[0].datasets.campaigns.length, 4);
  assert.equal(saves[0].dataSources[0].tool, "google_ads_performance");
  const read = JSON.parse((await runtime.executeTool("get_canvas", { id: "ads" })).text);
  assert.equal(read.canvas.question, "Why did leads rise?");
  assert.equal(read.canvas.datasets.campaigns.length, 4);
  assert.equal(read.canvas.data_sources[0].tool, "google_ads_performance");
  assert.deepEqual(read.canvas.user_edits.boards, [{ board: "onboarding", title: "Onboarding", changes: ["Renamed \"Use sample Todos\" to \"Try a sample project\""] }]);
});

test("board edits are read from canvas state keys", () => {
  assert.deepEqual(boardEditsFromState(null), []);
  assert.deepEqual(boardEditsFromState({ "board:x": { changes: ["Moved \"A\" from Fill-ins to Quick wins"] }, other: { changes: ["no"] } }), [
    { board: "x", changes: ["Moved \"A\" from Fill-ins to Quick wins"] },
  ]);
});

test("list_canvases returns each canvas's question and shape and filters by shape", async () => {
  const runtime = createTeammateToolRuntime({
    teammates: [],
    modelCatalog: [],
    conversationId: "chat-1",
    onMutation: () => {},
    canvases: [
      { id: "chat-1:report", canvas_id: "report", conversation_id: "chat-1", canvas: { id: "report", title: "Report", kind: "canvas", shape: "report", question: "Why?", file: { id: "canvas-report" } } },
      { id: "chat-2:plan", canvas_id: "plan", conversation_id: "chat-2", canvas: { id: "plan", title: "Plan", kind: "canvas", shape: "plan", file: { id: "canvas-plan" } } },
    ],
  });
  const reports = JSON.parse((await runtime.executeTool("list_canvases", { scope: "all", shape: "report" })).text);
  assert.deepEqual(reports.canvases.map((item) => [item.title, item.shape, item.question]), [["Report", "report", "Why?"]]);
  const plans = JSON.parse((await runtime.executeTool("list_canvases", { scope: "all", shape: "plan" })).text);
  assert.deepEqual(plans.canvases.map((item) => item.title), ["Plan"]);
});

test("the render probe flags long unfiltered tables that come from datasets", async () => {
  const { summarizeCanvasProbe } = await import("../electron/canvases/canvas-render-check.mjs");
  const clean = { height: 600, textLength: 120, crashed: false, offscreen: [], sideScroll: [], spills: [], truncated: [], emptyTables: 0, collapsedCharts: 0, faint: [], longTables: [] };
  assert.deepEqual(summarizeCanvasProbe([{ theme: "dark", probe: clean }], { width: 440 }).warnings, []);
  const { warnings } = summarizeCanvasProbe([{ theme: "dark", probe: { ...clean, longTables: [48] } }], { width: 440 });
  assert.match(warnings.join("\n"), /renders 48 rows with no filter/);
});

test("a Stat detail only reads as a comparison when it compares", () => {
  const stat = (detail) => lintCanvasSource(`import { Stat } from "orbit/canvas";
    export default function A() { return <Stat label="Drop-off" value={0.22} format="percent" detail="${detail}" />; }`, { shape: "other" });
  assert.deepEqual(stat("Leave at the last step"), []);
  assert.match(stat("vs last month").join("\n"), /describes a comparison/);
  assert.match(stat("+4 since last week").join("\n"), /describes a comparison/);
});

test("long chart category names wrap onto two lines sized to their slot", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const { build } = require("esbuild");
  const sdk = new URL("../electron/canvases/canvas-sdk.jsx", import.meta.url).pathname;
  const result = await build({ stdin: { contents: `export { wrapCategoryLabel } from ${JSON.stringify(sdk)};`, loader: "js", resolveDir: tmpdir() }, bundle: true, format: "esm", platform: "node", jsx: "automatic", write: false, logLevel: "silent", nodePaths: [new URL("../node_modules", import.meta.url).pathname] });
  const { wrapCategoryLabel } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
  assert.deepEqual(wrapCategoryLabel("NFPA 70E Training", 9), ["NFPA 70E", "Training"]);
  assert.deepEqual(wrapCategoryLabel("Arc Flash Courses", 9), ["Arc Flash", "Courses"]);
  assert.deepEqual(wrapCategoryLabel("Brand", 9), ["Brand"]);
  assert.deepEqual(wrapCategoryLabel("Electrical Safety PMax", 9), ["Electric…", "Safety…"]);
  assert.deepEqual(wrapCategoryLabel("Supercalifragilistic", 9), ["Supercal…"]);
});
