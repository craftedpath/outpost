import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { canvasDeclarationsFor, canvasSdkExports, createCanvasManager, inlineCanvasModule, lintCanvasSource, validateCanvasSource } from "../electron/canvases/canvas-manager.mjs";

const SOURCE = `
  import { Button, H1, Stack, Stat, useCanvasAction, useCanvasState } from "orbit/canvas";
  export default function UsageCanvas() {
    const [period, setPeriod] = useCanvasState("period", "week");
    const action = useCanvasAction();
    return <Stack>
      <H1>Usage</H1>
      <Stat label="Calls" value={period === "week" ? "42" : "180"} />
      <Button onClick={() => setPeriod("month")}>Month</Button>
      <Button onClick={() => action({ type: "compose", prompt: "Explain usage" })}>Explain</Button>
    </Stack>;
  }
`;

const CURSOR_SOURCE = `
  import {
    AreaChart, BarChart, BarList, Card, CardBody, CardHeader, DiffStats, DiffView, DonutChart,
    H1, LineChart, Link, Markdown, PieChart, Pill, SparkChart, Stack, Table, Text, TextInput,
    TodoListCard, Tracker, UsageBar,
    computeDAGLayout, mergeStyle, useCanvasAction, useCanvasState, useHostTheme,
  } from "orbit/canvas";
  export default function Review() {
    const theme = useHostTheme();
    const [query, setQuery] = useCanvasState("query", "");
    const dispatch = useCanvasAction();
    const layout = computeDAGLayout({
      nodes: [{ id: "a" }, { id: "b" }],
      edges: [{ from: "a", to: "b" }],
    });
    return (
      <Stack gap={16} style={{ color: theme.text.primary }}>
        <H1>Review</H1>
        <Text tone="secondary">See the [docs](https://example.com) and run \`npm test\`.</Text>
        <Markdown>{"## Notes\\n\\nA **callout**."}</Markdown>
        <Link href="https://example.com">Source</Link>
        <TextInput value={query} onChange={setQuery} placeholder="Filter" />
        <Pill active onClick={() => dispatch({ type: "openFile", path: "src/App.jsx" })}>App</Pill>
        <Table
          headers={["Service", "p95"]}
          rows={[["search", "180"]]}
          columnAlign={["left", "right"]}
          rowTone={["warning"]}
        />
        <UsageBar total={100} topLeftLabel="64% Full" segments={[{ id: "a", value: 64, color: "orange" }]} />
        <BarList data={[{ name: "Search", value: 64, tone: "info" }, { name: "YouTube", value: 36, tone: "purple" }]} />
        <Tracker data={[{ tone: "success", tooltip: "Up" }, { tone: "danger", tooltip: "Down" }]} />
        <TodoListCard todos={[{ id: "t1", content: "Check CPA", status: "completed" }]} />
        <LineChart categories={["Mon", "Tue"]} series={[{ name: "p95", data: [180, 210], tone: "info" }]} valueSuffix=" ms" beginAtZero={false} />
        <AreaChart categories={["Mon", "Tue"]} series={[{ name: "Spend", data: [12, 18], tone: "info" }]} />
        <SparkChart categories={["Mon", "Tue"]} series={[{ name: "Calls", data: [4, 9] }]} />
        <BarChart categories={["Mon"]} series={[{ name: "Calls", data: [12] }]} yMin={0} yMax={20} />
        <PieChart data={[{ label: "A", value: 70 }, { label: "B", value: 30 }]} donut />
        <DonutChart data={[{ label: "Mobile", value: 62 }, { label: "Desktop", value: 38 }]} />
        <Card collapsible>
          <CardHeader trailing={<DiffStats additions={2} deletions={1} />}>src/utils.ts</CardHeader>
          <CardBody style={mergeStyle({ padding: 0 })}>
            <DiffView path="src/utils.ts" lines={[{ type: "unchanged", content: "export const x = 1;" }, { type: "added", content: "export const y = 2;" }]} />
          </CardBody>
        </Card>
        <Text tone="tertiary">{layout.nodes[0].id} {layout.edges[0].sourceX}</Text>
      </Stack>
    );
  }
`;

