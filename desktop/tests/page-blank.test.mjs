import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const [blank, styles, routines, views] = await Promise.all([
  read("../src/PageBlank.jsx"), read("../src/styles.css"), read("../src/RoutinesPage.jsx"), read("../src/WorkspaceProviderViews.jsx"),
]);

test("a page with nothing in it shows one blank state: icon, title, a line, at most one button", () => {
  assert.match(blank, /<div className=\{`page-blank \$\{className\}`\.trim\(\)\}>\s*\{Icon \? <Icon size=\{24\} aria-hidden="true" \/> : null\}\s*<strong>\{title\}<\/strong>\s*<p>\{detail\}<\/p>\s*\{children\}/);
  assert.match(styles, /\.page-blank \{ flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; color: var\(--muted\); \}/);
  assert.doesNotMatch(styles, /\.routines-page__blank strong|\.workspace-provider-empty strong/, "the pages that had a copy of these rules share them now");
});

test("Schedules, Projects and Today pages all use it", () => {
  assert.match(routines, /<PageBlank icon=\{ClockCounterClockwise\} title="No schedules yet"[^>]*className=\{`routines-page__blank is-\$\{style\}`\}>/);
  assert.match(views, /return <PageBlank icon=\{Briefcase\} title=\{title\} detail=\{detail\} className="workspace-provider-empty">\{action\}<\/PageBlank>;/);
  assert.match(views, /title=\{`No \$\{plural\} yet`\}\s*detail=\{`A \$\{singular\} keeps the work, documents and chats for one thing together\.`\}\s*action=\{<Button onClick=\{\(\) => \{ setCreating\(true\);[^}]*\}\}><Plus size=\{14\} \/>New \{singular\}<\/Button>\}/, "Projects starts with the button that makes the first one");
  assert.doesNotMatch(views, /No \{plural\} yet\. Create a/, "the one-line note is gone");
  assert.match(views, /<EmptyWorkspace title="Nothing due this week"/);
});

test("every page fills the workspace grid, so its blank state is centered instead of squashed into the header row", async () => {
  const images = await read("../src/imagesPage.css");
  assert.match(styles, /\.workspace \{[^}]*grid-template-rows: var\(--header-height\) minmax\(0, 1fr\);/, "the workspace has a header row, so a page without a grid area lands in it");
  const pages = [
    [styles, ".canvases-page {"],
    [styles, ".routines-page {"],
    [styles, ".workspace-provider-page {"],
    [styles, ".plugins-popup.plugins-page {"],
    [styles, ".app-settings-content {"],
    [images, ".images-page {"],
  ];
  for (const [css, selector] of pages) {
    const start = css.indexOf(selector);
    assert.ok(start >= 0, `${selector} exists`);
    assert.match(css.slice(start, css.indexOf("}", start)), /grid-area: 1 \/ 1 \/ -1;/, `${selector} spans every workspace row`);
  }
});
