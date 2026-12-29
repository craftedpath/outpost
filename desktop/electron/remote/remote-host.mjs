import { changes, deliver } from "./phone-push.mjs";
import {
  REMOTE_PROTOCOL_VERSION,
  base64UrlDecode,
  base64UrlEncode,
  createNoiseResponder,
  decodeJson,
  encodeJson,
  encodePairingLink,
  openFrame,
  parseRemoteThreadKey,
  relaySocketUrl,
  sealFrame,
} from "../../src/remoteProtocol.js";
import { diffThreadProjection } from "../../src/remoteThreadSync.js";
import { isTailscaleIpv4 } from "../../src/mobileConnection.js";
import { nodeRemoteCrypto } from "./node-crypto.mjs";

export const PAIRING_TTL_MS = 10 * 60_000;
const HEARTBEAT_MS = 25_000;
// Two renewal opportunities before ActivityKit marks the counts stale at five minutes.
const ACTIVITY_REFRESH_MS = 120_000;
const RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000];
const FLUSH_MS = 90;
const HANDSHAKE_TIMEOUT_MS = 10_000;
/** The relay closes a socket that sends a frame longer than this, which takes every phone offline. */
const RELAY_FRAME_CHARS = 1024 * 1024;
/**
 * The most JSON, in UTF-8 bytes, one message may hold. Encryption adds a tag
 * and base64 grows it by a third, so this leaves the sealed frame under the
 * relay's limit with room for its envelope.
 */
export const MAX_PAYLOAD_BYTES = 720_000;
const MAX_DEVICES = 8;
export const REMOTE_COMMANDS = new Set(["message.send", "run.stop", "prompt.answer", "thread.older", "thread.settings", "thread.image", "thread.rename", "thread.pin", "thread.unread", "thread.close", "thread.reopen", "thread.move", "thread.runOn", "thread.show", "thread.wake", "queue.hold", "queue.edit", "queue.remove", "queue.clear", "queue.front", "queue.send"]);
// Commands about the Mac or a folder rather than one chat, so they carry no chat key.
export const HOST_COMMANDS = new Set(["code.review","code.reviewed","thread.canvas", "phone.workspace", "permissions.set", "code.status", "code.diff", "code.commands", "code.run", "code.git"]);

function pairingCode(crypto) {
  // Unambiguous characters; the code only travels inside the QR image.
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return [...crypto.randomBytes(10)].map((byte) => alphabet[byte % alphabet.length]).join("");
}

function publicDevice(device, connections) {
  return {
    id: device.id,
    name: device.name || "iPhone",
    pairedAt: device.pairedAt || null,
    lastSeenAt: device.lastSeenAt || null,
    connected: connections.has(device.id),
    connection: connections.get(device.id),
  };
}

function jsonBytes(value) {
  return Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");
}

/** Cuts one message down to `limit` bytes: an agent turn's oldest work goes first, then the end of its text. */
function shrinkMessage(message, limit) {
  let next = message;
  while (jsonBytes(next) > limit && next.work?.groups?.length) {
    const groups = next.work.groups;
    next = { ...next, work: { ...next.work, groups: groups.slice(Math.ceil(groups.length / 2)) } };
  }
  while (jsonBytes(next) > limit && typeof next.text === "string" && next.text.length > 1) {
    next = { ...next, text: `${next.text.slice(0, Math.floor(next.text.length / 2))}\n\n…` };
  }
  return next;
}

/** The newest messages that fit in `budget` bytes, never fewer than one. */
function newestMessagesThatFit(messages, budget) {
  const kept = [];
  let remaining = budget;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const size = jsonBytes(messages[index]) + 1;
    if (size > remaining) break;
    remaining -= size;
    kept.unshift(messages[index]);
  }
  if (!kept.length && messages.length) kept.push(shrinkMessage(messages.at(-1), remaining));
  return kept;
}

/**
 * Drops the oldest messages from a snapshot until its frame fits the relay.
 * The phone can page older history back in with thread.older.
 */
export function fitThreadSnapshot(snapshot, limit = MAX_PAYLOAD_BYTES) {
  if (jsonBytes(snapshot) <= limit) return snapshot;
  const { messages = [], ...meta } = snapshot;
  const kept = newestMessagesThatFit(messages, limit - jsonBytes({ ...meta, hasOlder: true, messages: [] }));
  return { ...meta, messages: kept, hasOlder: true };
}

