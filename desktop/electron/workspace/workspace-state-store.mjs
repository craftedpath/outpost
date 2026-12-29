import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { WORKSPACE_DELTA_FORMAT, joinWorkspaceState, splitWorkspaceState, workspaceChunkKeys } from "../../src/workspaceStateChunks.js";
import { applyWorkspaceMessagePatch } from "../../src/workspaceMessagePatches.js";
import {
  ARCHIVE_INDEX_VERSION,
  archiveSummaryMetadataChanged,
  isArchiveSummary,
  mergeArchiveSummaryMetadata,
  summarizeArchivedChat,
} from "../../src/workspaceArchiveSummary.js";
import { markChatImagesDeleted } from "../../src/imageLibrary.js";
import { createWorkspaceMediaStore } from "./workspace-media-store.mjs";

const CORE_FILE = "core.json";
const ARCHIVE_INDEX_FILE = "archive-index.json";
const LEGACY_BACKUP_FILE = "legacy-workspace-backup.json";
/** Chats kept parsed in the worker. Anything else is reread from disk on its next edit. */
const CACHED_CHUNK_LIMIT = 32;
/** One chat can reach tens of megabytes, so the cache is also held to this much saved text. */
const CACHED_CHUNK_BYTES = 48 * 1024 * 1024;
/** Chats in use at the same time stay cached at any size, or every edit would read them from disk again. */
const CACHED_CHUNK_MINIMUM = 4;
/** A journal this size is folded into its chat on load, so later launches skip replaying it. */
const IDLE_JOURNAL_BYTES = 64 * 1024;
/** Bounded parallel chunk reads keep startup fast without spiking worker memory. */
const CHUNK_READ_CONCURRENCY = 4;
const ARCHIVE_INDEX_CONCURRENCY = 4;
const INLINE_IMAGE_PATTERN = /data:image\//i;

function chunkFile(key) {
  return `chunk-${createHash("sha256").update(String(key)).digest("hex").slice(0, 32)}.json`;
}

function isArchiveKey(key) {
  return typeof key === "string" && key.includes("/archive/");
}

async function mapConcurrent(items, limit, worker) {
  if (!items.length) return [];
  const results = new Array(items.length);
  let cursor = 0;
  const count = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: count }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }));
  return results;
}

/**
 * Stores the workspace as a small core file plus one file per bot and chat,
 * alongside a compact `archive-index.json` of closed-chat summaries so launch
 * only loads live and parked chats and reads archived chats on demand.
 * The production caller runs this store in its own ordered worker. Message
 * edits append to bounded journals between atomic checkpoints.
 *
 * @param {{ directory: string, readLegacy?: () => object | null, clearLegacy?: () => void }} options
 */
