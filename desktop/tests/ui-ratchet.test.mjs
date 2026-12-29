import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { auditIconProps, auditStylesheets } from "../scripts/ui-score-audit.mjs";

/**
 * Caps from the UI score loop. Each number is the best the source has
 * reached. Lower a cap when a change beats it; never raise one. Rendered
 * metrics live in `npm run ui:score`, which needs a window.
 */
const CAPS = {
  "css.rawRadiusDecls": 1,
  "css.rawRadiusValues": 1,
  "css.rawColorDecls": 60,
  "css.numericWeights": 0,
  "css.rawFontSizes": 0,
  "jsx.iconSizes": 10,
  "jsx.iconWeights": 4,
};

const sourceDir = new URL("../src/", import.meta.url);
const isSandbox = (name) => /sandbox|qa/i.test(name);

async function productionFiles(extensions) {
  const names = (await readdir(sourceDir)).filter((name) => extensions.test(name) && !isSandbox(name));
  return Promise.all(names.map(async (name) => ({ path: name, text: await readFile(new URL(name, sourceDir), "utf8") })));
}

test("production CSS and icon props stay at or under the UI score caps", async () => {
  const css = auditStylesheets((await productionFiles(/\.css$/)).map(({ path, text }) => ({ path, css: text })));
  const icons = auditIconProps((await productionFiles(/\.(jsx|js)$/)).map(({ path, text }) => ({ path, source: text })));
  const measured = { ...css, ...icons };
  for (const [key, cap] of Object.entries(CAPS)) {
    assert.ok(measured[key] <= cap, `${key} is ${measured[key]}, cap is ${cap}. Use a token instead of a raw value.`);
  }
});