/** A page of older messages cut to one frame. The phone asks again for what was dropped. */
export function fitOlderPage(page, limit = MAX_PAYLOAD_BYTES) {
  if (!Array.isArray(page?.messages) || jsonBytes(page) <= limit) return page;
  return { ...page, messages: newestMessagesThatFit(page.messages, limit - 200), hasOlder: true };
}

/** The places list cut to one frame: previews go first, then each place's oldest threads. */
export function fitPlaces(places, limit = MAX_PAYLOAD_BYTES) {
  if (jsonBytes(places) <= limit) return places;
  let fitted = places.map((place) => ({ ...place, threads: (place.threads || []).map((thread) => ({ ...thread, preview: "" })) }));
  for (let cap = 200; cap >= 1 && jsonBytes(fitted) > limit; cap = Math.floor(cap / 2)) {
    fitted = fitted.map((place) => ({ ...place, threads: place.threads.slice(0, cap) }));
  }
  return fitted;
}

/**
 * Outpost Remote on the desktop: keeps the outbound relay connection, pairs
 * phones, runs one Noise session per connected phone, and syncs the threads
 * each phone subscribes to. The renderer owns chat state, so commands and
 * thread projections go through `renderer`.
 *
 * @param {{
 *   crypto?: object,
 *   settings: { read: () => object, write: (patch: object) => void },
 *   relayUrl: () => Promise<string> | string,
 *   hostName: () => string,
 *   WebSocketImpl: Function,
 *   renderer: { command: (command: object) => Promise<any>, setSubscriptions: (subscriptions: { active: boolean, keys: string[] }) => void },
 *   onStatus?: (status: object) => void,
 *   sendPush?: typeof deliver,
 *   now?: () => number,
 *   setTimer?: Function,
 *   clearTimer?: Function,
 *   log?: (event: string, details?: object) => void,
 * }} options
 */
