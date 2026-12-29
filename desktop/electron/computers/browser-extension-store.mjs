import { createHash, verify } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import yauzl from "yauzl";

const EXTENSION_ID = /^[a-p]{32}$/;
const CRX_MAGIC = "Cr24";
const SIGNED_DATA_PREFIX = Buffer.from("CRX3 SignedData\x00", "latin1");
// SHA-256 of the Chrome Web Store publisher key (components/crx_file/crx_verifier.cc).
// Every Web Store CRX carries a proof from this key; a developer-only signature is not enough.
const WEB_STORE_PUBLISHER_KEY_HASH = Buffer.from("61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf", "hex");
const MAX_CRX_BYTES = 150 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 400 * 1024 * 1024;
const MAX_ENTRIES = 20000;
const UPDATE_ENDPOINT = "https://clients2.google.com/service/update2/crx";

/**
 * Reads a Chrome Web Store extension ID from a store URL or a bare ID.
 * Returns an empty string when the input is neither.
 */
export function parseWebStoreId(input) {
  const value = String(input || "").trim();
  if (EXTENSION_ID.test(value)) return value;
  let url;
  try {
    url = new URL(value);
  } catch {
    return "";
  }
  if (url.protocol !== "https:" || !["chromewebstore.google.com", "chrome.google.com"].includes(url.hostname)) return "";
  return url.pathname.split("/").find((part) => EXTENSION_ID.test(part)) || "";
}

/** Chrome derives an extension ID from the first 16 bytes of its key's SHA-256, written in the a-p alphabet. */
export function extensionIdFromBytes(bytes) {
  return [...Buffer.from(bytes).subarray(0, 16).toString("hex")]
    .map((digit) => String.fromCharCode(97 + parseInt(digit, 16)))
    .join("");
}

export function extensionIdFromPublicKey(publicKey) {
  return extensionIdFromBytes(createHash("sha256").update(publicKey).digest());
}

/** The Web Store's redirect URL for the latest CRX of one extension. */
export function webStoreDownloadUrl(id, chromeVersion) {
  const url = new URL(UPDATE_ENDPOINT);
  url.searchParams.set("response", "redirect");
  url.searchParams.set("acceptformat", "crx3");
  url.searchParams.set("prodversion", chromeVersion);
  url.searchParams.set("x", `id=${id}&installsource=ondemand&uc`);
  return url.href;
}

/** The Web Store's update-check URL; the reply names the newest version and where to fetch it. */
export function webStoreUpdateCheckUrl(id, version, chromeVersion) {
  const url = new URL(UPDATE_ENDPOINT);
  url.searchParams.set("response", "updatecheck");
  url.searchParams.set("acceptformat", "crx3");
  url.searchParams.set("prodversion", chromeVersion);
  url.searchParams.set("x", `id=${id}&v=${version}&uc`);
  return url.href;
}

/**
 * Reads an update-check reply. Returns `{ version, codebase }` when the store
 * offers a newer HTTPS download for this ID, otherwise null.
 */
export function parseUpdateCheck(xml, id) {
  const app = [...String(xml).matchAll(/<app\b([^>]*)>([\s\S]*?)<\/app>/g)].find(([, attributes]) => attribute(attributes, "appid") === id);
  const check = app?.[2].match(/<updatecheck\b([^>]*)\/?>/);
  if (!check || attribute(check[1], "status") !== "ok") return null;
  const version = attribute(check[1], "version");
  const codebase = attribute(check[1], "codebase");
  if (!version || !codebase) return null;
  try {
    if (new URL(codebase).protocol !== "https:") return null;
  } catch {
    return null;
  }
  return { version, codebase };
}

function attribute(source, name) {
  const match = String(source).match(new RegExp(`\\b${name}="([^"]*)"`));
  return match ? match[1].replaceAll("&amp;", "&") : "";
}

