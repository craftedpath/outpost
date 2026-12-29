import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { LIVE_REPLY_KEYS_SELECTOR, REPLY_BUTTONS_TAG, REPLY_MAX_OPTIONS, liveReplyButton, remarkReplyButtons, replyButtonsProps, replyKeyNumber, replyOptions } from "../src/markdownReplyButtons.js";

function hast(markdown) {
  const processor = unified().use(remarkParse).use(remarkReplyButtons).use(remarkRehype);
  return processor.runSync(processor.parse(markdown), markdown);
}

function replyBlocks(tree) {
  return tree.children.filter((node) => node.tagName === REPLY_BUTTONS_TAG);
}

test("a closed reply fence becomes one reply-buttons element with its options", () => {
  const tree = hast("Please sign in in the browser pane, then reply:\n\n```reply\nsigned in\n```\n\nI will wait.");
  const [block, ...rest] = replyBlocks(tree);
  assert.equal(rest.length, 0);
  assert.deepEqual(replyButtonsProps(block), { source: "signed in", options: ["signed in"], complete: true });
  assert.equal(tree.children.filter((node) => node.tagName === "p").length, 2, "prose around the block stays");
  assert.equal(tree.children.filter((node) => node.tagName === "pre").length, 0, "the reply is not also rendered as code");
});

test("a reply fence still streaming is not complete, so its buttons stay disabled", () => {
  const [block] = replyBlocks(hast("Reply with one:\n\n```reply\nYes, go ahead\nN"));
  assert.equal(replyButtonsProps(block).complete, false);
});

test("other languages and plain fences stay code blocks", () => {
  const tree = hast("```\nsigned in\n```\n\n```text\ndone\n```");
  assert.equal(replyBlocks(tree).length, 0);
  assert.equal(tree.children.filter((node) => node.tagName === "pre").length, 2);
});

test("each non-empty line is one reply, cleaned and deduplicated, capped at four", () => {
  assert.deepEqual(replyOptions("\n  signed in  \n\n"), ["signed in"]);
  assert.deepEqual(replyOptions("- Yes, go ahead\n* No, stop\n1. \"Wait\"\n2) `Later`"), ["Yes, go ahead", "No, stop", "Wait", "Later"]);
  assert.deepEqual(replyOptions("done\nDone\nDONE"), ["done"]);
  assert.equal(replyOptions("a\nb\nc\nd\ne\nf").length, REPLY_MAX_OPTIONS);
  assert.deepEqual(replyOptions(`${"x".repeat(501)}\nok`), ["ok"], "a paragraph is not a reply button");
});