async function withManager(run) {
  const rootDir = await mkdtemp(join(tmpdir(), "orbit-canvas-test-"));
  try {
    await run(createCanvasManager({ rootDir }), rootDir);
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
}

test("canvas source is a closed, data-only module", () => {
  assert.equal(validateCanvasSource(SOURCE).includes("export default"), true);
  assert.throws(() => validateCanvasSource("export default function X(){ fetch('/private') }"), /fetch/);
  assert.throws(() => validateCanvasSource("import x from 'left-pad'; export default function X(){}"), /imports are closed/);
  assert.throws(() => validateCanvasSource("export default function X(){ return <iframe src='https://example.com' /> }"), /navigation elements/);
  assert.throws(() => validateCanvasSource("export default function X(){ return <a href='https://example.com'>x</a> }"), /navigation elements/);
  assert.doesNotThrow(() => validateCanvasSource("import { Link } from 'orbit/canvas'; export default function X(){ return <Link href='https://example.com'>x</Link> }"));
  assert.throws(() => validateCanvasSource("export default function X(){ location.href = 'https://example.com'; return null }"), /document navigation/);
  assert.doesNotThrow(() => validateCanvasSource("export default function X(){ return <pre>{\"fetch('/example')\"}</pre> }"));
  assert.throws(() => validateCanvasSource("const x = 1"), /default-export/);
});

test("canvas manager typechecks, bundles, versions, and persists state", async () => {
  await withManager(async (manager, rootDir) => {
    const first = await manager.save({ id: "weekly-usage", title: "Weekly usage", source: SOURCE });
    assert.equal(first.revision, 1);
    assert.equal(first.fileName, "weekly-usage.canvas.tsx");
    assert.match(await readFile(join(rootDir, "tsconfig.json"), "utf8"), /\*\.canvas\.tsx/);
    assert.match(await readFile(join(rootDir, "orbit-canvas.d.ts"), "utf8"), /declare module "orbit\/canvas"/);

    const loaded = await manager.load("weekly-usage");
    assert.ok(loaded.bundle.length > 50_000);
    assert.match(loaded.bundle, /Usage/);
    assert.match(loaded.bundle, /scrollbar-color/);
    assert.match(loaded.bundle, /::-webkit-scrollbar/);
    assert.deepEqual(loaded.state, {});

    await manager.setState("weekly-usage", "period", "month");
    assert.deepEqual((await manager.load("weekly-usage")).state, { period: "month" });

    const second = await manager.save({ id: "weekly-usage", title: "Weekly usage", source: SOURCE.replace("180", "181") });
    assert.equal(second.revision, 2);
    const sourcePath = join(rootDir, "weekly-usage.canvas.tsx");
    assert.match(await readFile(sourcePath, "utf8"), /181/);

    await writeFile(sourcePath, SOURCE.replace("180", "182"), "utf8");
    const future = new Date(Date.now() + 2_000);
    await utimes(sourcePath, future, future);
    const refreshed = await manager.load("weekly-usage");
    assert.equal(refreshed.canvas.revision, 3);
    assert.match(refreshed.bundle, /182/);
  });
});

test("canvas revision checks skip the bundle and recompile edited source once", async () => {
  await withManager(async (manager, rootDir) => {
    await manager.save({ id: "weekly-usage", title: "Weekly usage", source: SOURCE });
    assert.deepEqual(await manager.revision("weekly-usage"), { id: "weekly-usage", revision: 1, version: 1 });
    assert.deepEqual(await manager.revision("weekly-usage"), { id: "weekly-usage", revision: 1, version: 1 });

    const sourcePath = join(rootDir, "weekly-usage.canvas.tsx");
    await writeFile(sourcePath, SOURCE.replace("180", "183"), "utf8");
    const future = new Date(Date.now() + 2_000);
    await utimes(sourcePath, future, future);
    const [first, second] = await Promise.all([manager.revision("weekly-usage"), manager.revision("weekly-usage")]);
    assert.equal(first.revision, 2);
    assert.equal(second.revision, 2);
    const loaded = await manager.load("weekly-usage");
    assert.equal(loaded.canvas.revision, 2);
    assert.match(loaded.bundle, /183/);

    await assert.rejects(() => manager.revision("missing"), /unavailable/);
  });
});

test("typed chart props reject an incomplete BarChart", async () => {
  await withManager(async (manager) => {
    await assert.rejects(
      () => manager.save({
        id: "bad-chart",
        title: "Bad",
        source: `import { BarChart } from "orbit/canvas"; export default function X(){ return <BarChart /> }`,
      }),
      /categories|series/,
    );
  });
});

test("Cursor-shaped canvas APIs typecheck and compile", async () => {
  await withManager(async (manager) => {
    const saved = await manager.save({ id: "review", title: "Review", source: CURSOR_SOURCE });
    assert.equal(saved.revision, 1);
    const loaded = await manager.load("review");
    assert.match(loaded.bundle, /Review/);
    assert.match(await manager.source("review"), /useHostTheme/);
  });
});

test("a failed rewrite keeps the last working canvas source and bundle", async () => {
  await withManager(async (manager) => {
    await manager.save({ id: "usage", title: "Usage", source: SOURCE });
    const before = await manager.load("usage");
    await assert.rejects(
      () => manager.save({ id: "usage", title: "Usage", source: SOURCE.replace("<H1>Usage</H1>", "<MissingComponent />") }),
      /Cannot find name 'MissingComponent'/,
    );
    assert.equal(await manager.source("usage"), `${SOURCE.trim()}\n`);
    assert.equal((await manager.load("usage")).bundle, before.bundle);
  });
});

const INSIGHT_SOURCE = `
  import {
    ApprovalList, AskButton, Cite, ComboChart, CopyBlock, Delta, FlowDiagram, FunnelChart, H1, Heatmap,
    KeyValue, LineChart, Matrix2x2, ProgressToTarget, Recommendation, ScatterChart, Slider, Slides, Source,
    Sources, Sparkline, Stack, Stat, Steps, Table, Tabs, Text, Verdict, WaterfallChart, formatValue,
    useCanvasHighlight, useCanvasState,
  } from "orbit/canvas";
  export default function Insights() {
    const [shift, setShift] = useCanvasState("shift", 600);
    const [highlight] = useCanvasHighlight();
    return (
      <Stack>
        <H1>Ads review</H1>
        <Verdict title="Leads up 31%">Search did the work.</Verdict>
        <Stat label="Cost per lead" value={62.3} previous={76.9} format="currency" goodDirection="down" trend={[71, 64, 58]} />
        <Stat label="Conversion rate" value={0.064} previous={0.051} format="percent" comparisonLabel="prior 30d" />
        <Delta value={0.31} /><Sparkline data={[1, 3, 2]} tone="success" />
        <Text>{formatValue(1234.5, { type: "currency", decimals: 0 })} {highlight}</Text>
        <Table
          columns={[
            { key: "id", label: "Campaign" },
            { key: "spend", label: "Spend", type: "currency" },
            { key: "change", label: "CPL vs prior", type: "delta", goodDirection: "down" },
            { key: "status", label: "Status", type: "status" },
            { key: "trend", label: "Trend", type: "sparkline" },
          ]}
          rows={[{ id: "Brand", group: "Search", spend: 410, change: -0.04, status: { label: "Healthy", tone: "success" }, trend: [21, 19], detail: "Stable" }]}
          groupBy="group"
          totals
          filterable
          stateKey="campaigns"
        />
        <ComboChart categories={["Mon", "Tue"]} bars={[{ name: "Spend", data: [600, 640] }]} lines={[{ name: "Leads", data: [9, 11] }]} barFormat="currency" annotations={[{ category: "Tue", label: "Launch" }]} />
        <LineChart categories={["Mon", "Tue"]} series={[{ name: "CPL", data: [70, 60] }]} annotations={[{ category: "Mon", label: "Bid change", tone: "warning" }]} />
        <WaterfallChart start={{ label: "Prior", value: 92 }} steps={[{ label: "Search", value: 31 }, { label: "PMax", value: -3 }]} format="number" />
        <FunnelChart steps={[{ label: "Clicks", value: 8850 }, { label: "Leads", value: 120 }]} />
        <ScatterChart points={[{ label: "nfpa 70e", x: 4.1, y: 0.09 }]} xFormat="currency" yFormat="percent" xReference={4} quadrantLabels={{ topLeft: "Scale" }} />
        <Heatmap rows={["Mon"]} columns={["9a", "10a"]} values={[[3, 7]]} />
        <ProgressToTarget label="Budget" value={5240} target={8000} expected={4970} format="currency" goodDirection="down" />
        <KeyValue items={[{ label: "Openings", value: "23,200" }]} />
        <Steps items={[{ title: "Seed supply", status: "done" }, { title: "Sell to clinics", status: "current" }]} />
        <Recommendation title="Pause PMax" impact="high" effort="low" prompt="Pause PMax" />
        <Matrix2x2 items={[{ label: "Pause PMax", x: 0.1, y: 0.9 }]} quadrants={["Quick wins", "Big bets", "Fill-ins", "Skip"]} />
        <Text>Claim<Cite n={1} href="https://www.bls.gov/ooh/" /></Text>
        <Source href="https://ads.google.com">Google Ads</Source>
        <Sources items={[{ label: "BLS", href: "https://www.bls.gov/ooh/" }]} />
        <Tabs stateKey="tabs" items={[{ id: "a", label: "What if", content: <Slider label="Shift" value={shift} max={1380} format="currency" onChange={setShift} /> }]} />
        <ApprovalList items={[{ id: "free", label: "free", meta: "$112" }]} prompt="Add negatives" stateKey="negatives" />
        <AskButton prompt="Why did CPC jump?">Why?</AskButton>
        <CopyBlock title="Ad copy" text="Headline 1" />
        <FlowDiagram nodes={[{ id: "ad", label: "Ad" }, { id: "page", label: "Page" }]} edges={[{ from: "ad", to: "page" }]} />
        <Slides title="Review"><Text>One</Text><Text>Two</Text></Slides>
      </Stack>
    );
  }
`;

test("insight, chart, structure, and action components typecheck and compile", async () => {
  await withManager(async (manager) => {
    const saved = await manager.save({ id: "insights", title: "Insights", source: INSIGHT_SOURCE });
    assert.equal(saved.revision, 1);
    const loaded = await manager.load("insights");
    assert.match(loaded.bundle, /Ads review/);
    assert.match(loaded.bundle, /data-canvas-theme=light/);
    await assert.rejects(
      () => manager.save({ id: "bad-format", title: "Bad", source: `import { Stat } from "orbit/canvas"; export default function X(){ return <Stat label="CPL" value={62} format="money" /> }` }),
      /money/,
    );
  });
});

const MEMO_SOURCE = `
  import { Callout, H1, H2, Stack, Stat, Table, Text } from "orbit/canvas";
  export default function Memo() {
    return (
      <Stack>
        <H1>Ads report</H1>
        <Stat label="Leads" value="120" detail="+31% vs prior 30 days" />
        <Stat label="CPL" value="$62.30" />
        <Stat label="Spend" value={7480} />
        <H2>Campaigns</H2>
        <Table headers={["Campaign", "Spend", "CPL"]} rows={[["Brand", "$410", "$19.00"], ["PMax", "$1,380", "$153.00"]]} />
        <Table headers={["Keyword", "CTR"]} rows={[["free", "4.2%"]]} />
        <Text>Source: Google Ads campaign report.</Text>
        <Callout title="Recommendations">{"1. Pause PMax. 2. Add negatives."}</Callout>
      </Stack>
    );
  }
`;

test("canvas lint flags old report habits and stays quiet on composed canvases", () => {
  const warnings = lintCanvasSource(MEMO_SOURCE);
  const joined = warnings.join("\n");
  assert.match(joined, /Stat "Leads" has value "120" as a string/);
  assert.match(joined, /Stat "CPL" has value "\$62\.30"/);
  assert.match(joined, /Pass previous and goodDirection/);
  assert.match(joined, /pre-formatted as strings/);
  assert.match(joined, /numbered list is packed into Callout/);
  assert.ok(warnings.length <= 8);
  assert.deepEqual(lintCanvasSource(INSIGHT_SOURCE), []);
});

/** The first tsx and json blocks of a skill document, plus its Question and Shape lines. */
function skillExample(text) {
  return {
    source: text.match(/```tsx\n([\s\S]*?)```/)?.[1],
    datasets: JSON.parse(text.match(/```json\n([\s\S]*?)```/)?.[1] || "{}"),
    question: text.match(/^Question: (.+)$/m)?.[1] || text.match(/question: "([^"]+)"/)?.[1] || "",
    shape: text.match(/^Shape: (\w+)$/m)?.[1] || text.match(/shape: "(\w+)"/)?.[1] || "",
  };
}

