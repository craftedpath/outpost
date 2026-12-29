import { normalizeChatQuotes } from "./chatQuotes.js";

export const COMPOSER_ATTACHMENT_LIMIT = 5;
export const COMPOSER_TEXT_CHAR_LIMIT = 100_000;
export const COMPOSER_IMAGE_BYTE_LIMIT = 8 * 1024 * 1024;

export const COMPOSER_FILE_ACCEPT = [
  "image/*",
  "text/*",
  ".txt,.md,.csv,.json,.html,.css,.js,.jsx,.ts,.tsx,.yaml,.yml",
  ".xml,.log,.toml,.svg,.pdf,.py,.rb,.go,.php,.rs,.sh,.sql",
].join(",");

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".heic", ".heif", ".avif"]);
const TEXT_EXTS = new Set([
  ".txt", ".md", ".csv", ".json", ".html", ".css", ".js", ".jsx", ".ts", ".tsx",
  ".yaml", ".yml", ".xml", ".log", ".toml", ".py", ".rb", ".go", ".php", ".rs",
  ".sh", ".sql", ".env", ".svg",
]);

export function attachmentKind(name = "", mimeType = "") {
  const mime = String(mimeType || "").toLowerCase();
  const ext = String(name || "").toLowerCase().match(/\.[^.]+$/)?.[0] || "";
  if (mime.startsWith("image/") || IMAGE_EXTS.has(ext)) return "image";
  if (mime.startsWith("text/") || mime === "application/json" || mime === "application/xml" || TEXT_EXTS.has(ext)) return "text";
  return "binary";
}

export function composerHasDraggedFiles(event) {
  return Array.from(event?.dataTransfer?.types || []).includes("Files");
}

export function composerTransferFiles(dataTransfer) {
  const files = Array.from(dataTransfer?.files || []).filter((file) => file && file.name);
  if (files.length) return files;
  return Array.from(dataTransfer?.items || [])
    .filter((item) => item?.kind === "file" && typeof item.getAsFile === "function")
    .map((item) => item.getAsFile())
    .filter((file) => file && file.name);
}

export function attachmentPromptBlock(attachments = []) {
  const files = Array.isArray(attachments) ? attachments : [];
  if (!files.length) return "";
  return `Attached files:\n${files.map((file) => {
    if (file.kind === "image") return `--- ${file.name} ---\n[Attached image: ${file.name} (${file.mimeType || "image"}). The image is also provided as model image input.]`;
    if (file.kind === "text") return `--- ${file.name} ---\n${file.content || ""}`;
    return `--- ${file.name} ---\n[Attached file: ${file.name} (${file.mimeType || "binary"}). The contents could not be inlined.]`;
  }).join("\n\n")}`;
}

export function attachmentImages(attachments = []) {
  return (Array.isArray(attachments) ? attachments : []).filter((file) => file?.kind === "image" && file.dataUrl && !file.deleted);
}

export function visibleMessageAttachments(message) {
  return (Array.isArray(message?.attachments) ? message.attachments : []).filter((file) => file && file.name);
}

export function userMessageFields(message = {}) {
  return {
    text: message.text,
    time: message.time || "Now",
    mentions: message.mentions || [],
    capabilities: message.capabilities || [],
    workspaceBinding: message.workspaceBinding || null,
    attachments: visibleMessageAttachments(message),
    images: message.images || [],
    ...(message.quotes?.length ? { quotes: normalizeChatQuotes(message.quotes) } : {}),
    ...(message.editVersions ? { editVersions: message.editVersions } : {}),
  };
}

export function responsesImageParts(images = []) {
  return (Array.isArray(images) ? images : [])
    .map((image) => (image?.dataUrl ? { type: "input_image", image_url: image.dataUrl, detail: "auto" } : null))
    .filter(Boolean);
}

export function acpImageParts(images = []) {
  return (Array.isArray(images) ? images : []).map((image) => {
    const dataUrl = String(image?.dataUrl || "");
    const data = dataUrl.includes("base64,") ? dataUrl.slice(dataUrl.indexOf("base64,") + "base64,".length) : dataUrl;
    if (!data) return null;
    return { type: "image", mimeType: image.mimeType || "image/png", data };
  }).filter(Boolean);
}

export function acpPromptContent(prompt, images = []) {
  return [{ type: "text", text: String(prompt || "") }, ...acpImageParts(images)];
}

function encodeBase64(bytes) {
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

async function readAsDataUrl(file) {
  if (typeof file?.arrayBuffer === "function") {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return `data:${file.type || "application/octet-stream"};base64,${encodeBase64(bytes)}`;
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsDataURL(file);
  });
}

export async function readComposerFiles(fileList, { makeId, limit = COMPOSER_ATTACHMENT_LIMIT } = {}) {
  const files = Array.from(fileList || []).filter((file) => file && file.name).slice(0, limit);
  const readable = [];
  for (const file of files) {
    const kind = attachmentKind(file.name, file.type);
    const id = makeId ? makeId("attachment") : `attachment-${readable.length + 1}`;
    if (kind === "image") {
      if (Number(file.size) > COMPOSER_IMAGE_BYTE_LIMIT) {
        readable.push({ id, name: file.name, kind: "binary", mimeType: file.type || "image" });
        continue;
      }
      readable.push({
        id,
        name: file.name,
        kind: "image",
        mimeType: file.type || "image/png",
        dataUrl: await readAsDataUrl(file),
      });
      continue;
    }
    if (kind === "text") {
      readable.push({
        id,
        name: file.name,
        kind: "text",
        mimeType: file.type || "text/plain",
        content: String(await file.text()).slice(0, COMPOSER_TEXT_CHAR_LIMIT),
      });
      continue;
    }
    readable.push({
      id,
      name: file.name,
      kind: "binary",
      mimeType: file.type || "application/octet-stream",
    });
  }
  return readable;
}
