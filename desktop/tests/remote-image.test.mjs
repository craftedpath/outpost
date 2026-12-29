import assert from "node:assert/strict";
import test from "node:test";
import { localImagePath } from "../src/codebaseFilePath.js";
import { phoneSizedImage, threadMentionsImage } from "../src/remoteImage.js";

test("the phone may only fetch images a message in the thread names", () => {
  const thread = { messages: [
    { id: "u1", author: "user", text: "Make three space images" },
    { id: "b1", author: "bot", work: { items: [{ type: "message", phase: "final", text: "Here they are:\n\n![Nebula](/Users/me/Orbit/images/nebula.png)" }] } },
  ] };
  assert.equal(threadMentionsImage(thread, "/Users/me/Orbit/images/nebula.png"), true);
  assert.equal(threadMentionsImage(thread, "/Users/me/.ssh/id_ed25519.png"), false);
  assert.equal(threadMentionsImage(thread, ""), false);
  assert.equal(threadMentionsImage(null, "/a.png"), false);
});

test("a path written with spaces or with %20 matches either way the phone sends it", () => {
  const raw = "/Users/me/Library/Application Support/Orbit/generated-images/fox.jpg";
  const encoded = "/Users/me/Library/Application%20Support/Orbit/generated-images/fox.jpg";
  for (const text of [`![Fox](<${raw}>)`, `![Fox](${encoded})`]) {
    const thread = { messages: [{ id: "b1", author: "bot", text }] };
    assert.equal(threadMentionsImage(thread, raw), true);
    assert.equal(threadMentionsImage(thread, encoded), true);
  }
});

test("generated images saved under Application Support resolve to a local path", () => {
  const path = "/Users/me/Library/Application Support/Orbit/generated-images/fox.jpg";
  assert.equal(localImagePath(path), path);
  assert.equal(localImagePath("/Users/me/Library/Application%20Support/Orbit/generated-images/fox.jpg"), path);
  assert.equal(localImagePath("relative path/fox.jpg"), "");
});

/** A browser stand-in where decode() behaves as it does in a hidden window: it never settles. */
function stubCanvas(t, { naturalWidth = 3440, naturalHeight = 2000, fails = false, encoded = () => "data:image/jpeg;base64,AAAA" } = {}) {
  const sizes = [];
  class StubImage {
    naturalWidth = naturalWidth;
    naturalHeight = naturalHeight;
    decode() { return new Promise(() => {}); }
    set src(_value) { queueMicrotask(() => (fails ? this.onerror?.() : this.onload?.())); }
  }
  class StubCanvas {
    constructor(width, height) { this.width = width; this.height = height; sizes.push([width, height]); }
    getContext() { return { fillRect() {}, drawImage() {} }; }
    async convertToBlob() { return { url: encoded(this.width) }; }
  }
  class StubReader {
    readAsDataURL(blob) { this.result = blob.url; queueMicrotask(() => this.onload()); }
  }
  for (const [name, value] of [["Image", StubImage], ["OffscreenCanvas", StubCanvas], ["FileReader", StubReader]]) {
    const previous = globalThis[name];
    globalThis[name] = value;
    t.after(() => { globalThis[name] = previous; });
  }
  return sizes;
}

test("phone images load without image.decode, which hangs while the Mac's window is hidden", async (t) => {
  const sizes = stubCanvas(t);
  const result = await phoneSizedImage("data:image/png;base64,AAAA");
  assert.deepEqual(sizes, [[1600, 930]]);
  assert.deepEqual(result, { dataUrl: "data:image/jpeg;base64,AAAA", width: 1600, height: 930 });
});

test("phone images step down until they fit one relay frame", async (t) => {
  const sizes = stubCanvas(t, { encoded: (width) => `data:${"x".repeat(width)}` });
  const result = await phoneSizedImage("data:image/png;base64,AAAA", { maxChars: 1000 });
  assert.deepEqual(sizes.map(([width]) => width), [1600, 1200, 900]);
  assert.equal(result.width, 900);
});

test("an unreadable image reports that instead of waiting forever", async (t) => {
  stubCanvas(t, { fails: true });
  await assert.rejects(phoneSizedImage("data:image/png;base64,AAAA"), /Could not read that image/);
});