export function createWorkspaceStateStore({ directory, readLegacy = () => null, clearLegacy = () => {}, readFileAsync = readFile, checkpointBytes = 1024 * 1024, checkpointEdits = 250, cachedChunkBytes = CACHED_CHUNK_BYTES }) {
  const media = createWorkspaceMediaStore({ directory });
  let prepared = false;
  let knownKeys = null;
  let archiveIndex = null;
  const cachedChunks = new Map();
  /** Saved length of each chat last read or written, for the cache limit. */
  const chunkSizes = new Map();
  const journalSizes = new Map();
  const journalEdits = new Map();
  const chunkVersions = new Map();
  const inlineMediaChunks = new Set();

  function cacheChunk(key, value) {
    cachedChunks.delete(key);
    cachedChunks.set(key, value);
    let bytes = 0;
    for (const cached of cachedChunks.keys()) bytes += (chunkSizes.get(cached) || 0) + (journalSizes.get(cached) || 0);
    for (const cached of cachedChunks.keys()) {
      if (cachedChunks.size <= CACHED_CHUNK_LIMIT && (bytes <= cachedChunkBytes || cachedChunks.size <= CACHED_CHUNK_MINIMUM)) break;
      bytes -= (chunkSizes.get(cached) || 0) + (journalSizes.get(cached) || 0);
      cachedChunks.delete(cached);
    }
  }

  function prepare() {
    if (prepared) return;
    mkdirSync(directory, { recursive: true });
    prepared = true;
  }

  function writeJson(file, value) {
    const target = join(directory, file);
    const temporary = `${target}.tmp`;
    const text = JSON.stringify(value);
    writeFileSync(temporary, text);
    renameSync(temporary, target);
    return text.length;
  }

  function readJsonTextSync(file) {
    try {
      return readFileSync(join(directory, file), "utf8");
    } catch {
      return null;
    }
  }

  function readJson(file) {
    const text = readJsonTextSync(file);
    if (text === null) return null;
    let value;
    try { value = JSON.parse(text); } catch { return null; }
    return INLINE_IMAGE_PATTERN.test(text) ? media.compact(value) : value;
  }

  function emptyArchiveIndex() {
    return { version: ARCHIVE_INDEX_VERSION, entries: {} };
  }

  function parseArchiveIndex(raw) {
    if (raw && typeof raw === "object" && raw.version === ARCHIVE_INDEX_VERSION && raw.entries && typeof raw.entries === "object") {
      return raw;
    }
    return emptyArchiveIndex();
  }

  function ensureArchiveIndexSync() {
    if (archiveIndex) return archiveIndex;
    const text = readJsonTextSync(ARCHIVE_INDEX_FILE);
    if (text === null) {
      archiveIndex = emptyArchiveIndex();
      return archiveIndex;
    }
    try { archiveIndex = parseArchiveIndex(JSON.parse(text)); } catch { archiveIndex = emptyArchiveIndex(); }
    return archiveIndex;
  }

  async function ensureArchiveIndexAsync() {
    if (archiveIndex) return archiveIndex;
    try {
      const text = await readFileAsync(join(directory, ARCHIVE_INDEX_FILE), "utf8");
      archiveIndex = parseArchiveIndex(JSON.parse(text));
    } catch {
      archiveIndex = emptyArchiveIndex();
    }
    return archiveIndex;
  }

  function writeArchiveIndex(index) {
    archiveIndex = index;
    writeJson(ARCHIVE_INDEX_FILE, index);
  }

  /** Compacts a chunk read from disk and remembers when its file still embeds image bytes. */
  function compactStored(key, value) {
    const compacted = media.compact(value);
    if (compacted !== value) inlineMediaChunks.add(key);
    return compacted;
  }

  function replayJournal(snapshot, journal, key) {
    if (!snapshot) return null;
    let value = snapshot.format === "orbit-workspace-chunk" ? snapshot.value : snapshot;
    const epoch = snapshot.format === "orbit-workspace-chunk" ? snapshot.epoch : "legacy";
    let revision = snapshot.format === "orbit-workspace-chunk" ? snapshot.revision : 0;
    if (journal) {
      const hasInlineImage = INLINE_IMAGE_PATTERN.test(journal);
      for (const line of journal.split("\n").slice(0, -1)) {
        if (!line) continue;
        const parsed = JSON.parse(line);
        const patch = hasInlineImage ? compactStored(key, parsed) : parsed;
        if (patch.epoch !== epoch || patch.revision <= revision) continue;
        if (patch.revision !== revision + 1) throw new Error("Workspace journal is missing an edit.");
        value = { ...patch.metadata, messages: applyWorkspaceMessagePatch(value.messages, patch.messages) };
        revision = patch.revision;
      }
    }
    chunkVersions.set(key, { epoch, revision });
    return value;
  }

  function readChunk(key) {
    const text = readJsonTextSync(chunkFile(key));
    let value = null;
    if (text !== null) {
      chunkSizes.set(key, text.length);
      try {
        const parsed = JSON.parse(text);
        value = INLINE_IMAGE_PATTERN.test(text) ? compactStored(key, parsed) : parsed;
      } catch {
        value = null;
      }
    }
    let journal = "";
    try { journal = readFileSync(join(directory, `${chunkFile(key)}l`), "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (journal && !journal.endsWith("\n")) {
      journal = journal.slice(0, journal.lastIndexOf("\n") + 1);
      writeFileSync(join(directory, `${chunkFile(key)}l`), journal);
    }
    journalSizes.set(key, Buffer.byteLength(journal));
    journalEdits.set(key, journal ? journal.split("\n").length - 1 : 0);
    return replayJournal(value, journal, key);
  }

  function checkpoint(key, value, replace = false) {
    const version = !replace && chunkVersions.get(key) || { epoch: randomUUID(), revision: 0 };
    chunkSizes.set(key, writeJson(chunkFile(key), { format: "orbit-workspace-chunk", ...version, value }));
    chunkVersions.set(key, version);
    // Covered revisions are skipped if shutdown interrupts journal cleanup.
    const target = join(directory, `${chunkFile(key)}l`);
    writeFileSync(`${target}.tmp`, "");
    renameSync(`${target}.tmp`, target);
    journalSizes.set(key, 0);
    journalEdits.set(key, 0);
    cacheChunk(key, value);
    inlineMediaChunks.delete(key);
  }

  function storedKeys() {
    if (!knownKeys) {
      knownKeys = new Set(workspaceChunkKeys(readJson(CORE_FILE)).filter((key) => existsSync(join(directory, chunkFile(key)))));
    }
    return knownKeys;
  }

  function asDelta(payload) {
    if (payload?.format === WORKSPACE_DELTA_FORMAT) return payload;
    const { core, chunks } = splitWorkspaceState(payload);
    return {
      format: WORKSPACE_DELTA_FORMAT,
      core: { ...core, chunkKeys: chunks.map((chunk) => chunk.key) },
      chunks: Object.fromEntries(chunks.map((chunk) => [chunk.key, chunk.value])),
    };
  }

  /**
   * Accepts a delta from the renderer or a whole snapshot. A delta that relies
   * on a chunk this store does not hold is refused so the renderer resends
   * everything instead of persisting a core that points at missing chats.
   * Archive summary stubs never overwrite full archived chunks on disk.
   *
   * @returns {{ ok: boolean, missing?: string[] }}
   */
  function save(payload) {
    if (!payload || typeof payload !== "object") return { ok: false, missing: [] };
    prepare();
    const delta = asDelta(media.compact(payload));
    const held = storedKeys();
    const keys = workspaceChunkKeys(delta.core);
    const incoming = delta.chunks && typeof delta.chunks === "object" ? delta.chunks : {};
    const missing = keys.filter((key) => !held.has(key) && (!(key in incoming) || isArchiveSummary(incoming[key])));
    if (missing.length) return { ok: false, missing };

    const index = ensureArchiveIndexSync();
    let indexDirty = false;

    for (const key of keys) {
      if (!(key in incoming)) continue;
      if (isArchiveSummary(incoming[key])) {
        const existingSummary = index.entries[key];
        if (!existingSummary || archiveSummaryMetadataChanged(existingSummary, incoming[key])) {
          const previous = cachedChunks.get(key) || readChunk(key);
          if (previous && typeof previous === "object") {
            const currentSummary = existingSummary || summarizeArchivedChat(previous);
            if (archiveSummaryMetadataChanged(currentSummary, incoming[key])) {
              const merged = mergeArchiveSummaryMetadata(previous, incoming[key]);
              checkpoint(key, merged, false);
              index.entries[key] = summarizeArchivedChat(merged);
            } else if (currentSummary) {
              index.entries[key] = currentSummary;
            }
            indexDirty = true;
          }
        }
        held.add(key);
        continue;
      }

      const messages = delta.messagePatches?.[key];
      let writtenValue = incoming[key];
      if (messages) {
        const previous = cachedChunks.get(key) || readChunk(key);
        const value = { ...incoming[key], messages: applyWorkspaceMessagePatch(previous?.messages, messages) };
        writtenValue = value;
        // A legacy file is rewritten once, so later launches stop decoding its inline images.
        if (!previous || inlineMediaChunks.has(key)) checkpoint(key, value);
        else {
          const version = chunkVersions.get(key);
          const nextVersion = { epoch: version.epoch, revision: version.revision + 1 };
          const line = `${JSON.stringify({ ...nextVersion, metadata: incoming[key], messages })}\n`;
          try { writeFileSync(join(directory, `${chunkFile(key)}l`), line, { flag: "a" }); }
          catch (error) {
            // Re-read and trim a partial append before any retry.
            cachedChunks.delete(key);
            throw error;
          }
          chunkVersions.set(key, nextVersion);
          cacheChunk(key, value);
          journalSizes.set(key, (journalSizes.get(key) || 0) + Buffer.byteLength(line));
          journalEdits.set(key, (journalEdits.get(key) || 0) + 1);
          if (journalSizes.get(key) >= checkpointBytes || journalEdits.get(key) >= checkpointEdits) checkpoint(key, value);
        }
      } else {
        checkpoint(key, incoming[key], true);
      }
      if (isArchiveKey(key)) {
        const summary = summarizeArchivedChat(writtenValue);
        if (summary) {
          index.entries[key] = summary;
          indexDirty = true;
        }
      }
      held.add(key);
    }
    writeJson(CORE_FILE, delta.core);
    const live = new Set(keys);
    for (const key of [...held]) {
      if (live.has(key)) continue;
      rmSync(join(directory, chunkFile(key)), { force: true });
      rmSync(join(directory, `${chunkFile(key)}l`), { force: true });
      cachedChunks.delete(key);
      chunkSizes.delete(key);
      journalSizes.delete(key);
      journalEdits.delete(key);
      chunkVersions.delete(key);
      inlineMediaChunks.delete(key);
      held.delete(key);
      if (Object.hasOwn(index.entries, key)) {
        delete index.entries[key];
        indexDirty = true;
      }
    }
    if (indexDirty) writeArchiveIndex(index);
    return { ok: true };
  }

  function summarizeStateArchives(state) {
    if (!state || typeof state !== "object" || !Array.isArray(state.bots)) return state;
    return {
      ...state,
      bots: state.bots.map((bot) => (
        Array.isArray(bot?.chatArchives)
          ? { ...bot, chatArchives: bot.chatArchives.map((archive) => summarizeArchivedChat(archive)).filter(Boolean) }
          : bot
      )),
    };
  }

  function migrateLegacy() {
    const legacy = readLegacy();
    if (!legacy || typeof legacy !== "object") return null;
    try {
      if (!save(legacy).ok) return legacy;
      writeJson(LEGACY_BACKUP_FILE, legacy);
      clearLegacy();
    } catch {
      // Keep serving the legacy snapshot; the next launch retries the move.
    }
    return media.compact(legacy);
  }

  /** Finishes a move whose backup or legacy cleanup failed after the split was written. */
  function retireLegacy() {
    const legacy = readLegacy();
    if (!legacy || typeof legacy !== "object") return;
    try {
      if (!existsSync(join(directory, LEGACY_BACKUP_FILE))) writeJson(LEGACY_BACKUP_FILE, legacy);
      clearLegacy();
    } catch {
      // The split store is already authoritative; retry on the next launch.
    }
  }

  function load() {
    prepare();
    const core = readJson(CORE_FILE);
    if (!core) return migrateLegacy();
    retireLegacy();
    const { chunkKeys: _chunkKeys, ...state } = joinWorkspaceState(core, readChunk);
    return state;
  }

  async function readJsonAsync(file, chunkKey = null) {
    let text;
    try {
      text = await readFileAsync(join(directory, file), "utf8");
    } catch {
      return null;
    }
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      return null;
    }
    if (!INLINE_IMAGE_PATTERN.test(text)) return value;
    return chunkKey ? compactStored(chunkKey, value) : media.compact(value);
  }

  async function readChunkAsync(key) {
    const value = await readJsonAsync(chunkFile(key), key);
    let journal = "";
    try { journal = await readFileAsync(join(directory, `${chunkFile(key)}l`), "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    journalSizes.set(key, Buffer.byteLength(journal));
    journalEdits.set(key, journal ? journal.split("\n").length - 1 : 0);
    return replayJournal(value, journal, key);
  }

  /** Reads only the core and selected live chat before the first workspace paint. */
  async function loadStartup() {
    const core = await readJsonAsync(CORE_FILE);
    if (!core) return null;
    const selectedKey = (core.bots || []).find((key) => key === `bot/${core.selectedId}`) || core.bots?.[0];
    const selected = selectedKey ? await readChunkAsync(selectedKey) : null;
    const { chunkKeys: _chunkKeys, ...state } = core;
    return { ...state, bots: selected ? [{ ...selected, previousChats: [], chatArchives: [] }] : [] };
  }

  /**
   * Loads every bot and parked chat, serving closed chats as compact summaries
   * from `archive-index.json` without reading their full message chunks. Any
   * archive missing from the index is summarized once in bounded batches.
   */
  async function loadAsync() {
    const core = await readJsonAsync(CORE_FILE);
    if (!core) {
      const migrated = migrateLegacy();
      return migrated ? summarizeStateArchives(migrated) : null;
    }
    retireLegacy();
    const index = await ensureArchiveIndexAsync();
    const botKeys = Array.isArray(core.bots) ? core.bots : [];
    const botEntries = await mapConcurrent(botKeys, CHUNK_READ_CONCURRENCY, async (key) => [key, await readChunkAsync(key)]);
    const chunks = new Map(botEntries);

    const parkedKeys = [];
    const archiveKeys = [];
    for (const [, bot] of botEntries) {
      if (!bot || typeof bot !== "object") continue;
      if (Array.isArray(bot.previousChats)) parkedKeys.push(...bot.previousChats);
      if (Array.isArray(bot.chatArchives)) archiveKeys.push(...bot.chatArchives);
    }

    const parkedEntries = await mapConcurrent(parkedKeys, CHUNK_READ_CONCURRENCY, async (key) => [key, await readChunkAsync(key)]);
    for (const [key, value] of parkedEntries) chunks.set(key, value);

    const archiveKeySet = new Set(archiveKeys);
    let indexDirty = false;
    for (const key of Object.keys(index.entries)) {
      if (!archiveKeySet.has(key)) {
        delete index.entries[key];
        indexDirty = true;
      }
    }

    const missingArchiveKeys = archiveKeys.filter((key) => !Object.hasOwn(index.entries, key));
    if (missingArchiveKeys.length) {
      await mapConcurrent(missingArchiveKeys, ARCHIVE_INDEX_CONCURRENCY, async (key) => {
        const archive = await readChunkAsync(key);
        if (!archive || typeof archive !== "object") return;
        if ((journalSizes.get(key) || 0) >= IDLE_JOURNAL_BYTES) {
          try { prepare(); checkpoint(key, archive); } catch { /* journal still holds edits */ }
        }
        const summary = summarizeArchivedChat(archive);
        if (summary) {
          index.entries[key] = summary;
          indexDirty = true;
        }
      });
    }

    if (indexDirty) {
      try { prepare(); writeArchiveIndex(index); } catch { /* retry on next launch */ }
    }

    const { chunkKeys: _chunkKeys, ...state } = joinWorkspaceState(core, (key) => (
      chunks.has(key) ? chunks.get(key) : (index.entries[key] ?? null)
    ));
    foldIdleJournals(chunks);
    return state;
  }

  async function resolveArchiveKey({ botId, archiveId, key } = {}) {
    if (key) return key;
    if (!botId || !archiveId) return null;
    const direct = `bot/${botId}/archive/${archiveId}`;
    const index = await ensureArchiveIndexAsync();
    if (Object.hasOwn(index.entries, direct) && index.entries[direct]?.id === String(archiveId)) return direct;
    const bot = await readChunkAsync(`bot/${botId}`);
    const archiveKeys = Array.isArray(bot?.chatArchives) ? bot.chatArchives : [];
    if (archiveKeys.includes(direct)) return direct;
    for (const candidate of archiveKeys) {
      if (index.entries[candidate]?.id === String(archiveId)) return candidate;
      if (candidate.startsWith(`${direct}#`)) return candidate;
    }
    return existsSync(join(directory, chunkFile(direct))) ? direct : null;
  }

  /** Reads one closed chat's full messages from disk when the user opens or restores it. */
  async function loadArchive(request = {}) {
    const resolved = await resolveArchiveKey(request);
    if (!resolved) return null;
    const chunk = await readChunkAsync(resolved);
    if (!chunk || typeof chunk !== "object") return null;
    if ((journalSizes.get(resolved) || 0) >= IDLE_JOURNAL_BYTES) {
      try { prepare(); checkpoint(resolved, chunk); } catch { /* retry later */ }
    }
    return chunk;
  }

  /** Finds which closed chat contains `messageId` for a legacy branch link without hydrating every archive. */
  async function findArchiveByMessageId({ botId, messageId } = {}) {
    if (!botId || !messageId) return null;
    const bot = await readChunkAsync(`bot/${botId}`);
    const archiveKeys = Array.isArray(bot?.chatArchives) ? bot.chatArchives : [];
    const needle = JSON.stringify(String(messageId));
    const index = await ensureArchiveIndexAsync();
    for (const key of archiveKeys) {
      try {
        const text = await readFileAsync(join(directory, chunkFile(key)), "utf8");
        if (!text.includes(needle)) continue;
        const chunk = await readChunkAsync(key);
        if (Array.isArray(chunk?.messages) && chunk.messages.some((message) => message?.id === messageId)) {
          const summary = index.entries[key] || summarizeArchivedChat(chunk);
          return { id: chunk.id, archived: true, title: summary?.chatTitle || summary?.preview || "Empty chat" };
        }
      } catch {
        // Ignore unreadable archive files.
      }
    }
    return null;
  }

  /** Marks images deleted or restored in only the closed chats that reference them on disk. */
  async function updateArchiveImages({ urls = [], deleted = true } = {}) {
    const urlSet = new Set(Array.isArray(urls) ? urls : []);
    if (!urlSet.size) return { updated: 0 };
    prepare();
    const index = await ensureArchiveIndexAsync();
    const matchingKeys = [];
    for (const [key, summary] of Object.entries(index.entries)) {
      const refs = Array.isArray(summary?.imageRefs) ? summary.imageRefs : [];
      if (refs.some((ref) => ref && urlSet.has(ref.url))) matchingKeys.push(key);
    }
    let updated = 0;
    for (const key of matchingKeys) {
      const chunk = await readChunkAsync(key);
      if (!chunk || typeof chunk !== "object") continue;
      const next = markChatImagesDeleted(chunk, urlSet, deleted);
      if (next === chunk) continue;
      checkpoint(key, next, false);
      index.entries[key] = markChatImagesDeleted(index.entries[key], urlSet, deleted);
      updated += 1;
    }
    if (updated > 0) writeArchiveIndex(index);
    return { updated };
  }

  /** A chat stops growing its journal once it goes quiet, so the tail would be replayed on every launch. */
  function foldIdleJournals(chunks) {
    for (const [key, value] of chunks) {
      if (!value || (journalSizes.get(key) || 0) < IDLE_JOURNAL_BYTES) continue;
      try { checkpoint(key, value); }
      catch { return; } // The journal still holds these edits; the next load retries.
    }
  }

  /** Workspace preferences from the core file alone, so a setting never reads every saved chat. */
  async function loadPreferences() {
    return (await readJsonAsync(CORE_FILE))?.preferences || {};
  }

  /** Each bot's routines, without reading a single parked chat. */
  async function loadRoutines() {
    const core = await readJsonAsync(CORE_FILE);
    const bots = await mapConcurrent(core?.bots || [], CHUNK_READ_CONCURRENCY, readChunkAsync);
    return bots.filter(Boolean).map(({ routines }) => ({ routines }));
  }

  return {
    load,
    loadStartup,
    loadAsync,
    loadArchive,
    findArchiveByMessageId,
    updateArchiveImages,
    loadPreferences,
    loadRoutines,
    save,
  };
}
