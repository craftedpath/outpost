import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  LIGHTBOX_CAPTION_SPACE,
  LIGHTBOX_INSETS,
  LIGHTBOX_INSETS_SINGLE,
  containedRect,
  flipTransform,
  lightboxImageName,
  lightboxTargetRect,
  rectOnScreen,
  stepIndex,
} from "../src/imageLightbox.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const [lightbox, messageText, attachments, styles] = await Promise.all([
  read("../src/ImageLightbox.jsx"),
  read("../src/MessageText.jsx"),
  read("../src/MessageAttachments.jsx"),
  read("../src/styles.css"),
]);

test("thread images fit the window between the bar and the strip regardless of source resolution", () => {
  const viewport = { width: 1200, height: 800 };
  const big = lightboxTargetRect(viewport, 4000, 2000, { strip: true });
  assert.equal(big.width, 1200 - LIGHTBOX_INSETS.left - LIGHTBOX_INSETS.right);
  assert.ok(big.top >= LIGHTBOX_INSETS.top && big.top + big.height <= 800 - LIGHTBOX_INSETS.bottom);
  assert.deepEqual(lightboxTargetRect(viewport, 320, 160, { strip: true }), big);
  const portrait = lightboxTargetRect(viewport, 100, 200);
  assert.equal(portrait.height, 800 - LIGHTBOX_INSETS_SINGLE.top - LIGHTBOX_INSETS_SINGLE.bottom);
  assert.equal(portrait.width, portrait.height / 2);
  const small = lightboxTargetRect(viewport, 300, 200, { upscale: false });
  assert.deepEqual([small.width, small.height], [300, 200], "the library can retain natural size");
  assert.equal(small.top, LIGHTBOX_INSETS_SINGLE.top + (800 - LIGHTBOX_INSETS_SINGLE.top - LIGHTBOX_INSETS_SINGLE.bottom - 200) / 2);
  assert.deepEqual(containedRect({ left: 0, top: 0, width: 1000, height: 500 }, 400, 400), { left: 250, top: 0, width: 500, height: 500 });
});

test("the zoom maps the full-size image onto its thread spot", () => {
  assert.equal(flipTransform({ left: 100, top: 300, width: 200, height: 100 }, { left: 50, top: 50, width: 800, height: 400 }), "translate(50px, 250px) scale(0.25)");
  assert.equal(flipTransform(null, { left: 0, top: 0, width: 10, height: 10 }), "none");
  assert.equal(rectOnScreen({ left: 0, top: -200, right: 100, bottom: -10, width: 100 }, { width: 800, height: 600 }), false);
  assert.equal(rectOnScreen({ left: 0, top: 500, right: 100, bottom: 700, width: 100 }, { width: 800, height: 600 }), true);
  assert.equal(stepIndex(0, -1, 3), 2);
  assert.equal(stepIndex(2, 1, 3), 0);
});

test("titles come from the name, alt text, or the file name", () => {
  assert.equal(lightboxImageName({ name: "dashboard.png", alt: "Dash" }), "dashboard.png");
  assert.equal(lightboxImageName({ alt: "Cover render" }), "Cover render");
  assert.equal(lightboxImageName({ localPath: "", src: "https://example.com/shots/my%20chart.png?x=1" }), "my chart.png");
  assert.equal(lightboxImageName({ path: "/Users/me/out/render.jpg" }), "render.jpg");
  assert.equal(lightboxImageName({ src: "data:image/png;base64,AAAA" }), "Image");
});