/** Compares dotted extension versions numerically. */
export function compareVersions(left, right) {
  const a = String(left).split(".").map(Number);
  const b = String(right).split(".").map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] || 0) - (b[index] || 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

/** Minimal protobuf reader for the three CRX3 header messages. */
function readFields(buffer) {
  const fields = [];
  let offset = 0;
  const varint = () => {
    let value = 0;
    let shift = 0;
    for (;;) {
      if (offset >= buffer.length) throw new Error("This extension package is damaged.");
      const byte = buffer[offset++];
      value += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return value;
      shift += 7;
      if (shift > 49) throw new Error("This extension package is damaged.");
    }
  };
  while (offset < buffer.length) {
    const key = varint();
    const field = Math.floor(key / 8);
    const wireType = key % 8;
    if (wireType === 2) {
      const length = varint();
      if (offset + length > buffer.length) throw new Error("This extension package is damaged.");
      fields.push({ field, bytes: buffer.subarray(offset, offset + length) });
      offset += length;
    } else if (wireType === 0) {
      varint();
    } else if (wireType === 5) {
      offset += 4;
    } else if (wireType === 1) {
      offset += 8;
    } else {
      throw new Error("This extension package is damaged.");
    }
  }
  return fields;
}

function keyProofs(fields, number) {
  return fields
    .filter(({ field }) => field === number)
    .map(({ bytes }) => {
      const proof = readFields(bytes);
      return {
        publicKey: proof.find(({ field }) => field === 1)?.bytes,
        signature: proof.find(({ field }) => field === 2)?.bytes,
      };
    })
    .filter((proof) => proof.publicKey && proof.signature);
}

function proofVerifies({ publicKey, signature }, message) {
  try {
    return verify("sha256", message, { key: publicKey, format: "der", type: "spki" }, signature);
  } catch {
    return false;
  }
}

/**
 * Verifies a CRX3 package the way Chrome does before trusting it: the header
 * must name `expectedId`, the developer key that hashes to that ID must sign
 * the header and archive, and the Chrome Web Store publisher key must too.
 * Returns the ZIP archive and the developer public key.
 */
export function verifyCrx(buffer, expectedId, { publisherKeyHash = WEB_STORE_PUBLISHER_KEY_HASH } = {}) {
  const crx = Buffer.from(buffer);
  if (crx.length < 12 || crx.toString("latin1", 0, 4) !== CRX_MAGIC) throw new Error("The Chrome Web Store did not return an extension package.");
  if (crx.readUInt32LE(4) !== 3) throw new Error("Outpost only installs CRX3 extension packages.");
  const headerSize = crx.readUInt32LE(8);
  if (12 + headerSize > crx.length) throw new Error("This extension package is damaged.");
  const header = readFields(crx.subarray(12, 12 + headerSize));
  const archive = crx.subarray(12 + headerSize);
  const signedHeaderData = header.find(({ field }) => field === 10000)?.bytes;
  if (!signedHeaderData) throw new Error("This extension package is not signed.");
  const crxId = readFields(signedHeaderData).find(({ field }) => field === 1)?.bytes;
  if (!crxId || crxId.length !== 16) throw new Error("This extension package is not signed.");
  const id = extensionIdFromBytes(crxId);
  if (id !== expectedId) throw new Error("The downloaded package belongs to a different extension.");
  const length = Buffer.alloc(4);
  length.writeUInt32LE(signedHeaderData.length);
  const message = Buffer.concat([SIGNED_DATA_PREFIX, length, signedHeaderData, archive]);
  const rsa = keyProofs(header, 2);
  const proofs = [...rsa, ...keyProofs(header, 3)];
  const developer = rsa.find((proof) => extensionIdFromPublicKey(proof.publicKey) === id);
  if (!developer || !proofVerifies(developer, message)) throw new Error("The extension's developer signature does not match.");
  const publisher = proofs.find((proof) => createHash("sha256").update(proof.publicKey).digest().equals(publisherKeyHash));
  if (!publisher || !proofVerifies(publisher, message)) throw new Error("This package is not signed by the Chrome Web Store.");
  return { id, archive, publicKey: developer.publicKey };
}

/** Downloads a CRX over HTTPS with a size cap. */
export async function downloadCrx(url, { fetchImpl = fetch, signal } = {}) {
  if (new URL(url).protocol !== "https:") throw new Error("Extensions download over HTTPS only.");
  const response = await fetchImpl(url, { redirect: "follow", signal });
  if (!response.ok) throw new Error(response.status === 404 || response.status === 204 ? "That extension is not available in the Chrome Web Store." : `The Chrome Web Store returned ${response.status}.`);
  if (response.url && new URL(response.url).protocol !== "https:") throw new Error("Extensions download over HTTPS only.");
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_CRX_BYTES) throw new Error("This extension is too large to install.");
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > MAX_CRX_BYTES) throw new Error("This extension is too large to install.");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/**
 * Extracts a verified ZIP archive into `destination`. Entry names that are
 * absolute or climb out of the folder are refused, as are oversized archives.
 */
