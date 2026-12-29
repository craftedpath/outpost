import assert from "node:assert/strict";
import test from "node:test";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { INLINE_CANVAS_TAG, fencedBlockIsClosed, inlineCanvasProps, remarkInlineCanvas } from "../src/markdownInlineCanvas.js";

function hast(markdown) {
  const processor = unified().use(remarkParse).use(remarkInlineCanvas).use(remarkRehype);
  return processor.runSync(processor.parse(markdown), markdown);
}

function inlineCanvases(tree) {
  return tree.children.filter((node) => node.tagName === INLINE_CANVAS_TAG);
}

test("a closed canvas fence becomes one inline canvas element with its source", () => {
  const source = '<Grid columns={2}>\n  <Stat label="Leads" value={42} />\n</Grid>';
  const tree = hast(`Leads are up.\n\n\`\`\`canvas\n${source}\n\`\`\`\n\nThat is the headline.`);
  const [canvas, ...rest] = inlineCanvases(tree);
  assert.equal(rest.length, 0);
  assert.deepEqual(inlineCanvasProps(canvas), { source, complete: true });
  assert.deepEqual(canvas.children, []);
  assert.equal(tree.children.filter((node) => node.tagName === "p").length, 2, "prose around the block stays");
});

test("a canvas fence still streaming is not complete", () => {
  const tree = hast("Here it comes:\n\n```canvas\n<Grid columns={2}>\n  <Stat label=\"Leads\"");
  const [canvas] = inlineCanvases(tree);
  assert.equal(inlineCanvasProps(canvas).complete, false);
  assert.match(inlineCanvasProps(canvas).source, /Stat label/);
});

test("only the canvas language renders; other code blocks stay code", () => {
  const tree = hast("```tsx\n<Stat label=\"x\" />\n```\n\n```\nplain\n```");
  assert.equal(inlineCanvases(tree).length, 0);
  assert.equal(tree.children.filter((node) => node.tagName === "pre").length, 2);
});

test("canvas fences nested in a list are found", () => {
  const tree = hast("- Totals:\n\n  ```canvas\n  <Stat label=\"Leads\" value={1} />\n  ```\n");
  const list = tree.children.find((node) => node.tagName === "ul");
  const item = list.children.find((node) => node.tagName === "li");
  const canvas = item.children.find((node) => node.tagName === INLINE_CANVAS_TAG);
  assert.ok(canvas);
  assert.equal(inlineCanvasProps(canvas).complete, true);
});

test("closing fences are read from the block's own lines", () => {
  const markdown = "```canvas\n<A />\n```";
  assert.equal(fencedBlockIsClosed(markdown, { start: { offset: 0 }, end: { offset: markdown.length } }), true);
  assert.equal(fencedBlockIsClosed("```canvas\n<A />", { start: { offset: 0 }, end: { offset: 15 } }), false);
  assert.equal(fencedBlockIsClosed("```canvas", { start: { offset: 0 }, end: { offset: 9 } }), false, "an opening fence alone is not closed");
  assert.equal(fencedBlockIsClosed("", null), false);
});
