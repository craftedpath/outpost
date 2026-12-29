import assert from "node:assert/strict";
import test from "node:test";
import { isProofImage, proofSource, proofSteps } from "../src/markdownProof.js";

test("proofSource reads the capture time and page from a proof image title", () => {
  assert.deepEqual(
    proofSource("orbit-proof 2026-11-24T19:14:00.000Z https://www.amazon.com/dp/B0HGHB3V16?th=1"),
    { capturedAt: "2026-11-24T19:14:00.000Z", url: "https://www.amazon.com/dp/B0HGHB3V16?th=1", host: "amazon.com", steps: [] },
  );
  assert.deepEqual(
    proofSource("orbit-proof 2026-11-24T19:14:00.000Z"),
    { capturedAt: "2026-11-24T19:14:00.000Z", url: "", host: "", steps: [] },
  );
  assert.equal(proofSource("orbit-proof 2026-11-24T19:14:00.000Z javascript:alert(1)").url, "", "non-web links are ignored");
  assert.equal(proofSource("An ordinary title"), null);
  assert.equal(proofSource(""), null);
});

test("isProofImage distinguishes proof images from ordinary screenshots", () => {
  assert.equal(isProofImage({ type: "image", title: "orbit-proof 2026-11-24T19:14:00.000Z https://example.com" }), true);
  assert.equal(isProofImage({ type: "image", title: "" }), false);
  assert.equal(isProofImage({ type: "text", value: "orbit-proof 2026-11-24T19:14:00.000Z" }), false);
});

test("proofSource reads a recorded clip's steps, with or without a page", () => {
  const withPage = proofSource("orbit-proof 2026-12-07T19:14:00.000Z https://example.com/pricing steps=0:Panel%20working,2.7:Open%20the%20steps,6.6:Open%20the%20chat%20menu");
  assert.equal(withPage.url, "https://example.com/pricing");
  assert.deepEqual(withPage.steps, [
    { at: 0, label: "Panel working" },
    { at: 2.7, label: "Open the steps" },
    { at: 6.6, label: "Open the chat menu" },
  ]);
  const withoutPage = proofSource("orbit-proof 2026-12-07T19:14:00.000Z steps=1.5:Save%2C%20then%20close");
  assert.equal(withoutPage.url, "");
  assert.deepEqual(withoutPage.steps, [{ at: 1.5, label: "Save, then close" }]);
  assert.deepEqual(proofSteps("x:Bad,-1:Negative,3:,2:%E0%A4%A"), [], "malformed pairs are skipped");
  assert.deepEqual(proofSteps("4:Later,1:Earlier").map((step) => step.label), ["Earlier", "Later"]);
});

test("proofMarkdown writes steps that proofSource reads back", async () => {
  const { proofMarkdown } = await import("../electron/computers/browser-tools.mjs");
  const line = proofMarkdown({
    path: "/tmp/workspace-state/media/abc.mp4",
    caption: "The menu opens",
    url: "https://example.com/a b",
    capturedAt: "2026-12-07T19:14:00.000Z",
    steps: [{ at: 0.04, label: "Open: the \"menu\", now" }, { at: 3.26, label: "Close it" }],
  });
  const title = /"(orbit-proof [^"]+)"\)$/.exec(line)[1];
  const parsed = proofSource(title);
  assert.equal(parsed.url, "https://example.com/a%20b");
  assert.deepEqual(parsed.steps, [{ at: 0, label: "Open: the \"menu\", now" }, { at: 3.3, label: "Close it" }]);
});
