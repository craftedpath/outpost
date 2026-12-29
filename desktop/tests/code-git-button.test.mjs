import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const bundle = await build({
  stdin: {
    contents: 'export { CodeGitButton } from "./CodeGitButton.jsx";',
    resolveDir: new URL("../src/", import.meta.url).pathname,
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  mainFields: ["module", "main"],
  external: ["react", "react/*", "react-dom", "react-dom/*"],
});
const module = { exports: {} };
runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: createRequire(import.meta.url) });
const { CodeGitButton } = module.exports;

const render = (props) => renderToStaticMarkup(createElement(CodeGitButton, { actionId: "commit-push", onRun() {}, onToggleChanges() {}, ...props }));

test("the Git button names the branch and shows the working tree's +/-", () => {
  const markup = render({
    status: { branch: { name: "feature" }, files: [{ path: "a.js" }] },
    changeStats: { insertions: 12, deletions: 3 },
  });
  assert.match(markup, /class="icon-button workspace-header__git"/);
  assert.match(markup, /aria-haspopup="menu" aria-expanded="false"/);
  assert.match(markup, /aria-label="Git: On feature · \+12 -3"/);
  assert.match(markup, /<span class="workspace-header__git-name">feature<\/span>/);
  assert.match(markup, /<span class="is-plus">\+12<\/span><span class="is-minus">-3<\/span>/);
  assert.doesNotMatch(markup, /workspace-header__git-sync/, "+/- takes the slot while there are changes");
});

test("a clean branch shows commits waiting to push, and a running action replaces the name", () => {
  const clean = render({ status: { branch: { name: "main", ahead: 2 }, files: [] } });
  assert.match(clean, /<span class="workspace-header__git-sync">↑2<\/span>/);
  const busy = render({ status: { branch: { name: "main" }, files: [] }, busy: true });
  assert.match(busy, /is-busy/);
  assert.match(busy, /<span class="workspace-header__git-name">Working…<\/span>/);
});

test("the strip variant is the same button in the composer strip's pill styling", () => {
  const markup = render({ variant: "strip", status: { branch: { name: "feature" }, files: [] } });
  assert.match(markup, /class="code-git-strip__git"/);
  assert.doesNotMatch(markup, /icon-button/);
  assert.match(markup, /<span class="workspace-header__git-name">feature<\/span>/);
});

test("App.jsx still compiles after the header and strip edits", async () => {
  const result = await build({
    entryPoints: [new URL("../src/App.jsx", import.meta.url).pathname],
    bundle: false,
    write: false,
    jsx: "automatic",
    logLevel: "silent",
  });
  assert.equal(result.errors.length, 0, "regex-based source tests cannot catch unbalanced JSX, so compile it");
});
