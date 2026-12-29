import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createSitePermissionStore,
  forwardsGuestKey,
  holdsAgentDownload,
  nextZoomFactor,
  siteOrigin,
  sitePermissionCheckKeys,
  sitePermissionKeys,
  uniqueDownloadPath,
} from "../electron/computers/browser-pane-rules.mjs";
import {
  browserContextMenuEntries,
  browserDownloadProgress,
  browserDownloadStatus,
  browserLoadError,
  browserTabTitle,
  browserTabTitleUpdate,
  browserZoomLabel,
  formatBytes,
  onBrowserBridge,
} from "../src/browserPage.js";
import { codeBrowserAddressTarget, codeBrowserSearchUrl, codeBrowserTextIsSearch, normalizeCodeBrowserSearchEngine } from "../src/codeBrowser.js";
import { codePaneTabLabel } from "../src/codePane.js";

test("pages get quiet permissions, ask for private ones, and are refused the rest", () => {
  assert.deepEqual(sitePermissionKeys("fullscreen"), []);
  assert.deepEqual(sitePermissionKeys("clipboard-sanitized-write"), []);
  assert.deepEqual(sitePermissionKeys("media", { mediaTypes: ["video", "audio"] }), ["camera", "microphone"]);
  assert.deepEqual(sitePermissionKeys("media", { mediaTypes: ["audio"] }), ["microphone"]);
  assert.equal(sitePermissionKeys("media", { mediaTypes: [] }), null);
  assert.deepEqual(sitePermissionKeys("geolocation"), ["geolocation"]);
  assert.deepEqual(sitePermissionKeys("notifications"), ["notifications"]);
  assert.equal(sitePermissionKeys("display-capture"), null, "screen sharing has no picker, so it is refused");
  assert.equal(sitePermissionKeys("hid"), null);
  assert.equal(sitePermissionKeys("unknown"), null);
  assert.deepEqual(sitePermissionCheckKeys("media", { mediaType: "video" }), ["camera"]);
  assert.equal(sitePermissionCheckKeys("media", { mediaType: "unknown" }), null);
  assert.deepEqual(sitePermissionCheckKeys("notifications"), ["notifications"]);
});

