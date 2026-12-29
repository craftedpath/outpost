import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  NEW_THREAD_DRAFT_ID,
  composerDraftKey,
  moveComposerDraft,
  parkComposerDraft,
  readComposerDraft,
  swapInComposerDraft,
  writeComposerDraft,
} from "../src/composerDrafts.js";

const live = composerDraftKey("bot-a");

test("writing an empty draft removes it and reading a missing draft returns empty", () => {
  const saved = writeComposerDraft({}, live, { text: "hello", entities: [{ key: "chip" }] });
  assert.deepEqual(readComposerDraft(saved, live), { text: "hello", entities: [{ key: "chip" }] });
  assert.deepEqual(writeComposerDraft(saved, live, { text: "   " }), {});
  assert.deepEqual(readComposerDraft({}, composerDraftKey("bot-b")), { text: "", entities: [] });
});

test("drafts stay with their own conversation", () => {
  let drafts = writeComposerDraft({}, live, { text: "for a" });
  drafts = writeComposerDraft(drafts, composerDraftKey("bot-b"), { text: "for b" });
  assert.equal(readComposerDraft(drafts, live).text, "for a");
  assert.equal(readComposerDraft(drafts, composerDraftKey("bot-b")).text, "for b");
});

test("a new thread parks the live draft with its thread and starts empty", () => {
  const drafts = parkComposerDraft(writeComposerDraft({}, live, { text: "unsent" }), "bot-a", "thread-1");
  assert.equal(readComposerDraft(drafts, live).text, "");
  assert.equal(readComposerDraft(drafts, composerDraftKey("bot-a", "thread-1")).text, "unsent");
});

test("opening a parked thread brings back its draft and parks the outgoing one", () => {
  let drafts = writeComposerDraft({}, composerDraftKey("bot-a", "thread-1"), { text: "older" });
  drafts = writeComposerDraft(drafts, live, { text: "current" });
  drafts = swapInComposerDraft(drafts, "bot-a", "thread-1", "thread-2");
  assert.equal(readComposerDraft(drafts, live).text, "older");
  assert.equal(readComposerDraft(drafts, composerDraftKey("bot-a", "thread-2")).text, "current");
  assert.equal(readComposerDraft(drafts, composerDraftKey("bot-a", "thread-1")).text, "");
});

test("a draft typed into an empty new thread returns on the next new thread", () => {
  let drafts = writeComposerDraft({}, live, { text: "fresh idea" });
  drafts = swapInComposerDraft(drafts, "bot-a", "thread-1");
  assert.equal(readComposerDraft(drafts, composerDraftKey("bot-a", NEW_THREAD_DRAFT_ID)).text, "fresh idea");
  drafts = parkComposerDraft(drafts, "bot-a", "thread-3");
  assert.equal(readComposerDraft(drafts, live).text, "fresh idea");
});

test("moving a draft onto itself keeps it", () => {
  const drafts = writeComposerDraft({}, live, { text: "keep" });
  assert.equal(readComposerDraft(moveComposerDraft(drafts, live, live), live).text, "keep");
});

test("App keeps composer drafts per thread instead of clearing on switch", () => {
  const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  const selectBot = app.slice(app.indexOf("function selectBot("), app.indexOf("function openTodayWorkspace("));
  assert.doesNotMatch(selectBot, /setDraft\(""\)/);
  assert.match(app, /parkLiveChat\(current, \{ id: parkedId \}\)\);\n\s+composerDraftsRef\.current = parkComposerDraft\(/);
  assert.match(app, /openParkedChat\(current, parkedId, \{ id: outgoingId \}\)\);\n\s+composerDraftsRef\.current = swapInComposerDraft\(/);
});