test("every thread image opens the lightbox and offers Copy next to Expand", () => {
  const actions = lightbox.slice(lightbox.indexOf("export function ThreadImageActions"), lightbox.indexOf("export function useImageLightbox"));
  assert.ok(actions.indexOf('"View full size"') < actions.indexOf('"Copy image"'), "Copy follows Expand");
  assert.match(messageText, /img: function MarkdownImage[\s\S]*?<ExpandableMessageImage /, "lone markdown images are expandable");
  const gallery = messageText.slice(messageText.indexOf("function MessageImageGallery"), messageText.indexOf("function galleryImages"));
  assert.match(gallery, /<ThreadImageActions/, "the gallery always shows Expand and Copy");
  assert.doesNotMatch(gallery, /\{currentPath \? \(\s*<div className="message__gallery-actions">/, "Copy is no longer limited to local files");
  assert.match(gallery, /<ImageLightbox[\s\S]*?select\(next\)/, "stepping in the lightbox keeps the gallery on the same image");
  assert.match(attachments, /expandable = !compact/, "sent attachments open, queued ones stay plain");
  assert.match(attachments, /<ThreadImageActions onExpand=\{expand\}/);
});

test("captions, extra details, and caller actions are optional slots", () => {
  const viewport = { width: 1200, height: 800 };
  const plain = lightboxTargetRect(viewport, 4000, 4000, { strip: true });
  const captioned = lightboxTargetRect(viewport, 4000, 4000, { strip: true, caption: true });
  assert.equal(plain.height - captioned.height, LIGHTBOX_CAPTION_SPACE, "a caption takes its line from the image, not the strip");
  assert.match(lightbox, /export function ImageLightbox\(\{[^}]*\bactions\b/);
  assert.match(lightbox, /\{actions\?\.\(image, index\)\}/, "caller buttons sit in the bar before Copy");
  assert.match(lightbox, /\[image\.meta, size \?/, "meta joins the size line");
  assert.match(lightbox, /image\.caption \? \(/);
  assert.match(lightbox, /scrollIntoView/, "a long strip keeps the selected thumbnail in view");
  assert.match(lightbox, /!root\.current\?\.contains\(focused\)\) return;/, "a dialog over the lightbox keeps its own keys");
});

test("thread images use the app radius", () => {
  for (const rule of [".message-attachments__image {", ".message__image {", ".message__gallery-stage {", ".message__gallery-thumb {", ".message__image-open {", ".work-transcript__thumb {", ".image-lightbox__strip button {"]) {
    const body = styles.slice(styles.indexOf(rule), styles.indexOf("}", styles.indexOf(rule)));
    assert.match(body, /border-radius: var\(--radius\);/, `${rule} uses --radius`);
  }
});

test("chat galleries use a window-sized modal above the app, leaving library confirmations usable", async () => {
  assert.match(lightbox, /topLayer = true/);
  assert.match(lightbox, /topLayer \? "dialog" : "div"/);
  assert.match(lightbox, /dialog\?\.showModal\(\)/);
  assert.match(styles, /dialog\.image-lightbox \{[^}]*width: 100%; height: 100%; max-width: none; max-height: none;[^}]*background: var\(--surface-base\)/);
  assert.match(await read("../src/ImagesPage.jsx"), /<ImageLightbox\s+[^>]*topLayer=\{false\}/);
});

test("the lightbox is the Filmstrip design and owns its keys", () => {
  assert.match(lightbox, /createPortal\(/);
  assert.match(lightbox, /role="dialog"\s+aria-modal="true"/);
  assert.match(lightbox, /addEventListener\("keydown", onKey, true\)/, "Escape and arrows are caught before app shortcuts");
  assert.match(lightbox, /stopImmediatePropagation\(\)/);
  assert.match(lightbox, /className="image-lightbox__strip"/);
  assert.match(lightbox, /openable \?/, "Open shows only for files on disk");
  assert.match(styles, /\.image-lightbox__nav \{[^}]*background: transparent;/, "arrows have no background");
  assert.match(styles, /\.image-lightbox__nav:hover \{ color: var\(--ink\); \}/);
  assert.match(styles, /\.image-lightbox__bar \{[^}]*padding: 0 12px 0 calc\(20px \+ var\(--traffic-lights-inset\)\);/, "the title clears the macOS traffic lights");
  assert.match(styles, /\.image-lightbox__bar \{[^}]*height: 46px;/, "the bar row centers on the traffic lights, matching the shell titlebar");
  assert.match(styles, /\.image-lightbox__title strong \{[^}]*max-width: 480px;[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/, "long names stop at 480px with an ellipsis");
  assert.match(styles, /\.image-lightbox__actions \{[^}]*flex-shrink: 0;/, "a long title never squeezes Copy, Open, and Close");
  assert.match(lightbox, /<strong title=\{name\}>\{name\}<\/strong>/, "the full name shows on hover");
  const lightboxStyles = styles.slice(styles.indexOf("/* Image lightbox"), styles.indexOf("@media (prefers-reduced-motion: reduce) {\n  .image-lightbox"));
  assert.doesNotMatch(lightboxStyles, /rgba?\(255/, "theme tokens only, no raw white");
});
