import test from "node:test";
import assert from "node:assert/strict";
import { previewPlainText } from "../src/previewText.js";
import { archivePreview } from "../src/chatArchive.js";

test("previewPlainText strips markdown markers for single-line previews", () => {
  assert.equal(
    previewPlainText("I'm **Director**, the coordinating teammate in Outpost."),
    "I'm Director, the coordinating teammate in Outpost.",
  );
  assert.equal(previewPlainText("# Heading\n> quoted *emphasis* and `code`"), "Heading quoted emphasis and code");
  assert.equal(previewPlainText("See [docs](https://example.com) and ![logo](logo.png)"), "See docs and logo");
  assert.equal(previewPlainText(""), "");
});

test("archivePreview also drops markdown from the last visible message", () => {
  assert.equal(
    archivePreview({ messages: [{ author: "bot", text: "I'm **Director**, ready when you are." }] }),
    "I'm Director, ready when you are.",
  );
});
