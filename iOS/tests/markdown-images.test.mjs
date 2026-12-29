import test from "node:test";
import assert from "node:assert/strict";
import { marked } from "marked";
import { withImageRuns } from "../src/lib/markdownImages.ts";

const layout = (markdown) => withImageRuns(marked.lexer(markdown, { gfm: true })).filter((block) => block.type !== "space");
const shape = (blocks) => blocks.map((block) => (block.type === "images" ? `images:${block.images.map((image) => image.src).join(",")}` : block.type));

test("a caption on the line above an image keeps both, in order", () => {
  const blocks = layout("**One**\n![a](/a.png)\n\n**Two**\n![b](/b.png)");
  assert.deepEqual(shape(blocks), ["paragraph", "images:/a.png", "paragraph", "images:/b.png"]);
  assert.equal(blocks[0].tokens.length, 1);
  assert.equal(blocks[0].tokens[0].type, "strong");
});

test("an image inside a sentence splits the sentence around it", () => {
  const blocks = layout("Before ![a](/a.png) after");
  assert.deepEqual(shape(blocks), ["paragraph", "images:/a.png", "paragraph"]);
  assert.equal(blocks[0].tokens[0].text, "Before");
  assert.equal(blocks[2].tokens[0].text, "after");
});

test("back-to-back images become one gallery run, blank lines or not", () => {
  assert.deepEqual(shape(layout("![a](/a.png)\n\n![b](/b.png)\n\n![c](/c.png)")), ["images:/a.png,/b.png,/c.png"]);
  assert.deepEqual(shape(layout("![a](/a.png)\n![b](/b.png) ![c](/c.png)")), ["images:/a.png,/b.png,/c.png"]);
});

test("text between images ends the run", () => {
  assert.deepEqual(shape(layout("![a](/a.png)\n\nThen\n\n![b](/b.png)")), ["images:/a.png", "paragraph", "images:/b.png"]);
});

test("images keep their alt text", () => {
  assert.deepEqual(layout("Look\n![The front](/a.png)").at(-1).images, [{ src: "/a.png", alt: "The front" }]);
});

test("images inside bold, links and headings still draw", () => {
  assert.deepEqual(shape(layout("**![a](/a.png)**")), ["images:/a.png"]);
  assert.deepEqual(shape(layout("[![a](/a.png)](https://example.com)")), ["images:/a.png"]);
  assert.deepEqual(shape(layout("## Title ![a](/a.png)")), ["heading", "images:/a.png"]);
  const bold = layout("**left ![a](/a.png) right**");
  assert.deepEqual(shape(bold), ["paragraph", "images:/a.png", "paragraph"]);
  assert.equal(bold[0].tokens[0].type, "strong");
  assert.equal(bold[2].tokens[0].type, "strong");
});

test("a tight list item's image leaves its text token", () => {
  const list = marked.lexer("- ![a](/a.png)\n- text ![b](/b.png)", { gfm: true })[0];
  assert.deepEqual(shape(withImageRuns(list.items[0].tokens)), ["images:/a.png"]);
  assert.deepEqual(shape(withImageRuns(list.items[1].tokens)), ["text", "images:/b.png"]);
});

test("replies without images pass through untouched", () => {
  const tokens = marked.lexer("# Hi\n\nSome **text**\n\n- a\n- b", { gfm: true });
  assert.deepEqual(withImageRuns(tokens), [...tokens]);
});

test("paths with spaces written in angle brackets stay intact for the Mac", () => {
  const blocks = layout("Fox\n![Fox](</Users/me/Library/Application Support/Orbit/fox.jpg>)");
  assert.equal(blocks.at(-1).images[0].src, "/Users/me/Library/Application Support/Orbit/fox.jpg");
});
