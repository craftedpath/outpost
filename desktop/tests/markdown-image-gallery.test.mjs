import assert from "node:assert/strict";
import test from "node:test";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { IMAGE_GALLERY_TAG, remarkImageGallery } from "../src/markdownImageGallery.js";

function hast(markdown) {
  const processor = unified().use(remarkParse).use(remarkImageGallery).use(remarkRehype);
  return processor.runSync(processor.parse(markdown));
}

function galleries(tree) {
  return tree.children.filter((node) => node.tagName === IMAGE_GALLERY_TAG);
}

test("back-to-back image paragraphs become one gallery", () => {
  const tree = hast("Here are four bears:\n\n![one](/a/1.png)\n\n![two](/a/2.png)\n\n![three](/a/3.png)\n![four](/a/4.png)\n\nWant more?");
  const [gallery] = galleries(tree);
  assert.ok(gallery);
  assert.deepEqual(gallery.children.map((child) => [child.tagName, child.properties.src, child.properties.alt]), [
    ["img", "/a/1.png", "one"],
    ["img", "/a/2.png", "two"],
    ["img", "/a/3.png", "three"],
    ["img", "/a/4.png", "four"],
  ]);
  const paragraphs = tree.children.filter((node) => node.tagName === "p");
  assert.equal(paragraphs.length, 2, "text before and after stays as paragraphs");
});

test("a single image stays inline", () => {
  const tree = hast("Here it is:\n\n![bear](/a/1.png)");
  assert.equal(galleries(tree).length, 0);
});

test("images mixed with text are not grouped", () => {
  const tree = hast("First ![one](/a/1.png) and then ![two](/a/2.png)");
  assert.equal(galleries(tree).length, 0);
});

test("text between images splits them into separate runs", () => {
  const tree = hast("![one](/a/1.png)\n\nA caption.\n\n![two](/a/2.png)\n\n![three](/a/3.png)");
  const found = galleries(tree);
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].children.map((child) => child.properties.src), ["/a/2.png", "/a/3.png"]);
});

test("image runs inside list items are grouped too", () => {
  const tree = hast("- Options:\n\n  ![one](/a/1.png)\n\n  ![two](/a/2.png)");
  const html = JSON.stringify(tree);
  assert.match(html, new RegExp(`"tagName":"${IMAGE_GALLERY_TAG}"`));
});

test("proof images stay separate so each keeps its caption and source", () => {
  const tree = hast(
    '![Amazon has it at $499.00](/a/1.jpg "orbit-proof 2026-11-24T19:14:00.000Z https://amazon.com/dp/1")\n\n'
    + '![Best Buy has it at $499.99](/a/2.jpg "orbit-proof 2026-11-24T19:15:00.000Z https://bestbuy.com/2")',
  );
  assert.equal(galleries(tree).length, 0);
});
