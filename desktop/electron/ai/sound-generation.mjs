import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { APP_SLUG } from "../../src/appIdentity.js";
import { EFFECT } from "../../src/toolPolicyTable.js";
import { slugForImage } from "./image-generation.mjs";

export const GENERATE_SOUND_TOOL = "generate_sound";
export const MAX_SOUND_SECONDS = 180;
/** ChatGPT's own tools, which Codex reaches as an MCP server on the user's sign-in. */
const CODEX_APPS_SERVER = "codex_apps";
const POLL_INTERVAL_MS = 5_000;
const GENERATION_TIMEOUT_MS = 5 * 60_000;
/** Three minutes of 48 kHz 16-bit stereo is about 35 MB. */
const MAX_SOUND_BYTES = 100 * 1024 * 1024;
const TASK_ID = /\b(?:ag|audiogen)_[a-f0-9]{32}\b/;

/**
 * The transcript row for a `generate_sound` call on every runtime. `audio.path`
 * is set once the file is saved, and the chat then shows a player for it.
 */
export function soundToolActivity(args = {}, result = null) {
  const prompt = String(args?.prompt || "").trim();
  const path = typeof result?.path === "string" ? result.path : "";
  return {
    kind: "tool",
    label: path ? "Generated sound" : "Generating sound",
    detail: prompt.slice(0, 180),
    audio: { prompt: prompt.slice(0, 600), ...(path ? { path } : {}) },
  };
}

/** The Codex tool's arguments, or an `error` the agent can act on. */
export function soundRequest({ prompt, seconds, sections } = {}) {
  const description = String(prompt || "").trim();
  if (!description) return { error: "Give generate_sound a prompt describing the sound." };
  const length = Math.round(Number(seconds) * 10) / 10;
  if (!(length > 0 && length <= MAX_SOUND_SECONDS)) return { error: `Set seconds between 0.1 and ${MAX_SOUND_SECONDS}.` };
  const parts = (Array.isArray(sections) ? sections : []).map((section) => ({
    description: String(section?.description || "").trim(),
    start: Number(section?.start),
    end: Number(section?.end),
  }));
  if (parts.some(({ description: text, start, end }) => !text || !(start >= 0 && end > start && end <= length))) {
    return { error: "Each section needs a description, and a start and end in seconds inside the clip." };
  }
  return { arguments: { caption: { description }, seconds: length, ...(parts.length ? { sections: parts } : {}) } };
}

/** The WAV link, text and task id in a Codex sound result. */
export function readSoundResult(result = {}) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.filter((part) => part?.type === "text").map((part) => String(part.text || "")).join("\n").trim();
  const wav = content.find((part) => part?.type === "resource_link" && part.mimeType === "audio/wav");
  return {
    url: String(wav?._meta?.["openai/downloadUrl"] || ""),
    text,
    taskId: TASK_ID.exec(text)?.[0] || "",
    failed: result?.isError === true,
  };
}

/** What the result says besides its ids, such as "This recording is nearly silent." */
function soundNote(text) {
  return text.split("\n").filter((line) => line.trim() && !/^(?:Task|Request) ID:/i.test(line.trim())).join(" ").trim();
}

async function downloadSound(url, { fetchImpl, signal }) {
  const { protocol, hostname } = new URL(url);
  if (protocol !== "https:" || !hostname.endsWith(".oaiusercontent.com")) throw new Error("ChatGPT returned an unexpected download address.");
  const response = await fetchImpl(url, { signal, redirect: "error" });
  if (!response.ok) throw new Error(`The sound could not be downloaded (${response.status}).`);
  if (Number(response.headers.get("content-length")) > MAX_SOUND_BYTES) throw new Error("The sound file is too large.");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.toString("latin1", 0, 4) !== "RIFF" || bytes.toString("latin1", 8, 12) !== "WAVE") throw new Error("ChatGPT did not return a WAV file.");
  return bytes;
}

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });
}

/**
 * An Outpost tool runtime with one `generate_sound` tool, for chats on any
 * model. It calls ChatGPT's Sound tool straight through the Codex app server,
 * so no Codex model turn runs. The files go to Outpost's own `outputDir`; the
 * agent copies one into a project with its file tools, which keeps that write
 * under the run's permission rules.
 *
 * @param {{client: {request: Function}, cwd: string, outputDir: string, fetchImpl?: typeof fetch, pollMs?: number, timeoutMs?: number}} options
 */
