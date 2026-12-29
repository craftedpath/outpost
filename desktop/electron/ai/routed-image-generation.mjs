import { IMAGE_PROVIDERS, normalizeImageProvider } from "../../src/imageProvider.js";
import { EFFECT } from "../../src/toolPolicyTable.js";
import { GENERATE_IMAGE_TOOL, slugForImage } from "./image-generation.mjs";

export function createRoutedImageRuntime({ preferred, chatProvider, backends, fallback = null, images = [] }) {
  const selection = normalizeImageProvider(preferred);
  const providers = IMAGE_PROVIDERS.filter(({ value }) => value !== "auto");
  const available = providers.filter(({ value, explicitOnly }) => !explicitOnly && typeof backends[value] === "function");
  // Automatic uses the chat's own account when it supports image generation, then any other connected backend.
  const automatic = available.find(({ value }) => value === chatProvider)?.value
    || available[0]?.value;
  const names = listOf(providers.map(({ label }) => label));
  const defaultId = selection === "auto" ? automatic : selection;
  if (!defaultId && !fallback && !providers.some(({ value }) => typeof backends[value] === "function")) return null;
  const defaultLabel = providers.find(({ value }) => value === defaultId)?.label || (fallback ? "the connected OpenAI image account" : "");
  const defaultInstruction = defaultLabel ? `The current default is ${defaultLabel}.` : "Ask the user to choose an image provider.";

  return {
    tools: [{
      name: GENERATE_IMAGE_TOOL,
      description: `Generate one image and save it to Outpost. Use this when the user asks to generate or edit an image. ${defaultInstruction} Set provider only when the user explicitly names ${names} for this image. Never substitute another provider after a failure. Show the exact saved path with Markdown image syntax.`,
      parameters: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "Describe the image and any requested edits in detail." },
          provider: { type: "string", enum: providers.map(({ value }) => value), description: "Only override the default when the user names this provider for the image." },
          size: { type: "string", enum: ["auto", "1024x1024", "1536x1024", "1024x1536"] },
          background: { type: "string", enum: ["auto", "opaque", "transparent"] },
          filename: { type: "string", description: "Desired filename when the user wants the image as a project file." },
        },
        required: ["prompt"],
      },
      policy: { source: "image", effect: EFFECT.Network },
    }],
    async executeTool(name, params = {}, { signal } = {}) {
      if (name !== GENERATE_IMAGE_TOOL) throw new Error(`Unknown image tool: ${name}`);
      const requested = params.provider || defaultId;
      const provider = providers.find(({ value }) => value === requested);
      const fail = (text) => ({ text, activity: { status: "failed", error: text, provider: provider?.value } });
      const prompt = String(params.prompt || "").trim();
      if (!prompt) return fail("Give generate_image a prompt describing the image.");
      if (!requested && fallback) return fallback.executeTool(name, params, { signal });
      if (!provider || typeof backends[requested] !== "function") {
        return fail(provider ? `Connect ${provider.label} in Settings › Models to generate with it.` : `Choose ${names} for image generation.`);
      }

      const deadline = AbortSignal.timeout(5 * 60_000);
      const imageSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
      try {
        imageSignal.throwIfAborted();
        const task = [
          "Generate exactly one image using your native image generation tool. Save and return the generated image. Do not perform other work.",
          prompt,
          params.size && params.size !== "auto" ? `Requested dimensions: ${params.size}.` : "",
          params.background && params.background !== "auto" ? `Requested background: ${params.background}.` : "",
        ].filter(Boolean).join("\n\n");
        const path = await backends[requested]({
          prompt: task, imagePrompt: prompt, images, size: params.size, background: params.background, filename: params.filename, signal: imageSignal,
        });
        imageSignal.throwIfAborted();
        if (!path) return fail(`${provider.label} finished without a generated image.`);
        return {
          text: `Saved the image generated with ${provider.label} to ${path}.\nShow it with ![${slugForImage(prompt).replace(/-/g, " ")}](${encodeURI(path)}).${params.filename ? ` Use the normal project tools to copy it to the requested file: ${params.filename}.` : ""}`,
          activity: { status: "completed", path, provider: provider.value },
        };
      } catch (error) {
        if (signal?.aborted) throw error;
        return fail(`${provider.label} image generation failed. ${deadline.aborted ? "The image request timed out." : error.message}`);
      }
    },
  };
}

function listOf(labels) {
  if (labels.length < 2) return labels.join("");
  return `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}`;
}
