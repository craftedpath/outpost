import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { IMAGE_PROVIDERS } from "../../src/imageProvider.js";
import { EFFECT } from "../../src/toolPolicyTable.js";
import { rankModelsNewestFirst } from "./model-preferences.mjs";

export const GENERATE_IMAGE_TOOL = "generate_image";
const CODEX_RESPONSES_URL = "https://chatgpt.com/backend-api/codex/responses";
const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";
const JWT_CLAIM_PATH = "https://api.openai.com/auth";
const SIZES = ["auto", "1024x1024", "1536x1024", "1024x1536"];
const BACKGROUNDS = ["auto", "opaque", "transparent"];
const FORMAT_BY_EXTENSION = { png: "png", jpg: "jpeg", jpeg: "jpeg" };
const EXTENSION_BY_FORMAT = { png: "png", jpeg: "jpg" };
const JPEG_COMPRESSION = 85;

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function rasterImageExtension(bytes) {
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return "png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "jpg";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "webp";
  return "";
}

/**
 * OpenAI serves the hosted `image_generation` Responses tool to both ChatGPT
 * sign-in (the Codex backend, as Codex CLI's built-in image_gen does) and API
 * keys. Other providers have no hosted image tool.
 */
export function imageGenerationBackend(providerId) {
  if (providerId === "openai-codex") return { url: CODEX_RESPONSES_URL, codex: true };
  if (providerId === "openai") return { url: OPENAI_RESPONSES_URL, codex: false };
  return null;
}

function codexAccountId(token) {
  try {
    const payload = JSON.parse(Buffer.from(String(token).split(".")[1] || "", "base64url").toString("utf8"));
    return payload?.[JWT_CLAIM_PATH]?.chatgpt_account_id || "";
  } catch {
    return "";
  }
}

export function slugForImage(value, fallback = "image") {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || fallback;
}

/**
 * JPEG unless the image needs transparency, because a 1536x1024 PNG is several
 * megabytes. A requested .png or .jpg file name decides it instead.
 */
export function imageFormatFor({ filename, background } = {}) {
  const extension = /\.([a-z0-9]+)$/i.exec(String(filename || "").trim())?.[1]?.toLowerCase();
  if (FORMAT_BY_EXTENSION[extension]) return FORMAT_BY_EXTENSION[extension];
  return background === "transparent" ? "png" : "jpeg";
}

/**
 * The transcript row for a `generate_image` call, the same for Pi and Claude
 * Code runs. `image` carries what the chat needs to show the call as an image
 * on its way and then as the picture: the prompt, the requested size, and once
 * it is saved, the file's `path`. `result` is the tool's own activity, which
 * holds the path when the call succeeded.
 */
export function imageToolActivity(args = {}, result = null) {
  const prompt = String(args?.prompt || "").trim();
  const size = SIZES.includes(args?.size) ? args.size : "auto";
  const path = typeof result?.path === "string" && result.path ? result.path : "";
  const provider = IMAGE_PROVIDERS.find(({ value }) => value === result?.provider)?.label;
  return {
    kind: "tool",
    label: path ? "Generated image" : "Generating image",
    detail: [provider, prompt.slice(0, 180)].filter(Boolean).join(" · "),
    image: { prompt: prompt.slice(0, 600), size, ...(path ? { path } : {}) },
  };
}

/** A requested file name inside `base` with the format's extension, or "" when it would leave `base`. */
export function requestedImagePath(base, filename, format = "png") {
  const requested = String(filename || "").trim();
  if (!requested) return "";
  const extension = EXTENSION_BY_FORMAT[format] || "png";
  const withExtension = FORMAT_BY_EXTENSION[/\.([a-z0-9]+)$/i.exec(requested)?.[1]?.toLowerCase()] === format
    ? requested
    : `${requested.replace(/\.[a-z0-9]+$/i, "")}.${extension}`;
  const root = resolve(base);
  const full = resolve(root, withExtension);
  const rel = relative(root, full);
  return rel && !rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel) ? full : "";
}

