import { createHash, createHmac } from "node:crypto";
import { open, stat } from "node:fs/promises";

// Wrangler's R2 put stops at 300 MiB, so release uploads use R2's S3 API with multipart parts.
export const SINGLE_PUT_LIMIT = 64 * 1024 * 1024;
export const PART_SIZE = 64 * 1024 * 1024;
const REGION = "auto";
const SERVICE = "s3";
const PART_ATTEMPTS = 3;

function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

function hmac(key, value) {
  return createHmac("sha256", key).update(value).digest();
}

function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function canonicalQueryString(query) {
  return Object.keys(query).sort().map((name) => `${encodeRfc3986(name)}=${encodeRfc3986(query[name])}`).join("&");
}

export function r2Credentials(env = process.env) {
  const accessKeyId = String(env.R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = String(env.R2_SECRET_ACCESS_KEY || "").trim();
  const accountId = String(env.R2_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  return accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey, accountId } : null;
}

export const KEYCHAIN_SERVICE = "orbit-release-r2";
export const KEYCHAIN_ACCOUNT = "orbit-release";

/** Reads the JSON credentials stored in the `orbit-release-r2` Keychain item. */
export function parseStoredCredentials(text) {
  try {
    const stored = JSON.parse(String(text || ""));
    return r2Credentials({ R2_ACCESS_KEY_ID: stored.accessKeyId, R2_SECRET_ACCESS_KEY: stored.secretAccessKey, R2_ACCOUNT_ID: stored.accountId });
  } catch {
    return null;
  }
}

/** Picks the account ID from `wrangler whoami` output when it lists exactly one account. */
export function accountIdFromWhoami(output) {
  const ids = new Set(String(output || "").match(/\b[0-9a-f]{32}\b/g) || []);
  return ids.size === 1 ? [...ids][0] : "";
}

export function amzDate(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/**
 * Signs an S3 request with AWS Signature Version 4.
 *
 * @param {{ method: string, host: string, path: string, query?: Record<string, string>, headers?: Record<string, string>, payloadHash: string, accessKeyId: string, secretAccessKey: string, region?: string, service?: string, date?: Date }} request
 * @returns {Record<string, string>} Headers to send, including Authorization.
 */
export function signS3Request({ method, host, path, query = {}, headers = {}, payloadHash, accessKeyId, secretAccessKey, region = REGION, service = SERVICE, date = new Date() }) {
  const timestamp = amzDate(date);
  const day = timestamp.slice(0, 8);
  const allHeaders = { ...headers, host, "x-amz-content-sha256": payloadHash, "x-amz-date": timestamp };
  const lowered = Object.fromEntries(Object.entries(allHeaders).map(([name, value]) => [name.toLowerCase(), String(value).trim()]));
  const signedHeaders = Object.keys(lowered).sort().join(";");
  const canonicalHeaders = Object.keys(lowered).sort().map((name) => `${name}:${lowered[name]}\n`).join("");
  const canonicalQuery = canonicalQueryString(query);
  const canonicalRequest = [method, path, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${day}/${region}/${service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", timestamp, scope, sha256Hex(canonicalRequest)].join("\n");
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), service), "aws4_request");
  const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  const { host: _host, ...sendHeaders } = allHeaders;
  return {
    ...sendHeaders,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export function partRanges(size, partSize = PART_SIZE) {
  const ranges = [];
  for (let offset = 0, number = 1; offset < size; offset += partSize, number += 1) {
    ranges.push({ number, offset, length: Math.min(partSize, size - offset) });
  }
  return ranges;
}

async function readRange(path, offset, length) {
  const handle = await open(path, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    if (bytesRead !== length) throw new Error(`Read ${bytesRead} of ${length} bytes from ${path}.`);
    return buffer;
  } finally {
    await handle.close();
  }
}

/** Uploads one release file to R2, switching to multipart above SINGLE_PUT_LIMIT. */
export async function uploadFileToR2({ path, key, bucket, contentType, credentials, fetchImpl = fetch, partSize = PART_SIZE, singlePutLimit = SINGLE_PUT_LIMIT, log = () => {} }) {
  const host = `${credentials.accountId}.r2.cloudflarestorage.com`;
  const objectPath = `/${encodeRfc3986(bucket)}/${encodeRfc3986(key)}`;

  async function send(method, { query = {}, headers = {}, body } = {}) {
    const payload = body ?? Buffer.alloc(0);
    const signed = signS3Request({ method, host, path: objectPath, query, headers, payloadHash: sha256Hex(payload), ...credentials });
    const search = canonicalQueryString(query);
    const response = await fetchImpl(`https://${host}${objectPath}${search ? `?${search}` : ""}`, { method, headers: signed, body: method === "GET" || method === "DELETE" ? undefined : payload });
    const text = await response.text();
    if (!response.ok) {
      const code = text.match(/<Code>([^<]+)<\/Code>/)?.[1] || "";
      const message = text.match(/<Message>([^<]+)<\/Message>/)?.[1] || text.slice(0, 200);
      throw new Error(`R2 ${method} ${key} failed with ${response.status}${code ? ` ${code}` : ""}: ${message}`.trim());
    }
    return { response, text };
  }

  const { size } = await stat(path);
  if (size <= singlePutLimit) {
    await send("PUT", { headers: { "content-type": contentType }, body: await readRange(path, 0, size) });
    return;
  }

  const created = await send("POST", { query: { uploads: "" }, headers: { "content-type": contentType } });
  const uploadId = created.text.match(/<UploadId>([^<]+)<\/UploadId>/)?.[1];
  if (!uploadId) throw new Error(`R2 did not return an upload ID for ${key}.`);
  try {
    const parts = [];
    const ranges = partRanges(size, partSize);
    for (const range of ranges) {
      const body = await readRange(path, range.offset, range.length);
      let lastError;
      for (let attempt = 1; attempt <= PART_ATTEMPTS; attempt += 1) {
        try {
          const { response } = await send("PUT", { query: { partNumber: String(range.number), uploadId }, body });
          parts.push({ number: range.number, etag: response.headers.get("etag") });
          lastError = null;
          break;
        } catch (error) {
          lastError = error;
        }
      }
      if (lastError) throw lastError;
      log(`  part ${range.number}/${ranges.length}`);
    }
    const manifest = `<CompleteMultipartUpload>${parts.map((part) => `<Part><PartNumber>${part.number}</PartNumber><ETag>${part.etag}</ETag></Part>`).join("")}</CompleteMultipartUpload>`;
    await send("POST", { query: { uploadId }, headers: { "content-type": "application/xml" }, body: Buffer.from(manifest) });
  } catch (error) {
    await send("DELETE", { query: { uploadId } }).catch(() => {});
    throw error;
  }
}