test("site answers are kept per origin, saved to disk, and reset one at a time", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-site-permissions-"));
  try {
    const file = join(directory, "browser-site-permissions.json");
    const store = createSitePermissionStore(file);
    assert.equal(siteOrigin("https://meet.example.com/room?x=1"), "https://meet.example.com");
    assert.equal(siteOrigin("chrome-extension://abc/page.html"), "", "only web pages have site answers");
    store.set("https://meet.example.com", "camera", "allow");
    store.set("https://meet.example.com", "notifications", "block");
    store.set("https://meet.example.com", "hid", "allow");
    store.set("https://meet.example.com", "camera", "maybe");
    assert.equal(store.get("https://meet.example.com", "camera"), "allow");
    assert.equal(store.get("https://other.example.com", "camera"), "");
    assert.deepEqual(store.list("https://meet.example.com"), [
      { key: "camera", name: "Camera", value: "allow" },
      { key: "notifications", name: "Notifications", value: "block" },
    ]);
    await store.flush();
    const reopened = createSitePermissionStore(file);
    assert.equal(reopened.get("https://meet.example.com", "notifications"), "block");
    reopened.reset("https://meet.example.com", "notifications");
    reopened.reset("https://meet.example.com", "camera");
    await reopened.flush();
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), {});
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("agent downloads wait for an OK unless the setting or the site allows them", async () => {
  assert.equal(holdsAgentDownload({ inPane: true, agent: false }), false, "pages the user drives save straight away");
  assert.equal(holdsAgentDownload({ inPane: false, agent: true }), false, "only the pane holds downloads");
  assert.equal(holdsAgentDownload({ inPane: true, agent: true }), true);
  assert.equal(holdsAgentDownload({ inPane: true, agent: true, allowAll: true }), false, "Downloads without asking lets every site through");
  assert.equal(holdsAgentDownload({ inPane: true, agent: true, siteAnswer: "allow" }), false, "Always allow lets that site through");
  assert.equal(holdsAgentDownload({ inPane: true, agent: true, siteAnswer: "block" }), true);

  const directory = await mkdtemp(join(tmpdir(), "orbit-site-downloads-"));
  try {
    const store = createSitePermissionStore(join(directory, "browser-site-permissions.json"));
    store.set("https://reports.example.com", "downloads", "allow");
    assert.deepEqual(store.list("https://reports.example.com"), [{ key: "downloads", name: "Automatic downloads", value: "allow" }], "site info lists it so it can be reset");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("page zoom steps through Chrome's levels", () => {
  assert.equal(nextZoomFactor(1, 1), 1.1);
  assert.equal(nextZoomFactor(1.1, 1), 1.25);
  assert.equal(nextZoomFactor(1, -1), 0.9);
  assert.equal(nextZoomFactor(1.05, -1), 1, "an in-between factor moves to the nearest step");
  assert.equal(nextZoomFactor(5, 1), 5);
  assert.equal(nextZoomFactor(0.25, -1), 0.25);
  assert.equal(nextZoomFactor(1.75, 0), 1);
  assert.equal(browserZoomLabel(1), "");
  assert.equal(browserZoomLabel(1.1), "110%");
  assert.equal(browserZoomLabel(0.67), "67%");
});

test("downloads never overwrite a file and keep a safe name", () => {
  const taken = new Set(["/d/report.pdf", "/d/report (1).pdf", "/d/download"]);
  const exists = (path) => taken.has(path);
  assert.equal(uniqueDownloadPath("/d", "report.pdf", exists), "/d/report (2).pdf");
  assert.equal(uniqueDownloadPath("/d", "notes.txt", exists), "/d/notes.txt");
  assert.equal(uniqueDownloadPath("/d", "../../etc/passwd", exists), "/d/-..-etc-passwd", "path separators cannot leave the folder");
  assert.equal(uniqueDownloadPath("/d", "", exists), "/d/download (1)");
  assert.equal(uniqueDownloadPath("/d", ".hidden", exists), "/d/hidden");
});

test("a focused page hands back browser shortcuts but keeps its editing keys", () => {
  const press = (key, extra = {}) => forwardsGuestKey({ type: "keyDown", key, meta: true, ...extra }, "darwin");
  for (const key of ["l", "r", "f", "g", "t", "[", "]", "."]) assert.equal(press(key), true, `Cmd+${key}`);
  assert.equal(press("C", { shift: true }), true, "Cmd+Shift+C annotates");
  for (const key of ["c", "v", "x", "a", "z", "b", "p", "w", "=", "0"]) assert.equal(press(key), false, `Cmd+${key} stays with the page or the menu`);
  assert.equal(press("f", { alt: true }), false);
  assert.equal(forwardsGuestKey({ type: "keyUp", key: "f", meta: true }, "darwin"), false);
  assert.equal(forwardsGuestKey({ type: "keyDown", key: "f", control: true }, "darwin"), false, "Ctrl is not Cmd on macOS");
  assert.equal(forwardsGuestKey({ type: "keyDown", key: "f", control: true }, "linux"), true);
});

test("the address bar searches words and opens addresses", () => {
  assert.equal(codeBrowserTextIsSearch("laravel routing"), true);
  assert.equal(codeBrowserTextIsSearch("orbit"), true);
  assert.equal(codeBrowserTextIsSearch("?example.com"), true);
  assert.equal(codeBrowserTextIsSearch("example.com"), false);
  assert.equal(codeBrowserTextIsSearch("localhost"), false);
  assert.equal(codeBrowserTextIsSearch("localhost:3000"), false);
  assert.equal(codeBrowserTextIsSearch("https://example.com/a b"), false);
  assert.equal(codeBrowserAddressTarget("laravel routing"), "https://www.google.com/search?q=laravel%20routing");
  assert.equal(codeBrowserAddressTarget("? example.com", "duckduckgo"), "https://duckduckgo.com/?q=example.com");
  assert.equal(codeBrowserAddressTarget("example.com/app"), "https://example.com/app");
  assert.equal(codeBrowserAddressTarget("localhost:5173"), "http://localhost:5173");
  assert.equal(codeBrowserAddressTarget("javascript:alert(1)"), "", "blocked schemes neither load nor search");
  assert.equal(codeBrowserAddressTarget("?"), "");
  assert.equal(codeBrowserSearchUrl("a&b", "bing"), "https://www.bing.com/search?q=a%26b");
  assert.equal(normalizeCodeBrowserSearchEngine("yahoo"), "google");
});

test("the page menu offers what was right-clicked, then Inspect", () => {
  const labels = (params, state) => browserContextMenuEntries(params, state).map((entry) => entry.label);
  assert.deepEqual(labels({}, { canBack: true }), ["Back", "Forward", "Reload", "Print…", "Inspect"]);
  const page = browserContextMenuEntries({}, { canBack: true });
  assert.equal(page.find((entry) => entry.id === "forward").disabled, true);
  assert.equal(page.find((entry) => entry.id === "print").separatorBefore, true);
  assert.deepEqual(labels({ linkURL: "https://example.com/a" }), ["Open link in new tab", "Open link in default browser", "Copy link address", "Inspect"]);
  assert.deepEqual(labels({ linkURL: "javascript:void(0)" }), ["Back", "Forward", "Reload", "Print…", "Inspect"], "script links are not offered");
  assert.deepEqual(labels({ mediaType: "image", srcURL: "https://example.com/a.png" }), ["Open image in new tab", "Save image to Downloads", "Copy image", "Copy image address", "Inspect"]);
  assert.deepEqual(labels({ selectionText: "  a long run of selected words here  " }, { searchLabel: "DuckDuckGo" }), ["Copy", 'Search DuckDuckGo for "a long run of selected…"', "Inspect"]);
  const editable = browserContextMenuEntries({ isEditable: true, misspelledWord: "teh", dictionarySuggestions: ["the", "ten"], editFlags: { canPaste: true, canSelectAll: true } });
  assert.deepEqual(editable.map((entry) => entry.label), ["the", "ten", "Add to dictionary", "Undo", "Redo", "Cut", "Copy", "Paste", "Select all", "Inspect"]);
  assert.equal(editable.find((entry) => entry.id === "cut").disabled, true);
  assert.equal(editable.find((entry) => entry.id === "paste").disabled, false);
  assert.equal(editable.find((entry) => entry.id === "undo").separatorBefore, true);
  const noSuggestions = browserContextMenuEntries({ isEditable: true, misspelledWord: "zzxq" });
  assert.equal(noSuggestions[0].label, "No spelling suggestions");
  assert.equal(noSuggestions[0].disabled, true);
});

test("failed loads explain themselves, and aborts are not failures", () => {
  assert.equal(browserLoadError({ errorCode: -3, errorDescription: "ERR_ABORTED" }), null);
  const local = browserLoadError({ errorCode: -102, errorDescription: "ERR_CONNECTION_REFUSED", validatedURL: "http://localhost:5173/" });
  assert.equal(local.title, "Nothing is running at localhost:5173");
  assert.equal(local.detail, "Start your dev server, then try again.");
  assert.equal(local.local, true);
  assert.equal(browserLoadError({ errorCode: -102, validatedURL: "https://example.com" }).detail, "example.com refused to connect.");
  assert.match(browserLoadError({ errorCode: -105, validatedURL: "https://exmaple.com" }).detail, /could not find exmaple\.com/);
  assert.equal(browserLoadError({ errorCode: -202, errorDescription: "ERR_CERT_AUTHORITY_INVALID", validatedURL: "https://self.test" }).title, "Your connection is not private");
  assert.equal(browserLoadError({ errorCode: -106 }).title, "You're offline");
  assert.equal(browserLoadError({ errorCode: -999, validatedURL: "https://example.com" }).code, "Error -999");
});

test("download rows read like Chrome's", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1500), "2 KB");
  assert.equal(formatBytes(42_000_000), "42 MB");
  assert.equal(browserDownloadStatus({ state: "progressing", path: "/d/a", receivedBytes: 1_500_000, totalBytes: 4_000_000 }), "1.5 MB of 4.0 MB");
  assert.equal(browserDownloadStatus({ state: "progressing", path: "", receivedBytes: 0 }), "Choose where to save it");
  assert.equal(browserDownloadStatus({ state: "progressing", held: true, awaitingApproval: true }), "Waiting for your OK");
  assert.equal(browserDownloadStatus({ state: "completed", held: true, awaitingApproval: true, totalBytes: 10 }), "Waiting for your OK");
  assert.equal(browserDownloadStatus({ state: "progressing", path: "", held: true, receivedBytes: 1_500_000, totalBytes: 4_000_000 }), "1.5 MB of 4.0 MB");
  assert.equal(browserDownloadStatus({ state: "completed", totalBytes: 2_500_000 }), "2.5 MB");
  assert.equal(browserDownloadStatus({ state: "cancelled" }), "Canceled");
  assert.equal(browserDownloadStatus({ state: "interrupted" }), "Failed");
  assert.equal(browserDownloadProgress({ state: "progressing", receivedBytes: 1, totalBytes: 4 }), 0.25);
  assert.equal(browserDownloadProgress({ state: "progressing", receivedBytes: 1, totalBytes: 0 }), null);
});