export function createSoundGenerationRuntime({ client, cwd, outputDir, fetchImpl = fetch, pollMs = POLL_INTERVAL_MS, timeoutMs = GENERATION_TIMEOUT_MS }) {
  return {
    tools: [{
      name: GENERATE_SOUND_TOOL,
      description: "Generate a sound effect, ambience or instrumental music with ChatGPT through the user's Codex sign-in, and save it as a 48 kHz stereo WAV. Use this whenever the user asks for a sound or sound effect, unless they name another provider. It cannot sing, clone voices or edit an existing file. One call makes one clip, so make a set one call at a time, and tell the user the count before a large one. After a failure, do not retry unchanged or switch to another provider.",
      parameters: {
        type: "object",
        properties: {
          prompt: { type: "string", maxLength: 4000, description: "Describe the sounds in the foreground and background, mood, distance, reverb, and how it starts and ends. Say what to leave out, such as music or voices." },
          seconds: { type: "number", minimum: 0.1, maximum: MAX_SOUND_SECONDS, description: "Clip length in seconds, in steps of 0.1. A click is about 0.5, an explosion about 3." },
          sections: {
            type: "array",
            description: "Optional timed parts, for a sound that changes or for several takes in one clip.",
            items: {
              type: "object",
              properties: {
                description: { type: "string", description: "What to hear in this part." },
                start: { type: "number", minimum: 0, description: "Start in seconds." },
                end: { type: "number", description: "End in seconds." },
              },
              required: ["description", "start", "end"],
            },
          },
        },
        required: ["prompt", "seconds"],
      },
      policy: { source: "sound", effect: EFFECT.Network },
    }],
    async executeTool(name, params = {}, { signal } = {}) {
      if (name !== GENERATE_SOUND_TOOL) throw new Error(`Unknown sound tool: ${name}`);
      const fail = (text) => ({ text, activity: { status: "failed", error: text } });
      const request = soundRequest(params);
      if (request.error) return fail(request.error);
      const deadline = AbortSignal.timeout(timeoutMs);
      const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
      let threadId = "";
      // The unsaved thread is lost if Codex restarts between checks.
      const release = client.hold?.();
      try {
        active.throwIfAborted();
        // The app server only calls tools for a thread. This one never runs a turn and is not saved.
        const { thread } = await client.request("thread/start", { cwd, approvalPolicy: "never", sandbox: "read-only", ephemeral: true, serviceName: APP_SLUG }, { signal: active });
        threadId = String(thread?.id || "");
        if (!threadId) throw new Error("Codex did not start a thread.");
        const call = async (tool, args) => readSoundResult(await client.request("mcpServer/tool/call", { threadId, server: CODEX_APPS_SERVER, tool, arguments: args }, { timeoutMs, signal: active }));
        let sound = await call("sound.generate_audio", request.arguments);
        const { taskId } = sound;
        // A long clip can come back as a receipt to check until its WAV is ready.
        while (!sound.url && !sound.failed && taskId) {
          await pause(pollMs, active);
          sound = await call("sound.get_audio_result", { task_id: taskId });
        }
        const note = soundNote(sound.text);
        if (sound.failed || !sound.url) return fail(`Sound generation failed. ${note || "ChatGPT finished without a sound."}`);
        const bytes = await downloadSound(sound.url, { fetchImpl, signal: active });
        const path = join(outputDir, `${slugForImage(params.prompt, "sound")}-${randomUUID().slice(0, 8)}.wav`);
        await mkdir(outputDir, { recursive: true });
        await writeFile(path, bytes, { signal: active });
        return {
          text: [
            `Saved the ${request.arguments.seconds}-second sound to ${path}.`,
            note ? `ChatGPT's note: ${note}` : "",
            "The chat already shows a player for it, so do not link the file in your reply. To use it in a project, copy it there with your file tools.",
          ].filter(Boolean).join("\n"),
          activity: { status: "completed", path },
        };
      } catch (error) {
        if (signal?.aborted) throw error;
        return fail(`Sound generation failed. ${deadline.aborted ? "The request timed out." : error?.message || ""}`.trim());
      } finally {
        if (threadId) client.request("thread/unsubscribe", { threadId }, { timeoutMs: 5_000 }).catch(() => {});
        release?.();
      }
    },
  };
}
