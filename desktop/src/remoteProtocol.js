/**
 * Outpost Remote wire protocol, shared by the desktop host and the iPhone app.
 *
 * The phone and the desktop talk through a Cloudflare relay that only moves
 * opaque frames. Everything the relay carries is end-to-end encrypted with a
 * Noise IK handshake (Noise_IK_25519_AESGCM_SHA256): the phone learns the
 * desktop's static key from the pairing QR code, so a relay that swaps keys
 * cannot sit in the middle. After the handshake each side holds one AES-GCM
 * key per direction with a counter nonce.
 *
 * This module has no imports. Each platform injects its crypto primitives:
 *
 *   randomBytes(n) -> Uint8Array
 *   generateKeyPair() -> { publicKey: Uint8Array(32), privateKey: Uint8Array(32) }
 *   dh(privateKey, publicKey) -> Uint8Array(32)           X25519
 *   encrypt(key, nonce, plaintext, ad) -> Uint8Array      AES-256-GCM, tag appended
 *   decrypt(key, nonce, ciphertext, ad) -> Uint8Array     throws on a bad tag
 *   sha256(data) -> Uint8Array(32)
 *   hmacSha256(key, data) -> Uint8Array(32)
 */

export const REMOTE_PROTOCOL_VERSION = 1;
export const NOISE_PROTOCOL_NAME = "Noise_IK_25519_AESGCM_SHA256";
export const REMOTE_PROLOGUE = "orbit-remote/1";
export const PAIRING_LINK_PREFIX = "orbit://pair?p=";

const KEY_LENGTH = 32;
const TAG_LENGTH = 16;
const MAX_NONCE = 2 ** 53 - 1;
const EMPTY = new Uint8Array(0);

export function utf8Encode(value) {
  const text = String(value ?? "");
  const bytes = [];
  for (let index = 0; index < text.length; index += 1) {
    let code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      }
    }
    if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  return Uint8Array.from(bytes);
}

export function utf8Decode(bytes) {
  let text = "";
  let chunk = [];
  const flush = () => {
    text += String.fromCharCode(...chunk);
    chunk = [];
  };
  for (let index = 0; index < bytes.length;) {
    const first = bytes[index];
    let code = 0xfffd;
    let size = 1;
    if (first < 0x80) code = first;
    else if (first >= 0xc2 && first < 0xe0 && index + 1 < bytes.length) {
      code = ((first & 31) << 6) | (bytes[index + 1] & 63);
      size = 2;
    } else if (first >= 0xe0 && first < 0xf0 && index + 2 < bytes.length) {
      code = ((first & 15) << 12) | ((bytes[index + 1] & 63) << 6) | (bytes[index + 2] & 63);
      size = 3;
    } else if (first >= 0xf0 && first < 0xf5 && index + 3 < bytes.length) {
      code = ((first & 7) << 18) | ((bytes[index + 1] & 63) << 12) | ((bytes[index + 2] & 63) << 6) | (bytes[index + 3] & 63);
      size = 4;
    }
    if (code > 0xffff) {
      code -= 0x10000;
      chunk.push(0xd800 + (code >> 10), 0xdc00 + (code & 1023));
    } else chunk.push(code);
    if (chunk.length > 4096) flush();
    index += size;
  }
  flush();
  return text;
}

const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const BASE64URL_LOOKUP = Object.fromEntries([...BASE64URL].map((character, index) => [character, index]));

export function base64UrlEncode(bytes) {
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const b = bytes[index + 1];
    const c = bytes[index + 2];
    output += BASE64URL[a >> 2];
    output += BASE64URL[((a & 3) << 4) | ((b ?? 0) >> 4)];
    if (b !== undefined) output += BASE64URL[((b & 15) << 2) | ((c ?? 0) >> 6)];
    if (c !== undefined) output += BASE64URL[c & 63];
  }
  return output;
}

