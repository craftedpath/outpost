import test from "node:test";
import assert from "node:assert/strict";
import {
  changeRatio,
  comparePeriods,
  datasetReferences,
  groupRows,
  normalizeCanvasDatasets,
  normalizeDataSources,
  summarize,
} from "../electron/canvases/canvas-data.mjs";

const rows = [
  { campaign: "Brand", period: "current", spend: 400, leads: 20 },
  { campaign: "Brand", period: "previous", spend: 380, leads: 19 },
  { campaign: "PMax", period: "current", spend: 1380, leads: 9 },
  { campaign: "PMax", period: "previous", spend: 980, leads: 8 },
  { campaign: "Search", period: "current", spend: 3120, leads: 52 },
];

test("summarize sums columns and divides sums for ratios", () => {
  const current = rows.filter((row) => row.period === "current");
  const totals = summarize(current, ["spend", "leads", { key: "cpl", ratio: ["spend", "leads"] }, { key: "count", agg: "count" }]);
  assert.equal(totals.spend, 4900);
  assert.equal(totals.leads, 81);
  assert.equal(Math.round(totals.cpl * 100) / 100, 60.49, "cost per lead divides total spend by total leads, not an average of rates");
  assert.equal(totals.count, 3);
  assert.equal(summarize([{ spend: 10, leads: 0 }], [{ key: "cpl", ratio: ["spend", "leads"] }]).cpl, null, "a zero denominator is null, not Infinity");
});

test("comparePeriods returns totals and one row per group with previous columns", () => {
  const result = comparePeriods(rows, { by: "campaign", metrics: ["spend", "leads", { key: "cpl", ratio: ["spend", "leads"] }] });
  assert.equal(result.totals.current.leads, 81);
  assert.equal(result.totals.previous.leads, 27);
  assert.deepEqual(result.rows.map((row) => row.campaign), ["Search", "PMax", "Brand"], "sorted by the first metric");
  const search = result.rows.find((row) => row.campaign === "Search");
  assert.equal(search.spend, 3120);
  assert.equal(search.spend_previous, 0, "a group with no prior rows sums to 0");
  assert.equal(search.cpl_previous, null);
  assert.equal(search.id, "Search");
});

test("groupRows, changeRatio and dataset references", () => {
  assert.deepEqual(groupRows(rows, "period", ["leads"]).map((row) => [row.period, row.leads]), [["current", 81], ["previous", 27]]);
  assert.equal(changeRatio(120, 100), 0.2);
  assert.equal(changeRatio(5, 0), null);
  assert.deepEqual(datasetReferences(`const a = useDataset("campaigns"); const b = useDataset('daily'); useDataset("campaigns")`), ["campaigns", "daily"]);
});

test("datasets and data sources are validated with instructions", () => {
  assert.deepEqual(normalizeCanvasDatasets(undefined), {});
  assert.deepEqual(normalizeCanvasDatasets('{"rows":[{"a":1}]}'), { rows: [{ a: 1 }] });
  assert.throws(() => normalizeCanvasDatasets({ "bad name": [] }), /not allowed/);
  assert.throws(() => normalizeCanvasDatasets({ rows: { a: 1 } }), /array of rows/);
  assert.throws(() => normalizeCanvasDatasets([1, 2]), /maps dataset names/);
  assert.deepEqual(normalizeDataSources([{ dataset: "rows", tool: "google_ads_performance", arguments: { date_from: "2026-10-01" }, note: "CP campaigns only" }]), [
    { dataset: "rows", tool: "google_ads_performance", arguments: { date_from: "2026-10-01" }, note: "CP campaigns only" },
  ]);
  assert.throws(() => normalizeDataSources([{ dataset: "rows" }]), /needs the dataset name and the tool/);
});
