import assert from "node:assert/strict";
import test from "node:test";
import {
  appendAssistantDelta,
  createAssistantTextAccumulator,
  joinAssistantSegments,
  mergeAssistantReply,
  setAssistantSegment,
} from "../src/assistantText.js";

test("mergeAssistantReply grows a stream and never shrinks it", () => {
  assert.equal(mergeAssistantReply("", "Hello"), "Hello");
  assert.equal(mergeAssistantReply("Hello", "Hello world"), "Hello world");
  assert.equal(mergeAssistantReply("Hello world", "Hello"), "Hello world");
  assert.equal(mergeAssistantReply("Hello world", ""), "Hello world");
});

test("appendAssistantDelta concatenates token chunks without inventing paragraphs", () => {
  assert.equal(appendAssistantDelta("", "The built app already contains the link"), "The built app already contains the link");
  assert.equal(
    appendAssistantDelta("The built app already contains the link", "code. I'll check why"),
    "The built app already contains the link code. I'll check why",
  );
  assert.equal(appendAssistantDelta("Hello", "Hello world"), "Hello world");
  assert.equal(appendAssistantDelta("Hello world", "Hello"), "Hello world");
  assert.equal(appendAssistantDelta("copied", " directly."), "copied directly.");
});

test("an accumulator concatenates Cursor deltas then paragraph-breaks a later wrap-up", () => {
  const replies = createAssistantTextAccumulator();
  assert.equal(replies.merge("The built app already contains the link"), "The built app already contains the link");
  assert.equal(
    replies.appendDelta("code. I'll check why clicks still may not be opening."),
    "The built app already contains the link code. I'll check why clicks still may not be opening.",
  );
  assert.equal(
    replies.merge("Fixed the click handler."),
    "The built app already contains the link code. I'll check why clicks still may not be opening.\n\nFixed the click handler.",
  );
});

test("mergeAssistantReply keeps earlier commentary when a later wrap-up arrives", () => {
  assert.equal(
    mergeAssistantReply("I updated the header contrast.", "Done."),
    "I updated the header contrast.\n\nDone.",
  );
});

test("setAssistantSegment joins distinct assistant items", () => {
  const segments = new Map();
  assert.equal(setAssistantSegment(segments, "a", "Checking the file."), "Checking the file.");
  assert.equal(setAssistantSegment(segments, "b", "Updated styles.css."), "Checking the file.\n\nUpdated styles.css.");
  assert.equal(setAssistantSegment(segments, "b", "Updated"), "Checking the file.\n\nUpdated styles.css.");
  assert.equal(joinAssistantSegments(segments), "Checking the file.\n\nUpdated styles.css.");
});

test("an accumulator keeps Codex wrap-ups from replacing earlier items", () => {
  const replies = createAssistantTextAccumulator();
  assert.equal(replies.apply("item-1", "I will inspect the header."), "I will inspect the header.");
  assert.equal(replies.apply("item-1", "I will inspect"), "I will inspect the header.");
  assert.equal(
    replies.apply("item-2", "Changed the token and verified contrast."),
    "I will inspect the header.\n\nChanged the token and verified contrast.",
  );
  assert.equal(replies.text(), "I will inspect the header.\n\nChanged the token and verified contrast.");
});
