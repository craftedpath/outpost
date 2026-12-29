import assert from "node:assert/strict";
import test from "node:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import {
  addedAccess,
  compareVersions,
  describeExtensionAccess,
  extensionIdFromPublicKey,
  originCovered,
  parseUpdateCheck,
  parseWebStoreId,
  pinExtensionKey,
  readExtensionManifest,
  unpackArchive,
  verifyCrx,
} from "../electron/computers/browser-extension-store.mjs";
import { badgeColor, browserExtensionItems, filterBrowserExtensions, webStoreListingId } from "../src/browserExtensions.js";

/** A ZIP with stored (uncompressed) entries, enough for the unpacker. */
function storedZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const nameBytes = Buffer.from(name);
    const data = Buffer.from(text);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const varint = (value) => {
  const bytes = [];
  while (value > 127) {
    bytes.push((value & 0x7f) | 0x80);
    value = Math.floor(value / 128);
  }
  bytes.push(value);
  return Buffer.from(bytes);
};
const field = (number, bytes) => Buffer.concat([varint(number * 8 + 2), varint(bytes.length), bytes]);
const rsaKey = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
const der = (keys) => keys.publicKey.export({ type: "spki", format: "der" });

/** Builds a CRX3 signed by each key in `signers` (defaults to developer and publisher). */
function crx3({ developer, publisher, archive, crxIdFrom = developer, signers = [developer, publisher] }) {
  const crxId = createHash("sha256").update(der(crxIdFrom)).digest().subarray(0, 16);
  const signedHeaderData = field(1, crxId);
  const length = Buffer.alloc(4);
  length.writeUInt32LE(signedHeaderData.length);
  const message = Buffer.concat([Buffer.from("CRX3 SignedData\x00", "latin1"), length, signedHeaderData, archive]);
  const proofs = signers.map((keys) => field(2, Buffer.concat([field(1, der(keys)), field(2, sign("sha256", message, keys.privateKey))])));
  const header = Buffer.concat([...proofs, field(10000, signedHeaderData)]);
  const prefix = Buffer.alloc(12);
  prefix.write("Cr24", 0, "latin1");
  prefix.writeUInt32LE(3, 4);
  prefix.writeUInt32LE(header.length, 8);
  return Buffer.concat([prefix, header, archive]);
}

const developer = rsaKey();
const publisher = rsaKey();
const publisherKeyHash = createHash("sha256").update(der(publisher)).digest();
const id = extensionIdFromPublicKey(der(developer));
const archive = storedZip([["manifest.json", JSON.stringify({ manifest_version: 3, name: "__MSG_appName__", version: "1.2.0", default_locale: "en" })], ["_locales/en/messages.json", JSON.stringify({ appname: { message: "Vault" } })]]);

test("Web Store links and bare IDs resolve to an extension ID; other input does not", () => {
  const storeId = "nngceckbapebfimnlniiiahkandclblb";
  assert.equal(parseWebStoreId(storeId), storeId);
  assert.equal(parseWebStoreId(`https://chromewebstore.google.com/detail/bitwarden-password-manager/${storeId}?hl=en`), storeId);
  assert.equal(parseWebStoreId(`https://chrome.google.com/webstore/detail/${storeId}`), storeId);
  assert.equal(parseWebStoreId(`https://evil.example/detail/${storeId}`), "", "only Web Store hosts count");
  assert.equal(parseWebStoreId(`http://chromewebstore.google.com/detail/${storeId}`), "", "plain HTTP links are refused");
  assert.equal(parseWebStoreId("not an id"), "");
});