export function createRemoteHost({
  crypto = nodeRemoteCrypto,
  settings,
  relayUrl,
  pairingUrl = null,
  directPort = () => 0,
  hostName,
  WebSocketImpl,
  WebSocketServerImpl = null,
  renderer,
  onStatus = () => {},
  sendPush = deliver,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  log = () => {},
}) {
  let socket = null;
  let directServer = null;
  let directListeningPort = 0;
  let directClientSeq = 0;
  /** @type {Map<string, any>} */
  const directClients = new Map();
  let relayState = "offline";
  let relayError = "";
  let reconnectAttempt = 0;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  let awaitingPong = false;
  let flushTimer = null;
  let stopped = true;
  let generation = 0;
  let pairing = null;
  let activityTimer = null;
  let refreshActivity = false;
  let latestPlaces = null;
  let latestCatalog = null;
  const latestThreads = new Map();
  /** @type {Map<string, any>} */
  const sessions = new Map();

  function state() {
    return settings.read() || {};
  }

  function ensureIdentity() {
    const current = state();
    if (current.hostId && current.hostSecret && current.staticPrivateKey && current.staticPublicKey) return current;
    const keys = crypto.generateKeyPair();
    const identity = {
      hostId: base64UrlEncode(crypto.randomBytes(16)),
      hostSecret: base64UrlEncode(crypto.randomBytes(32)),
      staticPrivateKey: base64UrlEncode(keys.privateKey),
      staticPublicKey: base64UrlEncode(keys.publicKey),
    };
    settings.write(identity);
    return { ...current, ...identity };
  }

  function staticKeyPair() {
    const current = state();
    return { privateKey: base64UrlDecode(current.staticPrivateKey), publicKey: base64UrlDecode(current.staticPublicKey) };
  }

  function devices() {
    return Array.isArray(state().devices) ? state().devices : [];
  }

  function status() {
    const connected = new Map();
    for (const session of sessions.values()) {
      if (session.phase === "open") connected.set(session.deviceId, session.connection || "relay");
    }
    const current = state();
    return {
      enabled: Boolean(current.enabled),
      relay: relayState,
      relayError,
      listeningPort: directListeningPort,
      devices: devices().map((device) => publicDevice(device, connected)),
      pairing: pairing && pairing.expiresAt > now() ? { link: pairing.link, expiresAt: pairing.expiresAt } : null,
    };
  }

  function emitStatus() {
    onStatus(status());
  }

  function setRelayState(next, error = "") {
    relayState = next;
    relayError = error;
    emitStatus();
  }

  function sendRelay(frame) {
    if (frame?.c && directClients.has(frame.c)) {
      const client = directClients.get(frame.c);
      if (frame.t === "close") {
        directClients.delete(frame.c);
        try { client.close(1000, "closed"); } catch { /* already closed */ }
        return true;
      }
      if (!client || client.readyState !== 1) return false;
      try {
        client.send(JSON.stringify({ t: frame.t, d: frame.d }));
        return true;
      } catch {
        return false;
      }
    }
    if (!socket || socket.readyState !== 1) return false;
    try {
      socket.send(JSON.stringify(frame));
      return true;
    } catch {
      return false;
    }
  }

  function sendToSession(session, value) {
    if (session.phase !== "open") return false;
    let data;
    try {
      data = sealFrame(session.transport, value);
    } catch (error) {
      log("remote.seal-failed", { error: error.message });
      closeSession(session.id);
      return false;
    }
    // Callers fit what they send. This keeps a miss from closing the relay socket for every phone.
    if (data.length + 100 > RELAY_FRAME_CHARS) {
      log("remote.frame-too-large", { chars: data.length, event: value?.event || "", key: value?.key || "", reply: typeof value?.id === "number" });
      return false;
    }
    return sendRelay({ t: "data", c: session.id, d: data });
  }

  /**
   * A phone that still holds the session from this Mac's last relay connection
   * never starts a handshake, so it would sit connected and hear nothing.
   * Closing its connection makes it reconnect and handshake again.
   */
  function awaitHandshake(connectionId) {
    const session = { id: connectionId, phase: "handshake" };
    sessions.set(connectionId, session);
    session.handshakeTimer = setTimer(() => {
      if (sessions.get(connectionId) !== session || session.phase !== "handshake") return;
      log("remote.handshake-timeout");
      closeSession(connectionId);
    }, HANDSHAKE_TIMEOUT_MS);
    return session;
  }

  function closeSession(connectionId, { notifyRelay = true } = {}) {
    const session = sessions.get(connectionId);
    sessions.delete(connectionId);
    if (session?.handshakeTimer) clearTimer(session.handshakeTimer);
    if (notifyRelay) sendRelay({ t: "close", c: connectionId });
    if (session?.phase === "open") {
      updateSubscriptions();
      emitStatus();
    }
  }

  function closeAllSessions() {
    const hadOpen = [...sessions.values()].some((session) => session.phase === "open");
    for (const session of sessions.values()) if (session.handshakeTimer) clearTimer(session.handshakeTimer);
    sessions.clear();
    if (hadOpen || stopped) {
      updateSubscriptions();
      emitStatus();
    }
  }

  function subscriptions() {
    const keys = new Set();
    let active = !stopped && devices().some(d=>d.phonePush);
    for (const session of sessions.values()) {
      if (session.phase !== "open") continue;
      active = true;
      for (const key of session.threads.keys()) keys.add(key);
    }
    return { active, keys: [...keys] };
  }

  function scheduleActivityRefresh() {
    if (stopped || !devices().some(device => device.phonePush?.activity)) {
      if (activityTimer !== null) clearTimer(activityTimer);
      activityTimer = null;
      refreshActivity = false;
      return;
    }
    if (activityTimer !== null) return;
    activityTimer = setTimer(() => {
      activityTimer = null;
      // Re-subscribing makes the renderer publish a fresh snapshot even when
      // no thread changed. Never renew stale counts from a frozen renderer.
      refreshActivity = true;
      updateSubscriptions();
    }, ACTIVITY_REFRESH_MS);
  }

  function updateSubscriptions() {
    scheduleActivityRefresh();
    const next = subscriptions();
    for (const key of [...latestThreads.keys()]) if (!next.keys.includes(key)) latestThreads.delete(key);
    if (!next.active) {
      latestPlaces = null;
      latestCatalog = null;
    }
    renderer.setSubscriptions(next);
  }

  function scheduleFlush() {
    if (flushTimer) return;
    flushTimer = setTimer(() => {
      flushTimer = null;
      flush();
    }, FLUSH_MS);
  }

  function flushSession(session) {
    if (session.phase !== "open") return;
    if (session.placesSubscribed && latestCatalog) {
      const catalogJson = JSON.stringify(latestCatalog);
      if (catalogJson !== session.lastCatalogJson) {
        session.lastCatalogJson = catalogJson;
        sendToSession(session, { event: "catalog", catalog: latestCatalog });
      }
    }
    if (session.placesSubscribed && latestPlaces) {
      const placesJson = JSON.stringify(latestPlaces);
      if (placesJson !== session.lastPlacesJson) {
        session.lastPlacesJson = placesJson;
        sendToSession(session, { event: "places", places: latestPlaces });
      }
    }
    for (const [key, previous] of session.threads) {
      const next = latestThreads.get(key);
      if (!next) continue;
      if (next.missing) {
        if (previous !== "missing") sendToSession(session, { event: "thread", key, missing: true });
        session.threads.set(key, "missing");
        continue;
      }
      if (!previous || previous === "missing") {
        const snapshot = fitThreadSnapshot(next);
        sendToSession(session, { event: "thread", key, snapshot });
        session.threads.set(key, snapshot);
        continue;
      }
      const patch = diffThreadProjection(previous, next);
      if (!patch) continue;
      const frame = { event: "thread", key, patch };
      if (jsonBytes(frame) > MAX_PAYLOAD_BYTES) {
        const snapshot = fitThreadSnapshot(next);
        sendToSession(session, { event: "thread", key, snapshot });
        session.threads.set(key, snapshot);
      } else {
        sendToSession(session, frame);
        session.threads.set(key, next);
      }
    }
  }

  function flush() {
    for (const session of sessions.values()) flushSession(session);
  }

  function reply(session, id, result) {
    const message = { id, ok: true, result: result ?? null };
    if (jsonBytes(message) > MAX_PAYLOAD_BYTES) {
      replyError(session, id, new Error("That is too large to send to your phone."));
      return;
    }
    sendToSession(session, message);
  }

  function replyError(session, id, error) {
    sendToSession(session, { id, ok: false, error: String(error?.message || error || "Outpost could not do that.") });
  }

  async function handleRequest(session, request) {
    const { id, method, params = {} } = request || {};
    if (typeof method !== "string") return;
    try {
      if (method === "phone.register") {
        const valid = value => typeof value==="string" && /^[a-f0-9]{32,512}$/.test(value) ? value : "";
        const token=valid(params.token);
        const activity=valid(params.activity);
        const watched=Array.isArray(params.watched)?params.watched.filter(v=>typeof v==="string" && v.length<256).slice(-100):[];
        const phonePush=token||activity ? {token,activity,watched}:null;
        if(JSON.stringify(devices().find(d=>d.id===session.deviceId)?.phonePush)!==JSON.stringify(phonePush)){
          settings.write({devices:devices().map(d=>d.id===session.deviceId?{...d,phonePush}:d)});
          updateSubscriptions();
        }
        reply(session,id,{registered:!!phonePush});
        return;
      }
      if (method === "hello") {
        reply(session, id, { protocol: REMOTE_PROTOCOL_VERSION, hostName: hostName(), deviceId: session.deviceId });
        return;
      }
      if (method === "places.subscribe") {
        session.placesSubscribed = true;
        session.lastPlacesJson = "";
        session.lastCatalogJson = "";
        updateSubscriptions();
        reply(session, id, { places: latestPlaces });
        if (latestPlaces || latestCatalog) flushSession(session);
        return;
      }
      if (method === "thread.subscribe") {
        if (!parseRemoteThreadKey(params.key)) throw new Error("Unknown chat.");
        session.threads.set(params.key, null);
        updateSubscriptions();
        reply(session, id, {});
        if (latestThreads.has(params.key)) flushSession(session);
        return;
      }
      if (method === "thread.unsubscribe") {
        session.threads.delete(params.key);
        updateSubscriptions();
        reply(session, id, {});
        return;
      }
      if (REMOTE_COMMANDS.has(method)) {
        if (!parseRemoteThreadKey(params.key)) throw new Error("Unknown chat.");
        const result = await renderer.command({ ...params, type: method, deviceId: session.deviceId });
        reply(session, id, method === "thread.older" ? fitOlderPage(result) : result);
        return;
      }
      if (HOST_COMMANDS.has(method)) {
        const result = await renderer.command({ ...params, type: method, deviceId: session.deviceId });
        reply(session, id, result);
        return;
      }
      throw new Error(`Outpost on this Mac does not support ${method}. Update Outpost.`);
    } catch (error) {
      log("remote.request-failed", { method, error: String(error?.message || error) });
      replyError(session, id, error);
    }
  }

  function authorizeDevice(remoteStaticPublicKey, payload) {
    const publicKey = base64UrlEncode(remoteStaticPublicKey);
    const known = devices().find((device) => device.publicKey === publicKey);
    if (known) return { device: known };
    const code = String(payload?.code || "");
    if (!code) return { error: "This phone is no longer paired with this Mac. Pair it again from Outpost Settings." };
    if (!pairing || pairing.expiresAt <= now() || code !== pairing.code) return { error: "This pairing code has expired. Show a new code in Outpost Settings on your Mac." };
    if (devices().length >= MAX_DEVICES) return { error: "Remove a paired device in Outpost Settings to add this one." };
    const device = {
      id: base64UrlEncode(crypto.randomBytes(9)),
      name: String(payload?.deviceName || "iPhone").slice(0, 60),
      publicKey,
      pairedAt: new Date(now()).toISOString(),
      lastSeenAt: null,
    };
    settings.write({ devices: [...devices(), device] });
    pairing = null;
    log("remote.device-paired", { deviceId: device.id });
    return { device, paired: true };
  }

  function handleHandshake(session, data) {
    const responder = createNoiseResponder({ crypto, staticKeyPair: staticKeyPair() });
    let read;
    try {
      read = responder.readMessage1(base64UrlDecode(data));
    } catch (error) {
      log("remote.handshake-rejected", { error: error.message });
      closeSession(session.id);
      return;
    }
    let payload = {};
    try {
      payload = decodeJson(read.payload);
    } catch {
      payload = {};
    }
    const authorized = authorizeDevice(read.remoteStaticPublicKey, payload);
    if (authorized.error) {
      const { message } = responder.writeMessage2(encodeJson({ ok: false, error: authorized.error }));
      sendRelay({ t: "data", c: session.id, d: base64UrlEncode(message) });
      closeSession(session.id);
      return;
    }
    const { message, transport } = responder.writeMessage2(encodeJson({
      ok: true,
      protocol: REMOTE_PROTOCOL_VERSION,
      hostName: hostName(),
      deviceId: authorized.device.id,
      paired: Boolean(authorized.paired),
    }));
    sendRelay({ t: "data", c: session.id, d: base64UrlEncode(message) });
    if (session.handshakeTimer) clearTimer(session.handshakeTimer);
    Object.assign(session, { handshakeTimer: null, phase: "open", transport, deviceId: authorized.device.id, threads: new Map(), placesSubscribed: false, lastPlacesJson: "" });
    settings.write({ devices: devices().map((device) => device.id === authorized.device.id ? { ...device, lastSeenAt: new Date(now()).toISOString() } : device) });
    updateSubscriptions();
    emitStatus();
  }

  function handleRelayFrame(raw) {
    let frame;
    try {
      frame = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (frame.t === "pong") {
      awaitingPong = false;
      return;
    }
    if (frame.t === "open" && typeof frame.c === "string") {
      const previous = sessions.get(frame.c);
      if (previous?.handshakeTimer) clearTimer(previous.handshakeTimer);
      awaitHandshake(frame.c);
      return;
    }
    if (frame.t === "close" && typeof frame.c === "string") {
      closeSession(frame.c, { notifyRelay: false });
      return;
    }
    if (frame.t !== "data" || typeof frame.c !== "string" || typeof frame.d !== "string") return;
    const session = sessions.get(frame.c) || awaitHandshake(frame.c);
    if (session.phase === "handshake") {
      handleHandshake(session, frame.d);
      return;
    }
    let request;
    try {
      request = openFrame(session.transport, frame.d);
    } catch (error) {
      log("remote.frame-rejected", { error: error.message });
      closeSession(session.id);
      return;
    }
    void handleRequest(session, request);
  }

  function clearHeartbeat() {
    if (heartbeatTimer) clearTimer(heartbeatTimer);
    heartbeatTimer = null;
    awaitingPong = false;
  }

  function startHeartbeat() {
    clearHeartbeat();
    const beat = () => {
      heartbeatTimer = setTimer(() => {
        if (awaitingPong) {
          log("remote.heartbeat-missed");
          try { socket?.terminate?.() ?? socket?.close(); } catch { /* already gone */ }
          return;
        }
        awaitingPong = true;
        sendRelay({ t: "ping" });
        beat();
      }, HEARTBEAT_MS);
    };
    beat();
  }

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return;
    const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
    reconnectAttempt += 1;
    reconnectTimer = setTimer(() => {
      reconnectTimer = null;
      void connect();
    }, delay + Math.floor(Math.random() * 400));
  }

  function stopDirectServer() {
    const server = directServer;
    directServer = null;
    directListeningPort = 0;
    for (const [clientId, client] of directClients) {
      directClients.delete(clientId);
      try { client.close(1000, "Outpost Remote stopped"); } catch { /* already closed */ }
    }
    if (server) {
      try { server.close(); } catch { /* already closed */ }
    }
  }

  function startDirectServer(identity, port) {
    if (!WebSocketServerImpl || directServer) return Boolean(directServer);
    const expectedPath = `/v1/hosts/${encodeURIComponent(identity.hostId)}/client`;
    let server;
    try {
      server = new WebSocketServerImpl({ host: "0.0.0.0", port });
    } catch (error) {
      setRelayState("offline", error?.message || "Could not start the local phone listener.");
      return false;
    }
    directServer = server;
    server.on("listening", () => {
      if (directServer !== server) return;
      const addr = typeof server.address === "function" ? server.address() : null;
      directListeningPort = typeof addr === "object" && addr?.port ? addr.port : port;
      setRelayState("connected");
    });
    server.on("error", (error) => {
      if (directServer !== server) return;
      directServer = null;
      directListeningPort = 0;
      setRelayState("offline", error?.message || "Local phone listener error.");
    });
    server.on("connection", (client, req) => {
      if (directServer !== server) {
        try { client.close(1001, "closed"); } catch {}
        return;
      }
      const pathname = String(req?.url || "").split("?")[0];
      if (pathname !== expectedPath) {
        try { client.close(4404, "Unknown host"); } catch {}
        return;
      }
      directClientSeq += 1;
      const clientId = `direct:${directClientSeq}`;
      directClients.set(clientId, client);
      try { client.send(JSON.stringify({ t: "host", online: true })); } catch {}
      awaitHandshake(clientId).connection = isTailscaleIpv4(req.socket?.localAddress) ? "tailscale" : "lan";
      client.on("message", (raw) => {
        if (directClients.get(clientId) !== client) return;
        let frame;
        try { frame = JSON.parse(String(raw)); } catch { return; }
        if (frame?.t === "ping") {
          try { client.send(JSON.stringify({ t: "pong" })); } catch {}
          return;
        }
        if (frame?.t === "data" && typeof frame.d === "string") {
          handleRelayFrame(JSON.stringify({ t: "data", c: clientId, d: frame.d }));
        }
      });
      client.on("close", () => {
        if (directClients.get(clientId) !== client) return;
        directClients.delete(clientId);
        closeSession(clientId, { notifyRelay: false });
      });
      client.on("error", () => {});
    });
    return true;
  }

  async function connect() {
    if (stopped || socket || directServer) return;
    const attempt = generation;
    const url = String(await relayUrl() || "").trim().replace(/\/+$/, "");
    const listenPort = Number(await directPort()) || 0;
    if (attempt !== generation || stopped || socket || directServer) return;
    const identity = ensureIdentity();
    if (!url) {
      if (WebSocketServerImpl && listenPort >= 0) {
        setRelayState("connecting");
        startDirectServer(identity, listenPort);
        return;
      }
      setRelayState("unconfigured");
      return;
    }
    setRelayState("connecting");
    let next;
    try {
      next = new WebSocketImpl(relaySocketUrl(url, identity.hostId, "host"), { headers: { Authorization: `Bearer ${identity.hostSecret}` } });
    } catch (error) {
      setRelayState("offline", error.message);
      scheduleReconnect();
      return;
    }
    socket = next;
    let refused = false;
    next.on("open", () => {
      if (socket !== next) return;
      reconnectAttempt = 0;
      setRelayState("connected");
      startHeartbeat();
    });
    next.on("message", (data) => {
      if (socket === next) handleRelayFrame(data);
    });
    next.on("unexpected-response", (_request, response) => {
      if (socket !== next) return;
      const code = response?.statusCode || 0;
      setRelayState("offline", code === 403 ? "Another Mac already uses this relay id." : `The relay refused the connection (${code}).`);
      // Listening here takes over from ws, so it never aborts the handshake or fires close on its own.
      refused = true;
      next.terminate();
    });
    next.on("error", (error) => {
      if (socket === next && !refused) relayError = error?.message || "Relay connection failed.";
    });
    next.on("close", () => {
      if (socket !== next) return;
      socket = null;
      clearHeartbeat();
      closeAllSessions();
      if (!stopped) {
        setRelayState(relayState === "offline" && relayError ? "offline" : "connecting", relayError);
        scheduleReconnect();
      }
    });
  }

  function disconnect() {
    generation += 1;
    pairing = null;
    if (reconnectTimer) clearTimer(reconnectTimer);
    reconnectTimer = null;
    clearHeartbeat();
    const current = socket;
    socket = null;
    stopDirectServer();
    closeAllSessions();
    try { current?.close(1000, "Outpost Remote turned off"); } catch { /* already closed */ }
  }

  function setEnabled(enabled) {
    settings.write({ enabled: Boolean(enabled) });
    if (enabled) {
      ensureIdentity();
      stopped = false;
      if(devices().some(d=>d.phonePush))updateSubscriptions();
      void connect();
    } else {
      stopped = true;
      pairing = null;
      disconnect();
      setRelayState("offline");
    }
    return status();
  }

  return {
    status,

    start() {
      if (!state().enabled) {
        setRelayState("offline");
        return;
      }
      stopped = false;
      if(devices().some(d=>d.phonePush))updateSubscriptions();
      void connect();
    },

    stop() {
      stopped = true;
      disconnect();
      setRelayState("offline");
    },

    /** Re-reads the relay URL, for after the relay is deployed or changed. */
    restart() {
      relayState = state().enabled ? "connecting" : "offline";
      relayError = "";
      disconnect();
      emitStatus();
      reconnectAttempt = 0;
      if (state().enabled) {
        stopped = false;
        void connect();
      }
    },

    setEnabled,

    async createPairing() {
      if (!state().enabled) setEnabled(true);
      const identity = ensureIdentity();
      const url = String((pairingUrl ? await pairingUrl({ listeningPort: directListeningPort }) : await relayUrl()) || "").trim().replace(/\/+$/, "");
      if (!url) throw new Error("Set your Mac's Wi-Fi, Tailscale, or self-hosted relay address in Mobile settings first.");
      const code = pairingCode(crypto);
      pairing = {
        code,
        expiresAt: now() + PAIRING_TTL_MS,
        link: encodePairingLink({ relayUrl: url, hostId: identity.hostId, hostKey: identity.staticPublicKey, code, name: hostName() }),
      };
      emitStatus();
      return { link: pairing.link, expiresAt: pairing.expiresAt };
    },

    cancelPairing() {
      pairing = null;
      emitStatus();
    },

    revokeDevice(deviceId) {
      settings.write({ devices: devices().filter((device) => device.id !== deviceId) });
      for (const session of [...sessions.values()]) {
        if (session.deviceId === deviceId) closeSession(session.id);
      }
      updateSubscriptions();
      emitStatus();
      return status();
    },

    /** Thread and place projections from the renderer. */
    publish({ places, threads, catalog } = {}) {
      if (places) {
        const next = fitPlaces(places);
        const refresh = refreshActivity || !latestPlaces;
        refreshActivity = false;
        if (!stopped) for (const device of devices()) {
          if (!device.phonePush) continue;
          const events = changes(latestPlaces, next, device.phonePush, state().hostId, Math.floor(now() / 1000), refresh);
          for (const event of events) {
            void sendPush(event).then(status => {
              if (status !== 200) log("remote.push-failed", { status });
              // Keep a failed end registered so the next refresh can retry it.
              const retire = status === 410 || (status === 200 && event.payload.aps.event === "end");
              if (!event.finished && !retire) return;
              settings.write({ devices: devices().map(current => {
                if (current.id !== device.id || !current.phonePush) return current;
                const push = { ...current.phonePush };
                if (event.finished) push.watched = push.watched.filter(id => id !== event.finished);
                const field = event.activity ? "activity" : "token";
                if (retire && push[field] === event.token) push[field] = "";
                return { ...current, phonePush: push.activity || push.token ? push : null };
              }) });
              updateSubscriptions();
            }).catch(() => log("remote.push-unavailable", {}));
          }
        }
        latestPlaces = next;
      }
      if (catalog) latestCatalog = catalog;
      for (const [key, thread] of Object.entries(threads || {})) latestThreads.set(key, thread || { missing: true });
      scheduleFlush();
    },

    subscriptions,

    /** Test seam: feed a relay frame as if it arrived on the socket. */
    _receive: handleRelayFrame,
  };
}