export function unpackArchive(archive, destination) {
  const root = resolve(destination);
  return new Promise((resolvePromise, reject) => {
    yauzl.fromBuffer(archive, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error) return reject(new Error("This extension package is damaged."));
      let entries = 0;
      let total = 0;
      const fail = (reason) => {
        zip.close?.();
        reject(reason instanceof Error ? reason : new Error(String(reason)));
      };
      zip.on("error", () => fail(new Error("This extension package is damaged.")));
      zip.on("end", () => resolvePromise());
      zip.on("entry", async (entry) => {
        try {
          entries++;
          total += entry.uncompressedSize;
          if (entries > MAX_ENTRIES || total > MAX_UNPACKED_BYTES) throw new Error("This extension is too large to install.");
          const target = resolve(root, entry.fileName);
          if (target !== root && !target.startsWith(root + sep)) throw new Error("This extension package has an unsafe file path.");
          if (entry.fileName.endsWith("/")) {
            await mkdir(target, { recursive: true });
            zip.readEntry();
            return;
          }
          await mkdir(dirname(target), { recursive: true });
          const content = await new Promise((done, failed) => {
            zip.openReadStream(entry, (streamError, stream) => {
              if (streamError) return failed(streamError);
              const chunks = [];
              stream.on("data", (chunk) => chunks.push(chunk));
              stream.on("error", failed);
              stream.on("end", () => done(Buffer.concat(chunks)));
            });
          });
          await writeFile(target, content);
          zip.readEntry();
        } catch (entryError) {
          fail(entryError);
        }
      });
      zip.readEntry();
    });
  });
}

/**
 * Writes the verified developer key into manifest.json. Chrome derives an unpacked
 * extension's ID from this key; without it Electron derives one from the folder path,
 * and the extension loses its Web Store ID (native messaging origins, updates, removal).
 */
export async function pinExtensionKey(directory, publicKey) {
  const path = join(directory, "manifest.json");
  const manifest = JSON.parse(await readFile(path, "utf8"));
  manifest.key = Buffer.from(publicKey).toString("base64");
  await writeFile(path, JSON.stringify(manifest, null, 2));
}

/** Reads manifest.json from an unpacked extension and resolves `__MSG_` names from its default locale. */
export async function readExtensionManifest(directory) {
  const manifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
  const messages = await readLocaleMessages(directory, manifest.default_locale);
  const localize = (value) => {
    const key = String(value || "").match(/^__MSG_(.+)__$/)?.[1];
    if (!key) return value || "";
    const entry = Object.entries(messages).find(([name]) => name.toLowerCase() === key.toLowerCase());
    return entry?.[1]?.message || value;
  };
  return { ...manifest, name: localize(manifest.name), description: localize(manifest.description) };
}

async function readLocaleMessages(directory, locale) {
  if (!locale || !/^[A-Za-z0-9_-]+$/.test(locale)) return {};
  try {
    return JSON.parse(await readFile(join(directory, "_locales", locale, "messages.json"), "utf8"));
  } catch {
    return {};
  }
}

