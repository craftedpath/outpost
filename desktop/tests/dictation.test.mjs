import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { createDictationModels } from "../electron/dictation/dictation-models.mjs";
import { createDictationService } from "../electron/dictation/dictation-service.mjs";
import { MODEL_PACKS } from "../electron/dictation/model-packs.mjs";
import { createDictation, dictationTarget } from "../src/dictation.js";
import { SOUND_FILES } from "../scripts/prepare-dictation.mjs";
import { DICTATION_LANGUAGES } from "../src/dictationLanguages.js";
import { normalizeDictationSettings } from "../src/dictationOptions.js";
import { dictationText, insertDictation, parseNames } from "../src/dictationText.js";
import { advanceWave, createWaveSignal, waveLevel } from "../src/voiceWave.js";

const words = (text) => text.split(" ").map((word) => ({ text: word }));
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("dictated text drops filler sounds and keeps the sentence around them", () => {
  assert.equal(dictationText(words("Um, find the coupon field, uh, then fix it uh.")), "Find the coupon field, then fix it.");
  assert.equal(dictationText(words("Er kommt um acht"), { language: "de" }), "Er kommt um acht");
  assert.equal(dictationText([{ text: "你" }, { text: "好", join: true }], { language: "zh-Hans" }), "你好");
});

test("a trailing pause mark becomes the end of the sentence only once dictation is over", () => {
  assert.equal(dictationText(words("add a test...")), "add a test");
  assert.equal(dictationText(words("add a test..."), { final: true }), "add a test.");
});

test("custom words fix case, splits and near misses without touching other words", () => {
  const names = ["Starwillow", "PebbleDesk", "Outpost"];
  assert.equal(dictationText(words("I opened starwillo, pebble desk and outpost today."), { names }), "I opened Starwillow, PebbleDesk and Outpost today.");
  assert.equal(dictationText(words("two outposts were lost"), { names }), "two Outposts were lost");
  assert.equal(dictationText(words("the output is fine"), { names }), "the output is fine");
  assert.deepEqual(parseNames("Anya, anya,\n Outpost ,"), ["Anya", "Outpost"]);
});

test("dictation lands at the cursor with the spaces it needs", () => {
  assert.deepEqual(insertDictation("", 0, 0, "Hello."), { value: "Hello.", caret: 6 });
  assert.deepEqual(insertDictation("Before:after", 7, 7, "now"), { value: "Before: now after", caret: 11 });
  assert.equal(insertDictation("Keep old here", 5, 8, "new").value, "Keep new here");
  assert.equal(insertDictation("Ask , please", 4, 4, "Dana").value, "Ask Dana, please");
});

test("every language has a pinned model file, and saved settings are cleaned", () => {
  for (const { pack } of DICTATION_LANGUAGES) assert.match(MODEL_PACKS[pack].sha256, /^[0-9a-f]{64}$/);
  assert.equal(new Set(DICTATION_LANGUAGES.map(({ code }) => code)).size, DICTATION_LANGUAGES.length);
  assert.deepEqual(normalizeDictationSettings({ key: "f13", language: "xx", words: ["Anya", 3], sound: "gong", volume: 9 }), { enabled: true, key: "right-option", language: "en", microphone: "", words: ["Anya"], sounds: true, sound: "pulse", volume: 0.25, mute: true });
});

test("every sound in Settings has a start and a stop that is short and begins at once", async () => {
  for (const file of SOUND_FILES.filter((name) => name.endsWith(".wav"))) {
    const wav = await readFile(new URL(`../native/dictation/sounds/${file}`, import.meta.url));
    assert.equal(wav.toString("latin1", 0, 4), "RIFF", file);
    const bytesPerSecond = wav.readUInt32LE(28);
    assert.ok(wav.length / bytesPerSecond < 0.8, `${file} is too long`);
    const samples = wav.subarray(wav.indexOf("data") + 8);
    let onset = 0;
    while (onset + 2 <= samples.length && Math.abs(samples.readInt16LE(onset)) < 1600) onset += 2;
    assert.ok(onset / bytesPerSecond < 0.06, `${file} starts late`);
  }
});

test("a changed sound reaches the helper before its preview, which waits while someone is talking", async () => {
  const { service, seen, world } = harness();
  await service.update({ sound: "glass", volume: 0.5 });
  service.previewSound();
  const [configured, preview] = seen.sent.slice(-2);
  assert.deepEqual([configured.type, configured.sound, configured.volume, preview.type], ["configure", "glass", 0.5, "preview"]);
  world.hear({ type: "hold", app: "Messages", microphone: true });
  service.previewSound();
  assert.equal(world.commands("preview").length, 1);
});

test("the wave follows the voice and ripples outward at the same speed on slow frames", () => {
  assert.equal(waveLevel(-90), 0.03);
  assert.equal(waveLevel(-10), 1);
  const [fast, slow] = [createWaveSignal(), createWaveSignal()];
  fast.target = slow.target = 1;
  for (const signal of [fast, slow]) advanceWave(signal, 1000);
  for (let time = 1016; time <= 1096; time += 16) advanceWave(fast, time);
  for (let time = 1048; time <= 1096; time += 48) advanceWave(slow, time);
  assert.deepEqual(fast.history.slice(-7), slow.history.slice(-7));
  assert.equal(fast.history.length, 420);
});

