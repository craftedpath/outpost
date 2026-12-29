import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { antigravityHome, antigravityProcessOptions } from "./antigravity-provider.mjs";
import { withAntigravityAcp } from "./antigravity-acp.mjs";
import { rasterImageExtension, slugForImage } from "./image-generation.mjs";
import { acpPromptContent } from "../../src/composerAttachments.js";

const MAX_IMAGE_BYTES = 24 * 1024 * 1024;
/** AGY's native generate_image takes at most this many ImagePaths. */
export const ANTIGRAVITY_MAX_REFERENCES = 3;
// Outpost's generate_image sizes, as the AspectRatio values AGY's native tool accepts.
const ASPECT_RATIOS = { "1024x1024": "1:1", "1536x1024": "3:2", "1024x1536": "2:3" };
// A dot folder, so the scan for this turn's output never mistakes a reference for a result.
const REFERENCE_DIR = ".references";

function inside(root, path) {
  const subpath = relative(root, path);
  return Boolean(subpath) && subpath !== ".." && !subpath.startsWith(`..${sep}`) && !isAbsolute(subpath);
}

/** A short ImageName for AGY from the requested file name or the prompt. */
export function antigravityImageName({ filename, prompt } = {}) {
  const base = basename(String(filename || "").trim()).replace(/\.[a-z0-9]+$/i, "");
  return slugForImage(base || prompt);
}

/**
 * The image turn's instruction, naming the arguments of AGY's native generate_image
 * (Prompt, ImageName, AspectRatio, ImagePaths) so Outpost's request reaches the tool
 * as settings rather than prose. AGY has no background setting.
 */
export function antigravityImageTask({ prompt, size, filename, referencePaths = [] }) {
  const ratio = ASPECT_RATIOS[size];
  const args = [
    `ImageName ${JSON.stringify(antigravityImageName({ filename, prompt }))}`,
    ratio ? `AspectRatio ${JSON.stringify(ratio)}` : "",
    referencePaths.length ? `ImagePaths ${JSON.stringify(referencePaths)}` : "",
  ].filter(Boolean);
  return [
    `Generate exactly one image by calling your native generate_image tool once with ${args.join(", ")}. Do not perform other work.`,
    referencePaths.length ? "The images in ImagePaths are the attached references to edit, combine, or follow." : "",
    `Prompt:\n${String(prompt || "").trim()}`,
  ].filter(Boolean).join("\n\n");
}

/** Writes attached images where AGY can read them and returns their absolute paths. */
async function writeReferences(dir, images) {
  const paths = [];
  for (const [index, image] of images.entries()) {
    const dataUrl = String(image?.dataUrl || "");
    const bytes = Buffer.from(dataUrl.includes("base64,") ? dataUrl.slice(dataUrl.indexOf("base64,") + 7) : dataUrl, "base64");
    const extension = bytes.length <= MAX_IMAGE_BYTES ? rasterImageExtension(bytes) : "";
    if (!extension) throw new Error(`Reference image ${index + 1} is not a PNG, JPEG or WebP image Antigravity can use.`);
    await mkdir(dir, { recursive: true });
    const path = join(dir, `reference-${index + 1}.${extension}`);
    await writeFile(path, bytes, { flag: "wx" });
    paths.push(path);
  }
  return paths;
}

async function copyArtifact(path, roots, outputDir, excluded) {
  if (typeof path !== "string" || path.length > 4096) return "";
  const input = path.startsWith("file://") ? fileURLToPath(path) : path;
  if (!isAbsolute(input)) return "";
  const source = await realpath(input);
  if (!roots.some((root) => inside(root, source)) || inside(excluded, source)) return "";
  const file = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size < 8 || info.size > MAX_IMAGE_BYTES) return "";
    const bytes = Buffer.alloc(info.size);
    const { bytesRead } = await file.read(bytes);
    if (bytesRead !== info.size) return "";
    const extension = rasterImageExtension(bytes);
    if (!extension) return "";
    await mkdir(outputDir, { recursive: true });
    const target = join(outputDir, `antigravity-${randomUUID()}.${extension}`);
    await writeFile(target, bytes, { flag: "wx" });
    return target;
  } finally {
    await file.close();
  }
}

