import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { GENERATE_SOUND_TOOL, createSoundGenerationRuntime, soundRequest, soundToolActivity } from "../electron/ai/sound-generation.mjs";
import { activityForCodexItem } from "../electron/ai/codex-session.mjs";
import { activityForPiTool } from "../electron/ai/pi-events.mjs";
import { soundOutputDir } from "../electron/ai/pi-paths.mjs";
import { buildToolCatalog, classifyToolCall } from "../electron/ai/tool-policy.mjs";

const WAV = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE"), Buffer.alloc(32)]);
const TASK = `audiogen_${"a".repeat(32)}`;
const URL_OK = "https://sdmntprcentralus.oaiusercontent.com/files/1/raw?sig=secret";
const done = (text = `Task ID: ${TASK}`, url = URL_OK) => ({
  isError: false,
  content: [
    { type: "resource_link", mimeType: "audio/wav", _meta: { "openai/downloadUrl": url } },
    { type: "resource_link", mimeType: "application/octet-stream", _meta: { "openai/downloadUrl": "https://x.oaiusercontent.com/latents" } },
    { type: "text", text },
  ],
});

async function setup(results, options = {}) {
  const outputDir = join(await mkdtemp(join(tmpdir(), "orbit-sound-")), "generated-sounds");
  const calls = [];
  const downloads = [];
  const client = {
    async request(method, params, requestOptions) {
      calls.push({ method, params });
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method !== "mcpServer/tool/call") return {};
      const next = results.shift();
      if (next instanceof Error) throw next;
      return typeof next === "function" ? next(requestOptions) : next;
    },
  };
  const runtime = createSoundGenerationRuntime({
    client, cwd: "/tmp", outputDir, pollMs: 1,
    fetchImpl: async (url) => { downloads.push(url); return new Response(WAV); },
    ...options,
  });
  return { outputDir, calls, downloads, run: (args = {}, meta) => runtime.executeTool(GENERATE_SOUND_TOOL, { prompt: "Wooden UI click", seconds: 0.5, ...args }, meta), runtime };
}

test("generate_sound calls ChatGPT's Sound tool through Codex without a model turn and saves the WAV", async () => {
  const { run, calls, outputDir } = await setup([done()]);
  const result = await run({ sections: [{ description: "Click", start: 0, end: 0.5 }] });
  assert.deepEqual(calls.map(({ method }) => method), ["thread/start", "mcpServer/tool/call", "thread/unsubscribe"]);
  assert.equal(calls[0].params.ephemeral, true);
  assert.deepEqual(calls[1].params, {
    threadId: "t1", server: "codex_apps", tool: "sound.generate_audio",
    arguments: { caption: { description: "Wooden UI click" }, seconds: 0.5, sections: [{ description: "Click", start: 0, end: 0.5 }] },
  });
  assert.equal(result.activity.status, "completed");
  assert.equal(dirname(result.activity.path), outputDir);
  assert.match(result.activity.path, /wooden-ui-click-[0-9a-f]{8}\.wav$/);
  assert.deepEqual(await readFile(result.activity.path), WAV);
  assert.doesNotMatch(result.text, /sig=|audiogen_/, "signed links and task ids stay out of the transcript");
});

test("a pending receipt is checked until its WAV is ready", async () => {
  const pending = { content: [{ type: "text", text: `Pending.\nTask ID: ${TASK}` }] };
  const { run, calls } = await setup([pending, pending, done()]);
  assert.equal((await run()).activity.status, "completed");
  const tools = calls.filter(({ method }) => method === "mcpServer/tool/call").map(({ params }) => params);
  assert.deepEqual(tools.map(({ tool }) => tool), ["sound.generate_audio", "sound.get_audio_result", "sound.get_audio_result"]);
  assert.deepEqual(tools[1].arguments, { task_id: TASK });
});