test("the canvas skill example and every shape reference compile cleanly with their data and no warnings", async () => {
  const folder = new URL("../.outpost/skills/canvas/", import.meta.url);
  const skill = await readFile(new URL("SKILL.md", folder), "utf8");
  const references = ["report", "decision", "plan", "map", "tool", "queue", "brief"];
  for (const shape of references) assert.match(skill, new RegExp(`\\| ${shape} \\|`), `the skill's shape table lists ${shape}`);
  const documents = [["SKILL.md", skill], ...await Promise.all(references.map(async (name) => [`references/${name}.md`, await readFile(new URL(`references/${name}.md`, folder), "utf8")]))];
  await withManager(async (manager) => {
    for (const [name, text] of documents) {
      const example = skillExample(text);
      assert.ok(example.source, `${name} has a tsx example`);
      assert.ok(example.question && example.shape, `${name} states its question and shape`);
      const context = { shape: example.shape, question: example.question, datasets: example.datasets };
      assert.deepEqual(lintCanvasSource(example.source, context), [], `${name} lints clean`);
      const id = name.replace(/\W+/g, "-").toLowerCase();
      const saved = await manager.save({ id, title: name, source: example.source, datasets: example.datasets, question: example.question, shape: example.shape });
      assert.deepEqual(saved.warnings, [], `${name} saves with no warnings`);
    }
    assert.match((await manager.load("skill-md")).bundle, /Google Ads, last 30 days/);
  });
  const declarations = await readFile(new URL("../electron/canvases/canvas-sdk.d.ts", import.meta.url), "utf8");
  for (const name of [...skill.matchAll(/`([A-Z][A-Za-z0-9]+)`/g)].map((match) => match[1])) {
    if (["TSX", "Card", "CardHeader", "H1"].includes(name)) continue;
    assert.match(declarations, new RegExp(`export function ${name}\\b`), `${name} named in the skill is declared`);
  }
});

