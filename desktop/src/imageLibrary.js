import { parkedChatTitle } from "./chatArchive.js";

/**
 * The Images page: every picture Outpost keeps on disk, attached to a chat or
 * made with `generate_image`, with what it costs and which chats show it.
 * Attachments live in workspace-state/media under their content hash
 * (`electron/workspace/workspace-media-store.mjs`); generated images in
 * generated-images (`imageOutputDir`). Main lists both folders; the chats in
 * the renderer say which files are still shown.
 */

export const IMAGE_FILTERS = [
  { id: "all", label: "All" },
  { id: "generated", label: "Generated" },
  { id: "attached", label: "Attached" },
  { id: "unused", label: "Not in any chat" },
];

export const IMAGE_SORTS = [
  { id: "newest", label: "Newest first" },
  { id: "largest", label: "Largest first" },
];

/** Matches `IMAGE_LIBRARY_SCHEME` in electron/workspace/workspace-images.mjs. */
export const IMAGE_LIBRARY_SCHEME = "orbit-media";

const DAY = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;
const LIBRARY_PATH = /\/(workspace-state\/media|generated-images)\/([^/]+)$/;
const DATA_IMAGE = /^data:(image\/[\w.+-]+);base64,/i;
const EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/avif": "avif", "image/svg+xml": "svg", "image/bmp": "bmp", "image/heic": "heic", "image/heif": "heif" };

/** `{ kind, name }` when a file URL or path is in one of the library folders, else null. */
export function libraryImageRef(value) {
  let path = String(value || "");
  if (/^file:/i.test(path)) {
    try {
      path = decodeURIComponent(new URL(path).pathname);
    } catch {
      return null;
    }
  }
  if (!path.startsWith("/")) return null;
  const match = LIBRARY_PATH.exec(path);
  if (!match) return null;
  return { kind: match[1] === "generated-images" ? "generated" : "media", name: match[2] };
}

export function libraryImageKey(ref) {
  return `${ref.kind}/${ref.name}`;
}

export function libraryImageUrl(ref) {
  return `${IMAGE_LIBRARY_SCHEME}://image/${ref.kind}/${encodeURIComponent(ref.name)}`;
}

/** What an `<img>` loads for a stored image: library files through `orbit-media://`, anything else unchanged. */
export function imageDisplaySrc(value) {
  const ref = libraryImageRef(value);
  return ref ? libraryImageUrl(ref) : value;
}

/**
 * The media file name the main process gives inline image data, so a picture
 * pasted since launch matches its saved file: sha256 of the bytes, then the
 * extension for its type.
 */
