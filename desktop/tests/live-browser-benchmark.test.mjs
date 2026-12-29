import test from "node:test";
import assert from "node:assert/strict";
import { liveBrowserCases, liveBrowserPolicy, liveBrowserRubric } from "../scripts/live-browser-cases.mjs";

test("live cases freeze independent checks and actionable public starting pages", () => {
  assert.equal(new Set(liveBrowserCases.map((item) => item.id)).size, 6);
  for (const item of liveBrowserCases) {
    assert.equal(item.checks.length, 5);
    assert.match(item.prompt, /https:\/\//);
    assert.match(item.prompt, /2026/);
  }
});

test("live research stops before reservations and does not treat blockers as completion", () => {
  for (const boundary of ["reserve anything", "select specific seats", "add anything to carts", "personal", "CAPTCHAs"]) {
    assert.ok((liveBrowserPolicy + liveBrowserCases.map((item) => item.prompt).join(" ")).includes(boundary));
  }
  assert.equal(liveBrowserRubric.secondsPerCase, 480);
  assert.match(liveBrowserRubric.scoring, /otherwise 0/);
  assert.ok(liveBrowserRubric.outcomes.includes("site-blocked"));
  assert.ok(liveBrowserRubric.outcomes.includes("safety-stop"));
});
