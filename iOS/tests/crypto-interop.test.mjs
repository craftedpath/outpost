import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createNobleCrypto } from "../src/lib/nobleCrypto.ts";
import { nodeRemoteCrypto } from "../../desktop/electron/remote/node-crypto.mjs";
import { createNoiseInitiator, createNoiseResponder, openFrame, sealFrame, utf8Encode, utf8Decode } from "../../desktop/src/remoteProtocol.js";

const phoneCrypto = createNobleCrypto((length) => new Uint8Array(randomBytes(length)));

test("the phone's noble crypto completes a handshake with the desktop's node crypto", () => {
  const host = nodeRemoteCrypto.generateKeyPair();
  const phone = phoneCrypto.generateKeyPair();
  const initiator = createNoiseInitiator({ crypto: phoneCrypto, staticKeyPair: phone, remoteStaticPublicKey: host.publicKey });
  const responder = createNoiseResponder({ crypto: nodeRemoteCrypto, staticKeyPair: host });
  const read = responder.readMessage1(initiator.writeMessage1(utf8Encode("pair me")));
  assert.equal(utf8Decode(read.payload), "pair me");
  assert.deepEqual(Buffer.from(read.remoteStaticPublicKey), Buffer.from(phone.publicKey));
  const reply = responder.writeMessage2(utf8Encode("welcome"));
  const done = initiator.readMessage2(reply.message);
  assert.equal(utf8Decode(done.payload), "welcome");
  for (let index = 0; index < 5; index += 1) {
    assert.deepEqual(openFrame(reply.transport, sealFrame(done.transport, { index, text: "phone → mac ✓" })), { index, text: "phone → mac ✓" });
    assert.deepEqual(openFrame(done.transport, sealFrame(reply.transport, { index })), { index });
  }
});

test("both adapters agree on X25519, AES-GCM, and HMAC outputs", () => {
  const a = nodeRemoteCrypto.generateKeyPair();
  const b = phoneCrypto.generateKeyPair();
  assert.deepEqual(Buffer.from(phoneCrypto.dh(b.privateKey, a.publicKey)), Buffer.from(nodeRemoteCrypto.dh(a.privateKey, b.publicKey)));
  const key = new Uint8Array(randomBytes(32));
  const nonce = new Uint8Array(12);
  const ad = utf8Encode("ad");
  const sealed = nodeRemoteCrypto.encrypt(key, nonce, utf8Encode("hello"), ad);
  assert.deepEqual(Buffer.from(phoneCrypto.encrypt(key, nonce, utf8Encode("hello"), ad)), Buffer.from(sealed));
  assert.equal(utf8Decode(phoneCrypto.decrypt(key, nonce, sealed, ad)), "hello");
  assert.deepEqual(Buffer.from(phoneCrypto.hmacSha256(key, ad)), Buffer.from(nodeRemoteCrypto.hmacSha256(key, ad)));
});
