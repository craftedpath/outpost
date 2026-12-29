import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, randomBytes } from "node:crypto";

// DER wrappers for raw 32-byte X25519 keys (RFC 8410).
const X25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b656e04220420", "hex");
const X25519_SPKI_PREFIX = Buffer.from("302a300506032b656e032100", "hex");
const TAG_LENGTH = 16;

function privateKeyObject(raw) {
  return createPrivateKey({ key: Buffer.concat([X25519_PKCS8_PREFIX, Buffer.from(raw)]), format: "der", type: "pkcs8" });
}

function publicKeyObject(raw) {
  return createPublicKey({ key: Buffer.concat([X25519_SPKI_PREFIX, Buffer.from(raw)]), format: "der", type: "spki" });
}

/** Outpost Remote crypto primitives on node:crypto (BoringSSL in Electron, OpenSSL in tests). */
export const nodeRemoteCrypto = {
  randomBytes: (length) => new Uint8Array(randomBytes(length)),
  generateKeyPair() {
    const { publicKey, privateKey } = generateKeyPairSync("x25519");
    return {
      publicKey: new Uint8Array(publicKey.export({ format: "der", type: "spki" }).subarray(-32)),
      privateKey: new Uint8Array(privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32)),
    };
  },
  dh: (privateKey, publicKey) => new Uint8Array(diffieHellman({ privateKey: privateKeyObject(privateKey), publicKey: publicKeyObject(publicKey) })),
  encrypt(key, nonce, plaintext, ad) {
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(ad);
    return new Uint8Array(Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]));
  },
  decrypt(key, nonce, ciphertext, ad) {
    if (ciphertext.length < TAG_LENGTH) throw new Error("Ciphertext is too short.");
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAAD(ad);
    decipher.setAuthTag(ciphertext.subarray(ciphertext.length - TAG_LENGTH));
    return new Uint8Array(Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - TAG_LENGTH)), decipher.final()]));
  },
  sha256: (data) => new Uint8Array(createHash("sha256").update(data).digest()),
  hmacSha256: (key, data) => new Uint8Array(createHmac("sha256", key).update(data).digest()),
};
