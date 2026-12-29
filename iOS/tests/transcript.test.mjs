import test from "node:test";
import assert from "node:assert/strict";
import { columnWidths, galleryAspect, isOutput, transcriptMessages, undeliveredSends, unplacedImages } from "../src/lib/transcript.ts";

const user = (id) => ({ id, kind: "user", text: id });
const work = (groups, images = []) => ({ state: "completed", groups, images });
const gallery = { id: "g", kind: "generated", images: [] };

test("images follow the work only when the Mac did not say where they were made", () => {
  const saved = [{ id: "a", src: "/a.png", prompt: "" }];
  assert.deepEqual(unplacedImages(work([], saved)), saved);
  assert.deepEqual(unplacedImages(work([gallery], saved)), []);
  assert.deepEqual(unplacedImages(null), []);
  assert.deepEqual([gallery, { kind: "canvas" }, { kind: "tools" }, { kind: "note" }].map(isOutput), [true, true, false, false]);
});

test("a canvas shown inside its run has no second card after it", () => {
  const messages = [
    { id: "m1", kind: "assistant", work: work([{ id: "c", kind: "canvas", messageId: "canvas-1", title: "Icons" }]) },
    { id: "canvas-1", kind: "notice", text: "Icons" },
    { id: "canvas-2", kind: "notice", text: "From an older run" },
  ];
  assert.deepEqual(transcriptMessages(messages).map((message) => message.id), ["m1", "canvas-2"]);
  const plain = [user("u1")];
  assert.equal(transcriptMessages(plain), plain, "nothing to hide keeps the same list");
});

test("a sent message shows once: its stand-in leaves as the Mac's copy arrives", () => {
  const pending = [{ id: "p1", text: "One", known: ["u1"] }, { id: "p2", text: "Two", known: ["u1"] }];
  assert.deepEqual(undeliveredSends(pending, [user("u1")]).map((item) => item.id), ["p1", "p2"]);
  assert.deepEqual(undeliveredSends(pending, [user("u1"), user("u2")]).map((item) => item.id), ["p2"]);
  assert.deepEqual(undeliveredSends(pending, [user("u1"), user("u2"), user("u3")]), []);
});

test("table columns share one width per column, within limits", () => {
  const widths = columnWidths([["A", "Before"], ["A much longer first cell", "x"], ["b"]]);
  assert.equal(widths.length, 2);
  assert.ok(widths[0] > widths[1]);
  assert.equal(columnWidths([["x".repeat(400)]])[0], 240);
  assert.equal(columnWidths([["x"]])[0], 72);
});

test("a gallery is as tall as its tallest picture, within what fits a phone", () => {
  assert.equal(galleryAspect([{ aspect: 1.5 }, { aspect: 1 }]), 1);
  assert.equal(galleryAspect([{ aspect: 0.4 }]), 0.8);
  assert.equal(galleryAspect([{ aspect: 3 }]), 4 / 3);
  assert.equal(galleryAspect([{}]), 4 / 3);
});