/**
 * Images written to the top of the session folders since `since`, newest
 * first. Antigravity 1.5.22 hands images to a helper and no longer reports
 * their path, but still saves them there. Dot folders hold the user's uploads.
 */
async function sessionImages(roots, since) {
  const found = [];
  for (const root of roots) {
    const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith(".") || !/\.(png|jpe?g|webp|gif)$/i.test(entry.name)) continue;
      const path = join(root, entry.name);
      const info = await lstat(path).catch(() => null);
      if (info?.isFile() && info.mtimeMs >= since) found.push({ path, time: info.mtimeMs });
    }
  }
  return found.sort((a, b) => b.time - a.time).map(({ path }) => path);
}

/** A dedicated image turn. The project workspace and Outpost MCP tools stay outside it. */
export async function generateAntigravityImage({
  userDataPath, executable, outputDir, prompt, size, background, filename, images = [], signal, connect = withAntigravityAcp,
}) {
  // Refuse what AGY's tool cannot honor before starting a session that costs quota.
  if (background === "transparent") {
    throw new Error("Google Antigravity cannot make transparent backgrounds. Choose Outpost or Codex for a transparent image.");
  }
  const references = Array.isArray(images) ? images : [];
  if (references.length > ANTIGRAVITY_MAX_REFERENCES) {
    throw new Error(`Google Antigravity takes at most ${ANTIGRAVITY_MAX_REFERENCES} reference images, and this request has ${references.length}. Attach fewer, or choose Outpost or Codex.`);
  }
  const processOptions = await antigravityProcessOptions({ executable, userDataPath });
  const cwd = await realpath(await mkdtemp(join(processOptions.cwd, "image-")));
  const referenceDir = join(cwd, REFERENCE_DIR);
  const reported = new Set();
  let sessionId = "";
  try {
    const referencePaths = await writeReferences(referenceDir, references);
    const task = antigravityImageTask({ prompt, size, filename, referencePaths });
    return await connect({ ...processOptions, cwd }, async (client) => {
      const session = await client.request("session/new", { cwd, mcpServers: [] });
      sessionId = session?.sessionId;
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId || "")) throw new Error("Antigravity did not start an image session.");
      client.onCancel(() => client.notify("session/cancel", { sessionId }));
      // Whole seconds: some file systems round modification times down.
      const startedAt = Math.floor(Date.now() / 1000) * 1000;
      const result = await client.request("session/prompt", {
        sessionId,
        // The references go inline too, so the model writing the brief can see them.
        prompt: acpPromptContent(task, references),
      }, 0);
      signal?.throwIfAborted();
      if (result?.stopReason === "cancelled") throw new Error("Antigravity stopped the image request.");
      try {
        const home = await realpath(antigravityHome(userDataPath));
        const roots = [
          cwd,
          ...["antigravity-cli", "antigravity"].map((dir) => join(home, ".gemini", dir, "brain", sessionId)),
        ];
        for (const candidate of [...reported, ...await sessionImages(roots, startedAt)]) {
          const saved = await copyArtifact(candidate, roots, outputDir, referenceDir).catch(() => "");
          if (saved) return saved;
        }
        throw new Error("Antigravity did not return a generated image that Outpost could save.");
      } finally {
        await client.request("session/close", { sessionId }, 2_000).catch(() => {});
      }
    }, {
      signal,
      onUpdate(event) {
        if (!sessionId || event?.sessionId !== sessionId) return;
        const update = event.update;
        if (!["tool_call", "tool_call_update"].includes(update?.sessionUpdate) || update.status === "failed") return;
        const path = update.rawOutput?.imagePath;
        if (typeof path === "string" && reported.size < 16) reported.add(path);
      },
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
