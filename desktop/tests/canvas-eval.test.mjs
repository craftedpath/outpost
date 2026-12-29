import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { CANVAS_SHAPES } from "../electron/canvases/canvas-manager.mjs";
import { CANVAS_EVAL_CASES } from "../scripts/canvas-eval/cases.mjs";
import { scoreCanvas, usedComponents } from "../scripts/canvas-eval-score.mjs";

test("every eval case states a real shape, a question, data, and what it expects", () => {
  const shapes = new Set(CANVAS_EVAL_CASES.map((testCase) => testCase.shape));
  for (const shape of ["report", "decision", "plan", "map", "tool", "queue", "brief"]) assert.ok(shapes.has(shape), `a case covers ${shape}`);
  assert.equal(new Set(CANVAS_EVAL_CASES.map((testCase) => testCase.id)).size, CANVAS_EVAL_CASES.length);
  for (const testCase of CANVAS_EVAL_CASES) {
    assert.ok(CANVAS_SHAPES.includes(testCase.shape), testCase.id);
    assert.ok(testCase.question && testCase.prompt, testCase.id);
    assert.ok(Object.values(testCase.datasets).every(Array.isArray), `${testCase.id} datasets are arrays of rows`);
    assert.ok((testCase.expect.components || []).length + (testCase.expect.anyOf || []).length > 0, `${testCase.id} expects something`);
  }
});

test("the scorer rewards a planned, data-bound canvas and gates on compiling", async () => {
  const testCase = CANVAS_EVAL_CASES.find((item) => item.id === "ads-report");
  const good = await scoreCanvas({
    source: `import { PeriodReport, Recommendation, Stack, H1, useDataset } from "orbit/canvas";
      export default function Report() {
        return <Stack>
          <H1>Google Ads, last 30 days</H1>
          <PeriodReport rows={useDataset("campaigns")} dimension="campaign" metrics={["leads", { key: "cpl", ratio: ["spend", "leads"], format: "currency", goodDirection: "down" }]} verdict="Leads rose 19% while cost per lead fell." />
          <Recommendation title="Move PMax budget to NFPA 70E" prompt="Move the PMax budget to NFPA 70E Training.">PMax costs $153 a lead.</Recommendation>
        </Stack>;
      }`,
    shape: testCase.shape,
    question: testCase.question,
    offered: testCase.datasets,
    expect: testCase.expect,
  });
  assert.equal(good.error, null);
  assert.ok(good.score >= 95, `good canvas scored ${good.score}: ${JSON.stringify(good.checks)}`);

  const memo = await scoreCanvas({
    source: `import { H1, Stack, Stat, Table, Text } from "orbit/canvas";
      export default function Report() {
        return <Stack><H1>Report</H1><Stat label="Leads" value="120" /><Stat label="CPL" value="$62.30" /><Stat label="Spend" value="$7,480" />
          <Table headers={["A"]} rows={[["1"]]} /><Table headers={["B"]} rows={[["2"]]} /><Text>Leads went up.</Text></Stack>;
      }`,
    offered: testCase.datasets,
    expect: testCase.expect,
  });
  assert.ok(memo.score < 40, `memo canvas scored ${memo.score}`);
  assert.equal(memo.checks.find((item) => item.id === "data").pass, 0);

  const broken = await scoreCanvas({ source: `export default function A() { return <Nope />; }` });
  assert.equal(broken.score, 0);
  assert.match(broken.error, /TypeScript|Cannot find/);
});

test("usedComponents reads JSX tags and the eval script is wired into package.json", async () => {
  assert.deepEqual(usedComponents(`<Stack><Board id="a" /><Board /></Stack>`), ["Stack", "Board"]);
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts["canvas:eval"], "node scripts/canvas-eval.mjs");
  assert.match(await readFile(new URL("../.gitignore", import.meta.url), "utf8"), /^\.canvas-eval\/$/m);
});
