import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRemoteMain, macDisplayName } from "../electron/remote/remote-main.mjs";
import { decodePairingLink } from "../src/remoteProtocol.js";
import { mobileSocketUrl } from "../src/mobileConnection.js";
import { relaySocketEndpoint, parseOptions } from "../scripts/deploy-remote-relay.mjs";

const [settings, mobile, app, preload, main, styles] = await Promise.all([
  readFile(new URL("../src/AppSettingsModal.jsx", import.meta.url), "utf8"),
  readFile(new URL("../src/MobileSettings.jsx", import.meta.url), "utf8"),
  readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8"),
  readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
  readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
]);

test("Settings has a Mobile page in the App group for pairing phones", () => {
  assert.match(settings, /id: "notifications"[\s\S]*id: "mobile", label: "Mobile", icon: DeviceMobile[\s\S]*id: "usage"/);
  assert.match(settings, /activeSection === "mobile" && <MobileSettings \/>/);
  assert.match(mobile, /Allow phone access/);
  assert.match(mobile, /Show pairing code/);
  assert.match(mobile, /window\.outpost\.createRemotePairing\(\)/);
  assert.match(mobile, /window\.outpost\.revokeRemoteDevice\(device\.id\)/);
  assert.match(mobile, /Keep this Mac awake[\s\S]*window\.outpost\.setRemoteKeepAwake\(!power\.keepAwake\)/);
  assert.match(mobile, /power\?\.lidSupported && [\s\S]*Stay awake with the lid closed[\s\S]*window\.outpost\.setRemoteLidClosedAwake\(!power\.lidClosed\)/);
  assert.match(styles, /\.mobile-pairing__qr \{/);
});

test("the renderer bridge and preload expose Outpost Remote without new preload requires", () => {
  for (const name of ["remoteStatus", "setRemoteEnabled", "setRemoteConfig", "createRemotePairing", "cancelRemotePairing", "revokeRemoteDevice", "onRemoteStatus", "onRemoteSubscriptions", "onRemoteCommand", "remoteCommandResult", "remotePublish", "remoteRendererReady", "setRemoteKeepAwake", "setRemoteLidClosedAwake"]) {
    assert.match(preload, new RegExp(`${name}: `), name);
  }
  assert.equal((preload.match(/require\(/g) || []).length, 1);
  assert.match(app, /useRemoteBridge\(\{ bots, selectedId, hydrated: hydrated && !ISOLATED_PREVIEW_FIXTURE, onCommand: handleRemoteCommand, catalog: remoteCatalog, describeModel: describeRemoteModel, cloudStarts \}\)/, "the isolated preview never publishes fixture threads to Outpost Remote");
  assert.match(app, /function updateRemoteThreadSettings/);
  assert.match(app, /async function sendRemoteMessage/);
  assert.match(app, /async function answerRemotePrompt/);
});

test("a phone message is acknowledged when its run starts, not when the agent finishes", () => {
  const send = app.slice(app.indexOf("async function sendRemoteMessage"), app.indexOf("async function stopRemoteRun"));
  assert.doesNotMatch(send, /await startMessageRun/);
  assert.match(send, /void startMessageRun\(bot, message\)\.catch\(/);
  assert.equal((send.match(/beginRun\(/g) || []).length, 3, "new, parked, and live sends all start without waiting");
});

test("main starts Outpost Remote and can reopen the window hidden for a phone", () => {
  assert.match(main, /createRemoteMain\(\{/);
  assert.match(main, /createWindow\(\{ show: false \}\)/);
  assert.match(main, /function createWindow\(\{ show = true \} = \{\}\)/);
  assert.match(main, /remoteMain\.start\(\);/);
  assert.match(main, /remoteMain\.stop\(\);/);
  assert.match(main, /power: \{ powerMonitor, powerSaveBlocker, markerPath: join\(app\.getPath\("userData"\), "remote-sleep-hold\.pid"\) \}/);
});

test("the Mac's display name comes from scutil, falling back to the hostname", () => {
  assert.equal(macDisplayName({ run: () => "Alex’s MacBook Pro\n", fallback: () => "x" }), "Alex’s MacBook Pro");
  assert.equal(macDisplayName({ run: () => { throw new Error("no scutil"); }, fallback: () => "studio.local" }), "studio");
});

test("the relay deploy script saves a wss endpoint", () => {
  assert.equal(relaySocketEndpoint("https://orbit-remote-relay.example.workers.dev/"), "wss://orbit-remote-relay.example.workers.dev");
  assert.deepEqual(parseOptions(["--dry-run"]), { domain: "", dryRun: true, help: false });
  assert.equal(parseOptions(["--domain", "relay.example.com"]).domain, "relay.example.com");
});

test("Settings exposes user-owned direct and self-hosted relay networking without a hardcoded Outpost relay", async () => {
  const remoteMain = await readFile(new URL("../electron/remote/remote-main.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(remoteMain, /wss:\/\/relay\.orbt\.me/);
  assert.match(mobile, /Same Wi-Fi/);
  assert.match(mobile, /Tailscale/);
  assert.match(mobile, /Save relay files/);
  assert.match(preload, /exportRemoteRelay: .*outpost:remote-export-relay/);
  assert.match(mobile, /Check connection/);
  assert.match(mobile, /Advanced/);
  assert.doesNotMatch(mobile, /Simulate|<select|Connection mode/);
});

test("relay addresses use secure WebSockets and reject ambiguous endpoints", () => {
  assert.equal(mobileSocketUrl(" https://my-relay.example.workers.dev/ ", true), "wss://my-relay.example.workers.dev");
  assert.equal(mobileSocketUrl("wss://relay.example.com", true), "wss://relay.example.com");
  assert.equal(mobileSocketUrl("ws://mac.tailnet.ts.net:47831/"), "ws://mac.tailnet.ts.net:47831");
  for (const value of ["", "invalid", "ws://example.org", "http://example.org", "wss://a:b@example.org", "https://example.org/api", "https://example.org/?a", "wss://example.org/#b"]) {
    assert.throws(() => mobileSocketUrl(value, true));
  }
});

function settingsFixture(t, initial = {}, keychain = "", dialog = null) {
  const handlers = new Map();
  const interfaces = {
    en0: [{ family: "IPv4", address: "192.168.1.42" }],
    utun5: [{ family: "IPv4", address: "100.88.12.5" }],
  };
  const remote = createRemoteMain({
    dialog,
    store: { get: (key, fallback) => initial[key] ?? fallback, set: patch => Object.assign(initial, patch) },
    ipcMain: { on() {}, handle: (name, callback) => handlers.set(name, callback) },
    getMainWindow: () => null,
    encryptSecret: value => value, decryptSecret: value => value,
    readKeychain: async () => keychain,
    interfaces: () => interfaces, relayOverride: "",
  });
  t.after(() => remote.stop());
  return { interfaces, remote, invoke: (name, config) => handlers.get("outpost:remote-" + name)({}, config) };
}

test("relay export respects cancellation and writes only the two bundled Worker files to a fresh folder", async t => {
  const root = await mkdtemp(join(tmpdir(), "orbit-relay-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let canceled = true;
  const { invoke } = settingsFixture(t, {}, "", { showOpenDialog: async () => ({ canceled, filePaths: [root] }) });
  assert.equal(await invoke("export-relay"), null);
  assert.deepEqual(await readdir(root), []);
  canceled = false;
  const folder = await invoke("export-relay");
  assert.notEqual(folder, await invoke("export-relay"));
  const files = ["index.js", "wrangler.jsonc"];
  assert.deepEqual((await readdir(folder)).sort(), files);
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  for (const name of files) {
    assert.ok(pkg.build.files.includes(`relay-worker/${name}`));
    assert.deepEqual(await readFile(join(folder, name)), await readFile(new URL(`../relay-worker/${name}`, import.meta.url)));
  }
});

test("Wi-Fi and Tailscale track only the selected interface and retain port settings", async t => {
  const { invoke, interfaces } = settingsFixture(t);
  assert.equal((await invoke("status")).activeAddress, "ws://192.168.1.42:47831");
  assert.equal(invoke("set-config", { directKind: "tailscale", port: 5555 }).activeAddress, "ws://100.88.12.5:5555");
  interfaces.utun5[0].address = "100.112.2.3";
  assert.equal((await invoke("status")).activeAddress, "ws://100.112.2.3:5555");
  delete interfaces.utun5;
  assert.equal((await invoke("status")).activeAddress, "");
  assert.equal(invoke("set-config", { directKind: "lan" }).activeAddress, "ws://192.168.1.42:5555");
  assert.throws(() => invoke("set-config", { port: 80 }), /port/);
  await assert.rejects(invoke("create-pairing"), /connection/);
});

test("existing direct overrides and paired Macs keep their original address", async t => {
  const { invoke } = settingsFixture(t, { "remote.devices": [{ id: "phone" }] });
  assert.equal((await invoke("status")).activeAddress, "ws://100.88.12.5:47831");
  const custom = settingsFixture(t, { "remote.directUrl": "wss://studio.example.org" });
  assert.equal((await custom.invoke("status")).activeAddress, "wss://studio.example.org");
});

test("a relay saved by the Mac deploy script is available to Settings and pairing", async t => {
  const endpoint = "wss://relay.example.org";
  const { invoke } = settingsFixture(t, { "remote.mode": "relay" }, endpoint);
  assert.equal((await invoke("status")).activeAddress, endpoint);
  assert.equal(invoke("set-config", { mode: "direct" }).relayUrl, endpoint);
  const next = invoke("set-config", { mode: "relay", relayUrl: "https://relay2.example.org/" });
  assert.equal(next.activeAddress, "wss://relay2.example.org");
  assert.throws(() => invoke("set-config", { mode: "relay", relayUrl: "" }));
  assert.equal((await invoke("status")).activeAddress, next.activeAddress);
});

test("the live listener issues and cancels pairing codes for the selected address", { timeout: 5000 }, async t => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const { invoke, remote } = settingsFixture(t, { "remote.port": port });
  invoke("set-enabled", true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(remote.host.status().relay, "connected");
  const first = decodePairingLink((await invoke("create-pairing")).link);
  assert.equal(first.relayUrl, `ws://192.168.1.42:${port}`);
  const switched = invoke("set-config", { mode: "direct", directKind: "tailscale", directUrl: "" });
  assert.equal(switched.pairing, null);
  const second = decodePairingLink((await invoke("create-pairing")).link);
  assert.equal(second.relayUrl, `ws://100.88.12.5:${port}`);
  assert.equal(second.hostId, first.hostId);
  assert.notEqual(second.code, first.code);
  assert.equal(invoke("set-enabled", false).pairing, null);
});

test("a missing relay never opens a direct listener", async t => {
  const { invoke, remote } = settingsFixture(t, { "remote.mode": "relay" });
  invoke("set-enabled", true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(remote.host.status().relay, "unconfigured");
  assert.equal(remote.host.status().listeningPort, 0);
  assert.equal((await invoke("status")).activeAddress, "");
});
