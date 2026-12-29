import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const IMAGE_TYPES = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml", bmp: "image/bmp", heic: "image/heic", heif: "image/heif" };

/** Keep image bytes out of hydrated chat history and restore them only for model input. */
export function createWorkspaceMediaStore({ directory }) {
  const mediaDirectory = resolve(directory, "media");

  function storeImage(dataUrl) {
    const match = /^data:(image\/[\w.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
    if (!match) return dataUrl;
    const extension = Object.keys(IMAGE_TYPES).find((key) => IMAGE_TYPES[key] === match[1].toLowerCase());
    if (!extension) return dataUrl;
    const bytes = Buffer.from(match[2], "base64");
    const name = `${createHash("sha256").update(bytes).digest("hex")}.${extension}`;
    const target = join(mediaDirectory, name);
    if (!existsSync(target)) {
      mkdirSync(mediaDirectory, { recursive: true, mode: 0o700 });
      writeFileSync(`${target}.tmp`, bytes, { mode: 0o600 });
      renameSync(`${target}.tmp`, target);
    }
    return pathToFileURL(target).href;
  }

  /** Copy only changed branches; never mutate a caller's snapshot or message patch. */
  function compact(value) {
    if (!value || typeof value !== "object") return value;
    if (Array.isArray(value)) {
      let result = value;
      for (let index = 0; index < value.length; index += 1) {
        const child = value[index];
        if (!child || typeof child !== "object") continue;
        const next = compact(child);
        if (next === child) continue;
        if (result === value) result = value.slice();
        result[index] = next;
      }
      return result;
    }
    let result = value;
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue;
      const child = value[key];
      const next = key === "dataUrl" && typeof child === "string"
        ? (child.length > 16 && child[0] === "d" || child[0] === "D" ? storeImage(child) : child)
        : (child && typeof child === "object" ? compact(child) : child);
      if (next === child) continue;
      if (result === value) result = { ...value };
      result[key] = next;
    }
    return result;
  }

  /** Inline image data for model input. Deleted images, and files deleted from the Images page since, are left out. */
  function resolveImages(images) {
    return (Array.isArray(images) ? images : []).filter((image) => !image?.deleted).map((image) => {
      const source = image?.dataUrl;
      if (typeof source !== "string" || !source.startsWith("file:")) return image;
      const file = fileURLToPath(source);
      const match = /\/([a-f0-9]{64})\.(\w+)$/.exec(file);
      if (dirname(file) !== mediaDirectory || !match || !IMAGE_TYPES[match[2]]) {
        throw new Error("Image is outside the workspace media store.");
      }
      if (!existsSync(file)) return null;
      const bytes = readFileSync(file);
      if (createHash("sha256").update(bytes).digest("hex") !== match[1]) throw new Error("Saved image is damaged.");
      return { ...image, dataUrl: `data:${IMAGE_TYPES[match[2]]};base64,${bytes.toString("base64")}` };
    }).filter(Boolean);
  }

  return { compact, resolveImages };
}
