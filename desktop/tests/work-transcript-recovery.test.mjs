import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const bundle = await build({
  stdin: {
    contents: 'export { WorkCanvasContext, WorkTranscript } from "./WorkTranscript.jsx";',
    resolveDir: new URL("../src/", import.meta.url).pathname,
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  mainFields: ["module", "main"],
  external: ["react", "react/*", "react-dom", "react-dom/*"],
  loader: { ".css": "empty", ".png": "dataurl", ".woff2": "dataurl" },
  // Vite's order, so `./imageLightbox` finds imageLightbox.js and not ImageLightbox.jsx on a case-insensitive disk.
  resolveExtensions: [".mjs", ".js", ".mts", ".ts", ".jsx", ".tsx", ".json"],
});
const module = { exports: {} };
runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: createRequire(import.meta.url), console, URL, setTimeout, clearTimeout, performance });
const { WorkCanvasContext, WorkTranscript } = module.exports;

function transcript(work, onContinue = () => {}) {
  const message = {
    id: `m-${work.status}`,
    runId: `run-${work.status}`,
    author: "bot",
    text: "",
    work: { startedAt: 1000, updatedAt: 9000, items: [{ id: "p", type: "message", phase: "progress", text: "Partial answer." }], ...work },
  };
  return renderToStaticMarkup(createElement(WorkTranscript, { message, active: false, bots: [], onContinue }));
}

test("an interrupted run shows a recovery card with a real Continue button", () => {
  const markup = transcript({ status: "working" });
  assert.match(markup, /<div class="work-transcript__recovery" role="status">/);
  assert.match(markup, /<strong>Response interrupted<\/strong><small>Your partial response is preserved\.<\/small>/);
  assert.match(markup, /<button class="ow-button ow-button--secondary ow-button--sm work-transcript__recovery-action" type="button">Continue<\/button>/);
});

test("a failed run shows its error with the danger treatment", () => {
  const markup = transcript({ status: "failed", error: "Provider timed out." });
  assert.match(markup, /<div class="work-transcript__recovery is-failed" role="status">/);
  assert.match(markup, /<strong>Response failed<\/strong><small>Provider timed out\.<\/small>/);
});

test("the card omits Continue when there is nothing to continue", () => {
  const markup = renderToStaticMarkup(createElement(WorkTranscript, {
    message: { id: "m", runId: "r", author: "bot", text: "", work: { status: "stopped", startedAt: 1000, updatedAt: 2000, items: [] } },
    active: false,
    bots: [],
  }));
  assert.match(markup, /Response interrupted/);
  assert.doesNotMatch(markup, /Continue/);
});

test("the recovery card is a borderless filled notice, not a bare text link", async () => {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const card = styles.match(/\.work-transcript__recovery \{([^}]*)\}/);
  assert.ok(card, "card rule exists");
  assert.doesNotMatch(card[1], /border:/, "no border");
  assert.match(card[1], /background: var\(--fill\);/);
  assert.match(styles, /\.work-transcript__recovery\.is-failed \.work-transcript__recovery-copy strong \{ color: var\(--danger\); \}/);
  assert.doesNotMatch(styles, /work-transcript__recovery-icon/, "no leading icon");
  assert.match(styles, /\.work-transcript__recovery-copy \{[^}]*font-size: var\(--text-body\);/, "one step below the chat text size");
  assert.match(styles, /\.work-transcript__recovery-copy small \{[^}]*font-size: inherit;/);
  assert.match(styles, /\.ow-button\.work-transcript__recovery-action \{[^}]*font-size: var\(--text-body\);/, "Continue matches the card text");
  assert.doesNotMatch(styles, /\.work-transcript__recovery button/, "Continue uses the shared Button, not link styling");
});

function transcriptWithFailedStep(status) {
  const items = [
    { id: "t1", type: "tool", label: "Browser script", status: "completed", output: "Opened the page" },
    { id: "t2", type: "tool", label: "Browser script", status: "failed", error: "Element is off-screen.", output: "{}" },
    ...(status === "completed" ? [{ id: "f", type: "message", phase: "final", text: "Done." }] : []),
  ];
  return renderToStaticMarkup(createElement(WorkTranscript, {
    message: { id: `m-${status}`, runId: `r-steps-${status}`, author: "bot", text: "", work: { status, startedAt: 1000, updatedAt: 9000, items, ...(status === "failed" ? { error: "Run failed." } : {}) } },
    active: false,
    bots: [],
  }));
}

