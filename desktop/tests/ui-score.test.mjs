import test from "node:test";
import assert from "node:assert/strict";
import { auditIconProps, auditStylesheets, compareRuns, FLOORS, summarizePages } from "../scripts/ui-score-audit.mjs";

test("raw radius counts skip tokens, zero, pills, and :root", () => {
  const audit = auditStylesheets([{ path: "a.css", css: `
    :root { --radius: 8px; --line: #222; }
    .a { border-radius: 7px; color: var(--ink); }
    .b { border-radius: var(--radius); }
    .c { border-radius: 999px; }
    .d { border-radius: 0; }
    .e { border-radius: 7px 7px 0 0; background: #fff; }
    @media (width < 600px) { .f { border-top-left-radius: 12px; } }
  ` }]);
  assert.equal(audit["css.rawRadiusDecls"], 4);
  assert.equal(audit["css.rawRadiusValues"], 2);
  assert.deepEqual(audit.details.rawRadius, { 7: 3, 12: 1 });
  assert.equal(audit["css.rawColorDecls"], 1, ":root hex stays allowed, rule hex counts");
});

test("selectors with pseudo-classes do not double count colors", () => {
  const audit = auditStylesheets([{ path: "a.css", css: `.a:hover { color: #fff; } .b { box-shadow: 0 1px 0 rgba(0, 0, 0, .3), 0 0 0 1px rgb(1 2 3); }` }]);
  assert.equal(audit["css.rawColorDecls"], 3);
});

test("numeric weights and px font sizes outside :root are counted", () => {
  const audit = auditStylesheets([{ path: "a.css", css: `:root { --w: 600; } .a { font-weight: 600; font-size: 12px; } .b { font-weight: var(--weight-medium); font-size: var(--type-body); }` }]);
  assert.equal(audit["css.numericWeights"], 1);
  assert.equal(audit["css.rawFontSizes"], 1);
});

test("icon props count distinct literal sizes and weights in Phosphor files", () => {
  const audit = auditIconProps([
    { path: "a.jsx", source: `import { X, Gear } from "@phosphor-icons/react"; <X size={14} weight="bold" /> <Gear size={14} /> <Gear size="16" weight="fill" />` },
    { path: "b.jsx", source: `<Thing size={40} />` },
  ]);
  assert.equal(audit["jsx.iconSizes"], 2);
  assert.equal(audit["jsx.iconWeights"], 2);
});

test("page summaries union vocabularies, drop pills, and sum defects", () => {
  const page = (overrides) => ({
    radii: {}, fontSizes: {}, typeStyles: {}, textColors: {}, fills: {}, iconSizes: {}, spacing: {},
    contrastFails: [], smallTargets: [], clippedText: [], nearMissEdges: [], horizontalOverflow: false, ...overrides,
  });
  const summary = summarizePages([
    { id: "a", audit: page({ radii: { 8: 2, pill: 4 }, fontSizes: { 13: 1 }, contrastFails: ["x"] }) },
    { id: "b", audit: page({ radii: { 8: 1, 11: 1 }, fontSizes: { 11: 3 }, contrastFails: ["y"], horizontalOverflow: true }) },
  ]);
  assert.equal(summary["page.radii"], 2);
  assert.equal(summary["page.fontSizes"], 2);
  assert.equal(summary["page.contrastFails"], 2);
  assert.equal(summary["page.horizontalOverflow"], 1);
});

test("a change is kept only when nothing rises and floors hold", () => {
  const before = { metrics: { "page.radii": 9, "page.contrastFails": 10, "page.fontSizes": 8, "page.typeStyles": 40 } };
  assert.equal(compareRuns(before, { metrics: { ...before.metrics, "page.radii": 6 } }).keep, true);
  const worse = compareRuns(before, { metrics: { ...before.metrics, "page.radii": 6, "page.contrastFails": 11 } });
  assert.equal(worse.keep, false);
  assert.deepEqual(worse.regressions, ["page.contrastFails"]);
  const flat = compareRuns(before, { metrics: { ...before.metrics, "page.fontSizes": FLOORS["page.fontSizes"] - 1 } });
  assert.equal(flat.keep, false);
  assert.deepEqual(flat.floorBreaks, ["page.fontSizes"]);
});