async function withModels(run) {
  const directory = await mkdtemp(join(tmpdir(), "outpost-dictation-test-"));
  const item = (file, content) => {
    const body = gzipSync(content);
    return { file, body, bytes: body.length, sha256: createHash("sha256").update(body).digest("hex") };
  };
  const pack = item("en-ru-uk.tzf", "model");
  const detector = item("vad.onnx", "vad");
  const serve = new Map([[pack.file, pack.body], [detector.file, detector.body]]);
  const requests = [];
  const models = createDictationModels({
    directory, packs: { "en-ru-uk": pack }, detector,
    fetch: async (url) => { requests.push(url); return new Response(serve.get(url.split("/").at(-1).replace(/\.gz$/, ""))); },
  });
  try { await run({ directory, models, serve, requests, total: pack.bytes + detector.bytes }); } finally { await rm(directory, { recursive: true, force: true }); }
}

test("the model download is checked, unpacked and not repeated", () => withModels(async ({ models, requests, total }) => {
  assert.equal(models.ready("en"), false);
  let first;
  await models.download("en", { onProgress: (progress) => { first ??= progress; } });
  assert.deepEqual(first, { received: 0, total });
  assert.equal(models.ready("en"), true);
  assert.equal(readFileSync(models.paths("en").model, "utf8"), "model");
  await models.download("en");
  assert.equal(requests.length, 2);
}));

test("a damaged model is thrown away", () => withModels(async ({ directory, models, serve }) => {
  serve.set("en-ru-uk.tzf", gzipSync("something else"));
  await assert.rejects(models.download("en"), /damaged/);
  assert.equal(existsSync(models.paths("en").model), false);
  assert.deepEqual(readdirSync(directory).filter((name) => name.endsWith(".part")), []);
}));

/** The service with every edge of Electron and the helper replaced by a record of what it was asked to do. */
function harness({ focused = false, ready = true, microphone = "granted", inserts = true } = {}) {
  const seen = { sent: [], composer: [], strip: [], copied: [], inserted: [], starts: 0 };
  const world = { focused, ready, microphone, accessibility: true, helper: null };
  const service = createDictationService({
    store: { get: (_key, fallback) => fallback, set() {} },
    models: { ready: () => world.ready, bytes: () => 34, paths: () => ({ model: "m", vad: "v" }), download: async () => { world.ready = true; } },
    startHelper(handlers) {
      seen.starts += 1;
      world.helper = handlers;
      return { send: (command) => seen.sent.push(command), stop() { seen.stopped = true; } };
    },
    copy: (text) => seen.copied.push(text),
    permissions: { microphone: () => world.microphone, askMicrophone: async () => { world.microphone = "granted"; }, accessibility: () => world.accessibility, askAccessibility() {}, open: (pane) => { seen.opened = pane; } },
    loginItem: { get: () => false, set() {} },
    windows: {
      outpostFocused: () => world.focused, insert: (text) => { seen.inserted.push(text); return inserts; },
      status: (status) => { seen.status = status; }, composer: (event) => seen.composer.push(event), strip: (state) => seen.strip.push(state), level() {},
    },
  });
  service.start();
  world.hear = (event) => world.helper.onEvent(event);
  world.say = (text) => world.hear({ type: "asr", events: [{ type: "partial", open: words(text), tail: [] }, { type: "commit", words: words(text) }] });
  world.commands = (type) => seen.sent.filter((command) => command.type === type);
  return { service, seen, world };
}

test("in another app the words show in the strip and are pasted when the key is released", async () => {
  const { service, seen, world } = harness();
  world.hear({ type: "hold", app: "Messages", microphone: true });
  assert.equal(seen.strip.at(-1).label, "Messages");
  world.say("On my way.");
  assert.equal(seen.strip.at(-1).committed, "On my way.");
  world.hear({ type: "release" });
  assert.equal(seen.strip.at(-1).phase, "finishing");
  world.hear({ type: "final" });
  await settle();
  const [paste] = world.commands("paste");
  assert.equal(paste.text, "On my way.");
  assert.equal(seen.strip.at(-1), null);
  world.hear({ type: "pasted", id: paste.id, taken: true });
  await settle();
  assert.deepEqual(seen.copied, []);
  assert.equal(service.status().last, "On my way.");
  service.dispose();
});

test("words nothing took are copied and the strip says so", async () => {
  const { service, seen, world } = harness();
  world.hear({ type: "hold", app: "Finder", microphone: true });
  world.say("Remember this.");
  world.hear({ type: "final" });
  await settle();
  world.hear({ type: "pasted", id: world.commands("paste")[0].id, taken: false });
  await settle();
  assert.deepEqual(seen.copied, ["Remember this."]);
  assert.match(seen.strip.at(-1).notice, /copied/);
  service.dispose();
});

