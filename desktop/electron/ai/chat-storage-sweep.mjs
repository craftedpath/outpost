import { createHash } from "node:crypto";
import { readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { imageOutputDir, outpostSessionDir, soundOutputDir } from "./pi-paths.mjs";
import { imageLibraryDirs } from "../workspace/workspace-images.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
/** A session file this new may belong to a run whose thread the renderer has not saved yet. */
export const SESSION_GRACE_MS = 7 * DAY_MS;
export const IMAGE_GRACE_MS = DAY_MS;
/** Images deleted from the Images page wait this long in the trash, past any Undo. */
export const TRASH_GRACE_MS = 60 * 60 * 1000;
export const SWEEP_INTERVAL_MS = DAY_MS;

const REFS_CACHE_FILE = "sweep-refs-cache.json";
/** Raise this when the names collected below change, so unchanged chats are read again. */
const REFS_CACHE_VERSION = 2;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** Generated sounds follow the image rules, so every "image" name here can also be a .wav. */
const IMAGE_EXTENSION = /\.(?:png|jpe?g|wav)(?![A-Za-z0-9])/gi;
const IMAGE_NAME_CHAR = /[A-Za-z0-9._%-]/;
const MAX_IMAGE_NAME = 255;
const SWEEPABLE_IMAGE = /^[A-Za-z0-9._-]+\.(?:png|jpe?g|wav)$/i;
/** Attachment files are named by their content hash (`workspace-media-store.mjs`). */
/** Recorded proof clips (`browser_record_proof`) are named the same way and follow the same rule. */
const MEDIA_IMAGE = /[a-f0-9]{64}\.(?:png|jpg|gif|webp|avif|svg|bmp|heic|heif|mp4|webm)/g;
const MEDIA_IMAGE_EXACT = new RegExp(`^${MEDIA_IMAGE.source}$`);
const CANVAS_FILE = /\.(?:json|jsx?|tsx?|html|md)$/i;

function chunkFileName(key) {
  return `chunk-${createHash("sha256").update(String(key)).digest("hex").slice(0, 32)}.json`;
}

/**
 * Session ids and image file names that saved text points at. Matching on
 * names, not parsed fields, keeps every reference shape: thread ids, branch
 * checkpoints, and markdown images in messages, archives, and canvases.
 */
export function addChatReferences(references, text, { includeSessions = true, includeImages = true } = {}) {
  const value = String(text || "");
  if (includeSessions) {
    for (const match of value.matchAll(UUID)) references.sessionIds.add(match[0].toLowerCase());
  }
  if (includeImages) {
    for (const match of value.matchAll(MEDIA_IMAGE)) references.imageNames.add(match[0]);
    // Read each name backwards from its extension. A regex over the name would
    // backtrack through every long base64 run in saved chat state.
    for (const match of value.matchAll(IMAGE_EXTENSION)) {
      const end = match.index + match[0].length;
      let start = match.index;
      while (start > 0 && match.index - start < MAX_IMAGE_NAME && IMAGE_NAME_CHAR.test(value[start - 1])) start -= 1;
      if (start === match.index) continue;
      const name = value.slice(start, end);
      references.imageNames.add(name);
      try {
        references.imageNames.add(decodeURIComponent(name));
      } catch {
        // Keep the raw name when it is not URI-encoded.
      }
    }
  }
  return references;
}

async function listFiles(directory, { recursive = false } = {}) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory() && recursive) files.push(...await listFiles(path, { recursive }));
    else if (entry.isFile()) files.push({ path, name: entry.name });
  }
  return files;
}

/**
 * Everything that can point at a session or image: the split workspace state
 * (live chats, parked chats, archives), the settings store, and canvases. The
 * legacy workspace backup is left out so a retired snapshot does not keep
 * files forever.
 */
export async function chatReferenceFiles(userDataPath) {
  const stateDir = join(userDataPath, "workspace-state");
  const stateFiles = (await listFiles(stateDir))
    .filter(({ name }) => name === "core.json" || /^chunk-[0-9a-f]+\.jsonl?$/.test(name))
    .map(({ path }) => path);
  const canvasFiles = (await listFiles(join(userDataPath, "canvases"), { recursive: true }))
    .filter(({ name }) => CANVAS_FILE.test(name))
    .map(({ path }) => path);
  return {
    required: join(stateDir, "core.json"),
    files: [...stateFiles, join(userDataPath, "orbit-state.json"), join(userDataPath, "canvas-publications.json"), ...canvasFiles],
  };
}

