import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, utimes, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addChatReferences, runChatStorageSweepWorker, sweepChatStorage } from "../electron/ai/chat-storage-sweep.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-10-08T12:00:00Z");
const KEPT_ID = "01a0b020-8dec-70ec-ae22-c20ad28fb8c0";
const ARCHIVED_ID = "01a0b07f-5425-7216-8ec2-6664ab5785cd";
const BRANCH_ID = "01a0b971-3012-7721-b14c-6d395e89452e";
const PURGED_ID = "01a0b9f9-ccdb-722e-8731-db365e4a50eb";
const RECENT_ID = "01a0cf5d-7ad4-70af-bf0b-50241612e34d";

async function writeAged(path, contents, ageMs) {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, contents);
  const time = new Date(NOW - ageMs);
  await utimes(path, time, time);
}

async function userData({ core = "{}" } = {}) {
  const root = await mkdtemp(join(tmpdir(), "orbit-sweep-"));
  const sessions = join(root, "pi", "sessions");
  const images = join(root, "generated-images");
  const session = (id) => join(sessions, `2026-09-17T16-08-38-636Z_${id}.jsonl`);
  for (const id of [KEPT_ID, ARCHIVED_ID, BRANCH_ID, PURGED_ID]) await writeAged(session(id), "{}\n", 40 * DAY_MS);
  await writeAged(session(RECENT_ID), "{}\n", DAY_MS);
  await writeAged(join(sessions, "chat.jsonl"), "{}\n", 40 * DAY_MS);
  await writeAged(join(images, "reef-1.jpg"), "jpg", 40 * DAY_MS);
  await writeAged(join(images, "My Art.png"), "png", 40 * DAY_MS);
  await writeAged(join(images, "tracks", "lagoon.png"), "png", 40 * DAY_MS);
  await writeAged(join(images, "orphan-2.jpg"), "jpg", 40 * DAY_MS);
  await writeAged(join(images, "fresh-3.jpg"), "jpg", 60 * 60 * 1000);
  if (core !== null) await writeAged(join(root, "workspace-state", "core.json"), core, 0);
  return { root, session, images };
}

test("references come from thread ids and markdown images, including encoded names", () => {
  const references = addChatReferences({ sessionIds: new Set(), imageNames: new Set() }, JSON.stringify({
    threadId: `/data/pi/sessions/2026-09-17T16-08-38-636Z_${KEPT_ID.toUpperCase()}.jsonl`,
    text: "![reef](/data/generated-images/reef-1.jpg) and ![x](/data/generated-images/My%20Art.png)",
    attachment: `data:image/png;base64,${"A".repeat(200_000)}`,
  }));
  assert.ok(references.sessionIds.has(KEPT_ID));
  assert.ok(references.imageNames.has("reef-1.jpg"));
  assert.ok(references.imageNames.has("My Art.png"));
});

test("the sweep keeps everything a saved chat points at and deletes the rest", async () => {
  const { root, session, images } = await userData();
  await writeAged(join(root, "workspace-state", "chunk-0123abcd.json"), JSON.stringify({
    threadId: session(KEPT_ID),
    messages: [{ text: "![reef](/x/generated-images/reef-1.jpg)" }],
    chatArchives: [{ threadId: session(ARCHIVED_ID), messages: [{ text: "![lagoon](tracks/lagoon.png)" }] }],
  }), 0);
  await writeAged(join(root, "workspace-state", "chunk-0123abcd.jsonl"), `${JSON.stringify({ sessionCheckpoint: { threadId: session(BRANCH_ID) } })}\n`, 0);

  const result = await sweepChatStorage({ userDataPath: root, now: NOW });

  assert.equal(result.skipped, false);
  assert.deepEqual(result.sessions, [session(PURGED_ID)]);
  assert.deepEqual(result.images, [join(images, "orphan-2.jpg")]);
  assert.ok(result.bytes > 0);
  for (const id of [KEPT_ID, ARCHIVED_ID, BRANCH_ID]) assert.ok(existsSync(session(id)), `${id} is still referenced`);
  assert.ok(existsSync(session(RECENT_ID)), "a session inside the grace period may belong to an unsaved run");
  assert.ok(existsSync(join(root, "pi", "sessions", "chat.jsonl")), "a session name without an id is never matched");
  assert.ok(existsSync(join(images, "reef-1.jpg")));
  assert.ok(existsSync(join(images, "tracks", "lagoon.png")), "archived chats keep their images");
  assert.ok(existsSync(join(images, "My Art.png")), "names the sweep cannot match exactly are left alone");
  assert.ok(existsSync(join(images, "fresh-3.jpg")));
});