test("chat replies render numbered replies that are live on the latest idle turn and gone once answered", async () => {
  const [messageText, app, styles] = await Promise.all([
    readFile(new URL("../src/MessageText.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);
  assert.match(messageText, /REMARK_PLUGINS = \[[^\]]*remarkReplyButtons/);
  assert.match(messageText, /if \(!reply\?\.onReply \|\| !options\.length\) return <CodeBlock>/, "without a chat to send to the block stays copyable code");
  assert.match(messageText, /\{reply\.answered \? null : <ReplyKeys options=\{options\} enabled=\{Boolean\(reply\.enabled && complete\)\} onReply=\{reply\.onReply\} \/>\}/, "an answered turn drops its replies");
  assert.match(messageText, /<MotionPresence exitToken="--duration-medium">\s*\{reply\.answered \? null/, "they stay mounted while they fade");
  assert.match(messageText, /className=\{`message__reply-keys\$\{open && enabled \? " is-live" : ""\}\$\{open \? "" : " is-closing"\}`\}/, "only replies that can send are the number keys' target");
  assert.match(messageText, /disabled=\{!enabled\}/);
  assert.match(messageText, /data-reply-key=\{index \+ 1\}/);
  assert.match(messageText, /<kbd aria-hidden="true">\{index \+ 1\}<\/kbd>/);
  assert.match(messageText, /toggleAttribute\("data-cut-off", Boolean\(label && label\.scrollWidth > label\.clientWidth\)\)/, "only a cut-off reply gets the whole-text tip");
  assert.match(app, /MessageReplyContext\.Provider value=\{message\.author === "bot" && index >= lastTurnIndex \? \(isRunningStatus\(selected\.status\) \? replyButtonsWaiting : replyButtonsEnabled\) : replyButtonsAnswered\}/);
  assert.match(app, /const replyButtonsAnswered = useMemo\(\(\) => \(\{ onReply: sendReplyButtonStable, enabled: false, answered: true \}\)/);
  assert.match(app, /void startMessageRun\(selected, \{ id, text: reply, prompt: reply/);
  assert.match(app, /const replyKey = composerHasEntities \|\| attachments\.length \? 0 : replyKeyNumber\(event, draft\);\s*const replyButton = replyKey \? liveReplyButton\(conversationRef\.current, replyKey\) : null;\s*if \(replyButton\) \{\s*event\.preventDefault\(\);\s*replyButton\.click\(\);/, "a number key clicks the numbered reply on screen");
  assert.match(app, /\$\{message\.id === replySentMessageId \? " is-reply-sent" : ""\}/, "the message a reply sends rises in");
  assert.match(styles, /\.message__reply-keys \{ min-width: 0;/, "a long reply truncates instead of widening the reply past the chat column");
  assert.match(styles, /\.message__reply-label \{[^}]*text-overflow: ellipsis/);
  assert.match(styles, /\.message__reply-keys\.is-closing \{ height: 0; margin-block: -0\.72em 0; \}/, "answered replies give up their height and the markdown gap at once");
  assert.match(styles, /\.message__reply-keys\.is-closing \.message__reply-key\[data-picked\] \{ color: var\(--ink\); transition-delay: var\(--duration-micro\); \}/, "the picked reply holds a beat longer");
  assert.match(styles, /\.message--user\.is-reply-sent \.message__bubble \{[^}]*animation: message-reply-sent var\(--toast-open\) var\(--toast-ease\) var\(--duration-micro\) backwards;/);
  assert.match(styles, /prefers-reduced-motion: reduce\) \{\s*\.message__reply-tip, \.message__reply-keys\.is-closing \.message__reply-key \{ transition: none; \}\s*\.message--user\.is-reply-sent \.message__bubble \{ animation: none; \}/);
  assert.doesNotMatch(styles, /message__reply-action/, "the filled buttons are gone");
});

test("a bare digit in an empty composer is a reply key, and nothing else is", () => {
  const key = (value, extra = {}) => ({ key: value, ...extra });
  assert.equal(replyKeyNumber(key("1"), ""), 1);
  assert.equal(replyKeyNumber(key("4"), ""), 4);
  assert.equal(replyKeyNumber(key("0"), ""), 0);
  assert.equal(replyKeyNumber(key("a"), ""), 0);
  assert.equal(replyKeyNumber(key("Enter"), ""), 0);
  assert.equal(replyKeyNumber(key("2"), "2 things"), 0, "a digit typed into a message is never taken");
  assert.equal(replyKeyNumber(key("2"), " "), 0, "even a space counts as typing");
  for (const modifier of ["metaKey", "ctrlKey", "altKey", "shiftKey", "isComposing"]) {
    assert.equal(replyKeyNumber(key("1", { [modifier]: true }), ""), 0, modifier);
  }
});

test("a reply key finds its button in the last live reply group only", () => {
  const button = (number) => ({ number });
  const group = (numbers) => ({ querySelector: (selector) => numbers.map(button).find((entry) => selector === `[data-reply-key="${entry.number}"]`) || null });
  const root = (groups) => ({ querySelectorAll: (selector) => (selector === LIVE_REPLY_KEYS_SELECTOR ? groups : []) });
  assert.equal(LIVE_REPLY_KEYS_SELECTOR, ".message__reply-keys.is-live");
  assert.deepEqual(liveReplyButton(root([group([1, 2])]), 2), { number: 2 });
  assert.equal(liveReplyButton(root([group([1, 2])]), 3), null, "a number past the last reply sends nothing");
  assert.deepEqual(liveReplyButton(root([group([1]), group([1, 2, 3])]), 3), { number: 3 }, "the last group on screen is the one the keys act on");
  assert.equal(liveReplyButton(root([group([1, 2, 3]), group([1])]), 3), null);
  assert.equal(liveReplyButton(root([]), 1), null, "no live replies, so the digit is typed as usual");
  assert.equal(liveReplyButton(null, 1), null);
});