test("in a chat the message box takes the words and no strip opens", async () => {
  const { service, seen, world } = harness({ focused: true });
  world.hear({ type: "hold", app: "Outpost", microphone: true });
  const { id } = seen.composer[0];
  world.say("Fix the total.");
  service.claim(id, "composer");
  world.hear({ type: "release" });
  world.hear({ type: "final" });
  await settle();
  assert.deepEqual(seen.composer.map((event) => event.type), ["start", "words", "words", "text"]);
  assert.equal(seen.composer.at(-1).text, "Fix the total.");
  assert.deepEqual(seen.strip, []);
  assert.equal(world.commands("paste").length, 0);
  service.dispose();
});

test("another Outpost field gets typed text, and nothing focused means the clipboard", async () => {
  for (const [target, inserted, copied] of [["field", ["Hi."], []], ["none", [], ["Hi."]]]) {
    const { service, seen, world } = harness({ focused: true });
    world.hear({ type: "hold", app: "Outpost", microphone: true });
    service.claim(seen.composer[0].id, target);
    world.say("Hi.");
    world.hear({ type: "final" });
    await settle();
    assert.deepEqual([seen.inserted, seen.copied], [inserted, copied]);
    service.dispose();
  }
});

test("Escape and silence leave nothing behind", async () => {
  const { service, seen, world } = harness();
  world.hear({ type: "hold", app: "Notes", microphone: true });
  world.say("Never mind.");
  world.hear({ type: "abort", reason: "escape" });
  world.hear({ type: "final" });
  world.hear({ type: "hold", app: "Notes", microphone: true });
  world.hear({ type: "final" });
  await settle();
  assert.equal(seen.strip.at(-1), null);
  assert.equal(world.commands("paste").length, 0);
  assert.deepEqual(seen.copied, []);
  service.dispose();
});

test("the microphone button downloads the model first, then listens", async () => {
  const { service, seen, world } = harness({ ready: false, microphone: "not-determined" });
  assert.equal(seen.starts, 0);
  assert.equal(await service.listen(), "download");
  await settle();
  assert.equal(seen.starts, 1);
  assert.equal(seen.status.ready, true);
  assert.equal(await service.listen(), "");
  assert.equal(world.commands("start").length, 1);
  assert.equal(seen.composer.at(-1).type, "start");
  world.say("Done.");
  service.finish();
  assert.equal(world.commands("stop").length, 1);
  service.dispose();
});

test("a refused microphone is reported, and turning dictation off ends the helper", async () => {
  const { service, seen, world } = harness({ microphone: "denied" });
  assert.equal(await service.listen(), "microphone");
  world.hear({ type: "hold", app: "Notes", microphone: false });
  await settle();
  assert.match(seen.strip.at(-1).notice, /microphone/);
  await service.update({ enabled: false });
  assert.equal(seen.stopped, true);
  assert.equal(await service.listen(), "off");
  service.dispose();
});

test("a helper that keeps crashing is not restarted forever", async () => {
  const { service, seen, world } = harness();
  world.hear({ type: "hold", app: "Notes", microphone: true });
  for (let crash = 0; crash < 6; crash += 1) world.helper.onExit();
  assert.equal(seen.starts, 3);
  assert.match(service.status().error, /keeps stopping/);
  service.dispose();
});

test("the message box is the target unless another field has the cursor", () => {
  const textarea = { tagName: "TEXTAREA" };
  const composer = { contains: (element) => element === textarea };
  assert.equal(dictationTarget(textarea, composer), "composer");
  assert.equal(dictationTarget({ tagName: "BUTTON" }, composer), "composer");
  assert.equal(dictationTarget({ tagName: "INPUT", type: "text" }, composer), "field");
  assert.equal(dictationTarget({ tagName: "INPUT", type: "checkbox" }, composer), "composer");
  assert.equal(dictationTarget({ tagName: "WEBVIEW" }, composer), "field");
  assert.equal(dictationTarget({ tagName: "BODY" }, null), "none");
});

test("the page claims a dictation, shows it and types the result once", async () => {
  const on = {};
  const claims = [];
  const inserted = [];
  const dictation = createDictation({
    onDictationStatus: (callback) => { on.status = callback; }, onDictationLevel() {}, onDictationEvent: (callback) => { on.event = callback; },
    dictationState: async () => ({ ready: true }), claimDictation: async (claim) => claims.push(claim), listenForDictation: async () => "",
  }, { active: () => null });
  const leave = dictation.setComposer({ element: () => ({ contains: () => false }), insert: (text) => inserted.push(text) });
  on.event({ type: "start", id: "a" });
  assert.deepEqual(claims, [{ id: "a", target: "composer" }]);
  on.event({ type: "words", id: "stale", phase: "listening", committed: "no", partial: "" });
  on.event({ type: "words", id: "a", phase: "listening", committed: "Fix", partial: "the" });
  assert.equal(dictation.get().committed, "Fix");
  on.event({ type: "text", id: "a", text: "Fix the total." });
  on.event({ type: "text", id: "a", text: "Fix the total." });
  assert.deepEqual(inserted, ["Fix the total."]);
  assert.equal(dictation.get().phase, "idle");
  leave();
  on.event({ type: "start", id: "b" });
  assert.equal(claims.at(-1).target, "none");
});
