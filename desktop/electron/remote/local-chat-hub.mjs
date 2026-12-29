import { parseRemoteThreadKey } from "../../src/remoteProtocol.js";
import { diffThreadProjection } from "../../src/remoteThreadSync.js";
import { REMOTE_COMMANDS } from "./remote-host.mjs";

const FLUSH_MS = 60;
const MAX_CLIENTS = 8;

/**
 * Outpost's chats for clients on this Mac, such as the Chrome extension's side
 * panel. It speaks the iPhone protocol (places, catalog, thread snapshots and
 * patches, and the same commands) without the relay or encryption, because
 * the transport is already a token-checked loopback connection.
 *
 * Each client gets `send(frame)` calls; the hub never holds a socket itself.
 * `onSubscriptions` reports what the renderer should project for all clients.
 */
export function createLocalChatHub({ command, onSubscriptions = () => {}, deviceId = "chrome", setTimer = setTimeout, clearTimer = clearTimeout, log = () => {} }) {
  /** @type {Map<string, { send: Function, places: boolean, threads: Map<string, any>, lastPlacesJson: string, lastCatalogJson: string }>} */
  const clients = new Map();
  const latestThreads = new Map();
  let latestPlaces = null;
  let latestCatalog = null;
  let flushTimer = null;
  let nextId = 1;

  function subscriptions() {
    const keys = new Set();
    for (const client of clients.values()) for (const key of client.threads.keys()) keys.add(key);
    return { active: clients.size > 0, keys: [...keys] };
  }

  function updateSubscriptions() {
    const next = subscriptions();
    for (const key of [...latestThreads.keys()]) if (!next.keys.includes(key)) latestThreads.delete(key);
    if (!next.active) {
      latestPlaces = null;
      latestCatalog = null;
    }
    onSubscriptions(next);
  }

  function flushClient(client) {
    if (client.places && latestCatalog) {
      const json = JSON.stringify(latestCatalog);
      if (json !== client.lastCatalogJson) {
        client.lastCatalogJson = json;
        client.send({ event: "catalog", catalog: latestCatalog });
      }
    }
    if (client.places && latestPlaces) {
      const json = JSON.stringify(latestPlaces);
      if (json !== client.lastPlacesJson) {
        client.lastPlacesJson = json;
        client.send({ event: "places", places: latestPlaces });
      }
    }
    for (const [key, previous] of client.threads) {
      const next = latestThreads.get(key);
      if (!next) continue;
      if (next.missing) {
        if (previous !== "missing") client.send({ event: "thread", key, missing: true });
        client.threads.set(key, "missing");
        continue;
      }
      if (!previous || previous === "missing") {
        client.send({ event: "thread", key, snapshot: next });
        client.threads.set(key, next);
        continue;
      }
      const patch = diffThreadProjection(previous, next);
      if (!patch) continue;
      client.send({ event: "thread", key, patch });
      client.threads.set(key, next);
    }
  }

  function flush() {
    for (const client of clients.values()) {
      try {
        flushClient(client);
      } catch (error) {
        log("local-chat.flush-failed", { error: String(error?.message || error) });
      }
    }
  }

  function scheduleFlush() {
    if (flushTimer) return;
    flushTimer = setTimer(() => {
      flushTimer = null;
      flush();
    }, FLUSH_MS);
  }

  return {
    /** Adds a client and returns its id. The oldest client goes when the limit is reached. */
    connect(send) {
      if (clients.size >= MAX_CLIENTS) {
        const [oldest] = clients.keys();
        clients.get(oldest)?.send({ event: "closed", reason: "Another Outpost panel opened." });
        clients.delete(oldest);
      }
      const id = `local-${nextId++}`;
      clients.set(id, { send, places: false, threads: new Map(), lastPlacesJson: "", lastCatalogJson: "" });
      updateSubscriptions();
      return id;
    },

    disconnect(id) {
      if (!clients.delete(id)) return;
      updateSubscriptions();
    },

    /** One request from a client: subscribe calls are answered here, commands go to the renderer. */
    async request(id, method, params = {}) {
      const client = clients.get(id);
      if (!client) throw new Error("Outpost panel disconnected. Reopen it.");
      if (method === "places.subscribe") {
        client.places = true;
        client.lastPlacesJson = "";
        client.lastCatalogJson = "";
        updateSubscriptions();
        scheduleFlush();
        return { places: latestPlaces, catalog: latestCatalog };
      }
      if (method === "thread.subscribe") {
        if (!parseRemoteThreadKey(params.key)) throw new Error("Unknown chat.");
        client.threads.set(params.key, null);
        updateSubscriptions();
        if (latestThreads.has(params.key)) scheduleFlush();
        return {};
      }
      if (method === "thread.unsubscribe") {
        client.threads.delete(params.key);
        updateSubscriptions();
        return {};
      }
      if (REMOTE_COMMANDS.has(method)) {
        if (!parseRemoteThreadKey(params.key)) throw new Error("Unknown chat.");
        return command({ ...params, type: method, deviceId });
      }
      throw new Error(`Outpost does not support ${method} from Chrome.`);
    },

    /** Projections from the renderer, the same updates the phone host receives. */
    publish({ places, threads, catalog } = {}) {
      if (!clients.size) return;
      if (places) latestPlaces = places;
      if (catalog) latestCatalog = catalog;
      for (const [key, thread] of Object.entries(threads || {})) latestThreads.set(key, thread || { missing: true });
      scheduleFlush();
    },

    subscriptions,

    close() {
      if (flushTimer) clearTimer(flushTimer);
      flushTimer = null;
      for (const client of clients.values()) client.send({ event: "closed", reason: "Outpost closed." });
      clients.clear();
      updateSubscriptions();
    },
  };
}