export function base64UrlDecode(value) {
  const text = String(value || "").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  if (text.length % 4 === 1) throw new Error("Invalid base64url length.");
  const output = new Uint8Array(Math.floor((text.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let offset = 0;
  for (const character of text) {
    const value6 = BASE64URL_LOOKUP[character];
    if (value6 === undefined) throw new Error("Invalid base64url character.");
    buffer = (buffer << 6) | value6;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output[offset] = (buffer >> bits) & 255;
      offset += 1;
    }
  }
  return output.subarray(0, offset);
}

export function concatBytes(...parts) {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

export function equalBytes(left, right) {
  if (!left || !right || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

function assertKey(value, label) {
  if (!(value instanceof Uint8Array) || value.length !== KEY_LENGTH) throw new Error(`${label} must be 32 bytes.`);
}

/** AES-GCM nonces in Noise are four zero bytes followed by the 64-bit big-endian counter. */
function aesGcmNonce(counter) {
  const nonce = new Uint8Array(12);
  let value = counter;
  for (let index = 11; index >= 4; index -= 1) {
    nonce[index] = value % 256;
    value = Math.floor(value / 256);
  }
  return nonce;
}

function checkedDh(crypto, privateKey, publicKey) {
  const shared = crypto.dh(privateKey, publicKey);
  // A low-order public key yields an all-zero secret; refuse it.
  if (shared.every((byte) => byte === 0)) throw new Error("Invalid remote key.");
  return shared;
}

function createCipherState(crypto, key = null) {
  let counter = 0;
  return {
    hasKey: () => key !== null,
    encrypt(ad, plaintext) {
      if (key === null) return plaintext;
      if (counter >= MAX_NONCE) throw new Error("Session expired.");
      const output = crypto.encrypt(key, aesGcmNonce(counter), plaintext, ad);
      counter += 1;
      return output;
    },
    decrypt(ad, ciphertext) {
      if (key === null) return ciphertext;
      if (counter >= MAX_NONCE) throw new Error("Session expired.");
      const output = crypto.decrypt(key, aesGcmNonce(counter), ciphertext, ad);
      counter += 1;
      return output;
    },
  };
}

function hkdf(crypto, chainingKey, inputKeyMaterial, outputs) {
  const tempKey = crypto.hmacSha256(chainingKey, inputKeyMaterial);
  const first = crypto.hmacSha256(tempKey, Uint8Array.of(1));
  const second = crypto.hmacSha256(tempKey, concatBytes(first, Uint8Array.of(2)));
  if (outputs === 2) return [first, second];
  return [first, second, crypto.hmacSha256(tempKey, concatBytes(second, Uint8Array.of(3)))];
}

function createSymmetricState(crypto, prologue) {
  const name = utf8Encode(NOISE_PROTOCOL_NAME);
  let hash = name.length <= 32 ? concatBytes(name, new Uint8Array(32 - name.length)) : crypto.sha256(name);
  let chainingKey = hash;
  let cipher = createCipherState(crypto);
  const state = {
    mixHash(data) {
      hash = crypto.sha256(concatBytes(hash, data));
    },
    mixKey(inputKeyMaterial) {
      const [nextChainingKey, tempKey] = hkdf(crypto, chainingKey, inputKeyMaterial, 2);
      chainingKey = nextChainingKey;
      cipher = createCipherState(crypto, tempKey);
    },
    encryptAndHash(plaintext) {
      const ciphertext = cipher.encrypt(hash, plaintext);
      state.mixHash(ciphertext);
      return ciphertext;
    },
    decryptAndHash(ciphertext) {
      const plaintext = cipher.decrypt(hash, ciphertext);
      state.mixHash(ciphertext);
      return plaintext;
    },
    split() {
      const [first, second] = hkdf(crypto, chainingKey, EMPTY, 2);
      return [createCipherState(crypto, first), createCipherState(crypto, second)];
    },
    handshakeHash: () => hash,
  };
  state.mixHash(utf8Encode(prologue));
  return state;
}

function createTransport(sendCipher, receiveCipher, handshakeHash) {
  return {
    handshakeHash,
    encrypt: (plaintext) => sendCipher.encrypt(EMPTY, plaintext),
    decrypt: (ciphertext) => receiveCipher.decrypt(EMPTY, ciphertext),
  };
}

/**
 * The phone side. It knows the desktop's static key from pairing and sends its
 * own static key encrypted in the first message.
 *
 * -> e, es, s, ss
 * <- e, ee, se
 */
export function createNoiseInitiator({ crypto, staticKeyPair, remoteStaticPublicKey, prologue = REMOTE_PROLOGUE }) {
  assertKey(staticKeyPair?.publicKey, "Static public key");
  assertKey(staticKeyPair?.privateKey, "Static private key");
  assertKey(remoteStaticPublicKey, "Remote static key");
  const symmetric = createSymmetricState(crypto, prologue);
  symmetric.mixHash(remoteStaticPublicKey);
  let ephemeral = null;
  let step = 0;
  return {
    writeMessage1(payload = EMPTY) {
      if (step !== 0) throw new Error("Handshake out of order.");
      step = 1;
      ephemeral = crypto.generateKeyPair();
      symmetric.mixHash(ephemeral.publicKey);
      symmetric.mixKey(checkedDh(crypto, ephemeral.privateKey, remoteStaticPublicKey));
      const encryptedStatic = symmetric.encryptAndHash(staticKeyPair.publicKey);
      symmetric.mixKey(checkedDh(crypto, staticKeyPair.privateKey, remoteStaticPublicKey));
      const encryptedPayload = symmetric.encryptAndHash(payload);
      return concatBytes(ephemeral.publicKey, encryptedStatic, encryptedPayload);
    },
    readMessage2(message) {
      if (step !== 1) throw new Error("Handshake out of order.");
      if (message.length < KEY_LENGTH + TAG_LENGTH) throw new Error("Handshake message is too short.");
      step = 2;
      const remoteEphemeral = message.subarray(0, KEY_LENGTH);
      symmetric.mixHash(remoteEphemeral);
      symmetric.mixKey(checkedDh(crypto, ephemeral.privateKey, remoteEphemeral));
      symmetric.mixKey(checkedDh(crypto, staticKeyPair.privateKey, remoteEphemeral));
      const payload = symmetric.decryptAndHash(message.subarray(KEY_LENGTH));
      const [send, receive] = symmetric.split();
      ephemeral = null;
      return { payload, transport: createTransport(send, receive, symmetric.handshakeHash()) };
    },
  };
}

/** The desktop side. It learns the phone's static key from the first message. */
export function createNoiseResponder({ crypto, staticKeyPair, prologue = REMOTE_PROLOGUE }) {
  assertKey(staticKeyPair?.publicKey, "Static public key");
  assertKey(staticKeyPair?.privateKey, "Static private key");
  const symmetric = createSymmetricState(crypto, prologue);
  symmetric.mixHash(staticKeyPair.publicKey);
  let remoteEphemeral = null;
  let remoteStatic = null;
  let step = 0;
  return {
    readMessage1(message) {
      if (step !== 0) throw new Error("Handshake out of order.");
      if (message.length < KEY_LENGTH + KEY_LENGTH + TAG_LENGTH * 2) throw new Error("Handshake message is too short.");
      step = 1;
      remoteEphemeral = message.slice(0, KEY_LENGTH);
      symmetric.mixHash(remoteEphemeral);
      symmetric.mixKey(checkedDh(crypto, staticKeyPair.privateKey, remoteEphemeral));
      remoteStatic = symmetric.decryptAndHash(message.subarray(KEY_LENGTH, KEY_LENGTH * 2 + TAG_LENGTH));
      symmetric.mixKey(checkedDh(crypto, staticKeyPair.privateKey, remoteStatic));
      const payload = symmetric.decryptAndHash(message.subarray(KEY_LENGTH * 2 + TAG_LENGTH));
      return { payload, remoteStaticPublicKey: remoteStatic };
    },
    writeMessage2(payload = EMPTY) {
      if (step !== 1) throw new Error("Handshake out of order.");
      step = 2;
      const ephemeral = crypto.generateKeyPair();
      symmetric.mixHash(ephemeral.publicKey);
      symmetric.mixKey(checkedDh(crypto, ephemeral.privateKey, remoteEphemeral));
      symmetric.mixKey(checkedDh(crypto, ephemeral.privateKey, remoteStatic));
      const encryptedPayload = symmetric.encryptAndHash(payload);
      const [receive, send] = symmetric.split();
      return { message: concatBytes(ephemeral.publicKey, encryptedPayload), transport: createTransport(send, receive, symmetric.handshakeHash()) };
    },
  };
}

export function encodeJson(value) {
  return utf8Encode(JSON.stringify(value));
}

export function decodeJson(bytes) {
  return JSON.parse(utf8Decode(bytes));
}

/** Encrypts one application message for the relay's `d` field. */
export function sealFrame(transport, value) {
  return base64UrlEncode(transport.encrypt(encodeJson(value)));
}

/** Decrypts one relay `d` field back into an application message. */
export function openFrame(transport, data) {
  return decodeJson(transport.decrypt(base64UrlDecode(data)));
}

/** The short code a person can compare on both screens if they want to check a pairing. */
export function safetyNumber(crypto, handshakeHash) {
  const digest = crypto.sha256(handshakeHash);
  const value = ((digest[0] << 16) | (digest[1] << 8) | digest[2]) % 1_000_000;
  return String(value).padStart(6, "0");
}

/**
 * The pairing QR code. It carries the relay to use, the desktop's host id and
 * static key, a one-time pairing code, and the Mac's name for display.
 */
export function encodePairingLink({ relayUrl, hostId, hostKey, code, name = "" }) {
  const payload = { v: REMOTE_PROTOCOL_VERSION, r: relayUrl, h: hostId, k: hostKey, c: code, n: String(name || "").slice(0, 64) };
  return `${PAIRING_LINK_PREFIX}${base64UrlEncode(encodeJson(payload))}`;
}

export function decodePairingLink(link) {
  const text = String(link || "").trim();
  if (!text.startsWith(PAIRING_LINK_PREFIX)) throw new Error("This is not an Outpost pairing code.");
  let payload;
  try {
    payload = decodeJson(base64UrlDecode(text.slice(PAIRING_LINK_PREFIX.length)));
  } catch {
    throw new Error("This Outpost pairing code is damaged.");
  }
  if (payload?.v !== REMOTE_PROTOCOL_VERSION) throw new Error("Update Outpost on your Mac and phone to pair them.");
  const relayUrl = String(payload.r || "");
  if (!/^wss?:\/\//i.test(relayUrl)) throw new Error("This Outpost pairing code has no address.");
  const hostKey = base64UrlDecode(String(payload.k || ""));
  assertKey(hostKey, "Host key");
  if (!/^[A-Za-z0-9_-]{22,64}$/.test(String(payload.h || ""))) throw new Error("This Outpost pairing code has no host.");
  return { relayUrl: relayUrl.replace(/\/+$/, ""), hostId: payload.h, hostKey, hostKeyText: payload.k, code: String(payload.c || ""), name: String(payload.n || "") };
}

/** Relay endpoints for one host. The desktop connects as `host`, phones as `client`. */
export function relaySocketUrl(relayUrl, hostId, role) {
  return `${String(relayUrl).replace(/\/+$/, "")}/v1/hosts/${encodeURIComponent(hostId)}/${role === "host" ? "host" : "client"}`;
}

/** Keys address one thread: the place (Agent or a folder) and the thread inside it. */
export function remoteThreadKey(placeId, threadId) {
  return `${placeId}|${threadId}`;
}

export function parseRemoteThreadKey(key) {
  const text = String(key || "");
  const split = text.lastIndexOf("|");
  if (split <= 0 || split === text.length - 1) return null;
  return { placeId: text.slice(0, split), threadId: text.slice(split + 1) };
}

export const NEW_THREAD_ID = "new";
