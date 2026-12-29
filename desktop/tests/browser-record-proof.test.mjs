import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCdpTab } from "../electron/computers/browser-cdp.mjs";
import { createBrowserService } from "../electron/computers/browser-service.mjs";
import { createBrowserToolRuntime } from "../electron/computers/browser-tools.mjs";
import { createImageLibrary, imageLibraryResponse, videoResponse } from "../electron/workspace/workspace-images.mjs";
import { sweepChatStorage } from "../electron/ai/chat-storage-sweep.mjs";
import { proofSource, proofVideoUrl } from "../src/markdownProof.js";
import { clipGeometry, sheetTimes } from "../src/proofEncoder.js";

/** A CDP tab whose page reports a 1000 by 600 viewport and records the commands it is sent. */
function fakeTab() {
  const sent = [];
  let tab;
  tab = createCdpTab({
    send: async (method, params) => {
      sent.push({ method, params });
      if (method === "Runtime.evaluate") {
        if (String(params.expression).startsWith("({ width: innerWidth")) return { result: { value: { width: 1000, height: 600, dpr: 2 } } };
        return { result: { value: { x: 100, y: 50, width: 300, height: 200, viewportWidth: 1000, viewportHeight: 600, scrollX: 0, scrollY: 0, dpr: 2, match: "Menu", url: "https://example.com/" } } };
      }
      return {};
    },
    metadata: () => ({ url: "https://example.com/", title: "Example" }),
  });
  return { tab, sent, frame: (data) => tab.handleEvent("Page.screencastFrame", { sessionId: sent.length, data }) };
}

test("a tab records screencast frames, steps and clicks until it stops, and acknowledges every frame", async () => {
  const { tab, sent, frame } = fakeTab();
  const started = await tab.startRecording({ text: "Menu", owner: "run-1" });
  assert.equal(started.recording, true);
  assert.equal(started.cropped_to, "Menu");
  const screencast = sent.find((entry) => entry.method === "Page.startScreencast");
  assert.deepEqual([screencast.params.maxWidth, screencast.params.maxHeight], [2000, 1200], "frames keep the page's pixel density");
  await assert.rejects(tab.startRecording(), /already recording/);

  frame("AAA");
  frame("BBB"); // Arrives inside the frame gap, so it is dropped.
  assert.equal(sent.filter((entry) => entry.method === "Page.screencastFrameAck").length, 2, "dropped frames are still acknowledged");
  assert.deepEqual(tab.markRecordingStep("  Open   the menu "), { step: 1, at: 0, label: "Open the menu" });
  assert.throws(() => tab.markRecordingStep(""), /Name the step/);

  const take = await tab.stopRecording();
  assert.ok(sent.some((entry) => entry.method === "Page.stopScreencast"));
  assert.equal(take.frames.length, 1);
  assert.equal(take.frames[0].data, "AAA");
  assert.deepEqual(take.crop, { x: 100, y: 50, width: 300, height: 200, match: "Menu" });
  assert.deepEqual(take.viewport, { width: 1000, height: 600 });
  assert.deepEqual(take.steps.map((step) => step.label), ["Open the menu"]);
  assert.equal(take.url, "https://example.com/");
  await assert.rejects(tab.stopRecording(), /not recording/);
  assert.throws(() => tab.markRecordingStep("Late"), /not recording/);
});

test("a recording with no frames fails clearly, and discarding only drops the owner's take", async () => {
  const { tab } = fakeTab();
  await tab.startRecording({ owner: "run-1" });
  await assert.rejects(tab.stopRecording(), /Nothing was recorded/);
  await tab.startRecording({ owner: "run-1" });
  assert.equal(tab.discardRecording("run-2"), false);
  assert.equal(tab.discardRecording("run-1"), true);
  assert.equal(tab.discardRecording("run-1"), false);
});