/**
 * Picks where the image goes. A requested file name stays inside the output
 * folder; anything that tries to leave it falls back to a generated name.
 */
export function imageOutputPath(outputDir, { filename, prompt, format = "png", now = Date.now() } = {}) {
  return requestedImagePath(outputDir, filename, format)
    || join(resolve(outputDir), `${slugForImage(prompt)}-${now}.${EXTENSION_BY_FORMAT[format] || "png"}`);
}

/** Reads the finished image out of a Responses SSE stream. */
export async function readGeneratedImage(response) {
  const text = await response.text();
  let image = null;
  let failure = "";
  for (const block of text.split(/\n\n+/)) {
    const data = block.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
    if (!data || data === "[DONE]") continue;
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      continue;
    }
    if (event.type === "error" || event.type === "response.failed") {
      failure = event.error?.message || event.message || event.response?.error?.message || "Image generation failed.";
    }
    const items = event.type === "response.output_item.done" ? [event.item]
      : ["response.completed", "response.done"].includes(event.type) ? event.response?.output || []
        : [];
    for (const item of items) {
      if (item?.type === "image_generation_call" && typeof item.result === "string" && item.result) {
        image = { data: item.result, revisedPrompt: item.revised_prompt || "" };
      }
    }
  }
  if (image) return image;
  throw new Error(failure || "The model finished without returning an image.");
}

export function imageRequestBody({ model, prompt, size, background, format = "png" }) {
  const tool = { type: "image_generation", output_format: format };
  if (format === "jpeg") tool.output_compression = JPEG_COMPRESSION;
  if (SIZES.includes(size) && size !== "auto") tool.size = size;
  if (BACKGROUNDS.includes(background) && background !== "auto" && !(format === "jpeg" && background === "transparent")) tool.background = background;
  return {
    model,
    store: false,
    stream: true,
    instructions: "Generate exactly one image with the image_generation tool from the user's prompt. Do not answer in text.",
    input: [{ role: "user", content: [{ type: "input_text", text: prompt }] }],
    tools: [tool],
    tool_choice: "auto",
  };
}

/**
 * An Outpost tool runtime (same shape as the workspace, MCP, and browser
 * runtimes) with one `generate_image` tool backed by the run's OpenAI sign-in.
 * Images go to Outpost's own `outputDir`, which the chat storage sweep cleans up;
 * only a requested file name writes into the run's `projectDir`.
 *
 * @param {{providerId: string, model: {id: string}|null, modelRuntime: {getAuth: Function}, outputDir: string, projectDir?: string, fetchImpl?: typeof fetch}} options
 */
