import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile } from "node:fs/promises";

const bundle = await build({
  stdin: {
    contents: 'export { Toast } from "./Toast.jsx"; export { ArchiveToast } from "./ArchiveToast.jsx";',
    resolveDir: new URL("../src/", import.meta.url).pathname,
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  mainFields: ["module", "main"],
  external: ["react", "react/*"],
});
const module = { exports: {} };
runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: createRequire(import.meta.url) });
const { Toast, ArchiveToast } = module.exports;
const archiveSource = await readFile(new URL("../src/ArchiveToast.jsx", import.meta.url), "utf8");
const motion = await readFile(new URL("../src/motion.css", import.meta.url), "utf8");

test("archive undo uses the shared Toast component", () => {
  assert.match(archiveSource, /import \{ Toast \} from "\.\/Toast"/);
  assert.match(archiveSource, /<Toast className="archive-toast" title=\{label\} detail=\{title\}>/);
  const markup = renderToStaticMarkup(createElement(ArchiveToast, {
    title: "Website redesign",
    remainingMs: 4200,
    durationMs: 5000,
    onUndo() {},
  }));
  assert.match(markup, /class="app-toast popup-surface archive-toast t-toast/);
  assert.match(markup, /Chat closed/);
  assert.match(markup, /<small>Website redesign<\/small>/);
  assert.match(markup, /Undo/);
});

test("Toast reports success and error copy with the matching live region", () => {
  const success = renderToStaticMarkup(createElement(Toast, {
    tone: "success",
    title: "Commit & Push",
    detail: "Pushed to origin/main",
  }));
  assert.match(success, /class="app-toast popup-surface is-success t-toast/);
  assert.match(success, /aria-live="polite"/);
  assert.match(success, /Commit &amp; Push/);
  assert.match(success, /<small>Pushed to origin\/main<\/small>/);

  const error = renderToStaticMarkup(createElement(Toast, {
    tone: "error",
    title: "Commit & Push failed",
    detail: "Push failed.",
  }));
  assert.match(error, /class="app-toast popup-surface is-error t-toast/);
  assert.match(error, /aria-live="assertive"/);
  assert.match(error, /Commit &amp; Push failed/);
  assert.match(motion, /\.app-toast \{ translate: -50% 0; --toast-distance: -16px; \}/);
});

test("finished results can be dismissed instead of waiting out their timer", async () => {
  const closable = renderToStaticMarkup(createElement(Toast, { title: "Copied", onDismiss() {} }));
  assert.match(closable, /<button type="button" class="icon-button app-toast__dismiss" aria-label="Dismiss notification">/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(Toast, { title: "Copied" })), /app-toast__dismiss/, "no button without a handler");
  const archive = renderToStaticMarkup(createElement(ArchiveToast, { title: "Website redesign", remainingMs: 3000, durationMs: 5000, onUndo() {} }));
  assert.match(archive, /Undo/);
  assert.doesNotMatch(archive, /Dismiss notification/, "Chat closed keeps only Undo; a second button beside it gets in the way");

  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /<Toast tone=\{noticeToast\.tone\} title=\{noticeToast\.title\} detail=\{noticeToast\.detail\} \/>/, "quick notices close themselves and have no close button");
  assert.match(app, /<Toast tone=\{gitToast\.tone\} title=\{gitToast\.title\} detail=\{gitToast\.detail\} onDismiss=\{gitToast\.pending \? null : dismissGitToast\}>/, "only a finished git result, such as a push, can be closed");
  assert.doesNotMatch(app, /dismissNoticeToast/);
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.app-toast__dismiss\.icon-button \{ flex: none; display: grid; place-items: center; width: 0; height: 24px; margin-left: -14px; padding: 0; border: 0; line-height: 0; overflow: hidden;[^}]*opacity: 0; pointer-events: none;/, "hidden, the close button collapses inline and takes no space");
  assert.doesNotMatch(styles, /\.app-toast__dismiss[^{]*\{[^}]*position: absolute/, "it stays inline at the right end");
  assert.match(styles, /\.app-toast:hover \.app-toast__dismiss, \.app-toast:focus-within \.app-toast__dismiss \{ width: 24px; margin-left: 0; opacity: 1; pointer-events: auto; \}/, "it opens on hover or keyboard focus");
  assert.match(styles, /\.app-toast__dismiss svg \{ display: block; flex: none; \}/, "the icon is a block, so it sits centered instead of on the text baseline");
});