test("browser_record_proof starts, marks steps, stops, encodes and saves a clip with its steps in the proof line", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-record-proof-"));
  try {
    const { tab, frame } = fakeTab();
    const service = createBrowserService({ createTab: async () => tab });
    const opened = await service.execute("open", { url: "https://example.com/", turn: "run-1" });
    let job = null;
    const runtime = createBrowserToolRuntime(service, {
      turn: "run-1",
      mediaDirectory: join(directory, "workspace-state", "media"),
      encodeProofVideo: async (input) => {
        job = input;
        return { video: new Uint8Array([1, 2, 3, 4]), extension: "mp4", width: 640, height: 360, duration: 2, sheet: "data:image/jpeg;base64,AAAA" };
      },
    });
    const started = await runtime.executeTool("browser_record_proof", { tabId: opened.tabId, action: "start" });
    assert.equal(started.observation.recording, true);
    frame("AAA");
    await runtime.executeTool("browser_record_proof", { tabId: opened.tabId, action: "step", label: "Open the menu" });
    await assert.rejects(runtime.executeTool("browser_record_proof", { tabId: opened.tabId, action: "stop" }), /caption/);

    const stopped = await runtime.executeTool("browser_record_proof", { tabId: opened.tabId, action: "stop", caption: "The menu opens without the page jumping" });
    assert.equal(job.frames.length, 1);
    assert.deepEqual(job.steps.map((step) => step.label), ["Open the menu"]);
    assert.equal(stopped.imageDataUrl, "data:image/jpeg;base64,AAAA", "the agent gets the contact sheet to check");
    assert.equal(stopped.activity.label, "Recorded proof");
    assert.match(stopped.observation.path, /workspace-state\/media\/[a-f0-9]{64}\.mp4$/);
    assert.deepEqual([...await readFile(stopped.observation.path)], [1, 2, 3, 4]);
    const title = /"(orbit-proof [^"]+)"\)$/.exec(stopped.observation.markdown)[1];
    assert.deepEqual(proofSource(title).steps, [{ at: 0, label: "Open the menu" }]);
    assert.equal(proofVideoUrl(stopped.observation.path), `orbit-media://image/media/${stopped.observation.path.split("/").at(-1)}`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a run that ends without stopping its recording drops it", async () => {
  const { tab } = fakeTab();
  const service = createBrowserService({ createTab: async () => tab });
  const opened = await service.execute("open", { url: "https://example.com/", turn: "run-1" });
  await service.execute("record_proof", { tabId: opened.tabId, action: "start", turn: "run-1" });
  service.endTurn("run-1");
  await assert.rejects(tab.stopRecording(), /not recording/);
});

test("clips stream from orbit-media with byte ranges, stay off the Images page, and the sweep clears unreferenced ones", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-clips-"));
  try {
    const library = createImageLibrary({ userDataPath: root });
    await mkdir(library.dirs.media, { recursive: true });
    const kept = `${"a".repeat(64)}.mp4`;
    const orphan = `${"b".repeat(64)}.mp4`;
    await writeFile(join(library.dirs.media, kept), "0123456789");
    await writeFile(join(library.dirs.media, orphan), "orphan");
    assert.deepEqual(await library.list(), [], "clips are not images");
    assert.equal(library.pathForUrl(`orbit-media://image/media/${kept}`), join(library.dirs.media, kept));
    assert.equal(library.pathForUrl(`orbit-media://image/generated/${kept}`), "", "clips live only in the media folder");

    const whole = await imageLibraryResponse(library, new Request(`orbit-media://image/media/${kept}`), fetch);
    assert.equal(whole.status, 200);
    assert.equal(whole.headers.get("content-type"), "video/mp4");
    assert.equal(whole.headers.get("accept-ranges"), "bytes");
    assert.equal(await whole.text(), "0123456789");
    const part = await imageLibraryResponse(library, new Request(`orbit-media://image/media/${kept}`, { headers: { range: "bytes=2-5" } }), fetch);
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("content-range"), "bytes 2-5/10");
    assert.equal(await part.text(), "2345");
    const tail = await videoResponse(join(library.dirs.media, kept), "bytes=-3");
    assert.equal(await tail.text(), "789");
    assert.equal((await videoResponse(join(library.dirs.media, kept), "bytes=20-")).status, 416);
    assert.equal((await videoResponse(join(library.dirs.media, "missing.mp4"))).status, 404);

    await mkdir(join(root, "workspace-state"), { recursive: true });
    await writeFile(join(root, "workspace-state", "core.json"), "{}");
    await writeFile(join(root, "workspace-state", "chunk-0123abcd.json"), JSON.stringify({ messages: [{ text: `![Clip](<${join(library.dirs.media, kept)}> "orbit-proof 2026-12-07T00:00:00.000Z")` }] }));
    const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    await utimes(join(library.dirs.media, orphan), old, old);
    await utimes(join(library.dirs.media, kept), old, old);
    await sweepChatStorage({ userDataPath: root });
    assert.deepEqual(await readdir(library.dirs.media), [kept]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the encoder crops to the recorded part at the frame's pixel density and picks sheet frames at each step's end", () => {
  const whole = clipGeometry({ frameWidth: 2000, frameHeight: 1200, viewport: { width: 1000, height: 600 } });
  assert.deepEqual([whole.width, whole.height], [1280, 768], "wide clips are scaled to 1280");
  const cropped = clipGeometry({ frameWidth: 2000, frameHeight: 1200, viewport: { width: 1000, height: 600 }, crop: { x: 100, y: 50, width: 300, height: 201 } });
  assert.deepEqual(cropped.region, { x: 200, y: 100, width: 600, height: 402 });
  assert.deepEqual([cropped.width, cropped.height], [600, 402], "sizes stay even for the encoder");
  const small = clipGeometry({ frameWidth: 1000, frameHeight: 600, viewport: { width: 1000, height: 600 }, crop: { x: 0, y: 0, width: 100, height: 40 } });
  assert.deepEqual([small.width, small.height], [200, 80], "a small crop is enlarged at most twice");

  assert.deepEqual(sheetTimes([{ at: 0, label: "Open" }, { at: 2, label: "Close" }], 4).map((shot) => [Math.round(shot.at * 100) / 100, shot.label]), [[1.85, "1. Open"], [3.85, "2. Close"]]);
  assert.equal(sheetTimes([], 3).length, 4);
});
