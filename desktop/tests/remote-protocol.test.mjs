import test from "node:test";
import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey } from "node:crypto";
import { nodeRemoteCrypto } from "../electron/remote/node-crypto.mjs";
import {
  base64UrlDecode,
  base64UrlEncode,
  createNoiseInitiator,
  createNoiseResponder,
  decodePairingLink,
  encodePairingLink,
  openFrame,
  parseRemoteThreadKey,
  remoteThreadKey,
  sealFrame,
  utf8Decode,
  utf8Encode,
} from "../src/remoteProtocol.js";

const hex = (value) => Uint8Array.from(Buffer.from(value, "hex"));
const toHex = (bytes) => Buffer.from(bytes).toString("hex");

function keyPairFromPrivate(privateHex) {
  const privateKey = hex(privateHex);
  const object = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), Buffer.from(privateKey)]), format: "der", type: "pkcs8" });
  const publicKey = new Uint8Array(createPublicKey(object).export({ format: "der", type: "spki" }).subarray(-32));
  return { privateKey, publicKey };
}

/** Crypto whose next generated key pairs are fixed, so a handshake can match published vectors. */
function scriptedCrypto(ephemeralPrivateHexes) {
  const queue = [...ephemeralPrivateHexes];
  return { ...nodeRemoteCrypto, generateKeyPair: () => keyPairFromPrivate(queue.shift()) };
}

// Noise_IK_25519_AESGCM_SHA256 from the cacophony test vectors (haskell-cryptography/cacophony).
const VECTOR = {
  prologue: "John Galt",
  initStatic: "e61ef9919cde45dd5f82166404bd08e38bceb5dfdfded0a34c8df7ed542214d1",
  initEphemeral: "893e28b9dc6ca8d611ab664754b8ceb7bac5117349a4439a6b0569da977c464a",
  respStatic: "4a3acbfdb163dec651dfa3194dece676d437029c62a408b4c5ea9114246e4893",
  respEphemeral: "bbdb4cdbd309f1a1f2e1456967fe288cadd6f712d65dc7b7793d5e63da6b375b",
  handshakeHash: "669c8640d9e42a3cda2f232f78597ceefb01daa6e3df81181ccce6fc6b5026bf",
  messages: [
    ["4c756477696720766f6e204d69736573", "ca35def5ae56cec33dc2036731ab14896bc4c75dbb07a61f879f8e3afa4c79444e417bc55c7a8166c993356c1be41ef67818a292426f301556c7f26b21d25ddb097153891a9a956cff47b83e63ad8d701c1342c209cff1ca5ecd43402762ac249e3bd3a4c0a145fe07cb5dae28ea13a3"],
    ["4d757272617920526f746862617264", "95ebc60d2b1fa672c1f46a8aa265ef51bfe38e7ccb39ec5be34069f144808843af2ccf9972e22afc67aeafcd25162f7f98c363b7762e3e4cb7d272e39f27a5"],
    ["462e20412e20486179656b", "66acfc92e3197de166809e6d4d5d003dcc819a84bc3522ca53c9d9"],
    ["4361726c204d656e676572", "71f89aa6533a6de70b0826864dd75f60806ee40170c16290189eb3"],
  ],
};

test("the handshake and transport match the published Noise IK vector", () => {
  const initiatorStatic = keyPairFromPrivate(VECTOR.initStatic);
  const responderStatic = keyPairFromPrivate(VECTOR.respStatic);
  const initiator = createNoiseInitiator({ crypto: scriptedCrypto([VECTOR.initEphemeral]), staticKeyPair: initiatorStatic, remoteStaticPublicKey: responderStatic.publicKey, prologue: VECTOR.prologue });
  const responder = createNoiseResponder({ crypto: scriptedCrypto([VECTOR.respEphemeral]), staticKeyPair: responderStatic, prologue: VECTOR.prologue });

  const first = initiator.writeMessage1(hex(VECTOR.messages[0][0]));
  assert.equal(toHex(first), VECTOR.messages[0][1]);
  const received = responder.readMessage1(first);
  assert.equal(toHex(received.payload), VECTOR.messages[0][0]);
  assert.equal(toHex(received.remoteStaticPublicKey), toHex(initiatorStatic.publicKey));

  const second = responder.writeMessage2(hex(VECTOR.messages[1][0]));
  assert.equal(toHex(second.message), VECTOR.messages[1][1]);
  const done = initiator.readMessage2(second.message);
  assert.equal(toHex(done.payload), VECTOR.messages[1][0]);
  assert.equal(toHex(done.transport.handshakeHash), VECTOR.handshakeHash);
  assert.equal(toHex(second.transport.handshakeHash), VECTOR.handshakeHash);

  // Transport messages alternate initiator, responder after the handshake.
  assert.equal(toHex(done.transport.encrypt(hex(VECTOR.messages[2][0]))), VECTOR.messages[2][1]);
  assert.equal(toHex(second.transport.decrypt(hex(VECTOR.messages[2][1]))), VECTOR.messages[2][0]);
  assert.equal(toHex(second.transport.encrypt(hex(VECTOR.messages[3][0]))), VECTOR.messages[3][1]);
  assert.equal(toHex(done.transport.decrypt(hex(VECTOR.messages[3][1]))), VECTOR.messages[3][0]);
});