async function readText(path) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
}

async function fileStat(path) {
  try {
    return await stat(path);
  } catch {
    return null;
  }
}

async function readRefsCache(cachePath) {
  try {
    const parsed = JSON.parse(await readFile(cachePath, "utf8"));
    if (parsed?.version === REFS_CACHE_VERSION && parsed.files && typeof parsed.files === "object") return parsed;
  } catch {
    // Missing or unreadable cache is rebuilt cleanly.
  }
  return { version: REFS_CACHE_VERSION, files: {} };
}

async function writeRefsCache(cachePath, cache) {
  const temporary = `${cachePath}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(cache), "utf8");
  await rename(temporary, cachePath);
}

/**
 * Removes a file untouched for `graceMs` and returns its size, or null when it
 * stays. `since: "ctime"` counts from the last move, for files in the trash.
 */
async function removeStale(path, { now, graceMs, remove, since = "mtime", info = null }) {
  const stats = info || await fileStat(path);
  if (!stats) return null;
  if (now - (since === "ctime" ? stats.ctimeMs : stats.mtimeMs) < graceMs) return null;
  await remove(path, { force: true });
  return stats.size;
}

async function collectStaleCandidates(files, { now, graceMs, filter }) {
  const stale = [];
  for (const file of files) {
    const meta = filter(file);
    if (!meta) continue;
    const info = await fileStat(file.path);
    if (!info || now - info.mtimeMs < graceMs) continue;
    stale.push({ ...file, ...meta, info });
  }
  return stale;
}

/**
 * Deletes Pi session files, generated images and sounds, media attachments, and orphaned
 * chunk files that no saved chat points at anymore, such as those of chats
 * purged 30 days after archiving. Uses a per-file mtime/size reference cache so
 * unchanged archived chats are not re-scanned on later sweeps.
 *
 * @param {{userDataPath: string, now?: number, sessionGraceMs?: number, imageGraceMs?: number, trashGraceMs?: number, remove?: typeof rm}} options
 */
export async function sweepChatStorage({
  userDataPath,
  now = Date.now(),
  sessionGraceMs = SESSION_GRACE_MS,
  imageGraceMs = IMAGE_GRACE_MS,
  trashGraceMs = TRASH_GRACE_MS,
  remove = rm,
} = {}) {
  const root = String(userDataPath || "").trim();
  if (!root) return { skipped: true, sessions: [], images: [], orphanChunks: [], bytes: 0 };
  const { required, files } = await chatReferenceFiles(root);
  let core;
  try {
    core = JSON.parse(await readFile(required, "utf8"));
  } catch {
    return { skipped: true, sessions: [], images: [], orphanChunks: [], bytes: 0 };
  }

  const library = imageLibraryDirs(root);
  const [sessionFiles, imageFiles, soundFiles, mediaFiles, trashFiles] = await Promise.all([
    listFiles(outpostSessionDir(root)),
    listFiles(imageOutputDir({ userDataPath: root }), { recursive: true }),
    listFiles(soundOutputDir({ userDataPath: root })),
    listFiles(library.media),
    listFiles(library.trash, { recursive: true }),
  ]);

  const staleSessions = await collectStaleCandidates(sessionFiles, {
    now,
    graceMs: sessionGraceMs,
    filter: (file) => {
      if (!file.name.endsWith(".jsonl")) return null;
      const ids = file.name.match(UUID);
      // A session name without an id cannot be matched safely, so it stays.
      return ids ? { ids: ids.map((id) => id.toLowerCase()) } : null;
    },
  });
  const staleGenerated = await collectStaleCandidates([...imageFiles, ...soundFiles], {
    now,
    graceMs: imageGraceMs,
    filter: (file) => (SWEEPABLE_IMAGE.test(file.name) ? {} : null),
  });
  const staleMedia = await collectStaleCandidates(mediaFiles, {
    now,
    graceMs: imageGraceMs,
    filter: (file) => (MEDIA_IMAGE_EXACT.test(file.name) ? {} : null),
  });

  const result = { skipped: false, sessions: [], images: [], orphanChunks: [], bytes: 0 };
  const needSessions = staleSessions.length > 0;
  const needImages = staleGenerated.length > 0 || staleMedia.length > 0;

  if (needSessions || needImages) {
    const cachePath = join(root, "workspace-state", REFS_CACHE_FILE);
    const cache = await readRefsCache(cachePath);
    const nextCacheFiles = {};
    let cacheDirty = false;
    const references = { sessionIds: new Set(), imageNames: new Set() };

    for (const file of files) {
      const info = await fileStat(file);
      if (!info) continue;
      const cached = cache.files[file];
      const matchesStat = cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size;
      const hasImages = matchesStat && Array.isArray(cached.imageNames);
      const hasSessions = matchesStat && Array.isArray(cached.sessionIds);

      if ((!needImages || hasImages) && (!needSessions || hasSessions)) {
        nextCacheFiles[file] = cached;
        if (needImages) for (const name of cached.imageNames) references.imageNames.add(name);
        if (needSessions) for (const id of cached.sessionIds) references.sessionIds.add(id);
        continue;
      }

      const text = await readText(file);
      const local = { sessionIds: new Set(), imageNames: new Set() };
      addChatReferences(local, text, {
        includeSessions: needSessions && !hasSessions,
        includeImages: needImages && !hasImages,
      });
      const imageNames = hasImages ? cached.imageNames : (needImages ? [...local.imageNames] : undefined);
      const sessionIds = hasSessions ? cached.sessionIds : (needSessions ? [...local.sessionIds] : undefined);
      const entry = {
        mtimeMs: info.mtimeMs,
        size: info.size,
        ...(imageNames ? { imageNames } : {}),
        ...(sessionIds ? { sessionIds } : {}),
      };
      nextCacheFiles[file] = entry;
      cacheDirty = true;
      if (needImages && imageNames) for (const name of imageNames) references.imageNames.add(name);
      if (needSessions && sessionIds) for (const id of sessionIds) references.sessionIds.add(id);
    }

    if (cacheDirty || Object.keys(cache.files).length !== Object.keys(nextCacheFiles).length) {
      try { await writeRefsCache(cachePath, { version: REFS_CACHE_VERSION, files: nextCacheFiles }); }
      catch { /* cache is optional */ }
    }

    for (const file of staleSessions) {
      if (file.ids.some((id) => references.sessionIds.has(id))) continue;
      const bytes = await removeStale(file.path, { now, graceMs: sessionGraceMs, remove, info: file.info });
      if (bytes === null) continue;
      result.sessions.push(file.path);
      result.bytes += bytes;
    }
    for (const file of staleGenerated) {
      if (references.imageNames.has(file.name)) continue;
      const bytes = await removeStale(file.path, { now, graceMs: imageGraceMs, remove, info: file.info });
      if (bytes === null) continue;
      result.images.push(file.path);
      result.bytes += bytes;
    }
    for (const file of staleMedia) {
      if (references.imageNames.has(file.name)) continue;
      const bytes = await removeStale(file.path, { now, graceMs: imageGraceMs, remove, info: file.info });
      if (bytes === null) continue;
      result.images.push(file.path);
      result.bytes += bytes;
    }
  }

  for (const file of trashFiles) {
    const bytes = await removeStale(file.path, { now, graceMs: trashGraceMs, remove, since: "ctime" });
    if (bytes === null) continue;
    result.images.push(file.path);
    result.bytes += bytes;
  }

  // Sweep orphaned chunk files not referenced by core.chunkKeys after the session grace window.
  if (Array.isArray(core?.chunkKeys) && core.chunkKeys.length > 0) {
    const liveChunkFiles = new Set();
    for (const key of core.chunkKeys) {
      const name = chunkFileName(key);
      liveChunkFiles.add(name);
      liveChunkFiles.add(`${name}l`);
    }
    const stateDir = join(root, "workspace-state");
    for (const file of await listFiles(stateDir)) {
      if (!/^chunk-[0-9a-f]+\.jsonl?$/.test(file.name) || liveChunkFiles.has(file.name)) continue;
      const bytes = await removeStale(file.path, { now, graceMs: sessionGraceMs, remove });
      if (bytes === null) continue;
      result.orphanChunks.push(file.path);
      result.bytes += bytes;
    }
  }

  return result;
}

/** Runs `sweepChatStorage` in an ephemeral worker thread so Electron's main loop never blocks. */
export function runChatStorageSweepWorker(options = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./chat-storage-sweep-worker.mjs", import.meta.url), { workerData: options });
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
      void worker.terminate();
    };
    worker.once("message", ({ result, error }) => {
      if (error) finish(reject, new Error(error));
      else finish(resolve, result);
    });
    worker.once("error", (error) => finish(reject, error));
    worker.once("exit", (code) => {
      if (!settled) finish(reject, new Error(`Chat storage sweep stopped (${code}).`));
    });
  });
}
