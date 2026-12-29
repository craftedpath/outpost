import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

test("saved Todo messages keep their cards after the menu bar handoff is removed", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(app, /takeMitHandoff|openMitInNewChat|onMitHandoff/);
  assert.match(app, /message\.workspaceBinding\?\.display \? <WorkspaceBindingCard/);
  const bundle = await build({
    entryPoints: [new URL("../src/WorkspaceBindingCard.jsx", import.meta.url).pathname],
    bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic", packages: "external",
  });
  const module = { exports: {} };
  runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: createRequire(import.meta.url) });
  const render = (binding) => renderToStaticMarkup(createElement(module.exports.WorkspaceBindingCard, { binding }));
  const focus = { recordId: "todo", title: "Fallback" };
  const saved = render({ focus, display: { title: "Review outline", meta: "Launch · Due today" } });
  assert.match(saved, /Review outline/);
  assert.match(saved, /Launch · Due today/);
  assert.doesNotMatch(saved, /<button/);
  assert.match(render({ focus, context: [{ title: "Project" }] }), /Fallback.*Project/);
  assert.equal(render(null), "");
});