export async function inlineImageRef(dataUrl, subtle = globalThis.crypto?.subtle) {
  const match = DATA_IMAGE.exec(String(dataUrl || ""));
  const extension = match && EXTENSIONS[match[1].toLowerCase()];
  if (!extension || !subtle) return null;
  const binary = atob(dataUrl.slice(match[0].length).replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const digest = new Uint8Array(await subtle.digest("SHA-256", bytes));
  return { kind: "media", name: `${[...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("")}.${extension}` };
}

/** Every chat in a place: the live one, the parked ones, and the archived ones. */
export function placeChats(bot) {
  return [
    { chat: bot, chatId: "", state: "live" },
    ...(Array.isArray(bot?.previousChats) ? bot.previousChats : []).map((chat) => ({ chat, chatId: chat.id, state: "parked" })),
    ...(Array.isArray(bot?.chatArchives) ? bot.chatArchives : []).map((chat) => ({ chat, chatId: chat.id, state: "archived" })),
  ];
}

function chatName(chat, bot) {
  const title = parkedChatTitle(chat);
  return title === "Empty chat" ? String(bot?.name || "Chat") : title;
}

function messageImages(message) {
  const found = [];
  for (const file of Array.isArray(message?.attachments) ? message.attachments : []) {
    if (file?.kind === "image" && file.dataUrl && !file.deleted) found.push({ url: file.dataUrl, source: "attached", label: String(file.name || ""), prompt: "" });
  }
  for (const item of Array.isArray(message?.work?.items) ? message.work.items : []) {
    const image = item?.type === "tool" ? item.image : null;
    if (image?.path && !image.deleted) found.push({ url: image.path, source: "generated", label: "", prompt: String(image.prompt || "") });
  }
  return found;
}

/**
 * The images chats show, keyed by the stored value (file URL, path, or inline
 * data). Each lists where it appears, one entry per chat, at its first message.
 *
 * @returns {Map<string, { url: string, source: string, label: string, prompt: string, createdAt: string, usedIn: Array<{ id: string, name: string, botId: string, chatId: string, state: string, messageId: string }> }>}
 */
export function collectChatImages(bots = []) {
  const found = new Map();
  for (const bot of Array.isArray(bots) ? bots : []) {
    for (const { chat, chatId, state } of placeChats(bot)) {
      const name = chatName(chat, bot);
      const useId = `${bot.id}:${chatId || "live"}`;
      if (chat?.archivedSummary === true) {
        for (const ref of Array.isArray(chat.imageRefs) ? chat.imageRefs : []) {
          if (!ref?.url || ref.deleted) continue;
          let entry = found.get(ref.url);
          if (!entry) {
            entry = { url: ref.url, source: ref.source || "attached", label: String(ref.label || ""), prompt: String(ref.prompt || ""), createdAt: String(ref.createdAt || ""), usedIn: [] };
            found.set(ref.url, entry);
          }
          if (ref.createdAt && (!entry.createdAt || ref.createdAt < entry.createdAt)) entry.createdAt = ref.createdAt;
          if (!entry.label && ref.label) entry.label = String(ref.label);
          if (!entry.prompt && ref.prompt) entry.prompt = String(ref.prompt);
          if (!entry.usedIn.some((use) => use.id === useId)) entry.usedIn.push({ id: useId, name, botId: bot.id, chatId, state, messageId: String(ref.messageId || "") });
        }
        continue;
      }
      for (const message of Array.isArray(chat?.messages) ? chat.messages : []) {
        for (const image of messageImages(message)) {
          let entry = found.get(image.url);
          if (!entry) {
            entry = { ...image, createdAt: String(message.createdAt || ""), usedIn: [] };
            found.set(image.url, entry);
          }
          if (message.createdAt && (!entry.createdAt || message.createdAt < entry.createdAt)) entry.createdAt = message.createdAt;
          if (!entry.label && image.label) entry.label = image.label;
          if (!entry.usedIn.some((use) => use.id === useId)) entry.usedIn.push({ id: useId, name, botId: bot.id, chatId, state, messageId: message.id });
        }
      }
    }
  }
  return found;
}

/**
 * The page's images: each file on disk once, with every stored value that
 * points at it (`urls`, used to mark it deleted in chats) and the chats that
 * show it. Files no chat shows are listed with an empty `usedIn`. `inlineRefs`
 * maps inline data to the file it was saved as.
 *
 * @param {Map} found from `collectChatImages`
 * @param {Array<{ kind: string, name: string, bytes: number, modifiedAt: number }>} files from main
 * @param {Map<string, { kind: string, name: string }>} inlineRefs
 */
export function buildImageLibrary(found, files = [], inlineRefs = new Map()) {
  const byKey = new Map();
  for (const file of files) {
    byKey.set(libraryImageKey(file), {
      id: libraryImageKey(file),
      kind: file.kind,
      fileName: file.name,
      name: file.name,
      source: file.kind === "generated" ? "generated" : "attached",
      src: libraryImageUrl(file),
      bytes: Number(file.bytes) || 0,
      createdAt: new Date(Number(file.modifiedAt) || 0).toISOString(),
      prompt: "",
      urls: [],
      usedIn: [],
    });
  }
  for (const [url, entry] of found) {
    const ref = libraryImageRef(url) || inlineRefs.get(url);
    const image = ref && byKey.get(libraryImageKey(ref));
    if (!image) continue;
    image.urls.push(url);
    if (entry.label && image.name === image.fileName) image.name = entry.label;
    if (entry.prompt && !image.prompt) image.prompt = entry.prompt;
    if (entry.createdAt && (!image.usedIn.length || entry.createdAt < image.createdAt)) image.createdAt = entry.createdAt;
    for (const use of entry.usedIn) if (!image.usedIn.some((item) => item.id === use.id)) image.usedIn.push(use);
  }
  return [...byKey.values()];
}

function markFile(file, urls, deleted) {
  if (!file || !urls.has(file.dataUrl) || Boolean(file.deleted) === deleted) return file;
  const { deleted: _was, ...rest } = file;
  return deleted ? { ...rest, deleted: true } : rest;
}

function markMessage(message, urls, deleted) {
  let next = message;
  const attachments = Array.isArray(message?.attachments) ? message.attachments.map((file) => markFile(file, urls, deleted)) : null;
  if (attachments && attachments.some((file, index) => file !== message.attachments[index])) next = { ...next, attachments };
  const images = Array.isArray(message?.images) ? message.images.map((file) => markFile(file, urls, deleted)) : null;
  if (images && images.some((file, index) => file !== message.images[index])) next = { ...next, images };
  const items = Array.isArray(message?.work?.items) ? message.work.items.map((item) => {
    const image = item?.type === "tool" ? item.image : null;
    if (!image?.path || !urls.has(image.path) || Boolean(image.deleted) === deleted) return item;
    const { deleted: _was, ...rest } = image;
    return { ...item, image: deleted ? { ...rest, deleted: true } : rest };
  }) : null;
  if (items && items.some((item, index) => item !== message.work.items[index])) next = { ...next, work: { ...next.work, items } };
  return next;
}

export function markChatImagesDeleted(chat, urls, deleted = true) {
  const set = urls instanceof Set ? urls : new Set(urls);
  if (!chat || !set.size) return chat;
  if (chat.archivedSummary === true) {
    if (!Array.isArray(chat.imageRefs) || !chat.imageRefs.length) return chat;
    let changed = false;
    const imageRefs = chat.imageRefs.map((ref) => {
      if (!ref || !set.has(ref.url) || Boolean(ref.deleted) === deleted) return ref;
      changed = true;
      const { deleted: _was, ...rest } = ref;
      return deleted ? { ...rest, deleted: true } : rest;
    });
    return changed ? { ...chat, imageRefs } : chat;
  }
  if (!Array.isArray(chat?.messages)) return chat;
  const messages = chat.messages.map((message) => markMessage(message, set, deleted));
  return messages.some((message, index) => message !== chat.messages[index]) ? { ...chat, messages } : chat;
}

/**
 * Marks every attachment and generated image that points at `urls` as deleted
 * (or not, for Undo) across a place's live, parked, and archived chats. The
 * message keeps its place; the thread shows "Image deleted" and runs skip it.
 * Unchanged chats keep their identity, so only touched chats are saved.
 */
export function setImagesDeleted(bot, urls, deleted = true) {
  const set = urls instanceof Set ? urls : new Set(urls);
  if (!bot || !set.size) return bot;
  let next = markChatImagesDeleted(bot, set, deleted);
  for (const field of ["previousChats", "chatArchives"]) {
    if (!Array.isArray(bot[field])) continue;
    const chats = bot[field].map((chat) => markChatImagesDeleted(chat, set, deleted));
    if (chats.some((chat, index) => chat !== bot[field][index])) next = { ...next, [field]: chats };
  }
  return next;
}

export function formatBytes(bytes) {
  if (!(bytes > 0)) return "0 KB";
  if (bytes >= 1024 * MB) return `${(bytes / (1024 * MB)).toFixed(1)} GB`;
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function imageTotals(images) {
  const unused = images.filter((image) => !image.usedIn.length);
  return {
    count: images.length,
    bytes: images.reduce((sum, image) => sum + image.bytes, 0),
    unusedCount: unused.length,
    unusedBytes: unused.reduce((sum, image) => sum + image.bytes, 0),
  };
}

export function filterCounts(images) {
  return {
    all: images.length,
    generated: images.filter((image) => image.source === "generated").length,
    attached: images.filter((image) => image.source === "attached").length,
    unused: images.filter((image) => !image.usedIn.length).length,
  };
}

export function visibleImages(images, { filter = "all", query = "", sort = "newest" } = {}) {
  const needle = query.trim().toLowerCase();
  const matches = images.filter((image) => {
    if (filter === "generated" && image.source !== "generated") return false;
    if (filter === "attached" && image.source !== "attached") return false;
    if (filter === "unused" && image.usedIn.length) return false;
    if (!needle) return true;
    return [image.name, image.prompt, ...image.usedIn.map((chat) => chat.name)].some((text) => String(text || "").toLowerCase().includes(needle));
  });
  return sort === "largest"
    ? [...matches].sort((a, b) => b.bytes - a.bytes)
    : [...matches].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function startOfDay(date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

/** Today, Yesterday, This week, then one group per month. */
export function dayGroupLabel(iso, now = new Date()) {
  const days = Math.round((startOfDay(now) - startOfDay(new Date(iso))) / DAY);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "This week";
  return new Date(iso).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

export function groupImages(images, { sort = "newest", now = new Date() } = {}) {
  // One unlabeled group: the sort menu already says the order.
  if (sort === "largest") return images.length ? [{ label: "", items: images }] : [];
  const groups = [];
  for (const image of images) {
    const label = dayGroupLabel(image.createdAt, now);
    const group = groups.at(-1);
    if (group?.label === label) group.items.push(image);
    else groups.push({ label, items: [image] });
  }
  return groups;
}

function listNames(names) {
  if (names.length <= 1) return names.join("");
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}`;
}

/** The line under the image in the lightbox: what made it, or which chats show it. */
export function lightboxCaption(image) {
  if (!image.usedIn.length) return "Not in any chat. Outpost clears it out on its own within a day.";
  const chats = `In ${listNames(image.usedIn.map((chat) => chat.name))}`;
  return image.prompt ? `"${image.prompt}" · ${chats}` : chats;
}

/** What the delete confirmation says about the chats that keep a placeholder. */
export function deleteSummary(images) {
  const chats = new Map();
  for (const image of images) for (const chat of image.usedIn) chats.set(chat.id, chat);
  const bytes = images.reduce((sum, image) => sum + image.bytes, 0);
  const count = images.length;
  return {
    title: count === 1 ? "Delete this image?" : `Delete ${count} images?`,
    chats: [...chats.values()],
    bytes,
    body: chats.size
      ? `${chats.size === 1 ? "1 chat shows" : `${chats.size} chats show`} ${count === 1 ? "it" : "them"}. Those messages keep a placeholder in place of the picture.`
      : `No chat shows ${count === 1 ? "it" : "them"}. This frees ${formatBytes(bytes)}.`,
  };
}

/**
 * The part of the natural image under a point of an `object-fit: cover` box,
 * as a square `size` box pixels wide, so the check can sample what it sits on.
 */
export function coverSampleRect({ naturalWidth, naturalHeight, boxWidth, boxHeight, x, y, size }) {
  const scale = Math.max(boxWidth / naturalWidth, boxHeight / naturalHeight);
  const offsetX = (naturalWidth * scale - boxWidth) / 2;
  const offsetY = (naturalHeight * scale - boxHeight) / 2;
  const side = size / scale;
  return {
    x: Math.max(0, Math.min(naturalWidth - side, (x + offsetX) / scale - side / 2)),
    y: Math.max(0, Math.min(naturalHeight - side, (y + offsetY) / scale - side / 2)),
    width: side,
    height: side,
  };
}

/** Averages RGBA bytes into an sRGB `[r, g, b]` in 0..1, skipping transparent pixels. */
export function averageColor(data) {
  const sum = [0, 0, 0];
  let weight = 0;
  for (let index = 0; index < data.length; index += 4) {
    const alpha = data[index + 3] / 255;
    for (let channel = 0; channel < 3; channel++) sum[channel] += (data[index + channel] / 255) * alpha;
    weight += alpha;
  }
  return weight ? sum.map((value) => value / weight) : [0, 0, 0];
}
