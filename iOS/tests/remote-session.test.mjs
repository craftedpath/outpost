import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import { createNobleCrypto } from "../src/lib/nobleCrypto.ts";
import { createRemoteSession } from "../src/lib/remoteSession.ts";
import { base64UrlEncode, decodePairingLink } from "../../desktop/src/remoteProtocol.js";
import { createRemoteHost } from "../../desktop/electron/remote/remote-host.mjs";

const cleanups = [];
test.afterEach(() => { while (cleanups.length) cleanups.pop()(); });

const phoneCrypto = createNobleCrypto((length) => new Uint8Array(randomBytes(length)));
const tick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * An in-process relay with the Durable Object's routing: one host socket
 * (EventEmitter, as the desktop's `ws` client) and browser-style client sockets.
 */
function createRelay() {
  const clients = new Map();
  let host = null;
  let nextId = 0;
  class HostSocket extends EventEmitter {
    readyState = 0;
    constructor() {
      super();
      host = this;
      setImmediate(() => {
        // A socket closed before it opened never reports the Mac online.
        if (host !== this) return;
        this.readyState = 1;
        this.emit("open");
        for (const [id, client] of clients) {
          client.deliver({ t: "host", online: true });
          this.emit("message", JSON.stringify({ t: "open", c: id }));
        }
      });
    }
    send(text) {
      const frame = JSON.parse(text);
      if (frame.t === "ping") return this.emit("message", '{"t":"pong"}');
      const client = clients.get(frame.c);
      if (frame.t === "data") client?.deliver({ t: "data", d: frame.d });
      if (frame.t === "close") client?.close();
    }
    close() {
      this.readyState = 3;
      host = null;
      for (const client of clients.values()) client.deliver({ t: "host", online: false });
      this.emit("close");
    }
  }
  class ClientSocket {
    onopen = null; onmessage = null; onclose = null; onerror = null;
    constructor(url) {
      this.url = url;
      this.id = `c${nextId++}`;
      clients.set(this.id, this);
      setImmediate(() => {
        this.onopen?.();
        this.deliver({ t: "host", online: Boolean(host) });
        host?.emit("message", JSON.stringify({ t: "open", c: this.id }));
      });
    }
    deliver(frame) { setImmediate(() => this.onmessage?.({ data: JSON.stringify(frame) })); }
    send(text) {
      const frame = JSON.parse(text);
      if (frame.t === "ping") return this.deliver({ t: "pong" });
      if (frame.t === "data") host?.emit("message", JSON.stringify({ t: "data", c: this.id, d: frame.d }));
    }
    close() {
      if (!clients.delete(this.id)) return;
      host?.emit("message", JSON.stringify({ t: "close", c: this.id }));
      setImmediate(() => this.onclose?.());
    }
  }
  /** A new desktop connection takes over, as after the Mac wakes: the relay never reports the old one offline. */
  const replaceHost = () => {
    const previous = host;
    host = null;
    if (!previous) return;
    previous.removeAllListeners();
    previous.readyState = 3;
    previous.close = () => {};
  };
  return { HostSocket, ClientSocket, hostSocket: () => host, replaceHost };
}

async function setup() {
  const relay = createRelay();
  let saved = {};
  const commands = [];
  const desktop = createRemoteHost({
    settings: { read: () => saved, write: (patch) => { saved = { ...saved, ...patch }; } },
    relayUrl: () => "wss://relay.test",
    hostName: () => "Studio Mac",
    WebSocketImpl: relay.HostSocket,
    renderer: { command: async (command) => { commands.push(command); return { key: command.key }; }, setSubscriptions: () => {} },
    // Sync and reconnect timers run at once; the 10 second handshake timeout keeps room for a real handshake.
    setTimer: (callback, delay) => setTimeout(callback, delay === 10_000 ? 400 : Math.min(delay, 5)),
  });
  desktop.setEnabled(true);
  cleanups.push(() => desktop.stop());
  await tick(); await tick();
  const { link } = await desktop.createPairing();
  const pairing = decodePairingLink(link);
  const keys = phoneCrypto.generateKeyPair();
  const host = { id: pairing.hostId, relayUrl: pairing.relayUrl, hostKey: pairing.hostKeyText, phonePrivateKey: base64UrlEncode(keys.privateKey), phonePublicKey: base64UrlEncode(keys.publicKey) };
  return { relay, desktop, pairing, host, commands, saved: () => saved };
}

function phone(env, { code = "" } = {}) {
  const phases = [];
  const events = [];
  let handshake = null;
  const session = createRemoteSession({
    host: env.host,
    crypto: phoneCrypto,
    WebSocketImpl: env.relay.ClientSocket,
    deviceName: "Test iPhone",
    code,
    onPhase: (phase, detail) => phases.push(detail ? `${phase}:${detail}` : phase),
    onHandshake: (result) => { handshake = result; },
    onEvent: (event) => events.push(event),
  });
  session.connect();
  cleanups.push(() => session.close());
  return { session, phases, events, handshake: () => handshake };
}

async function until(check, label) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`Timed out waiting for ${label}`);
}

