import assert from "node:assert/strict";
import test from "node:test";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { remarkCodeLinks } from "../src/markdownCodeLinks.js";

function paragraph(markdown) {
  const processor = unified().use(remarkParse).use(remarkCodeLinks).use(remarkRehype);
  return processor.runSync(processor.parse(markdown)).children[0];
}

test("inline code holding a web URL becomes a link around the code", () => {
  const [, link] = paragraph("Open `http://127.0.0.1:5174/__qa/image-jobs` to review.").children;
  assert.equal(link.tagName, "a");
  assert.equal(link.properties.href, "http://127.0.0.1:5174/__qa/image-jobs");
  assert.equal(link.children[0].tagName, "code");
  assert.equal(link.children[0].children[0].value, "http://127.0.0.1:5174/__qa/image-jobs");
});

test("inline code that is not a lone web URL stays plain code", () => {
  for (const markdown of ["`src/App.jsx`", "`curl http://localhost:8000`", "`file:///tmp/a`", "`127.0.0.1:5174`"]) {
    assert.equal(paragraph(markdown).children[0].tagName, "code", markdown);
  }
});

test("code already inside a link is not wrapped again", () => {
  const [link] = paragraph("[`https://example.com`](https://example.com/docs)").children;
  assert.equal(link.tagName, "a");
  assert.equal(link.properties.href, "https://example.com/docs");
  assert.equal(link.children[0].tagName, "code");
});
