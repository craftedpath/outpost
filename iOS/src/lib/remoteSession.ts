import {
  REMOTE_PROTOCOL_VERSION,
  base64UrlDecode,
  base64UrlEncode,
  createNoiseInitiator,
  decodeJson,
  encodeJson,
  openFrame,
  relaySocketUrl,
  sealFrame,
} from "./protocol";
import type { RemoteCrypto } from "./nobleCrypto";

const HEARTBEAT_MS = 20_000;
const PONG_TIMEOUT_MS = 8_000;
const HANDSHAKE_TIMEOUT_MS = 12_000;
const REQUEST_TIMEOUT_MS = 25_000;

export type SessionPhase = "connecting" | "mac-offline" | "handshaking" | "open" | "closed";

export type SessionHost = {
  id: string;
  relayUrl: string;
  hostKey: string;
  phonePrivateKey: string;
  phonePublicKey: string;
};

export type HandshakeResult = { ok: true; protocol: number; hostName: string; deviceId: string; paired: boolean } | { ok: false; error: string };

type SocketLike = {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event?: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event?: unknown) => void) | null;
  onerror: ((event?: unknown) => void) | null;
};

type Timers = {
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

type Options = {
  host: SessionHost;
  crypto: RemoteCrypto;
  WebSocketImpl: new (url: string) => SocketLike;
  deviceName: string;
  appVersion?: string;
  code?: string;
  timers?: Timers;
  onPhase: (phase: SessionPhase, detail?: string) => void;
  onHandshake: (result: HandshakeResult) => void;
  onEvent: (message: any) => void;
};

/**
 * One connection from the phone to its Mac through the relay. It runs the
 * Noise IK handshake whenever the Mac comes online, then carries encrypted
 * requests and events. Reconnecting is the caller's job: a closed session is
 * done, and the caller makes a new one.
 */
export function createRemoteSession({
  host,
  crypto,
  WebSocketImpl,
  deviceName,
  appVersion = "1.0.0",
  code = "",
  timers = { setTimeout: (callback, ms) => setTimeout(callback, ms), clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) },
  onPhase,
  onHandshake,
  onEvent,
}: Options) {
  let socket: SocketLike | null = null;
  let phase: SessionPhase = "connecting";
  let transport: { encrypt: (bytes: Uint8Array) => Uint8Array; decrypt: (bytes: Uint8Array) => Uint8Array } | null = null;
  let initiator: ReturnType<typeof createNoiseInitiator> | null = null;
  let pairingCode = code;
  let nextId = 1;
  let heartbeat: unknown = null;
  let pongTimer: unknown = null;
  let handshakeTimer: unknown = null;
  /** Handshakes replaced before their answer came. An answer that fails to read may belong to one of them. */
  let supersededHandshakes = 0;
  const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: unknown }>();
  const staticKeyPair = { privateKey: base64UrlDecode(host.phonePrivateKey), publicKey: base64UrlDecode(host.phonePublicKey) };
  const hostKey = base64UrlDecode(host.hostKey);

  function setPhase(next: SessionPhase, detail?: string) {
    if (phase === next && !detail) return;
    phase = next;
    onPhase(next, detail);
  }

  function sendFrame(frame: object) {
    try {
      socket?.send(JSON.stringify(frame));
    } catch {
      // The close handler cleans up.
    }
  }

  function failPending(message: string) {
    for (const [id, request] of pending) {
      timers.clearTimeout(request.timer);
      request.reject(new Error(message));
      pending.delete(id);
    }
  }

  function startHandshake() {
    if (phase === "handshaking" && initiator) supersededHandshakes += 1;
    transport = null;
    initiator = createNoiseInitiator({ crypto, staticKeyPair, remoteStaticPublicKey: hostKey });
    const payload = { protocol: REMOTE_PROTOCOL_VERSION, deviceName, app: appVersion, ...(pairingCode ? { code: pairingCode } : {}) };
    sendFrame({ t: "data", d: base64UrlEncode(initiator.writeMessage1(encodeJson(payload))) });
    setPhase("handshaking");
    timers.clearTimeout(handshakeTimer);
    handshakeTimer = timers.setTimeout(() => {
      if (phase === "handshaking") close("Your Mac did not answer.");
    }, HANDSHAKE_TIMEOUT_MS);
  }

  function finishHandshake(data: string) {
    timers.clearTimeout(handshakeTimer);
    let result: HandshakeResult;
    try {
      const done = initiator!.readMessage2(base64UrlDecode(data));
      result = decodeJson(done.payload);
      if (result.ok) transport = done.transport;
    } catch {
      if (supersededHandshakes > 0) {
        // The Mac answered a handshake this one replaced, which says nothing about its key. Start clean.
        close("The connection to your Mac was interrupted.");
        return;
      }
      result = { ok: false, error: "This Mac's key does not match. Pair again from Outpost Settings." };
    }
    supersededHandshakes = 0;
    initiator = null;
    onHandshake(result);
    if (!result.ok) {
      close(result.error, { final: true });
      return;
    }
    // A pairing code works once; later handshakes after the Mac restarts use the paired key.
    pairingCode = "";
    setPhase("open");
  }

  function handleEvent(data: string) {
    let message: any;
    try {
      message = openFrame(transport, data);
    } catch {
      close("The connection to your Mac was interrupted.");
      return;
    }
    if (typeof message?.id === "number" && pending.has(message.id)) {
      const request = pending.get(message.id)!;
      pending.delete(message.id);
      timers.clearTimeout(request.timer);
      if (message.ok) request.resolve(message.result);
      else request.reject(new Error(message.error || "Outpost could not do that."));
      return;
    }
    onEvent(message);
  }

  function handleFrame(raw: unknown) {
    let frame: any;
    try {
      frame = JSON.parse(String(raw));
    } catch {
      return;
    }
    // Any frame proves the relay is alive. A pong can sit behind image replies still being decrypted.
    timers.clearTimeout(pongTimer);
    pongTimer = null;
    if (frame.t === "pong") return;
    if (frame.t === "host") {
      if (frame.online) {
        // The relay says this once per Mac connection. A Mac that reconnected has dropped the
        // old session without the relay ever reporting it offline, so every online starts a new one.
        if (phase === "open") failPending("Your Mac reconnected.");
        startHandshake();
      } else {
        // The Mac's session ends with its connection; the next online starts a fresh handshake.
        transport = null;
        failPending("Your Mac went offline.");
        setPhase("mac-offline");
      }
      return;
    }
    if (frame.t !== "data" || typeof frame.d !== "string") return;
    if (phase === "handshaking" && initiator) finishHandshake(frame.d);
    else if (phase === "open" && transport) handleEvent(frame.d);
  }

  function scheduleHeartbeat() {
    timers.clearTimeout(heartbeat);
    heartbeat = timers.setTimeout(() => {
      sendFrame({ t: "ping" });
      timers.clearTimeout(pongTimer);
      pongTimer = timers.setTimeout(() => close("Lost the connection to your Mac."), PONG_TIMEOUT_MS);
      scheduleHeartbeat();
    }, HEARTBEAT_MS);
  }

  let closedReason = "";
  let finalClose = false;

  function close(reason = "", { final = false } = {}) {
    if (phase === "closed") return;
    closedReason = reason;
    finalClose = final;
    timers.clearTimeout(heartbeat);
    timers.clearTimeout(pongTimer);
    timers.clearTimeout(handshakeTimer);
    failPending(reason || "Disconnected from your Mac.");
    const current = socket;
    socket = null;
    transport = null;
    phase = "closed";
    try {
      current?.close(1000, "closing");
    } catch {
      // Already closed.
    }
    onPhase("closed", reason);
  }

  return {
    connect() {
      setPhase("connecting");
      const next = new WebSocketImpl(relaySocketUrl(host.relayUrl, host.id, "client"));
      socket = next;
      next.onopen = () => scheduleHeartbeat();
      next.onmessage = (event) => {
        if (socket === next) handleFrame(event.data);
      };
      next.onclose = () => {
        if (socket === next) close(closedReason || "Disconnected from your Mac.");
      };
      next.onerror = () => {};
    },

    close: (reason?: string) => close(reason),

    get phase() {
      return phase;
    },

    get final() {
      return finalClose;
    },

    /** Pings the relay now, for a socket that may have died while the app was suspended. */
    checkRelay() {
      if (phase === "closed" || !socket) return;
      sendFrame({ t: "ping" });
      timers.clearTimeout(pongTimer);
      pongTimer = timers.setTimeout(() => close("Lost the connection to your Mac."), PONG_TIMEOUT_MS);
    },

    request<T = any>(method: string, params: object = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
      if (phase !== "open" || !transport) return Promise.reject(new Error("Not connected to your Mac."));
      const id = nextId;
      nextId += 1;
      return new Promise<T>((resolve, reject) => {
        const timer = timers.setTimeout(() => {
          pending.delete(id);
          reject(new Error("Your Mac took too long to answer."));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        sendFrame({ t: "data", d: sealFrame(transport, { id, method, params }) });
      });
    },
  };
}

export type RemoteSession = ReturnType<typeof createRemoteSession>;