const PERMISSION_TEXT = {
  nativeMessaging: "Communicate with apps installed on this Mac",
  clipboardRead: "Read what you copy",
  clipboardWrite: "Change what you copy",
  cookies: "Read and change cookies for sites it can access",
  history: "Read your Outpost browser history",
  downloads: "Manage downloads",
  webRequest: "See the network requests of pages it can access",
  webRequestBlocking: "Block or change network requests",
  declarativeNetRequest: "Block content on pages",
  privacy: "Change privacy settings",
  proxy: "Change proxy settings",
  debugger: "Read and change everything in its debugger target",
  management: "Manage your other extensions",
  identity: "Sign in with your Google account",
  notifications: "Show notifications",
  contextMenus: "Add items to right-click menus",
  idle: "Detect when you are away",
  tabs: "Read the address and title of your Outpost browser tabs",
};

/**
 * Plain-language summary of what an extension asks for, most sensitive first.
 * Host access covers `host_permissions`, legacy URL permissions and content scripts.
 */
export function describeExtensionAccess(manifest = {}) {
  const permissions = [...(manifest.permissions || []), ...(manifest.optional_permissions || [])].filter((item) => typeof item === "string");
  const hosts = new Set([
    ...(manifest.host_permissions || []),
    ...permissions.filter((item) => item.includes("://") || item === "<all_urls>"),
    ...(manifest.content_scripts || []).flatMap((script) => script.matches || []),
  ]);
  const lines = [];
  const everySite = [...hosts].some((host) => host === "<all_urls>" || /^(\*|https?):\/\/\*\/\*$/.test(host));
  if (everySite) lines.push("Read and change everything on every site you open in Outpost's browser, including passwords you type");
  else if (hosts.size) lines.push(`Read and change your data on ${[...hosts].map((host) => host.replace(/^[^:]+:\/\//, "").replace(/\/\*$/, "")).slice(0, 4).join(", ")}${hosts.size > 4 ? ` and ${hosts.size - 4} more` : ""}`);
  for (const permission of permissions) if (PERMISSION_TEXT[permission]) lines.push(PERMISSION_TEXT[permission]);
  return [...new Set(lines)];
}

const WEB_SCHEMES = new Set(["http", "https", "ws", "wss"]);

function parseMatchPattern(pattern) {
  if (pattern === "<all_urls>") return { all: true };
  const match = /^(\*|[a-z-]+):\/\/(\*|\*\.[^/*]+|[^/*]*)(\/.*)$/i.exec(String(pattern));
  return match ? { scheme: match[1].toLowerCase(), host: match[2].toLowerCase(), path: match[3] } : null;
}

function schemeCovers(granted, requested) {
  if (granted === requested) return true;
  return granted === "*" && (requested === "*" || WEB_SCHEMES.has(requested));
}

function hostCovers(granted, requested) {
  if (granted === "*" || granted === requested) return true;
  if (!granted.startsWith("*.")) return false;
  const domain = granted.slice(2);
  const host = requested.startsWith("*.") ? requested.slice(2) : requested;
  return host === domain || host.endsWith(`.${domain}`);
}

function pathCovers(granted, requested) {
  const expression = new RegExp(`^${granted.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
  return expression.test(requested);
}

/**
 * Whether granted host permissions cover a requested match pattern, using Chrome's rules:
 * `<all_urls>` covers every web pattern, `*` schemes cover http and https, `*.example.com`
 * covers the domain and its subdomains, and path wildcards match any path.
 */
export function originCovered(grantedOrigins = [], requestedOrigin) {
  const requested = parseMatchPattern(requestedOrigin);
  if (!requested) return grantedOrigins.includes(requestedOrigin);
  return grantedOrigins.some((origin) => {
    const granted = parseMatchPattern(origin);
    if (!granted) return false;
    if (granted.all) return requested.all || requested.scheme === "*" || WEB_SCHEMES.has(requested.scheme) || requested.scheme === "file";
    if (requested.all) return false;
    return schemeCovers(granted.scheme, requested.scheme) && hostCovers(granted.host, requested.host) && pathCovers(granted.path, requested.path);
  });
}

/** Permissions an update adds beyond what the user already approved. */
export function addedAccess(previous = {}, next = {}) {
  const before = new Set(describeExtensionAccess(previous));
  return describeExtensionAccess(next).filter((line) => !before.has(line));
}