test("a CRX installs only when both the developer and the Web Store signed it", () => {
  const good = crx3({ developer, publisher, archive });
  const verified = verifyCrx(good, id, { publisherKeyHash });
  assert.equal(verified.id, id);
  assert.ok(verified.archive.equals(archive));

  const tampered = Buffer.from(good);
  tampered[tampered.length - 30] ^= 1;
  assert.throws(() => verifyCrx(tampered, id, { publisherKeyHash }), /developer signature/);
  assert.throws(() => verifyCrx(good, "a".repeat(32), { publisherKeyHash }), /different extension/);
  assert.throws(() => verifyCrx(crx3({ developer, publisher, archive, signers: [developer] }), id, { publisherKeyHash }), /Chrome Web Store/, "a developer-only package is refused");
  const impostor = rsaKey();
  assert.throws(() => verifyCrx(crx3({ developer, publisher, archive, signers: [impostor, publisher] }), id, { publisherKeyHash }), /developer signature/, "a key that does not hash to the ID cannot sign for it");
  const crx2 = Buffer.from(good);
  crx2.writeUInt32LE(2, 4);
  assert.throws(() => verifyCrx(crx2, id, { publisherKeyHash }), /CRX3/);
  assert.throws(() => verifyCrx(Buffer.from("PK\x03\x04"), id, { publisherKeyHash }), /extension package/);
});