test("the phone pairs with the desktop, syncs a thread, and sends a message", async () => {
  const env = await setup();
  const device = phone(env, { code: env.pairing.code });
  await until(() => device.session.phase === "open", "open session");
  assert.equal(device.handshake().ok, true);
  assert.equal(device.handshake().paired, true);
  assert.equal(env.saved().devices[0].name, "Test iPhone");

  const hello = await device.session.request("hello");
  assert.equal(hello.hostName, "Studio Mac");
  await device.session.request("thread.subscribe", { key: "orbit-primary|live" });
  env.desktop.publish({ threads: { "orbit-primary|live": { key: "orbit-primary|live", title: "Plan", status: "working", messages: [{ id: "a", kind: "assistant", text: "Wor" }] } } });
  await until(() => device.events.some((event) => event.snapshot), "snapshot");
  env.desktop.publish({ threads: { "orbit-primary|live": { key: "orbit-primary|live", title: "Plan", status: "idle", messages: [{ id: "a", kind: "assistant", text: "Working on it" }] } } });
  await until(() => device.events.some((event) => event.patch), "patch");
  assert.deepEqual(device.events.find((event) => event.patch).patch.upserts, [{ id: "a", append: "king on it" }]);

  const sent = await device.session.request("message.send", { key: "orbit-primary|live", text: "Ship it" });
  assert.deepEqual(sent, { key: "orbit-primary|live" });
  assert.equal(env.commands[0].text, "Ship it");
});

test("when the Mac restarts, the phone re-handshakes with its paired key", async () => {
  const env = await setup();
  const device = phone(env, { code: env.pairing.code });
  await until(() => device.session.phase === "open", "open session");
  env.relay.hostSocket().close();
  await until(() => device.session.phase === "mac-offline", "mac offline");
  await assert.rejects(device.session.request("hello"), /Not connected/);
  env.desktop.restart();
  await until(() => device.session.phase === "open", "reopened session");
  assert.equal((await device.session.request("hello")).hostName, "Studio Mac");
  assert.equal(env.saved().devices.length, 1);
});

test("when the Mac reconnects to the relay without going offline, the phone handshakes again and keeps syncing", async () => {
  const env = await setup();
  const device = phone(env, { code: env.pairing.code });
  await until(() => device.session.phase === "open", "open session");
  await device.session.request("places.subscribe");

  // The old connection dies silently (sleep, a network change) and a new one replaces it.
  env.relay.replaceHost();
  env.desktop.restart();
  await until(() => device.phases.filter((phase) => phase === "open").length === 2, "second handshake");
  assert.equal(device.phases.includes("mac-offline"), false, "the relay never said the Mac went offline");
  assert.equal(device.phases.some((phase) => phase.startsWith("closed")), false, "the phone kept its connection");

  await device.session.request("places.subscribe");
  env.desktop.publish({ places: [{ id: "orbit-primary", name: "Agent", kind: "agent", threads: [] }] });
  await until(() => device.events.some((event) => event.event === "places"), "places after the Mac reconnected");
});

test("a request waiting on the old Mac connection fails when the Mac reconnects", async () => {
  const env = await setup();
  const device = phone(env, { code: env.pairing.code });
  await until(() => device.session.phase === "open", "open session");
  env.relay.replaceHost();
  const waiting = device.session.request("hello");
  env.desktop.restart();
  await assert.rejects(waiting, /reconnected/);
  await until(() => device.session.phase === "open", "reopened session");
});

test("a phone without a valid code is refused and told why", async () => {
  const env = await setup();
  const device = phone(env, { code: "WRONGCODE" });
  await until(() => device.session.phase === "closed", "closed session");
  assert.equal(device.handshake().ok, false);
  assert.match(device.handshake().error, /expired/);
  assert.equal(device.session.final, true);
});

test("a revoked phone cannot reconnect", async () => {
  const env = await setup();
  const first = phone(env, { code: env.pairing.code });
  await until(() => first.session.phase === "open", "open session");
  env.desktop.revokeDevice(env.saved().devices[0].id);
  await until(() => first.session.phase === "closed", "closed after revoke");
  const again = phone(env);
  await until(() => again.session.phase === "closed", "refused reconnect");
  assert.match(again.handshake().error, /no longer paired/);
});

test("any frame after a ping keeps the session open, because a pong can sit behind image replies", () => {
  const scheduled = [];
  const timers = {
    setTimeout: (callback, ms) => { const timer = { callback, ms, cleared: false }; scheduled.push(timer); return timer; },
    clearTimeout: (timer) => { if (timer) timer.cleared = true; },
  };
  class Socket {
    static last = null;
    sent = [];
    constructor() { Socket.last = this; }
    send(text) { this.sent.push(text); }
    close() {}
  }
  const keys = phoneCrypto.generateKeyPair();
  const phases = [];
  const session = createRemoteSession({
    host: { id: "host", relayUrl: "wss://relay.test", hostKey: base64UrlEncode(keys.publicKey), phonePrivateKey: base64UrlEncode(keys.privateKey), phonePublicKey: base64UrlEncode(keys.publicKey) },
    crypto: phoneCrypto, WebSocketImpl: Socket, deviceName: "Test iPhone", timers,
    onPhase: (phase) => phases.push(phase), onHandshake: () => {}, onEvent: () => {},
  });
  session.connect();
  Socket.last.onopen();
  scheduled.find((timer) => timer.ms === 20_000).callback();
  const pongTimer = scheduled.find((timer) => timer.ms === 8_000);
  assert.ok(pongTimer);
  Socket.last.onmessage({ data: JSON.stringify({ t: "data", d: "x" }) });
  assert.equal(pongTimer.cleared, true);
  assert.equal(phases.includes("closed"), false);
});