export function createImageGenerationRuntime({ providerId, model, modelRuntime, outputDir, projectDir = "", fetchImpl = fetch } = {}) {
  const backend = imageGenerationBackend(providerId);
  if (!backend || !model?.id || !outputDir || typeof modelRuntime?.getAuth !== "function") return null;
  const project = isAbsolute(String(projectDir || "")) ? projectDir : "";
  return {
    tools: [{
      name: GENERATE_IMAGE_TOOL,
      description: "Generate an image (concept art, illustrations, icons, sprites, mockups) with OpenAI's image model and save it to disk. Use this whenever the user asks you to make, draw, or generate an image. Never substitute code-drawn images. Write a detailed prompt that includes any style the user showed you. The result gives the saved file path; show it in your reply with markdown image syntax using that exact path.",
      parameters: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "Detailed description of the image, including subject, composition, style, palette, and lighting." },
          filename: { type: "string", description: "Only when the user wants the image as a project file: a path inside the working folder, such as art/hero.png. Use .png for transparency, .jpg otherwise. Leave it out for images that only belong in the chat; Outpost stores those itself and deletes them with the chat." },
          size: { type: "string", enum: SIZES, description: "Landscape 1536x1024, portrait 1024x1536, square 1024x1024, or auto." },
          background: { type: "string", enum: BACKGROUNDS, description: "Use transparent for sprites and cutouts." },
        },
        required: ["prompt"],
      },
      policy: { source: "image", effect: EFFECT.Network },
    }],
    async executeTool(name, params = {}, { signal } = {}) {
      if (name !== GENERATE_IMAGE_TOOL) throw new Error(`Unknown image tool: ${name}`);
      const prompt = String(params.prompt || "").trim();
      if (!prompt) return { text: "Give generate_image a prompt describing the image.", activity: { status: "failed" } };
      const auth = await modelRuntime.getAuth(providerId);
      const token = auth?.auth?.apiKey;
      if (!token) return { text: "Sign in to OpenAI in Settings to generate images.", activity: { status: "failed" } };
      const headers = {
        Authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "text/event-stream",
      };
      if (backend.codex) {
        const accountId = codexAccountId(token);
        if (accountId) headers["chatgpt-account-id"] = accountId;
        headers["OpenAI-Beta"] = "responses=experimental";
        headers.originator = "pi";
      }
      const requestImage = (format) => fetchImpl(backend.url, {
        method: "POST",
        headers,
        body: JSON.stringify(imageRequestBody({ model: model.id, prompt, size: params.size, background: params.background, format })),
        signal,
      });
      try {
        // PNG is the original format, so a backend that rejects JPEG still gets an image.
        let format = imageFormatFor(params);
        let response = await requestImage(format);
        if (!response.ok && response.status === 400 && format !== "png") {
          format = "png";
          response = await requestImage(format);
        }
        if (!response.ok) {
          const detail = (await response.text().catch(() => "")).slice(0, 400);
          return { text: `Image generation failed (${response.status}). ${detail}`.trim(), activity: { status: "failed" } };
        }
        const image = await readGeneratedImage(response);
        const path = (project && requestedImagePath(project, params.filename, format))
          || imageOutputPath(outputDir, { filename: project ? "" : params.filename, prompt, format });
        await mkdir(resolve(path, ".."), { recursive: true });
        await writeFile(path, Buffer.from(image.data, "base64"));
        // No image content in the result: Pi would store a base64 copy in the session file.
        return {
          text: [
            `Saved the generated image to ${path}.`,
            `Show it in your reply with: ![${slugForImage(prompt).replace(/-/g, " ")}](${encodeURI(path)})`,
            image.revisedPrompt ? `Revised prompt: ${image.revisedPrompt}` : "",
          ].filter(Boolean).join("\n"),
          activity: { status: "completed", path },
        };
      } catch (error) {
        if (signal?.aborted) throw error;
        return { text: `Image generation failed. ${error.message || ""}`.trim(), activity: { status: "failed" } };
      }
    },
  };
}

/** ChatGPT sign-in first, then an OpenAI API key. */
const IMAGE_PROVIDER_IDS = ["openai-codex", "openai"];

/** Text-only models such as Codex Spark cannot drive the hosted image tool. */
export function modelCanDriveImageTool(model) {
  return !Array.isArray(model?.input) || model.input.includes("image");
}

/**
 * The newest model in the live catalog for an OpenAI sign-in, ranked the way
 * the model picker ranks them, so new Codex releases are used without a code change.
 */
export function latestImageModel(modelRuntime, providerId) {
  const snapshot = modelRuntime?.getAvailableSnapshot?.() || modelRuntime?.getModels?.() || [];
  const models = snapshot.filter((model) => model?.provider === providerId && modelCanDriveImageTool(model));
  return rankModelsNewestFirst(models)[0] || null;
}

/**
 * The image tool for runtimes that are not themselves an OpenAI model, such as
 * Claude Code. Returns null when no OpenAI sign-in is connected in Pi.
 */
export function createConnectedImageGenerationRuntime({ modelRuntime, outputDir, projectDir = "", fetchImpl = fetch } = {}) {
  for (const providerId of IMAGE_PROVIDER_IDS) {
    if (!modelRuntime?.hasConfiguredAuth?.(providerId)) continue;
    const model = latestImageModel(modelRuntime, providerId);
    const runtime = createImageGenerationRuntime({ providerId, model, modelRuntime, outputDir, projectDir, fetchImpl });
    if (runtime) return runtime;
  }
  return null;
}