test("inline canvases from chat replies compile bare JSX or a full module, once per source", async () => {
  const exports = canvasSdkExports();
  for (const name of ["Grid", "Stat", "BarChart", "Table", "useCanvasAction"]) assert.ok(exports.includes(name), `${name} is in scope for bare JSX`);
  assert.match(inlineCanvasModule('<Stat label="Leads" value={4} />'), /export default function InlineCanvas/);
  await withManager(async (manager, rootDir) => {
    const bare = '<Grid columns={2}>\n  <Stat label="Leads" value={182} previous={141} goodDirection="up" />\n  <Stat label="Spend" value={4210} format="currency" />\n</Grid>';
    const first = await manager.compileInline(bare);
    assert.match(first.id, /^inline-[0-9a-f]{24}$/);
    assert.match(first.bundle, /Leads/);
    const again = await manager.compileInline(bare);
    assert.equal(again.id, first.id, "the same source reuses its build");
    assert.equal(again.bundle, first.bundle);
    assert.equal((await readdir(join(rootDir, "inline"))).filter((name) => name.endsWith(".canvas.js")).length, 1);

    const module = 'import { Stat } from "orbit/canvas";\nexport default function Leads() { return <Stat label="Booked calls" value={7} />; }';
    assert.match((await manager.compileInline(module)).bundle, /Booked calls/);

    await assert.rejects(manager.compileInline("   "), /empty/);
    await assert.rejects(manager.compileInline('<iframe src="https://example.com" />'), /raw loading or navigation elements/);
    await assert.rejects(manager.compileInline("<Stat value={fetch('/x')} />"), /cannot use fetch/);
    await assert.rejects(manager.compileInline("<Grid><Stat label=</Grid>"), (error) => {
      assert.match(error.message, /^This inline canvas did not compile: /);
      assert.doesNotMatch(error.message, /\.canvas\.tsx/, "the temporary file path stays out of the message");
      return true;
    });
  });
});

