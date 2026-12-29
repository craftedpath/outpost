import { gcm } from "@noble/ciphers/aes.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";

/**
 * Outpost Remote crypto primitives on the audited @noble libraries. Same
 * contract as the desktop's node:crypto adapter: X25519, AES-256-GCM with the
 * tag appended, SHA-256, and HMAC-SHA-256.
 */
export function createNobleCrypto(randomBytes: (length: number) => Uint8Array) {
  return {
    randomBytes,
    generateKeyPair() {
      const privateKey = randomBytes(32);
      return { privateKey, publicKey: x25519.getPublicKey(privateKey) };
    },
    dh: (privateKey: Uint8Array, publicKey: Uint8Array) => x25519.getSharedSecret(privateKey, publicKey),
    encrypt: (key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, ad: Uint8Array) => gcm(key, nonce, ad).encrypt(plaintext),
    decrypt: (key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, ad: Uint8Array) => gcm(key, nonce, ad).decrypt(ciphertext),
    sha256: (data: Uint8Array) => sha256(data),
    hmacSha256: (key: Uint8Array, data: Uint8Array) => hmac(sha256, key, data),
  };
}

export type RemoteCrypto = ReturnType<typeof createNobleCrypto>;
