import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { splitMarkdownBlocks } from "../src/markdownBlocks.js";
import { rehypeMedia } from "../src/markdownMedia.js";
import { remarkCodeLinks } from "../src/markdownCodeLinks.js";
import { remarkImageGallery } from "../src/markdownImageGallery.js";
import { remarkInlineCanvas } from "../src/markdownInlineCanvas.js";
import { remarkReplyButtons } from "../src/markdownReplyButtons.js";

const props = { remarkPlugins: [remarkGfm, remarkImageGallery, remarkCodeLinks, remarkInlineCanvas, remarkReplyButtons], rehypePlugins: [rehypeMedia] };
/** The server renderer adds preload hints for images. They are not reply content. */
const render = (text) => renderToStaticMarkup(createElement(Markdown, props, text)).replace(/<link rel="preload"[^>]*>/g, "").trim();
/** React Markdown puts a line break between blocks, which a grid does not show. */
const renderSplit = (text) => splitMarkdownBlocks(text).map(render).filter(Boolean).join("\n");

const PIECES = [
  "A paragraph with `code` and **bold**.", "## A heading", "Setext heading\n---", "- one\n- two\n\n  still two", "- loose\n\n- list", "1. first\n\n   more\n2. second",
  "```js\nconst a = 1;\n\nLooks like prose\n```", "~~~\ntext\n\n```\nNot a fence\n~~~", "````md\n```js\n\nInner\n```\n````", "> quote\n\n> more", "> ```\n> code\n\nAfter a quote",
  "| a | b |\n| - | - |\n| 1 | 2 |", "![one](a.png)\n\n![two](b.png)", "    indented\n\n    code", "**Lead in.** Text", "---", "```reply\nYes\nNo\n```", "```canvas\n<Stat />\n```",
  "- item\n\n  ```js\n  a\n\n  b\n  ```", "- ```\n  in a list\n  ```", "[a link][ref]\n\n[ref]: https://example.com", "Note[^1]\n\n[^1]: The note", "<details>\n\nInside\n\n</details>", "1986\\. A year", "* star\n+ plus", "`code` first",
];

test("split parts render exactly like the whole reply", () => {
  let seed = 7;
  const next = (limit) => { seed = (seed * 48271) % 2147483647; return seed % limit; };
  const texts = [...PIECES, ...Array.from({ length: 1500 }, () => Array.from({ length: 2 + next(5) }, () => PIECES[next(PIECES.length)]).join(next(4) ? "\n\n" : "\n"))];
  for (const text of texts) {
    assert.equal(renderSplit(text), render(text), text);
    // Mid-stream the text can stop anywhere, such as inside an open fence.
    const partial = text.slice(0, next(text.length) + 1);
    assert.equal(renderSplit(partial), render(partial), partial);
  }
});

test("finished parts stay the same while a reply grows", () => {
  const first = splitMarkdownBlocks("## Title\n\nOne paragraph.\n\nTw");
  const later = splitMarkdownBlocks("## Title\n\nOne paragraph.\n\nTwo is longer now.\n\nThree");
  assert.equal(first.length, 3);
  assert.deepEqual(later.slice(0, 2), first.slice(0, 2));
});
