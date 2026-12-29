import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRemoteHost, fitOlderPage, fitPlaces, fitThreadSnapshot, MAX_PAYLOAD_BYTES, PAIRING_TTL_MS } from "../electron/remote/remote-host.mjs";
import { nodeRemoteCrypto } from "../electron/remote/node-crypto.mjs";
import {
  base64UrlDecode,
  base64UrlEncode,
  createNoiseInitiator,
  decodeJson,
  decodePairingLink,
  encodeJson,
  openFrame,
  sealFrame,
} from "../src/remoteProtocol.js";
import { applyThreadPatch, diffThreadProjection } from "../src/remoteThreadSync.js";

class FakeSocket extends EventEmitter {
  static instances = [];
  readyState = 0;
  sent = [];
  constructor(url, options) {
    super();
    this.url = url;
    this.options = options;
    FakeSocket.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  send(text) { this.sent.push(JSON.parse(text)); }
  close() {
    this.readyState = 3;
    this.emit("close");
  }
}

function harness({ sendPush, relayUrl = "wss://relay.test", startTime = 1_000_000 } = {}) {
  FakeSocket.instances = [];
  let clock = startTime;
  let saved = {};
  const timers = [];
  const commands = [];
  const subscriptions = [];
  const statuses = [];
  const logs = [];
  const host = createRemoteHost({
    crypto: nodeRemoteCrypto,
    settings: { read: () => saved, write: (patch) => { saved = { ...saved, ...patch }; } },
    relayUrl: () => relayUrl,
    hostName: () => "Studio Mac",
    WebSocketImpl: FakeSocket,
    renderer: {
      command: async (command) => {
        commands.push(command);
        return commands.respond ? commands.respond(command) : { key: command.key, accepted: true };
      },
      setSubscriptions: (value) => subscriptions.push(value),
    },
    onStatus: (status) => statuses.push(status),
    log: (event, details) => logs.push({ event, ...details }),
    sendPush,
    now: () => clock,
    setTimer: (callback, delay) => {
      const timer = { callback, delay };
      timers.push(timer);
      return timer;
    },
    clearTimer: timer => {
      if (timers.includes(timer)) timers.splice(timers.indexOf(timer), 1);
    },
  });
  return {
    host,
    commands,
    subscriptions,
    statuses,
    logs,
    saved: () => saved,
    activityTimers: () => timers.filter(timer => timer.delay === 120_000),
    refreshActivity() {
      const due = this.activityTimers();
      assert.equal(due.length, 1);
      timers.splice(timers.indexOf(due[0]), 1);
      clock += due[0].delay;
      due[0].callback();
    },
    advance: (milliseconds) => { clock += milliseconds; },
    /** Runs the short sync timers; heartbeats and reconnects stay pending. */
    runTimers: () => {
      const due = timers.filter((timer) => timer.delay < 1_000);
      for (const timer of due) timers.splice(timers.indexOf(timer), 1);
      due.forEach((timer) => timer.callback());
    },
    /** Runs a pending reconnect to the relay. */
    runReconnect: () => {
      const due = timers.filter((timer) => timer.delay >= 1_000 && timer.delay < 10_000);
      for (const timer of due) timers.splice(timers.indexOf(timer), 1);
      due.forEach((timer) => timer.callback());
    },
    runHandshakeTimeouts: () => {
      const due = timers.filter((timer) => timer.delay === 10_000);
      for (const timer of due) timers.splice(timers.indexOf(timer), 1);
      due.forEach((timer) => timer.callback());
    },
    relay: () => FakeSocket.instances.at(-1),
  };
}

async function settle() {
  await new Promise((resolve) => setImmediate(resolve));
}

/** A phone that talks to the host through the fake relay socket. */
function phone(env, link, { code = decodePairingLink(link).code, keys = nodeRemoteCrypto.generateKeyPair(), connectionId = `c-${Math.random()}` } = {}) {
  const pairing = decodePairingLink(link);
  const initiator = createNoiseInitiator({ crypto: nodeRemoteCrypto, staticKeyPair: keys, remoteStaticPublicKey: pairing.hostKey });
  const relay = env.relay();
  const before = relay.sent.length;
  relay.emit("message", JSON.stringify({ t: "open", c: connectionId }));
  relay.emit("message", JSON.stringify({ t: "data", c: connectionId, d: base64UrlEncode(initiator.writeMessage1(encodeJson({ code, deviceName: "Test iPhone", protocol: 1 }))) }));
  const reply = relay.sent.slice(before).find((frame) => frame.t === "data" && frame.c === connectionId);
  const { payload, transport } = initiator.readMessage2(base64UrlDecode(reply.d));
  const result = decodeJson(payload);
  let nextId = 1;
  let read = relay.sent.length;
  return {
    result,
    keys,
    connectionId,
    async request(method, params = {}) {
      const id = nextId++;
      relay.emit("message", JSON.stringify({ t: "data", c: connectionId, d: sealFrame(transport, { id, method, params }) }));
      await settle();
      return this.drain().find((message) => message.id === id);
    },
    received: [],
    drain() {
      const frames = relay.sent.slice(read).filter((frame) => frame.t === "data" && frame.c === connectionId);
      read = relay.sent.length;
      const messages = frames.map((frame) => openFrame(transport, frame.d));
      this.received.push(...messages);
      return messages;
    },
  };
}

async function enabledHost(options) {
  const env = harness(options);
  env.host.setEnabled(true);
  await settle();
  env.relay().open();
  return env;
}

test("enabling connects to the relay as this Mac's host with its secret", async () => {
  const env = await enabledHost();
  const saved = env.saved();
  assert.equal(env.relay().url, `wss://relay.test/v1/hosts/${saved.hostId}/host`);
  assert.equal(env.relay().options.headers.Authorization, `Bearer ${saved.hostSecret}`);
  assert.equal(saved.hostId.length, 22);
  assert.equal(env.host.status().relay, "connected");
});

test("without a relay the status says it is not set up", async () => {
  const env = harness({ relayUrl: "" });
  env.host.setEnabled(true);
  await settle();
  assert.equal(env.host.status().relay, "unconfigured");
  await assert.rejects(env.host.createPairing(), /relay/);
});

test("a phone pairs with the one-time code and reconnects without it", async () => {
  const env = await enabledHost();
  const { link } = await env.host.createPairing();
  const first = phone(env, link);
  assert.equal(first.result.ok, true);
  assert.equal(first.result.paired, true);
  assert.equal(first.result.hostName, "Studio Mac");
  assert.equal(env.saved().devices.length, 1);
  assert.equal(env.saved().devices[0].name, "Test iPhone");
  assert.equal(env.host.status().pairing, null, "the code is single use");
  assert.equal(env.host.status().devices[0].connected, true);

  const again = phone(env, link, { code: "", keys: first.keys });
  assert.equal(again.result.ok, true);
  assert.equal(again.result.paired, false);

  const stranger = phone(env, link);
  assert.equal(stranger.result.ok, false, "a used code does not pair a second phone");
  assert.match(stranger.result.error, /expired/);
});

test("an expired pairing code is refused", async () => {
  const env = await enabledHost();
  const { link } = await env.host.createPairing();
  env.advance(PAIRING_TTL_MS + 1);
  const late = phone(env, link);
  assert.equal(late.result.ok, false);
  assert.equal(env.saved().devices?.length || 0, 0);
});

test("subscribed places and threads arrive as a snapshot, then as patches", async () => {
  const env = await enabledHost();
  const { link } = await env.host.createPairing();
  const device = phone(env, link);
  assert.equal((await device.request("hello")).result.hostName, "Studio Mac");
  assert.equal((await device.request("places.subscribe")).ok, true);
  assert.deepEqual(env.subscriptions.at(-1), { active: true, keys: [] });

  const places = [{ id: "orbit-primary", name: "Agent", kind: "agent", threads: [] }];
  env.host.publish({ places });
  env.runTimers();
  assert.deepEqual(device.drain().find((message) => message.event === "places").places, places);

  await device.request("thread.subscribe", { key: "orbit-primary|live" });
  assert.deepEqual(env.subscriptions.at(-1), { active: true, keys: ["orbit-primary|live"] });
  const thread = { key: "orbit-primary|live", title: "Plan", status: "working", messages: [{ id: "m1", kind: "assistant", text: "Hel" }] };
  env.host.publish({ threads: { "orbit-primary|live": thread } });
  env.runTimers();
  const snapshot = device.drain().find((message) => message.event === "thread");
  assert.deepEqual(snapshot.snapshot, thread);

  env.host.publish({ threads: { "orbit-primary|live": { ...thread, status: "idle", messages: [{ id: "m1", kind: "assistant", text: "Hello there" }] } } });
  env.runTimers();
  const update = device.drain().find((message) => message.event === "thread");
  assert.deepEqual(update.patch, { meta: { status: "idle" }, upserts: [{ id: "m1", append: "lo there" }] });

  env.host.publish({ places });
  env.runTimers();
  assert.equal(device.drain().filter((message) => message.event === "places").length, 0, "unchanged places are not resent");
});

test("commands go to the renderer with the device that sent them", async () => {
  const env = await enabledHost();
  const { link } = await env.host.createPairing();
  const device = phone(env, link);
  const response = await device.request("message.send", { key: "orbit-primary|live", text: "Ship it", clientMessageId: "phone-1" });
  assert.deepEqual(response, { id: 1, ok: true, result: { key: "orbit-primary|live", accepted: true } });
  assert.deepEqual(env.commands, [{ key: "orbit-primary|live", text: "Ship it", clientMessageId: "phone-1", type: "message.send", deviceId: device.result.deviceId }]);
  const unknown = await device.request("files.delete", { key: "orbit-primary|live" });
  assert.equal(unknown.ok, false);
  const badKey = await device.request("run.stop", { key: "nope" });
  assert.equal(badKey.ok, false);
});

test("revoking a device closes its session and forgets it", async () => {
  const env = await enabledHost();
  const { link } = await env.host.createPairing();
  const device = phone(env, link);
  env.host.revokeDevice(device.result.deviceId);
  assert.equal(env.saved().devices.length, 0);
  assert.deepEqual(env.relay().sent.at(-1), { t: "close", c: device.connectionId });
  assert.deepEqual(env.subscriptions.at(-1), { active: false, keys: [] });
});

test("garbage handshakes are dropped", async () => {
  const env = await enabledHost();
  env.relay().emit("message", JSON.stringify({ t: "data", c: "bad", d: base64UrlEncode(new Uint8Array(40)) }));
  assert.deepEqual(env.relay().sent.at(-1), { t: "close", c: "bad" });
});

test("turning it off disconnects and stops reconnecting", async () => {
  const env = await enabledHost();
  const socket = env.relay();
  env.host.setEnabled(false);
  assert.equal(socket.readyState, 3);
  assert.equal(env.host.status().relay, "offline");
  assert.equal(FakeSocket.instances.length, 1);
});

/** The relay worker's MAX_FRAME_CHARS: it closes the Mac's socket on anything longer. */
const RELAY_FRAME_CHARS = 1024 * 1024;

function sealedRelayFrame(value) {
  const responder = { encrypt: (bytes) => new Uint8Array(bytes.length + 16) };
  return JSON.stringify({ t: "data", c: "123e4567-e89b-12d3-a456-426614174000", d: sealFrame(responder, value) });
}

test("large snapshots drop their oldest messages to fit one relay frame", () => {
  const messages = Array.from({ length: 40 }, (_, index) => ({ id: `m${index}`, text: "x".repeat(50_000) }));
  const fitted = fitThreadSnapshot({ key: "a|live", messages });
  assert.ok(sealedRelayFrame({ event: "thread", key: "a|live", snapshot: fitted }).length <= RELAY_FRAME_CHARS);
  assert.equal(fitted.hasOlder, true);
  assert.equal(fitted.messages.at(-1).id, "m39");
  assert.ok(fitted.messages.length >= 10);
});

test("a snapshot is measured as the relay sees it: encrypted, base64, and in bytes", () => {
  // 850,000 characters passed the old character count and left the Mac as a 1.1 MB frame, which the relay refuses.
  const ascii = fitThreadSnapshot({ key: "a|live", messages: Array.from({ length: 17 }, (_, index) => ({ id: `m${index}`, text: "x".repeat(50_000) })) });
  assert.ok(sealedRelayFrame({ event: "thread", key: "a|live", snapshot: ascii }).length <= RELAY_FRAME_CHARS);
  // Box-drawing and CJK text is three bytes a character.
  const wide = fitThreadSnapshot({ key: "a|live", messages: Array.from({ length: 12 }, (_, index) => ({ id: `m${index}`, text: "─".repeat(30_000) })) });
  assert.ok(sealedRelayFrame({ event: "thread", key: "a|live", snapshot: wide }).length <= RELAY_FRAME_CHARS);
  assert.equal(wide.hasOlder, true);
});

test("one message larger than a frame is cut down instead of sent whole", () => {
  const groups = Array.from({ length: 400 }, (_, index) => ({ id: `g${index}`, kind: "note", text: "n".repeat(4_000) }));
  const fitted = fitThreadSnapshot({ key: "a|live", messages: [{ id: "m1", kind: "assistant", text: "t".repeat(40_000), work: { groups } }] });
  assert.equal(fitted.messages.length, 1);
  assert.ok(sealedRelayFrame({ event: "thread", key: "a|live", snapshot: fitted }).length <= RELAY_FRAME_CHARS);
  assert.equal(fitted.messages[0].work.groups.at(-1).id, "g399", "the newest work is kept");
  const textOnly = fitThreadSnapshot({ key: "a|live", messages: [{ id: "m1", kind: "assistant", text: "t".repeat(2_000_000) }] });
  assert.ok(sealedRelayFrame({ event: "thread", key: "a|live", snapshot: textOnly }).length <= RELAY_FRAME_CHARS);
});

test("older pages and the places list are cut to one frame too", () => {
  const page = fitOlderPage({ hasOlder: false, messages: Array.from({ length: 60 }, (_, index) => ({ id: `m${index}`, text: "x".repeat(40_000) })) });
  assert.ok(sealedRelayFrame({ id: 1, ok: true, result: page }).length <= RELAY_FRAME_CHARS);
  assert.equal(page.hasOlder, true);
  assert.equal(page.messages.at(-1).id, "m59", "the messages next to what the phone has are kept");
  const small = { hasOlder: false, messages: [{ id: "m1", text: "hi" }] };
  assert.equal(fitOlderPage(small), small);

  const threads = Array.from({ length: 3_000 }, (_, index) => ({ key: `p|t${index}`, title: `Thread ${index}`, preview: "p".repeat(160), lineage: `m${index}` }));
  const places = fitPlaces([{ id: "p", name: "Agent", kind: "agent", threads }]);
  assert.ok(sealedRelayFrame({ event: "places", places }).length <= RELAY_FRAME_CHARS);
  assert.equal(places[0].threads[0].key, "p|t0");
});

test("an oversized thread reaches the phone in one frame and the relay socket stays up", async () => {
  const env = await enabledHost();
  const { link } = await env.host.createPairing();
  const device = phone(env, link);
  await device.request("thread.subscribe", { key: "orbit-primary|live" });
  const messages = Array.from({ length: 60 }, (_, index) => ({ id: `m${index}`, kind: "assistant", text: "x".repeat(15_000) }));
  env.host.publish({ threads: { "orbit-primary|live": { key: "orbit-primary|live", title: "Long", messages } } });
  env.runTimers();
  const frames = env.relay().sent.filter((frame) => frame.t === "data" && frame.c === device.connectionId);
  assert.ok(frames.every((frame) => JSON.stringify(frame).length <= RELAY_FRAME_CHARS));
  const snapshot = device.drain().find((message) => message.event === "thread").snapshot;
  assert.equal(snapshot.hasOlder, true);
  assert.equal(snapshot.messages.at(-1).id, "m59");

  // A patch that outgrows a frame falls back to a fitted snapshot.
  env.host.publish({ threads: { "orbit-primary|live": { key: "orbit-primary|live", title: "Long", messages: messages.map((message) => ({ ...message, text: "y".repeat(15_000) })) } } });
  env.runTimers();
  assert.ok(env.relay().sent.every((frame) => JSON.stringify(frame).length <= RELAY_FRAME_CHARS));
  assert.ok(device.drain().find((message) => message.event === "thread").snapshot);
  assert.ok(MAX_PAYLOAD_BYTES < RELAY_FRAME_CHARS * 0.75);
});

test("a reply too large for a frame becomes an error the phone can show", async () => {
  const env = harness();
  env.host.setEnabled(true);
  await settle();
  env.relay().open();
  const { link } = await env.host.createPairing();
  const device = phone(env, link);
  env.commands.respond = () => ({ dataUrl: "x".repeat(900_000) });
  const response = await device.request("thread.image", { key: "orbit-primary|live", src: "big.png" });
  assert.equal(response.ok, false);
  assert.match(response.error, /too large/);
  assert.ok(env.relay().sent.every((frame) => JSON.stringify(frame).length <= RELAY_FRAME_CHARS));
});

test("a phone that never starts a handshake is disconnected so it reconnects", async () => {
  const env = await enabledHost();
  const { link } = await env.host.createPairing();
  const device = phone(env, link);
  // The Mac reconnects to the relay; the relay reports the phones still connected to it.
  env.relay().close();
  env.runReconnect();
  await settle();
  env.relay().open();
  env.relay().emit("message", JSON.stringify({ t: "open", c: device.connectionId }));
  assert.equal(env.relay().sent.some((frame) => frame.t === "close"), false);
  env.runHandshakeTimeouts();
  assert.deepEqual(env.relay().sent.at(-1), { t: "close", c: device.connectionId });
  assert.ok(env.logs.some((entry) => entry.event === "remote.handshake-timeout"));

  // A phone that does handshake in time is left alone.
  const again = phone(env, link, { keys: device.keys, code: "" });
  env.runHandshakeTimeouts();
  assert.equal((await again.request("hello")).ok, true);
});

test("the sidebar thread menu's commands reach the renderer", async () => {
  const env = await enabledHost();
  const { link } = await env.host.createPairing();
  const device = phone(env, link);
  for (const [method, params] of [["thread.rename", { name: "Plan" }], ["thread.pin", { pinned: true }], ["thread.unread", { unread: true }], ["thread.close", {}], ["thread.reopen", {}], ["thread.show", {}], ["thread.wake", {}], ["thread.runOn", { cloud: true }], ["thread.move", { placeId: "folder-1" }]]) {
    const response = await device.request(method, { key: "orbit-primary|t1", ...params });
    assert.equal(response.ok, true, method);
    assert.equal(env.commands.at(-1).type, method);
  }
  assert.equal(env.commands.at(-1).placeId, "folder-1");
  assert.equal((await device.request("thread.rename", { key: "nope" })).ok, false);
});

test("thread patches apply back to the same thread", () => {
  const before = { key: "a|live", title: "One", queued: [{ id: "q1" }], messages: [{ id: "m1", kind: "user", text: "Hi" }, { id: "m2", kind: "assistant", text: "Hel" }] };
  const after = { key: "a|live", title: "Two", messages: [{ id: "m2", kind: "assistant", text: "Hello" }, { id: "m3", kind: "user", text: "More" }] };
  const patch = diffThreadProjection(before, after);
  assert.deepEqual(applyThreadPatch(before, patch), after);
  assert.equal(diffThreadProjection(after, after), null);
});

test("the model catalog reaches the phone once, then only when it changes", async () => {
  const env = await enabledHost();
  const { link } = await env.host.createPairing();
  const device = phone(env, link);
  await device.request("places.subscribe");
  const catalog = { groups: [{ id: "anthropic", label: "Anthropic", models: [{ value: "claude-opus-5-5", label: "Opus 5.5", detail: "" }] }], efforts: [{ value: "medium", label: "Medium" }], defaults: {}, userName: "Alex" };
  env.host.publish({ catalog, places: [] });
  env.runTimers();
  assert.deepEqual(device.drain().find((message) => message.event === "catalog").catalog, catalog);
  env.host.publish({ catalog, places: [] });
  env.runTimers();
  assert.equal(device.drain().filter((message) => message.event === "catalog").length, 0);
  const settings = await device.request("thread.settings", { key: "orbit-primary|live", providerId: "anthropic", model: "claude-opus-5-5" });
  assert.equal(settings.ok, true);
  assert.equal(env.commands.at(-1).type, "thread.settings");
});

test("a Mac-wide setting reaches the renderer without a chat key", async () => {
  const env = await enabledHost();
  const { link } = await env.host.createPairing();
  const device = phone(env, link);
  await device.request("places.subscribe");
  const result = await device.request("permissions.set", { mode: "full" });
  assert.equal(result.ok, true);
  assert.equal(env.commands.at(-1).type, "permissions.set");
  assert.equal(env.commands.at(-1).mode, "full");
});

test("a relay that refuses the handshake is retried with a real WebSocket", async () => {
  const { createServer } = await import("node:http");
  const { default: WebSocket } = await import("ws");
  let requests = 0;
  const server = createServer((_request, response) => {
    requests += 1;
    response.writeHead(503);
    response.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const timers = [];
  const statuses = [];
  let saved = {};
  const host = createRemoteHost({
    crypto: nodeRemoteCrypto,
    settings: { read: () => saved, write: (patch) => { saved = { ...saved, ...patch }; } },
    relayUrl: () => `ws://127.0.0.1:${server.address().port}`,
    hostName: () => "Studio Mac",
    WebSocketImpl: WebSocket,
    renderer: { command: async () => ({}), setSubscriptions: () => {} },
    onStatus: (status) => statuses.push(status),
    setTimer: (callback, delay) => { timers.push({ callback, delay }); return timers.length; },
    clearTimer: () => {},
  });
  try {
    await host.setEnabled(true);
    for (let attempt = 0; attempt < 100 && !timers.length; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(timers.length, 1, "the refusal schedules a reconnect instead of leaving the socket hung");
    assert.match(statuses.at(-1).relayError, /refused the connection \(503\)/);
    timers.shift().callback();
    for (let attempt = 0; attempt < 100 && requests < 2; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(requests, 2, "the next attempt reaches the relay");
  } finally {
    await host.setEnabled(false);
    await new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
  }
});

test("queue commands reach the renderer, and a Mac that lacks one refuses it cleanly", async () => {
  const env = await enabledHost();
  const { link } = await env.host.createPairing();
  const device = phone(env, link);
  for (const method of ["queue.hold", "queue.edit", "queue.remove", "queue.clear", "queue.front", "queue.send"]) {
    const reply = await device.request(method, { key: "orbit-primary|live", messageId: "q1" });
    assert.equal(reply.ok, true, method);
    assert.equal(env.commands.at(-1).type, method);
  }
  const missingKey = await device.request("queue.send", { messageId: "q1" });
  assert.equal(missingKey.ok, false);
  const unknown = await device.request("queue.future", { key: "orbit-primary|live" });
  assert.equal(unknown.ok, false);
  assert.match(unknown.error, /does not support queue\.future\. Update Outpost/);
});

test("a request the Mac cannot answer is logged, since the phone is the only place it shows", async () => {
  const env = await enabledHost();
  const { link } = await env.host.createPairing();
  const device = phone(env, link);
  const reply = await device.request("thread.future", { key: "orbit-primary|live" });
  assert.equal(reply.ok, false);
  assert.deepEqual(env.logs.filter((entry) => entry.event === "remote.request-failed"), [{ event: "remote.request-failed", method: "thread.future", error: reply.error }]);
});

test("the paired phone can subscribe to private alerts without exposing its token in Settings", async () => {
  const env = await enabledHost();
  const {link} = await env.host.createPairing();
  const device = phone(env,link);
  const token = "a".repeat(64);
  assert.equal((await device.request("phone.register",{token})).result.registered,true);
  assert.equal(JSON.stringify(env.host.status()).includes(token),false);
  env.relay().emit("message", JSON.stringify({t:"close",c:device.connectionId}));
  await settle();
  assert.equal(env.host.subscriptions().active,true);
  env.host.revokeDevice(device.result.deviceId);
  assert.equal(env.host.subscriptions().active,false);
});

test("the Mac renews unchanged Live Activities from fresh counts after the phone disconnects", async () => {
  const sent = [];
  let response = 200;
  const env = await enabledHost({ sendPush: async event => { sent.push(event); return response; } });
  const { link } = await env.host.createPairing();
  const device = phone(env, link);
  const publish = status => env.host.publish({ places: [{ threads: [{ lineage: "one", status }] }] });
  publish("working");
  await device.request("phone.register", { activity: "b".repeat(64) });
  env.relay().emit("message", JSON.stringify({ t: "close", c: device.connectionId }));
  await settle();
  publish("working");
  assert.equal(sent.length, 0);
  const before = env.subscriptions.length;
  env.refreshActivity();
  assert.equal(env.subscriptions.length, before + 1);
  assert.equal(sent.length, 0, "the renderer must confirm the counts");
  publish("working");
  publish("working");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].refresh, true);
  assert.equal(sent[0].payload.aps["stale-date"], 1420);
  assert.equal(sent[0].payload.aps.alert, undefined);
  publish("approval");
  assert.equal(sent.at(-1).refresh, false);
  env.refreshActivity();
  publish("approval");
  assert.equal(sent.at(-1).refresh, true);
  assert.deepEqual(sent.at(-1).payload.aps["content-state"], { running: 0, waiting: 1 });
  response = 503;
  publish("idle");
  await settle();
  assert.equal(sent.at(-1).payload.aps.event, "end");
  response = 200;
  env.refreshActivity();
  publish("idle");
  await settle();
  assert.equal(sent.filter(event => event.payload.aps.event === "end").length, 2);
  assert.equal(env.activityTimers().length, 0);
  assert.equal(env.host.subscriptions().active, false);
});

test("Live Activity refresh timers stop on unregister, revocation and shutdown", async () => {
  const env = await enabledHost();
  const { link } = await env.host.createPairing();
  const device = phone(env, link);
  const register = () => device.request("phone.register", { activity: "b".repeat(64) });
  await register();
  await device.request("phone.register", { token: "a".repeat(64) });
  assert.equal(env.activityTimers().length, 0);
  await register();
  assert.equal(env.activityTimers().length, 1);
  env.host.stop();
  assert.equal(env.activityTimers().length, 0);
  env.host.start();
  assert.equal(env.activityTimers().length, 1);
  env.host.revokeDevice(device.result.deviceId);
  assert.equal(env.activityTimers().length, 0);
});