test("warnings reach the agent, and blocked or failed clips are reported once", async () => {
  const quiet = await (await setup([done(`This recording is nearly silent. Check it before sharing.\nTask ID: ${TASK}`)])).run();
  assert.match(quiet.text, /ChatGPT's note: This recording is nearly silent\. Check it before sharing\./);

  const blocked = await setup([{ isError: true, content: [{ type: "text", text: `Sound blocked this clip.\n\nTask ID: ${TASK}\nRequest ID: req_1` }] }]);
  const failure = await blocked.run();
  assert.deepEqual(failure.activity, { status: "failed", error: "Sound generation failed. Sound blocked this clip." });
  assert.equal(blocked.calls.filter(({ method }) => method === "mcpServer/tool/call").length, 1);

  const unavailable = await (await setup([new Error("unknown tool sound.generate_audio")])).run();
  assert.match(unavailable.text, /unknown tool/);
});

test("only WAV files from OpenAI's file host are saved", async () => {
  for (const url of ["http://a.oaiusercontent.com/x", "https://oaiusercontent.com.evil.test/x", "file:///etc/passwd"]) {
    const { run, downloads, outputDir } = await setup([done(undefined, url)]);
    assert.equal((await run()).activity.status, "failed");
    assert.deepEqual(downloads, []);
    await assert.rejects(readdir(outputDir));
  }
  const html = await setup([done()], { fetchImpl: async () => new Response("<html>expired</html>") });
  assert.match((await html.run()).text, /did not return a WAV/);
});

test("bad arguments fail before anything is sent", async () => {
  assert.match(soundRequest({ prompt: " ", seconds: 1 }).error, /prompt/);
  for (const seconds of [undefined, 0, -1, 181, "long"]) assert.match(soundRequest({ prompt: "x", seconds }).error, /between 0\.1 and 180/);
  assert.match(soundRequest({ prompt: "x", seconds: 2, sections: [{ description: "late", start: 1, end: 3 }] }).error, /inside the clip/);
  assert.equal(soundRequest({ prompt: "x", seconds: 1.26 }).arguments.seconds, 1.3);
  const { run, calls } = await setup([]);
  assert.equal((await run({ seconds: 500 })).activity.status, "failed");
  assert.deepEqual(calls, []);
});

test("Stop ends the call, and a slow one times out with a reason", async () => {
  const waiting = ({ signal }) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  const controller = new AbortController();
  const stopped = await setup([waiting]);
  const run = stopped.run({}, { signal: controller.signal });
  setTimeout(() => controller.abort(), 5);
  await assert.rejects(run);
  assert.equal(stopped.calls.at(-1).method, "thread/unsubscribe");
  // AbortSignal.timeout does not keep Node alive on its own.
  const alive = setTimeout(() => {}, 1_000);
  const slow = await (await setup([waiting], { timeoutMs: 10 })).run();
  clearTimeout(alive);
  assert.match(slow.text, /timed out/);
});

test("every runtime reports a sound the same way, under the network permission", async () => {
  const args = { prompt: "Rain on glass", seconds: 8 };
  const saved = { status: "completed", path: "/data/generated-sounds/rain.wav" };
  const expected = { kind: "tool", label: "Generated sound", detail: "Rain on glass", audio: { prompt: "Rain on glass", path: saved.path } };
  assert.deepEqual(soundToolActivity(args, saved), expected);
  assert.deepEqual(activityForCodexItem({ type: "dynamicToolCall", tool: GENERATE_SOUND_TOOL, arguments: args }, { recorded: saved }), expected);
  assert.deepEqual(activityForPiTool(GENERATE_SOUND_TOOL, args, { activity: saved }), expected);
  const { runtime } = await setup([]);
  const catalog = buildToolCatalog({ image: runtime });
  assert.equal(catalog.get(GENERATE_SOUND_TOOL).source, "sound");
  assert.equal(classifyToolCall({ toolName: GENERATE_SOUND_TOOL, input: args }, { catalog, cwd: "/tmp" }).effect, "network");
  assert.equal(soundOutputDir({ userDataPath: "/data" }), "/data/generated-sounds");
});