test("a finished run marks failed steps with a gray warning instead of red failures", () => {
  const markup = transcriptWithFailedStep("completed");
  assert.match(markup, /class="work-transcript__tool is-failed is-quiet"/);
  assert.match(markup, /<svg[^>]*class="work-transcript__tool-warning"[^>]*role="img"[^>]*aria-label="Error"|<svg[^>]*aria-label="Error"[^>]*class="work-transcript__tool-warning"/);
  assert.doesNotMatch(markup, /work-transcript__tool-status">Failed/);
  assert.doesNotMatch(markup, /· Failed/);
  assert.doesNotMatch(markup, /action failed/);
  assert.match(markup, />Show errors<\/button>/);
});

test("a failed run keeps its failed steps red", () => {
  const markup = transcriptWithFailedStep("failed");
  assert.match(markup, /class="work-transcript__tool is-failed"/);
  assert.doesNotMatch(markup, /is-quiet|work-transcript__tool-warning/);
  assert.match(markup, /work-transcript__tool-status">Failed/);
  assert.match(markup, /Used the browser, 1 failed/);
  assert.match(markup, />Show failed actions<\/button>/);
});

test("recovered step errors use the muted warning color, not danger", async () => {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.work-transcript__tool\.is-failed\.is-quiet \{ color: inherit; \}/);
  assert.match(styles, /\.work-transcript__tool-warning \{ flex: none; margin-left: auto; color: var\(--muted\); \}/);
});

function imageCall(id, path) {
  return { id, type: "tool", status: "completed", label: "Generated image", image: { prompt: `Picture ${id}`, size: "1024x1024", path } };
}

function renderRun(items, renderCanvas = null) {
  const message = { id: "stream-run", runId: "run", author: "bot", text: "", work: { status: "completed", startedAt: 1000, updatedAt: 9000, endedAt: 9000, items } };
  const transcriptElement = createElement(WorkTranscript, { message, active: false, bots: [] });
  return renderToStaticMarkup(renderCanvas ? createElement(WorkCanvasContext.Provider, { value: renderCanvas }, transcriptElement) : transcriptElement);
}

test("two rounds of pictures in one run become two galleries, in the order the run made them", () => {
  const markup = renderRun([
    { id: "m1", type: "message", phase: "progress", text: "Five portraits first." },
    imageCall("a", "/i/a.png"), imageCall("b", "/i/b.png"),
    { id: "m2", type: "message", phase: "progress", text: "Now seven more." },
    imageCall("c", "/i/c.png"), imageCall("d", "/i/d.png"), imageCall("e", "/i/e.png"),
    { id: "f", type: "message", phase: "final", text: "All done." },
  ]);
  const galleries = [...markup.matchAll(/aria-label="(\d) images"/g)].map((match) => match[1]);
  assert.deepEqual(galleries, ["2", "3"], "one gallery per round, not one gallery of five");
  assert.ok(markup.indexOf("Now seven more.") < markup.indexOf('aria-label="3 images"'), "the second gallery follows the commentary that introduced it");
  assert.ok(markup.indexOf('aria-label="3 images"') < markup.indexOf("All done."), "both galleries come before the answer");
});

test("a canvas card sits where the run presented it, above later work and the answer", () => {
  const markup = renderRun([
    { id: "t1", type: "tool", status: "completed", label: "Read file", detail: "plan.md" },
    { id: "canvas-card", type: "canvas", messageId: "card" },
    { id: "t2", type: "tool", status: "completed", label: "Ran command", detail: "npm test" },
    { id: "f", type: "message", phase: "final", text: "The plan is ready." },
  ], (messageId) => createElement("article", { className: "canvas-chip" }, `card:${messageId}`));
  assert.match(markup, /<div class="work-transcript__canvas"><article class="canvas-chip">card:card<\/article><\/div>/);
  assert.ok(markup.indexOf("card:card") < markup.indexOf("npm test"), "work after the card stays below it");
  assert.ok(markup.indexOf("card:card") < markup.indexOf("The plan is ready."), "the answer follows the card instead of the card trailing the turn");
  assert.match(markup, /work-transcript__work t-acc work-transcript__work--more/, "the history after the card is its own chunk under the same toggle");
  assert.doesNotMatch(renderRun([{ id: "canvas-gone", type: "canvas", messageId: "gone" }], () => null), /work-transcript__canvas/, "a deleted canvas leaves no empty slot");
});

test("a stopped plan leaves unfinished steps unchecked and a finished plan folds independently", () => {
  const steps = [{ title: "Read", status: "done" }, { title: "Test", status: "working" }];
  const stopped = transcript({ status: "stopped", plan: { steps } });
  assert.match(stopped, /Plan stopped/);
  assert.match(stopped, /aria-label="Pending"/);
  assert.doesNotMatch(stopped, /aria-current="step"/);
  const done = transcript({ status: "completed", plan: { steps: steps.map(step => ({ ...step, status: "done" })) } });
  assert.match(done, /plan-card__head" aria-expanded="false"/);
  assert.match(done, /Done · 2 steps/);
  assert.doesNotMatch(transcript({ status: "completed" }), /plan-card/);
});
