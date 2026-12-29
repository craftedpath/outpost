import test from "node:test";
import assert from "node:assert/strict";
import worker, { RelayHost } from "../relay-worker/index.js";

class FakeSocket {
  sent = [];
  readyState = 1;
  attachment = null;
  closed = null;
  send(message) {
    if (this.readyState !== 1) throw new Error("closed");
    this.sent.push(JSON.parse(message));
  }
  close(code, reason) {
    this.readyState = 3;
    this.closed = { code, reason };
  }
  serializeAttachment(value) { this.attachment = structuredClone(value); }
  deserializeAttachment() { return this.attachment; }
}

class FakeUpgradeResponse {
  constructor(body, init = {}) {
    this.status = init.status;
    this.webSocket = init.webSocket;
    this.body = body;
  }
}

globalThis.WebSocketPair = class {
  constructor() {
    this[0] = new FakeSocket();
    this[1] = new FakeSocket();
  }
};
globalThis.WebSocketRequestResponsePair = class {
  constructor(request, response) {
    this.request = request;
    this.response = response;
  }
};

function fakeContext() {
  const accepted = [];
  const storage = new Map();
  return {
    accepted,
    autoResponse: null,
    acceptWebSocket(socket, tags) { accepted.push({ socket, tags }); },
    getWebSockets(tag) { return accepted.filter((entry) => !tag || entry.tags.includes(tag)).map((entry) => entry.socket); },
    setWebSocketAutoResponse(pair) { this.autoResponse = pair; },
    storage: {
      get: async (key) => storage.get(key),
      put: async (key, value) => { storage.set(key, value); },
    },
  };
}

const HOST_SECRET = "s".repeat(43);

async function connect(relay, role, { secret = HOST_SECRET } = {}) {
  const originalResponse = globalThis.Response;
  globalThis.Response = FakeUpgradeResponse;
  try {
    const headers = new Headers({ Upgrade: "websocket" });
    if (role === "host" && secret) headers.set("Authorization", `Bearer ${secret}`);
    const response = await relay.fetch(new Request(`https://relay.test/v1/hosts/AbCdEfGhIjKlMnOpQrStUv/${role}`, { headers }));
    if (response.status !== 101) return { response };
    const server = relay.ctx.accepted.at(-1).socket;
    return { response, server };
  } finally {
    globalThis.Response = originalResponse;
  }
}

test("heartbeats are answered without waking the object", () => {
  const ctx = fakeContext();
  new RelayHost(ctx, {});
  assert.equal(ctx.autoResponse.request, '{"t":"ping"}');
  assert.equal(ctx.autoResponse.response, '{"t":"pong"}');
});

test("the first desktop claims a host id and later ones need the same secret", async () => {
  const relay = new RelayHost(fakeContext(), {});
  assert.equal((await connect(relay, "host", { secret: "" })).response.status, 401);
  assert.equal((await connect(relay, "host")).response.status, 101);
  const impostor = await connect(relay, "host", { secret: "x".repeat(43) });
  assert.equal(impostor.response.status, 403);
  assert.equal((await connect(relay, "host")).response.status, 101, "the real desktop can reconnect");
});

test("frames route between the desktop and each phone", async () => {
  const relay = new RelayHost(fakeContext(), {});
  const { server: host } = await connect(relay, "host");
  const { server: phone } = await connect(relay, "client");
  assert.deepEqual(phone.sent, [{ t: "host", online: true }]);
  const [{ c: connectionId }] = host.sent;
  assert.equal(host.sent[0].t, "open");

  await relay.webSocketMessage(phone, JSON.stringify({ t: "data", d: "ciphertext-1" }));
  assert.deepEqual(host.sent.at(-1), { t: "data", c: connectionId, d: "ciphertext-1" });

  await relay.webSocketMessage(host, JSON.stringify({ t: "data", c: connectionId, d: "ciphertext-2" }));
  assert.deepEqual(phone.sent.at(-1), { t: "data", d: "ciphertext-2" });

  await relay.webSocketMessage(host, JSON.stringify({ t: "close", c: connectionId }));
  assert.equal(phone.closed.code, 4000);
});