test("generated sounds follow the image rules, even with a cache from before sounds", async () => {
  const { root } = await userData();
  const sounds = join(root, "generated-sounds");
  await writeAged(join(sounds, "click-1.wav"), "wav", 40 * DAY_MS);
  await writeAged(join(sounds, "orphan-2.wav"), "wav", 40 * DAY_MS);
  const chunk = join(root, "workspace-state", "chunk-0123abcd.json");
  await writeAged(chunk, JSON.stringify({ audio: { path: join(sounds, "click-1.wav") } }), DAY_MS);
  const { mtimeMs, size } = await stat(chunk);
  await writeFile(join(root, "workspace-state", "sweep-refs-cache.json"), JSON.stringify({ version: 1, files: { [chunk]: { mtimeMs, size, imageNames: [], sessionIds: [] } } }));

  const result = await sweepChatStorage({ userDataPath: root, now: NOW });

  assert.ok(result.images.includes(join(sounds, "orphan-2.wav")));
  assert.ok(existsSync(join(sounds, "click-1.wav")));
});

test("canvases and the settings store also keep files", async () => {
  const { root, session, images } = await userData();
  await writeAged(join(root, "canvases", "report.canvas.tsx"), `<img src="/x/generated-images/orphan-2.jpg" />`, 0);
  await writeAged(join(root, "orbit-state.json"), JSON.stringify({ routine: { threadId: session(PURGED_ID) } }), 0);

  const result = await sweepChatStorage({ userDataPath: root, now: NOW });

  assert.ok(!result.sessions.includes(session(PURGED_ID)));
  assert.ok(!result.images.includes(join(images, "orphan-2.jpg")));
});

test("the sweep does nothing when the workspace state cannot be read", async () => {
  for (const core of [null, "{not json"]) {
    const { root, session } = await userData({ core });
    const result = await sweepChatStorage({ userDataPath: root, now: NOW });
    assert.equal(result.skipped, true);
    assert.ok(existsSync(session(PURGED_ID)));
  }
});

test("repeat sweeps reuse the reference cache, clean stale orphan chunks, and run in a worker", async () => {
  const { root, session } = await userData({ core: JSON.stringify({ bots: ["bot/a"], chunkKeys: ["bot/a"] }) });
  await writeAged(join(root, "workspace-state", "chunk-deadbeef000000000000000000000000.json"), JSON.stringify({ orphan: true }), 40 * DAY_MS);
  await writeAged(join(root, "workspace-state", "chunk-fresh000000000000000000000000000.json"), JSON.stringify({ fresh: true }), DAY_MS);

  const first = await runChatStorageSweepWorker({ userDataPath: root, now: NOW });
  assert.equal(first.skipped, false);
  assert.equal(first.orphanChunks.length, 1);
  assert.ok(!existsSync(join(root, "workspace-state", "chunk-deadbeef000000000000000000000000.json")));
  assert.ok(existsSync(join(root, "workspace-state", "chunk-fresh000000000000000000000000000.json")));
  assert.ok(existsSync(join(root, "workspace-state", "sweep-refs-cache.json")));
  assert.ok(!existsSync(session(PURGED_ID)));

  const second = await sweepChatStorage({ userDataPath: root, now: NOW });
  assert.equal(second.skipped, false);
  assert.deepEqual(second.sessions, []);
  assert.deepEqual(second.images, []);
  assert.deepEqual(second.orphanChunks, []);
});
