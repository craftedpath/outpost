import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { rasterImageExtension } from "./image-generation.mjs";

import { DEFAULT_OPENROUTER_IMAGE_MODEL } from "../../src/imageProvider.js";
const OPENROUTER_IMAGES_URL = "https://openrouter.ai/api/v1/images";
const ASPECT_RATIOS = new Map([["1024x1024", "1:1"], ["1536x1024", "3:2"], ["1024x1536", "2:3"]]);
const MAX_BASE64_IMAGE_LENGTH = 32 * 1024 * 1024;

export const OPENROUTER_IMAGE_CATALOG_TTL = 5 * 60_000;
const RASTER_FORMATS = ["png", "jpeg", "webp"];

export function createOpenRouterImageCatalog({ fetchImpl = fetch, now = Date.now } = {}) {
  let snapshot;
  let pending;
  return async function list({ force = false } = {}) {
    if (!force && snapshot && now() - snapshot.fetchedAt < OPENROUTER_IMAGE_CATALOG_TTL) return snapshot;
    if (pending) return pending;
    pending = (async () => {
      try {
        const response = await fetchImpl(`${OPENROUTER_IMAGES_URL}/models`, { signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const { data } = await response.json();
        if (!Array.isArray(data)) throw new Error("Invalid OpenRouter model catalog");
        const models = new Map();
        for (const row of data) {
          const parameters = row?.supported_parameters || {};
          const formats = parameters.output_format?.values;
          if (!row?.architecture?.input_modalities?.includes("text") || !row.architecture.output_modalities?.includes("image")) continue;
          if (Array.isArray(formats) && !formats.some((format) => RASTER_FORMATS.includes(format))) continue;
          if (typeof row.id !== "string" || !row.id) continue;
          models.set(row.id, {
            value: row.id,
            label: row.name || row.id,
            references: row.architecture.input_modalities.includes("image") ? (parameters.input_references?.max ?? 1) : 0,
            aspectRatios: parameters.aspect_ratio?.values || [],
            backgrounds: parameters.background?.values || [],
            formats: Array.isArray(formats) ? formats.filter((format) => RASTER_FORMATS.includes(format)) : [],
          });
        }
        snapshot = { models: [...models.values()], fetchedAt: now(), stale: false };
        return snapshot;
      } catch {
        if (snapshot) return { ...snapshot, stale: true };
        throw new Error("OpenRouter’s image catalog is unavailable. Try again.");
      } finally {
        pending = null;
      }
    })();
    return pending;
  };
}

/** One image from OpenRouter's Image API, on the user's own key. */
export async function generateOpenRouterImage({
  apiKey, outputDir, imagePrompt, images = [], size, background, signal, model, fetchImpl = fetch,
}) {
  const label = "OpenRouter";
  if (!apiKey) throw new Error("Connect OpenRouter in Settings › Models.");
  const references = images.flatMap((image) => {
    const url = image?.dataUrl || image?.url || "";
    return /^data:image\/(png|jpeg|webp);base64,/i.test(url) ? [{ type: "image_url", image_url: { url } }] : [];
  });
  if (references.length !== images.length) throw new Error(`Use PNG, JPEG, or WebP reference images with ${label}.`);
  if (model && references.length > model.references) {
    throw new Error(model.references ? `${model.label} accepts up to ${model.references} reference images.` : `${model.label} does not accept reference images.`);
  }
  if (model && background === "transparent" && !model.backgrounds.includes("transparent")) {
    throw new Error(`${model.label} cannot make a transparent background. Choose another image model in Settings › Models.`);
  }
  const aspectRatio = ASPECT_RATIOS.get(size);
  const format = model ? (model.formats.includes("png") ? "png" : model.formats[0]) : "png";
  const response = await fetchImpl(OPENROUTER_IMAGES_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: model?.value || DEFAULT_OPENROUTER_IMAGE_MODEL,
      prompt: imagePrompt,
      n: 1,
      ...(format ? { output_format: format } : {}),
      ...(aspectRatio && (!model || model.aspectRatios.includes(aspectRatio)) ? { aspect_ratio: aspectRatio } : {}),
      ...(["transparent", "opaque"].includes(background) && (!model || model.backgrounds.includes(background)) ? { background } : {}),
      ...(references.length ? { input_references: references } : {}),
    }),
    signal,
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error(`Reconnect ${label} in Settings › Models.`);
    if (response.status === 402) throw new Error(`Check your ${label} credit balance.`);
    throw new Error(`${label} returned HTTP ${response.status}.`);
  }
  const { data } = await response.json();
  signal?.throwIfAborted();
  const encoded = data?.[0]?.b64_json;
  if (typeof encoded !== "string" || !encoded || encoded.length > MAX_BASE64_IMAGE_LENGTH) {
    throw new Error(`${label} did not return a usable image.`);
  }
  const bytes = Buffer.from(encoded, "base64");
  const extension = rasterImageExtension(bytes);
  if (!extension) throw new Error(`${label} returned an unsupported image format.`);
  await mkdir(outputDir, { recursive: true });
  const path = join(outputDir, `openrouter-${randomUUID()}.${extension}`);
  await writeFile(path, bytes, { flag: "wx", signal });
  return path;
}