test("phones learn when the desktop goes offline and comes back", async () => {
  const relay = new RelayHost(fakeContext(), {});
  const { server: phone } = await connect(relay, "client");
  assert.deepEqual(phone.sent, [{ t: "host", online: false }]);
  await relay.webSocketMessage(phone, JSON.stringify({ t: "data", d: "hello" }));
  assert.deepEqual(phone.sent.at(-1), { t: "host", online: false }, "data without a desktop is answered with offline");

  const { server: host } = await connect(relay, "host");
  assert.deepEqual(phone.sent.at(-1), { t: "host", online: true });
  assert.equal(host.sent[0].t, "open", "the desktop learns about phones already waiting");

  host.readyState = 3;
  await relay.webSocketClose(host, 1006, "");
  assert.deepEqual(phone.sent.at(-1), { t: "host", online: false });
});

test("a replaced desktop connection does not report the Mac offline", async () => {
  const relay = new RelayHost(fakeContext(), {});
  const { server: first } = await connect(relay, "host");
  const { server: phone } = await connect(relay, "client");
  await connect(relay, "host");
  assert.equal(first.closed.code, 4001);
  await relay.webSocketClose(first, 4001, "Replaced");
  assert.notDeepEqual(phone.sent.at(-1), { t: "host", online: false });
});

test("closing a phone tells the desktop to drop its session", async () => {
  const relay = new RelayHost(fakeContext(), {});
  const { server: host } = await connect(relay, "host");
  const { server: phone } = await connect(relay, "client");
  const connectionId = host.sent[0].c;
  phone.readyState = 3;
  await relay.webSocketClose(phone, 1000, "");
  assert.deepEqual(host.sent.at(-1), { t: "close", c: connectionId });
});

test("oversized, binary, and malformed frames are refused", async () => {
  const relay = new RelayHost(fakeContext(), {});
  const { server: host } = await connect(relay, "host");
  const { server: phone } = await connect(relay, "client");
  const before = host.sent.length;
  await relay.webSocketMessage(phone, "not json");
  await relay.webSocketMessage(phone, JSON.stringify({ t: "open" }));
  assert.equal(host.sent.length, before);
  await relay.webSocketMessage(phone, new ArrayBuffer(4));
  assert.equal(phone.closed.code, 1003);
  const { server: phone2 } = await connect(relay, "client");
  await relay.webSocketMessage(phone2, "x".repeat(1024 * 1024 + 1));
  assert.equal(phone2.closed.code, 1009);
});

test("a desktop allows a bounded number of phones", async () => {
  const relay = new RelayHost(fakeContext(), {});
  for (let index = 0; index < 8; index += 1) assert.equal((await connect(relay, "client")).response.status, 101);
  assert.equal((await connect(relay, "client")).response.status, 503);
});

test("the router only upgrades known host routes", async () => {
  const stubs = [];
  const env = {
    RELAY_HOSTS: {
      idFromName: (name) => `id:${name}`,
      get: (id) => ({ fetch: async () => { stubs.push(id); return new Response("routed"); } }),
    },
  };
  assert.equal((await worker.fetch(new Request("https://relay.test/health"), env)).status, 200);
  assert.equal((await worker.fetch(new Request("https://relay.test/v1/hosts/short/host", { headers: { Upgrade: "websocket" } }), env)).status, 404);
  assert.equal((await worker.fetch(new Request("https://relay.test/v1/hosts/AbCdEfGhIjKlMnOpQrStUv/client"), env)).status, 426);
  const routed = await worker.fetch(new Request("https://relay.test/v1/hosts/AbCdEfGhIjKlMnOpQrStUv/client", { headers: { Upgrade: "websocket" } }), env);
  assert.equal(await routed.text(), "routed");
  assert.deepEqual(stubs, ["id:AbCdEfGhIjKlMnOpQrStUv"]);
});

test("connection attempts are rate limited per address", async () => {
  const env = {
    CONNECT_RATE_LIMITER: { limit: async () => ({ success: false }) },
    RELAY_HOSTS: { idFromName: () => "id", get: () => ({ fetch: async () => new Response("routed") }) },
  };
  const response = await worker.fetch(new Request("https://relay.test/v1/hosts/AbCdEfGhIjKlMnOpQrStUv/client", { headers: { Upgrade: "websocket" } }), env);
  assert.equal(response.status, 429);
});