test("browser tabs show the page title once it has one", () => {
  assert.equal(browserTabTitle("  Pull   requests ", "https://github.com/pulls"), "Pull requests");
  assert.equal(browserTabTitle("github.com/pulls", "https://github.com/pulls"), "", "a title that is just the address falls back to the host");
  assert.equal(browserTabTitleUpdate("Northwind", "localhost:3000/", "http://localhost:3000/", false), "Northwind", "a hot reload that briefly drops <title> keeps the last title");
  assert.equal(browserTabTitleUpdate("Northwind", "localhost:3000/about", "http://localhost:3000/about", true), "", "a new document without a title falls back to the host");
  assert.equal(browserTabTitleUpdate("Northwind", "About", "http://localhost:3000/about", false), "About");
  const urls = { browser: "https://github.com/pulls", "browser:2": "https://example.com/" };
  assert.equal(codePaneTabLabel("browser", ["browser", "browser:2"], urls, {}, {}, {}, { browser: { title: "Pull requests" } }), "Pull requests");
  assert.equal(codePaneTabLabel("browser:2", ["browser", "browser:2"], urls, {}, {}, {}, { "browser:2": { title: "" } }), "example.com");
  assert.equal(codePaneTabLabel("browser", ["browser"], {}, {}, {}, {}, { browser: { title: "Stale" } }), "New tab", "a blank tab ignores a title left from an earlier page");
});

test("bridge events share one listener across every open tab", () => {
  let subscriptions = 0;
  let unsubscriptions = 0;
  let emit = () => {};
  const api = { onBrowserThing: (callback) => { subscriptions += 1; emit = callback; return () => { unsubscriptions += 1; }; } };
  const seen = [];
  const stopA = onBrowserBridge("onBrowserThing", (value) => seen.push(["a", value]), api);
  const stopB = onBrowserBridge("onBrowserThing", (value) => seen.push(["b", value]), api);
  emit(1);
  stopA();
  emit(2);
  stopB();
  assert.equal(subscriptions, 1);
  assert.equal(unsubscriptions, 1);
  assert.deepEqual(seen, [["a", 1], ["b", 1], ["b", 2]]);
  assert.equal(typeof onBrowserBridge("missing", () => {}, api), "function");
});