test("unpacking writes the archive and resolves localized names", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-crx-"));
  try {
    await unpackArchive(archive, directory);
    const manifest = await readExtensionManifest(directory);
    assert.equal(manifest.name, "Vault", "message keys match case-insensitively, as in Chrome");
    assert.equal(manifest.version, "1.2.0");
    await pinExtensionKey(directory, der(developer));
    const { key } = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
    assert.equal(extensionIdFromPublicKey(Buffer.from(key, "base64")), id, "the pinned key keeps the Web Store ID instead of a path-derived one");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("unpacking refuses entries that escape the extension folder", async () => {
  const parent = await mkdtemp(join(tmpdir(), "orbit-crx-"));
  const directory = join(parent, "extension");
  await mkdir(directory);
  try {
    await assert.rejects(unpackArchive(storedZip([["../escaped.txt", "x"]]), directory));
    await assert.rejects(unpackArchive(storedZip([["/tmp/absolute.txt", "x"]]), directory));
    await assert.rejects(stat(join(parent, "escaped.txt")), { code: "ENOENT" });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test("update checks read only an HTTPS download for the requested extension", () => {
  const reply = (status, codebase = "https://clients2.googleusercontent.com/crx/blobs/x.crx") =>
    `<gupdate><app appid="${id}" status="ok"><updatecheck codebase="${codebase}" version="1.3.0" status="${status}"/></app></gupdate>`;
  assert.deepEqual(parseUpdateCheck(reply("ok"), id), { version: "1.3.0", codebase: "https://clients2.googleusercontent.com/crx/blobs/x.crx" });
  assert.equal(parseUpdateCheck(reply("noupdate"), id), null);
  assert.equal(parseUpdateCheck(reply("ok", "http://example.test/x.crx"), id), null);
  assert.equal(parseUpdateCheck(reply("ok"), "b".repeat(32)), null);
  assert.equal(compareVersions("1.10.0", "1.9.9"), 1);
  assert.equal(compareVersions("2.0", "2.0.0"), 0);
});

test("access summaries name every-site access first and flag updates that ask for more", () => {
  const vault = { permissions: ["storage", "clipboardWrite", "nativeMessaging"], host_permissions: ["<all_urls>"] };
  const lines = describeExtensionAccess(vault);
  assert.match(lines[0], /every site/);
  assert.ok(lines.includes("Change what you copy"));
  assert.ok(lines.includes("Communicate with apps installed on this Mac"));
  assert.deepEqual(describeExtensionAccess({ content_scripts: [{ matches: ["https://example.com/*"] }] }), ["Read and change your data on example.com"]);
  assert.deepEqual(addedAccess(vault, vault), []);
  assert.deepEqual(addedAccess(vault, { ...vault, permissions: [...vault.permissions, "cookies"] }), ["Read and change cookies for sites it can access"]);
});

test("toolbar entries show actions with per-tab titles and badges", () => {
  const extensions = [
    { id: "vault", name: "Vault", icon: "data:image/png;base64,x", hasAction: true, access: [] },
    { id: "theme", name: "Theme", hasAction: false, access: [] },
    { id: "broken", name: "Broken", hasAction: true, error: "Could not load", access: [] },
  ];
  const state = { actions: [{ id: "vault", title: "Vault", text: "", color: [217, 48, 37, 255], tabs: { 7: { text: "2", title: "Vault: 2 logins" } } }] };
  assert.deepEqual(browserExtensionItems(extensions, state, 7), [{ id: "vault", name: "Vault", icon: "data:image/png;base64,x", title: "Vault: 2 logins", badge: "2", badgeColor: "rgba(217, 48, 37, 1)" }]);
  assert.equal(browserExtensionItems(extensions, state, 9)[0].badge, "", "other tabs use the default badge");
  assert.equal(badgeColor("#fff"), "#fff");
  assert.equal(badgeColor(null), "");
});

test("the browser toolbar keeps Open in default browser in the address field and Extensions last", async () => {
  const panel = await readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8");
  const field = panel.slice(panel.indexOf('className="code-browser__field-actions"'), panel.indexOf("</form>"));
  assert.ok(field.includes('aria-label="Open in default browser"'), "open sits in the field's right edge");
  const header = panel.slice(panel.indexOf("</form>"), panel.indexOf("</header>"));
  assert.doesNotMatch(header, /Open in default browser/);
  assert.match(header, /<BrowserExtensionsMenu [^>]*\/>\}\s*<\/span>\s*$/, "Extensions takes the last toolbar slot, at the end of the right-hand group");
  assert.match(header, /onManage=\{onManageExtensions\}/);
  const menu = await readFile(new URL("../src/BrowserExtensionsMenu.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(menu, /if \(!items\.length\) return null/, "the button shows before any extension is added");
  assert.match(menu, /"Add extensions"/);
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /onManageExtensions=\{\(\) => openAppSettings\("extensions"\)\}/);
});

test("extensions stay in Outpost's browser session and the preload stays sandbox-safe", async () => {
  const main = await readFile(new URL("../electron/computers/browser-extensions.mjs", import.meta.url), "utf8");
  assert.match(main, /session\.fromPartition\(BROWSER_PARTITION\)/);
  assert.match(main, /BROWSER_PARTITION = "persist:orbit-code-browser"/);
  assert.doesNotMatch(main, /defaultSession/);
  assert.match(main, /clearStorageData\(\{ origin: `chrome-extension:\/\/\$\{id\}` \}\)/, "removing an extension deletes its data");
  const preload = await readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8");
  assert.equal(preload.match(/require\(/g).length, 1);
});

test("Web Store listings offer Add this extension, and settings search filters installed extensions", async () => {
  const storeId = "nngceckbapebfimnlniiiahkandclblb";
  assert.equal(webStoreListingId(`https://chromewebstore.google.com/detail/bitwarden/${storeId}?hl=en`), storeId);
  assert.equal(webStoreListingId("https://chromewebstore.google.com/category/extensions"), "");
  assert.equal(webStoreListingId(`https://example.test/${storeId}`), "");
  const installed = [{ id: storeId, name: "Bitwarden Password Manager", description: "Secure password vault" }, { id: "b".repeat(32), name: "Dark Reader", description: "" }];
  assert.deepEqual(filterBrowserExtensions(installed, "vault").map((item) => item.name), ["Bitwarden Password Manager"]);
  assert.equal(filterBrowserExtensions(installed, "  ").length, 2);

  const settings = await readFile(new URL("../src/AppSettingsModal.jsx", import.meta.url), "utf8");
  assert.match(settings, /extensions: \{ parent: "browser", label: "Extensions" \}/, "Extensions is a page inside Browser Use");
  assert.doesNotMatch(settings, /\{ id: "extensions", label: "Extensions"/, "not its own sidebar item");
  assert.match(settings, /onOpenExtensions=\{\(\) => onSectionChange\("extensions"\)\}/, "Browser Use links to it");
  assert.match(settings, /aria-label="Breadcrumb"/);
  assert.match(settings, /activeSection === "extensions" && <BrowserExtensionsSettings onOpenInBrowser=\{onOpenInBrowser\} \/>/);
  const page = await readFile(new URL("../src/BrowserExtensionsSettings.jsx", import.meta.url), "utf8");
  assert.match(page, /placeholder="Search extensions"/);
  assert.match(page, /Find extensions in the <button/);
  assert.doesNotMatch(page, /Developer mode|Load unpacked/, "no sideloading");
  const menu = await readFile(new URL("../src/BrowserExtensionsMenu.jsx", import.meta.url), "utf8");
  assert.match(menu, /Add this extension/);
});

test("Web Store listings get an Outpost install button that only the store's top frame can use", async () => {
  const preload = await readFile(new URL("../electron/computers/web-store-preload.cjs", import.meta.url), "utf8");
  assert.equal(preload.match(/require\(/g).length, 1, "sandboxed preloads may require only electron");
  assert.match(preload, /require\("electron"\)/);
  assert.match(preload, /process\.isMainFrame && location\.origin === STORE_ORIGIN/);
  assert.doesNotMatch(preload, /\.innerHTML\s*=/, "the store enforces Trusted Types");
  assert.doesNotMatch(preload, /exposeInMainWorld|executeInMainWorld|userAgent/, "no API or user-agent spoofing in the page");
  assert.match(preload, /Add to Outpost/);
  assert.match(preload, /Remove from Outpost/);
  const main = await readFile(new URL("../electron/computers/browser-extensions.mjs", import.meta.url), "utf8");
  assert.match(main, /frame !== event\.sender\.mainFrame \|\| frame\.origin !== WEB_STORE_ORIGIN/, "handlers refuse other frames and origins");
  assert.match(main, /"outpost-webstore:install": async[^]*?await install\(extensionId\)/, "store installs go through the verified installer");
  assert.match(main, /"outpost-webstore:remove": async[^]*?confirmRemove\(id\)/, "store removals ask first");
  assert.doesNotMatch(main, /setUserAgent/);
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /onOpenInBrowser=\{openUrlInOutpostBrowser\}/, "the store link opens in Outpost's browser");
});

test("granted host patterns cover narrower requests the way Chrome does", () => {
  const everySite = ["https://*/*", "http://*/*"];
  assert.equal(originCovered(everySite, "https://account.proton.me/*"), true, "the case that blocked Proton Pass sign-in");
  assert.equal(originCovered(everySite, "https://pass.proton.me/api/*"), true);
  assert.equal(originCovered(everySite, "ftp://example.com/*"), false);
  assert.equal(originCovered(["<all_urls>"], "https://example.com/*"), true);
  assert.equal(originCovered(["<all_urls>"], "<all_urls>"), true);
  assert.equal(originCovered(everySite, "<all_urls>"), false, "narrower grants never cover all URLs");
  assert.equal(originCovered(["*://*.proton.me/*"], "https://account.proton.me/*"), true);
  assert.equal(originCovered(["*://*.proton.me/*"], "https://proton.me/*"), true);
  assert.equal(originCovered(["*://*.proton.me/*"], "https://evilproton.me/*"), false, "subdomain wildcards need a dot boundary");
  assert.equal(originCovered(["https://example.com/app/*"], "https://example.com/other/*"), false);
  assert.equal(originCovered(["https://example.com/*"], "http://example.com/*"), false);
});

test("extension workers and pages see one chrome object under both names", async () => {
  const preload = await readFile(new URL("../electron/computers/extension-compat-preload.cjs", import.meta.url), "utf8");
  assert.equal(preload.match(/require\(/g).length, 1);
  assert.match(preload, /const isWorker = process\.type === "service-worker";/);
  assert.match(preload, /const isExtensionPage = !isWorker && globalThis\.location\?\.protocol === "chrome-extension:";/, "only extension contexts");
  assert.match(preload, /if \(\(isWorker \|\| isExtensionPage\) && "executeInMainWorld" in contextBridge\)/);
  assert.match(preload, /globalThis\.browser = globalThis\.chrome/);
  const main = await readFile(new URL("../electron/computers/browser-extensions.mjs", import.meta.url), "utf8");
  assert.ok(main.indexOf("new ElectronChromeExtensions(") < main.indexOf("outpost-extension-compat-"), "the alias preload registers after the library's preloads");
  assert.match(main, /router\.handle\("permissions\.contains"/);
  assert.doesNotMatch(main, /once\("destroyed", \(\) => crx\.removeTab/, "the library removes destroyed tabs itself; removeTab on a destroyed tab throws");
  assert.match(preload, /readyState !== "interactive"/, "popups report their CSS size before deferred scripts run");
  assert.match(preload, /ipcRenderer\.send\("outpost:extension-popup-size"/);
  assert.match(main, /if \(rect\.width <= bounds\.minWidth && rect\.height <= bounds\.minHeight\) return undefined;/, "skip the library's 25px reset that pages copy into their layout");
  assert.match(main, /!\/\^chrome-extension:\/\.test\(event\.senderFrame\?\.url \|\| ""\)/, "only extension pages may size a popup");
  assert.match(main, /router\.handle\("tabs\.getCurrent"[^]*?tabStore\.tabs\.has\(sender\) \? tabsApi\.getTabDetails\(sender\) : undefined/, "popups and workers get no current tab, as in Chrome");
});

test("every browser tab's Extensions menu keeps action updates until the last one closes", async () => {
  const source = await readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8");
  const listeners = new Map();
  const invoked = [];
  let orbit = null;
  const electron = {
    contextBridge: { exposeInMainWorld: (_name, api) => { orbit = api; } },
    ipcRenderer: {
      on: (channel, listener) => listeners.set(channel, [...(listeners.get(channel) || []), listener]),
      removeListener: (channel, listener) => listeners.set(channel, (listeners.get(channel) || []).filter((item) => item !== listener)),
      invoke: (...args) => { invoked.push(args.slice(2).join(" ") || args[0]); return Promise.resolve(); },
      send: () => {},
      sendSync: () => ({}),
    },
  };
  new Function("require", "process", source)(() => electron, { argv: [], platform: "darwin", versions: {} });
  const update = () => (listeners.get("browserAction.update") || []).forEach((listener) => listener());
  const heard = { first: 0, second: 0 };
  const stopFirst = orbit.onBrowserExtensionActions(() => { heard.first += 1; });
  const stopSecond = orbit.onBrowserExtensionActions(() => { heard.second += 1; });
  assert.deepEqual(invoked, ["browserAction.addObserver"], "one observer for the window");
  stopFirst();
  update();
  assert.deepEqual(heard, { first: 0, second: 1 }, "closing one tab leaves the others subscribed");
  assert.deepEqual(invoked, ["browserAction.addObserver"]);
  stopSecond();
  update();
  assert.deepEqual(heard, { first: 0, second: 1 });
  assert.deepEqual(invoked, ["browserAction.addObserver", "browserAction.removeObserver"], "the last menu removes the observer");
});

test("extensions act on the browser tab the user is looking at", async () => {
  const main = await readFile(new URL("../electron/computers/browser-extensions.mjs", import.meta.url), "utf8");
  assert.match(main, /router\.handle\(\s*"browserAction\.activate",[^]*?selectTab\(details\?\.tabId\);\s*return libraryActivate\.callback\(event, details\);/, "a toolbar click selects its tab before the popup opens");
  assert.match(main, /allowRemote: libraryActivate\.allowRemote, extensionContext: libraryActivate\.extensionContext/, "the override keeps the remote channel Outpost's toolbar uses");
  assert.match(main, /"outpost:browser-extension-select-tab": \(_event, tabId\) => selectTab\(tabId\)/);
  const preload = await readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8");
  assert.match(preload, /selectBrowserExtensionTab: \(tabId\) => ipcRenderer\.invoke\("outpost:browser-extension-select-tab", tabId\)/);
  const panel = await readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8");
  assert.match(panel, /if \(active && guestTabId\) window\.outpost\?\.selectBrowserExtensionTab\?\.\(guestTabId\)/, "showing a pane tab makes it the active tab");
});
