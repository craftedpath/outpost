import test from "node:test";
import assert from "node:assert/strict";
import { botReplyImagePaths, botReplyMarkdown, showsBotReplyFooter } from "../src/botReplyCopy.js";

test("botReplyMarkdown copies the original markdown text", () => {
  assert.equal(botReplyMarkdown({ text: "See **notes** and `code`." }), "See **notes** and `code`.");
  assert.equal(botReplyMarkdown({ text: "" }), "");
  assert.equal(botReplyMarkdown({}), "");
});

test("showsBotReplyFooter is only for bot and error replies", () => {
  assert.equal(showsBotReplyFooter({ author: "bot" }), true);
  assert.equal(showsBotReplyFooter({ author: "error" }), true);
  assert.equal(showsBotReplyFooter({ author: "user" }), false);
  assert.equal(showsBotReplyFooter({ author: "handoff" }), false);
  assert.equal(showsBotReplyFooter({ author: "choice" }), false);
});

test("botReplyImagePaths lists local images once, in order, and skips web images", () => {
  const markdown = [
    "Here are the bears:",
    "![bear one](/Users/me/images/bear-one.png)",
    "![bear two](/Users/me/My%20Images/bear-two.png \"Second\")",
    "![remote](https://example.com/bear.png)",
    "![again](/Users/me/images/bear-one.png)",
    "![relative](art/bear-three.png)",
  ].join("\n\n");
  assert.deepEqual(botReplyImagePaths(markdown), [
    "/Users/me/images/bear-one.png",
    "/Users/me/My Images/bear-two.png",
    "art/bear-three.png",
  ]);
  assert.deepEqual(botReplyImagePaths("No images, just [a link](/Users/me/notes.md)."), []);
});
