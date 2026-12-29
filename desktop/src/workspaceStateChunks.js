import { workspaceMessagePatch } from "./workspaceMessagePatches.js";

export const WORKSPACE_DELTA_FORMAT = "orbit-workspace-delta";

const CHAT_COLLECTIONS = [
  { field: "previousChats", segment: "parked" },
  { field: "chatArchives", segment: "archive" },
];

function uniqueKey(base, taken) {
  let key = base;
  for (let copy = 2; taken.has(key); copy += 1) key = `${base}#${copy}`;
  taken.add(key);
  return key;
}

/**
 * Splits a workspace snapshot into a small core plus one chunk per bot and per
 * parked or archived chat, so a save only rewrites the chats that changed.
 * `source` is the snapshot object a chunk came from; the renderer compares it
 * by identity because conversations are replaced, never mutated.
 *
 * @returns {{ core: object, chunks: Array<{ key: string, value: object, source: object }> }}
 */
export function splitWorkspaceState(state = {}) {
  const taken = new Set();
  const chunks = [];
  const botKeys = [];
  for (const bot of Array.isArray(state?.bots) ? state.bots : []) {
    if (!bot || typeof bot !== "object") continue;
    const botKey = uniqueKey(`bot/${bot.id ?? ""}`, taken);
    const value = { ...bot };
    for (const { field, segment } of CHAT_COLLECTIONS) {
      if (!Array.isArray(bot[field])) continue;
      value[field] = bot[field].map((chat) => {
        const key = uniqueKey(`${botKey}/${segment}/${chat?.id ?? ""}`, taken);
        chunks.push({ key, value: chat, source: chat });
        return key;
      });
    }
    chunks.push({ key: botKey, value, source: bot });
    botKeys.push(botKey);
  }
  return { core: { ...state, bots: botKeys }, chunks };
}

/**
 * Rebuilds a snapshot from `splitWorkspaceState` output. A bot or chat whose
 * chunk cannot be read is dropped instead of failing the whole workspace.
 */
export function joinWorkspaceState(core, readChunk) {
  if (!core || typeof core !== "object") return null;
  const bots = [];
  for (const botKey of Array.isArray(core.bots) ? core.bots : []) {
    const bot = readChunk(botKey);
    if (!bot || typeof bot !== "object") continue;
    const restored = { ...bot };
    for (const { field } of CHAT_COLLECTIONS) {
      if (!Array.isArray(bot[field])) continue;
      restored[field] = bot[field].map((key) => readChunk(key)).filter((chat) => chat && typeof chat === "object");
    }
    bots.push(restored);
  }
  return { ...core, bots };
}

export function workspaceChunkKeys(core) {
  return Array.isArray(core?.chunkKeys) ? core.chunkKeys : [];
}

/**
 * Tracks which chunk sources the main process already holds and produces the
 * next save as a delta. `reset()` makes the next delta carry every chunk, and
 * `seed()` marks a snapshot read from disk as already held.
 */
export function createWorkspaceDeltaTracker({ incrementalMessages = false } = {}) {
  let sent = new Map();

  return {
    next(state, { fullOrder = false } = {}) {
      const { core, chunks } = splitWorkspaceState(state);
      const changed = {};
      const messagePatches = {};
      const current = new Map();
      for (const chunk of chunks) {
        current.set(chunk.key, chunk.source);
        if (sent.get(chunk.key) !== chunk.source) {
          if (incrementalMessages && chunk.value?.archivedSummary !== true && Array.isArray(chunk.value.messages)) {
            const { messages, ...metadata } = chunk.value;
            changed[chunk.key] = metadata;
            messagePatches[chunk.key] = workspaceMessagePatch(sent.get(chunk.key)?.messages, messages, { fullOrder });
          } else {
            changed[chunk.key] = chunk.value;
          }
        }
      }
      const delta = {
        format: WORKSPACE_DELTA_FORMAT,
        core: { ...core, chunkKeys: [...current.keys()] },
        chunks: changed,
        ...(incrementalMessages ? { messagePatches } : {}),
      };
      return { delta, commit: () => { sent = current; } };
    },
    seed(state) {
      sent = new Map(splitWorkspaceState(state).chunks.map((chunk) => [chunk.key, chunk.source]));
    },
    reset() {
      sent = new Map();
    },
  };
}