function pairedSessions() {
  const host = nodeRemoteCrypto.generateKeyPair();
  const phone = nodeRemoteCrypto.generateKeyPair();
  const initiator = createNoiseInitiator({ crypto: nodeRemoteCrypto, staticKeyPair: phone, remoteStaticPublicKey: host.publicKey });
  const responder = createNoiseResponder({ crypto: nodeRemoteCrypto, staticKeyPair: host });
  const message1 = initiator.writeMessage1(utf8Encode(JSON.stringify({ code: "123456" })));
  const read = responder.readMessage1(message1);
  const reply = responder.writeMessage2(utf8Encode("ok"));
  const phoneSide = initiator.readMessage2(reply.message);
  return { host, phone, read, phoneTransport: phoneSide.transport, hostTransport: reply.transport };
}

test("sealed frames round-trip both ways and keep their order", () => {
  const { read, phone, phoneTransport, hostTransport } = pairedSessions();
  assert.deepEqual(JSON.parse(utf8Decode(read.payload)), { code: "123456" });
  assert.deepEqual(read.remoteStaticPublicKey, phone.publicKey);
  const frames = ["hello", { id: 1, method: "places.subscribe" }, { text: "Ünïcode 🚀 works" }].map((value) => sealFrame(phoneTransport, value));
  assert.deepEqual(frames.map((frame) => openFrame(hostTransport, frame)), ["hello", { id: 1, method: "places.subscribe" }, { text: "Ünïcode 🚀 works" }]);
  assert.deepEqual(openFrame(phoneTransport, sealFrame(hostTransport, { event: "places" })), { event: "places" });
});

test("a tampered or replayed frame is rejected", () => {
  const { phoneTransport, hostTransport } = pairedSessions();
  const frame = sealFrame(phoneTransport, { id: 1 });
  const bytes = base64UrlDecode(frame);
  bytes[bytes.length - 1] ^= 1;
  assert.throws(() => openFrame(hostTransport, base64UrlEncode(bytes)));
  const { phoneTransport: phone2, hostTransport: host2 } = pairedSessions();
  const once = sealFrame(phone2, { id: 1 });
  openFrame(host2, once);
  assert.throws(() => openFrame(host2, once), "a replayed frame uses a spent nonce");
});

test("a responder with the wrong static key cannot read the first message", () => {
  const host = nodeRemoteCrypto.generateKeyPair();
  const impostor = nodeRemoteCrypto.generateKeyPair();
  const phone = nodeRemoteCrypto.generateKeyPair();
  const initiator = createNoiseInitiator({ crypto: nodeRemoteCrypto, staticKeyPair: phone, remoteStaticPublicKey: host.publicKey });
  const responder = createNoiseResponder({ crypto: nodeRemoteCrypto, staticKeyPair: impostor });
  assert.throws(() => responder.readMessage1(initiator.writeMessage1(utf8Encode("hi"))));
});

test("pairing links round-trip and reject foreign codes", () => {
  const hostKey = nodeRemoteCrypto.generateKeyPair().publicKey;
  const link = encodePairingLink({ relayUrl: "wss://relay.example.com/", hostId: "AbCdEfGhIjKlMnOpQrStUv", hostKey: base64UrlEncode(hostKey), code: "AB12CD34", name: "Alex's MacBook" });
  assert.match(link, /^orbit:\/\/pair\?p=/);
  const decoded = decodePairingLink(link);
  assert.equal(decoded.relayUrl, "wss://relay.example.com");
  assert.equal(decoded.hostId, "AbCdEfGhIjKlMnOpQrStUv");
  assert.deepEqual(decoded.hostKey, hostKey);
  assert.equal(decoded.code, "AB12CD34");
  assert.equal(decoded.name, "Alex's MacBook");
  assert.throws(() => decodePairingLink("https://example.com"), /not an Outpost pairing code/);
  assert.throws(() => decodePairingLink("orbit://pair?p=bm9wZQ"), /damaged/);
});

test("utf8 and base64url helpers match Node", () => {
  const text = "Outpost ✓ — 你好 🌍";
  assert.deepEqual(Buffer.from(utf8Encode(text)), Buffer.from(text, "utf8"));
  assert.equal(utf8Decode(Buffer.from(text, "utf8")), text);
  for (const length of [0, 1, 2, 3, 31, 32, 33]) {
    const bytes = nodeRemoteCrypto.randomBytes(length);
    assert.equal(base64UrlEncode(bytes), Buffer.from(bytes).toString("base64url"));
    assert.deepEqual(Buffer.from(base64UrlDecode(base64UrlEncode(bytes))), Buffer.from(bytes));
  }
});

test("thread keys split on the last separator", () => {
  assert.equal(remoteThreadKey("codebase-1", "live"), "codebase-1|live");
  assert.deepEqual(parseRemoteThreadKey("codebase-1|thread-9"), { placeId: "codebase-1", threadId: "thread-9" });
  assert.equal(parseRemoteThreadKey("broken"), null);
});
