import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { headerContrastTone } from "../src/headerContrast.js";
import {
  averageColor,
  coverSampleRect,
  deleteSummary,
  filterCounts,
  formatBytes,
  groupImages,
  imageTotals,
  lightboxCaption,
  visibleImages,
} from "../src/imageLibrary.js";
import { SANDBOX_IMAGES } from "../src/imagesSandbox.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const [sandbox, styles] = await Promise.all([read("../src/ImagesPage.jsx"), read("../src/imagesPage.css")]);

test("the page uses the shared lightbox and dialogs", () => {
  assert.match(sandbox, /import \{ ImageLightbox, useImageLightbox \} from "\.\/ImageLightbox\.jsx";/, "images open in the thread lightbox");
  assert.match(sandbox, /className="modal-backdrop teammate-delete-backdrop images-page__raised"/, "delete uses the app's confirmation");
  assert.match(sandbox, /<PopupSurface variant="modal" as="section" className="teammate-delete-dialog/);
  assert.match(sandbox, /<Toast className="images-page__raised"/);
  assert.doesNotMatch(styles, /border: 1px|border-left|border-top: 1px/, "no bordered surfaces");
});

test("selection starts from a check on each tile, with no Select button", () => {
  assert.doesNotMatch(sandbox, />\{selecting \? "Done" : "Select"\}</, "no header Select button");
  assert.match(sandbox, /const selecting = selected\.size > 0;/, "selecting is just having something selected");
  assert.match(sandbox, /className="images-page__check" aria-label=\{`Select \$\{image\.name\}`\} aria-pressed=\{selected\}/);
  assert.match(styles, /\.images-page__tile:hover \.images-page__check, \.images-page__check:focus-visible, \.images-page__grid\.is-selecting \.images-page__check \{ opacity: 1; \}/);
});

test("the title and totals sit in the shell header; filters, search, and one sort menu share the toolbar", () => {
  assert.match(sandbox, /<AppHeader className="workspace-header">\s*<div className="workspace-header__identity">\s*<ImagesIcon size=\{16\} \/>\s*<strong>Images<\/strong>/, "the title sits in the shell header like the other rail pages");
  assert.match(styles, /\.images-page \{[^}]*padding: calc\(var\(--header-height\) \+ 22px\) max\(20px, calc\(\(100% - var\(--content-width\)\) \/ 2\)\) 40px;/, "the same column as the Canvases page");
  assert.doesNotMatch(styles, /\.images-page__chips \{[^}]*margin-left: -/, "the All chip lines up with the title");
  assert.match(sandbox, /<Input kind="search" size="sm"/);
  assert.match(sandbox, /<PopupMenu\s+label="Sort"/, "sort is one menu, not a second chip group");
  assert.doesNotMatch(sandbox, /images-page__summary/, "no separate summary line");
  assert.deepEqual(groupImages(visibleImages(SANDBOX_IMAGES, { sort: "largest" }), { sort: "largest" }).map((group) => group.label), [""], "the size order needs no heading");
});

test("filters, search, and sorting cover generated, attached, and orphaned images", () => {
  const counts = filterCounts(SANDBOX_IMAGES);
  assert.equal(counts.all, counts.generated + counts.attached);
  assert.ok(counts.unused > 0);
  assert.ok(visibleImages(SANDBOX_IMAGES, { filter: "unused" }).every((image) => !image.usedIn.length));
  assert.ok(visibleImages(SANDBOX_IMAGES, { query: "acme" }).every((image) => image.usedIn.some((chat) => /acme/i.test(chat.name))));
  const largest = visibleImages(SANDBOX_IMAGES, { sort: "largest" });
  assert.ok(largest.every((image, index) => index === 0 || largest[index - 1].bytes >= image.bytes));
  const groups = groupImages(visibleImages(SANDBOX_IMAGES), { now: new Date("2026-10-22T15:30:00") });
  assert.deepEqual(groups.slice(0, 3).map((group) => group.label), ["Today", "Yesterday", "This week"]);
  const totals = imageTotals(SANDBOX_IMAGES);
  assert.equal(totals.count, SANDBOX_IMAGES.length);
  assert.ok(totals.unusedBytes < totals.bytes);
});

test("captions and the delete summary say which chats keep a placeholder", () => {
  const shared = SANDBOX_IMAGES.find((image) => image.usedIn.length === 2);
  assert.equal(lightboxCaption(shared), `In ${shared.usedIn[0].name} and ${shared.usedIn[1].name}`);
  const generated = SANDBOX_IMAGES.find((image) => image.prompt && image.usedIn.length);
  assert.match(lightboxCaption(generated), /^".+" · In /);
  const orphan = SANDBOX_IMAGES.find((image) => !image.usedIn.length);
  assert.equal(lightboxCaption(orphan), "Not in any chat. Outpost clears it out on its own within a day.");
  assert.match(deleteSummary([shared]).body, /^2 chats show it\. Those messages keep a placeholder/);
  assert.equal(deleteSummary([orphan]).body, `No chat shows it. This frees ${formatBytes(orphan.bytes)}.`);
  assert.equal(deleteSummary([shared, orphan]).title, "Delete 2 images?");
});

test("the select ring is one circle whose color contrasts with the pixels under it", () => {
  // A 4:3 tile over a 16:10 image crops the sides; the corner maps inside the visible part.
  const rect = coverSampleRect({ naturalWidth: 1600, naturalHeight: 1000, boxWidth: 200, boxHeight: 150, x: 182, y: 18, size: 22 });
  const scale = 150 / 1000;
  const cropped = (1600 * scale - 200) / 2 / scale;
  assert.ok(rect.x + rect.width <= 1600 - cropped + 0.001, "the sample stays inside what the tile shows");
  assert.ok(Math.abs(rect.width - 22 / scale) < 0.001);
  assert.deepEqual(averageColor(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 0])), [1, 1, 1], "transparent pixels do not count");
  assert.equal(headerContrastTone([averageColor(new Uint8ClampedArray([240, 240, 235, 255]))]), "dark", "light screenshots get a dark ring");
  assert.equal(headerContrastTone([averageColor(new Uint8ClampedArray([22, 22, 30, 255]))]), "light", "dark images get a white ring");
  assert.match(sandbox, /data-check-tone=\{tone\}/);
  assert.match(sandbox, /\{selected \? <Check size=\{10\} weight="bold" \/> : null\}/, "no inner ring icon, so there is one circle");
  assert.match(styles, /\.images-page__check \{[^}]*border: 1.5px solid var\(--check-color\);[^}]*background: transparent;/);
  assert.doesNotMatch(styles, /\.images-page__check \{[^}]*backdrop-filter/, "no dark backing disc");
});

test("with no images the page is only a centered blank state, like Schedules", () => {
  assert.match(sandbox, /const blank = !images\.length;/);
  assert.match(sandbox, /<div className="images-page__blank">\s*<ImagesIcon size=\{24\} aria-hidden="true" \/>\s*<strong>No images yet<\/strong>/);
  assert.match(styles, /\.images-page__blank \{[^}]*align-items: center;[^}]*justify-content: center;/);
  assert.match(sandbox, /<p className="images-page__empty">No images match\.<\/p>/, "a search with no results keeps the filters in view");
  assert.equal(formatBytes(0), "0 KB");
});

test("development builds get a Debug menu in the real Images header; production drops it", () => {
  assert.match(sandbox, /const useImagesDebugPreview = import\.meta\.env\.DEV \? useDevImagesPreview : \(\) => NO_DEBUG_PREVIEW;/);
  assert.match(sandbox, /\{ id: "real", label: "Real images"[^}]*\},\s*\{ id: "sample", label: "Sample images"[^}]*\},\s*\{ id: "empty", label: "Empty"/);
  assert.match(sandbox, /import\("\.\/imagesSandbox\.js"\)/, "sample images load only when picked");
  assert.match(sandbox, /headerActions=\{debug\.menu\}/);
});