test("inline canvas checks report type errors on the block's own lines and pass valid blocks", async () => {
  await withManager(async (manager) => {
    const broken = '<Grid columns={2}>\n  <Stat label="Leads" value={4} goodDirection="sideways" />\n  <BarChart labels={["a"]} series={[{ name: "x", data: [1] }]} />\n</Grid>';
    const failed = await manager.checkInline(broken);
    assert.equal(failed.ok, false);
    assert.match(failed.errors[0], /^2:\d+ Type '"sideways"' is not assignable to type 'GoodDirection'/m);
    assert.match(failed.errors[0], /^3:\d+ .*Property 'labels' does not exist/m);
    assert.deepEqual(await manager.checkInline('<Stat label="Leads" value={4} goodDirection="up" />'), { ok: true, errors: [] });
    assert.deepEqual(await manager.checkInline("<iframe />"), { ok: false, errors: ["Canvas source cannot use raw loading or navigation elements. Gather data first and inline the snapshot."] });
  });
});

test("canvas declarations for a block hold the components it uses and the shared types", () => {
  const declarations = canvasDeclarationsFor('<Grid columns={2}><Stat label="x" value={1} /></Grid>');
  assert.match(declarations, /export function Grid\(/);
  assert.match(declarations, /export function Stat\(props: \{[\s\S]*goodDirection\?: GoodDirection;[\s\S]*\}\): any;/);
  assert.match(declarations, /export type GoodDirection/);
  assert.doesNotMatch(declarations, /export function BarChart\(/);
});
