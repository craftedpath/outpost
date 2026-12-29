/**
 * Outpost Remote relay.
 *
 * One Durable Object per paired desktop ("host"). The desktop holds an
 * outbound WebSocket to its object and phones connect to the same object, so
 * neither side opens a port. The relay never sees plaintext: every `d` field
 * is a Noise transport frame the phone and desktop encrypt end to end. It only
 * routes frames between the host socket and each client socket.
 *
 * Sockets use the WebSocket Hibernation API (`ctx.acceptWebSocket`), so an
 * idle desktop connection costs no duration. Heartbeats are answered by
 * `setWebSocketAutoResponse` without waking the object.
 */

const HOST_ID_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;
const ROUTE_PATTERN = /^\/v1\/hosts\/([^/]+)\/(host|client)$/;
const MAX_FRAME_CHARS = 1024 * 1024;
const MAX_CLIENTS = 8;
const HOST_TAG = "host";
const CLIENT_TAG = "client";
const HEARTBEAT_REQUEST = '{"t":"ping"}';
const HEARTBEAT_RESPONSE = '{"t":"pong"}';
const SECRET_HASH_KEY = "hostSecretHash";

function plain(text, status) {
  return new Response(text, { status, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
}

async function sha256Hex(value) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value || ""))));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sameText(left, right) {
  const a = String(left || "");
  const b = String(right || "");
  let difference = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) difference |= (a.charCodeAt(index) || 0) ^ (b.charCodeAt(index) || 0);
  return difference === 0;
}

function bearerToken(request) {
  const header = request.headers.get("Authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

function safeSend(socket, payload) {
  try {
    socket.send(typeof payload === "string" ? payload : JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

const OPEN = 1;

function openSockets(sockets) {
  return sockets.filter((socket) => socket.readyState === undefined || socket.readyState === OPEN);
}

function safeClose(socket, code, reason) {
  try {
    socket.close(code, reason);
  } catch {
    // Already closed.
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return plain("ok", 200);
    const route = url.pathname.match(ROUTE_PATTERN);
    if (!route || !HOST_ID_PATTERN.test(route[1])) return plain("Not found", 404);
    if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") return plain("Expected a WebSocket upgrade.", 426);
    if (env.CONNECT_RATE_LIMITER) {
      const key = request.headers.get("CF-Connecting-IP") || "unknown";
      const { success } = await env.CONNECT_RATE_LIMITER.limit({ key });
      if (!success) return plain("Too many connection attempts.", 429);
    }
    const id = env.RELAY_HOSTS.idFromName(route[1]);
    return env.RELAY_HOSTS.get(id).fetch(request);
  },
};

export class RelayHost {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_REQUEST, HEARTBEAT_RESPONSE));
  }

  /** The newest open host socket. A replaced one can linger while its close completes. */
  hostSocket() {
    return openSockets(this.ctx.getWebSockets(HOST_TAG))
      .sort((left, right) => (right.deserializeAttachment()?.since || 0) - (left.deserializeAttachment()?.since || 0))[0] || null;
  }

  clientSockets() {
    return openSockets(this.ctx.getWebSockets(CLIENT_TAG));
  }

  clientSocket(connectionId) {
    return openSockets(this.ctx.getWebSockets(`${CLIENT_TAG}:${connectionId}`))[0] || null;
  }

  async fetch(request) {
    const role = new URL(request.url).pathname.endsWith("/host") ? HOST_TAG : CLIENT_TAG;
    if (role === HOST_TAG) {
      const secret = bearerToken(request);
      if (secret.length < 32) return plain("Missing host credential.", 401);
      const presented = await sha256Hex(secret);
      const stored = await this.ctx.storage.get(SECRET_HASH_KEY);
      // The first desktop to connect claims this host id; later ones must hold the same secret.
      if (!stored) await this.ctx.storage.put(SECRET_HASH_KEY, presented);
      else if (!sameText(stored, presented)) return plain("Wrong host credential.", 403);
    } else if (this.clientSockets().length >= MAX_CLIENTS) {
      return plain("Too many devices are connected to this Mac.", 503);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    if (role === HOST_TAG) {
      for (const previous of this.ctx.getWebSockets(HOST_TAG)) safeClose(previous, 4001, "Replaced by a newer connection");
      this.ctx.acceptWebSocket(server, [HOST_TAG]);
      server.serializeAttachment({ role: HOST_TAG, since: Date.now() });
      for (const socket of this.clientSockets()) {
        const { connectionId } = socket.deserializeAttachment() || {};
        safeSend(socket, { t: "host", online: true });
        if (connectionId) safeSend(server, { t: "open", c: connectionId });
      }
    } else {
      const connectionId = crypto.randomUUID();
      this.ctx.acceptWebSocket(server, [CLIENT_TAG, `${CLIENT_TAG}:${connectionId}`]);
      server.serializeAttachment({ role: CLIENT_TAG, connectionId });
      const host = this.hostSocket();
      safeSend(server, { t: "host", online: Boolean(host) });
      if (host) safeSend(host, { t: "open", c: connectionId });
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket, message) {
    if (typeof message !== "string") {
      safeClose(socket, 1003, "Text frames only");
      return;
    }
    if (message.length > MAX_FRAME_CHARS) {
      safeClose(socket, 1009, "Frame too large");
      return;
    }
    let frame;
    try {
      frame = JSON.parse(message);
    } catch {
      return;
    }
    const { role, connectionId } = socket.deserializeAttachment() || {};
    if (role === CLIENT_TAG) {
      if (frame?.t !== "data" || typeof frame.d !== "string") return;
      const host = this.hostSocket();
      if (!host) {
        safeSend(socket, { t: "host", online: false });
        return;
      }
      safeSend(host, { t: "data", c: connectionId, d: frame.d });
      return;
    }
    if (role !== HOST_TAG || typeof frame?.c !== "string") return;
    const target = this.clientSocket(frame.c);
    if (!target) {
      if (frame.t === "data") safeSend(socket, { t: "close", c: frame.c });
      return;
    }
    if (frame.t === "data" && typeof frame.d === "string") safeSend(target, { t: "data", d: frame.d });
    else if (frame.t === "close") safeClose(target, 4000, "Closed by your Mac");
  }

  async webSocketClose(socket, code, reason) {
    this.dropSocket(socket);
    safeClose(socket, code === 1005 ? 1000 : code, reason);
  }

  async webSocketError(socket) {
    this.dropSocket(socket);
  }

  dropSocket(socket) {
    const { role, connectionId } = socket.deserializeAttachment() || {};
    if (role === HOST_TAG) {
      // A replaced host leaves a newer host socket behind; only report offline when none is left.
      if (openSockets(this.ctx.getWebSockets(HOST_TAG)).some((candidate) => candidate !== socket)) return;
      for (const client of this.clientSockets()) safeSend(client, { t: "host", online: false });
    } else if (role === CLIENT_TAG && connectionId) {
      const host = this.hostSocket();
      if (host) safeSend(host, { t: "close", c: connectionId });
    }
  }
}
