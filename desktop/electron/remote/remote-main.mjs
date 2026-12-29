import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hostname, networkInterfaces } from "node:os";
import WebSocket, { WebSocketServer } from "ws";
import { isTailscaleIpv4, mobileSocketUrl } from "../../src/mobileConnection.js";
import { createRemoteHost } from "./remote-host.mjs";
import { createLocalChatHub } from "./local-chat-hub.mjs";
import { createRemotePower } from "./remote-power.mjs";

export const REMOTE_RELAY_ENDPOINT_SERVICE = "com.orbit.remote-relay-endpoint";
export const DEFAULT_DIRECT_PORT = 47831;
const RENDERER_WAIT_MS = 30_000;
const COMMAND_TIMEOUT_MS = 30_000;
const SECRET_FIELDS = new Set(["hostSecret", "staticPrivateKey"]);
const STORE_FIELDS = ["enabled", "hostId", "hostSecret", "staticPrivateKey", "staticPublicKey", "devices"];

/** The Mac's user-facing name ("Alex's MacBook Pro"), shown on the phone. */
export function macDisplayName({ run = execFileSync, fallback = hostname } = {}) {
  try {
    const name = String(run("/usr/sbin/scutil", ["--get", "ComputerName"], { encoding: "utf8", timeout: 1_000 }) || "").trim();
    if (name) return name;
  } catch {
    // Not macOS, or scutil is unavailable.
  }
  return String(fallback() || "Mac").replace(/\.local$/i, "");
}

/** Detects user-owned Tailscale and Wi-Fi/LAN WebSocket addresses for this Mac. */
export function detectDirectEndpoints({ port = DEFAULT_DIRECT_PORT, interfaces = networkInterfaces() } = {}) {
  const cleanPort = Number(port) || DEFAULT_DIRECT_PORT;
  const tailscale = [];
  const lan = [];
  for (const [iface, entries] of Object.entries(interfaces || {})) {
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!entry || entry.internal || entry.family !== "IPv4" || !entry.address) continue;
      if (isTailscaleIpv4(entry.address)) {
        tailscale.push({ kind: "tailscale", label: `Tailscale (${entry.address})`, url: `ws://${entry.address}:${cleanPort}`, interface: iface });
      } else if (!/^(utun|awdl|llw|anpi|bridge|vmenet)/.test(iface)) {
        lan.push({ kind: "lan", label: `Wi-Fi / LAN (${entry.address})`, url: `ws://${entry.address}:${cleanPort}`, interface: iface });
      }
    }
  }
  return [...tailscale, ...lan];
}

/**
 * Outpost Remote's main-process wiring: persisted host identity and paired
 * devices (secrets encrypted with safeStorage), direct WebSocket listener on
 * this Mac (for Wi-Fi or Tailscale) or an optional user-supplied relay URL,
 * IPC for Settings, and the request/response bridge to the renderer.
 */
export function createRemoteMain({ ipcMain, dialog, store, encryptSecret, decryptSecret, readKeychain, getMainWindow, createHiddenWindow, power: powerOptions = null, interfaces = networkInterfaces, relayOverride = process.env.ORBIT_RELAY_URL, log = () => {} }) {
  let rendererReady = false;
  let power = null;
  let subscriptions = { active: false, keys: [] };
  let hostSubscriptions = { active: false, keys: [] };
  let localSubscriptions = { active: false, keys: [] };
  const readyWaiters = new Set();
  const pendingCommands = new Map();
  let displayName = "";

  const settings = {
    read() {
      const value = {};
      for (const field of STORE_FIELDS) {
        const stored = store.get(`remote.${field}`, undefined);
        value[field] = SECRET_FIELDS.has(field) ? decryptSecret(stored) || "" : stored;
      }
      if (Array.isArray(value.devices)) value.devices = value.devices.map(({ sealedPush, ...device }) => {
        if (!sealedPush) return device;
        try { return { ...device, phonePush: JSON.parse(decryptSecret(sealedPush)) }; } catch { return device; }
      });
      return value;
    },
    write(patch = {}) {
      if (Array.isArray(patch.devices)) patch = {
        ...patch,
        devices: patch.devices.map(({ phonePush, ...device }) =>
          phonePush ? { ...device, sealedPush: encryptSecret(JSON.stringify(phonePush)) } : device),
      };
      const entries = Object.entries(patch).filter(([field]) => STORE_FIELDS.includes(field));
      if (!entries.length) return;
      store.set(Object.fromEntries(entries.map(([field, value]) => [`remote.${field}`, SECRET_FIELDS.has(field) ? encryptSecret(String(value)) : value])));
    },
  };

  function configuredPort() {
    const raw = Number(store.get("remote.port", DEFAULT_DIRECT_PORT));
    return Number.isInteger(raw) && raw >= 1024 && raw <= 65535 ? raw : DEFAULT_DIRECT_PORT;
  }

  const envRelay = String(relayOverride || "").trim();
  let keychainRelay = "";

  function configuredMode() {
    return (envRelay || store.get("remote.mode") === "relay") ? "relay" : "direct";
  }

  function relayAddress() {
    return envRelay || store.get("remote.relayUrl", "") || keychainRelay;
  }

  async function loadRelayAddress() {
    if (!relayAddress()) keychainRelay = String(await readKeychain?.(REMOTE_RELAY_ENDPOINT_SERVICE) || "").trim();
    return relayAddress();
  }

  function connection(port) {
    const candidates = detectDirectEndpoints({ port, interfaces: interfaces() });
    const directUrl = store.get("remote.directUrl", "");
    let directKind = store.get("remote.directKind", "");
    if (!directKind) {
      // Preserve the original Tailscale-first default on already paired Macs.
      const existing = store.get("remote.devices", []).length > 0;
      directKind = existing ? candidates[0]?.kind || "lan" : "lan";
      if (directUrl) {
        const hostname = URL.parse(directUrl)?.hostname || "";
        directKind = isTailscaleIpv4(hostname) || hostname.endsWith(".ts.net") ? "tailscale" : "lan";
      }
    }
    const automatic = candidates.find(candidate => candidate.kind === directKind)?.url;
    const mode = configuredMode();
    const relayUrl = relayAddress();
    return {
      mode, port, candidates, directUrl, directKind, relayUrl, relayLocked: Boolean(envRelay),
      activeAddress: mode === "relay" ? relayUrl : directUrl || automatic || "",
    };
  }

  function liveWindow() {
    const win = getMainWindow();
    return win && !win.isDestroyed() ? win : null;
  }

  function sendToRenderer(channel, payload) {
    liveWindow()?.webContents.send(channel, payload);
  }

  async function readyRenderer() {
    if (rendererReady && liveWindow()) return liveWindow();
    if (!liveWindow()) createHiddenWindow();
    await new Promise((resolve, reject) => {
      const waiter = { resolve, reject };
      waiter.timer = setTimeout(() => {
        readyWaiters.delete(waiter);
        reject(new Error("Outpost on your Mac is still opening. Try again in a moment."));
      }, RENDERER_WAIT_MS);
      readyWaiters.add(waiter);
    });
    return liveWindow();
  }

  function rendererGone() {
    rendererReady = false;
    for (const [requestId, pending] of pendingCommands) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Outpost on your Mac reloaded. Try again."));
      pendingCommands.delete(requestId);
    }
  }

  function applySubscriptions() {
    const keys = [...new Set([...hostSubscriptions.keys, ...localSubscriptions.keys])];
    const next = { active: hostSubscriptions.active || localSubscriptions.active, keys };
    subscriptions = next;
    if (next.active && !rendererReady) void readyRenderer().catch(() => {});
    sendToRenderer("outpost:remote-subscriptions", next);
  }

  async function rendererCommand(command) {
    const win = await readyRenderer();
    if (!win) throw new Error("Outpost on your Mac is not open.");
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingCommands.delete(requestId);
        reject(new Error("Outpost on your Mac did not answer."));
      }, COMMAND_TIMEOUT_MS);
      pendingCommands.set(requestId, { resolve, reject, timer });
      win.webContents.send("outpost:remote-command", { requestId, command });
    });
  }

  const localChat = createLocalChatHub({
    command: rendererCommand,
    onSubscriptions: (next) => {
      localSubscriptions = next;
      applySubscriptions();
    },
    log,
  });

  const host = createRemoteHost({
    settings,
    relayUrl: () => configuredMode() === "relay" ? loadRelayAddress() : "",
    pairingUrl: ({ listeningPort }) => connection(listeningPort || configuredPort()).activeAddress,
    directPort: () => configuredMode() === "direct" ? configuredPort() : -1,
    hostName: () => {
      if (!displayName) displayName = macDisplayName();
      return displayName;
    },
    WebSocketImpl: WebSocket,
    WebSocketServerImpl: WebSocketServer,
    renderer: {
      command: rendererCommand,
      setSubscriptions(next) {
        hostSubscriptions = next;
        applySubscriptions();
      },
    },
    onStatus: (status) => sendToRenderer("outpost:remote-status-changed", withMetadata(status)),
    log,
  });

  function withMetadata(status) {
    const port = status.listeningPort || configuredPort();
    return {
      ...status,
      ...connection(port),
      power: power?.status() ?? null,
    };
  }

  function currentStatus() {
    return withMetadata(host.status());
  }

  function reconnectAfterWake() {
    log("remote.resume");
    host.restart();
  }

  const fromMainWindow = (event) => {
    const win = liveWindow();
    return Boolean(win) && event.sender === win.webContents;
  };

  ipcMain.on("outpost:remote-renderer-ready", (event) => {
    if (!fromMainWindow(event)) return;
    rendererReady = true;
    for (const waiter of readyWaiters) {
      clearTimeout(waiter.timer);
      waiter.resolve();
    }
    readyWaiters.clear();
    event.sender.send("outpost:remote-subscriptions", subscriptions);
  });
  ipcMain.on("outpost:remote-command-result", (event, result = {}) => {
    if (!fromMainWindow(event)) return;
    const pending = pendingCommands.get(result.requestId);
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingCommands.delete(result.requestId);
    if (result.ok) pending.resolve(result.result);
    else pending.reject(new Error(String(result.error || "Outpost could not do that.")));
  });
  ipcMain.on("outpost:remote-publish", (event, update) => {
    if (!fromMainWindow(event)) return;
    host.publish(update);
    localChat.publish(update);
  });
  ipcMain.handle("outpost:remote-export-relay", async () => {
    const result = await dialog.showOpenDialog(liveWindow() || undefined, {
      title: "Save the Cloudflare relay", buttonLabel: "Save relay here", properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || !result.filePaths.length) return null;
    const directory = await mkdtemp(join(result.filePaths[0], "outpost-relay-"));
    // Only the standalone Worker and its bindings leave the app bundle.
    for (const file of ["index.js", "wrangler.jsonc"]) {
      const data = await readFile(new URL(`../../relay-worker/${file}`, import.meta.url));
      await writeFile(join(directory, file), data, { flag: "wx" });
    }
    return directory;
  });
  ipcMain.handle("outpost:remote-status", async () => {
    await loadRelayAddress();
    return currentStatus();
  });
  ipcMain.handle("outpost:remote-set-enabled", (_event, enabled) => {
    host.setEnabled(Boolean(enabled));
    power?.refresh();
    return currentStatus();
  });
  ipcMain.handle("outpost:remote-set-config", (_event, config = {}) => {
    const mode = config.mode === "relay" ? "relay" : "direct";
    if (envRelay) throw new Error("The relay is set by ORBIT_RELAY_URL.");
    const port = Number(config.port ?? configuredPort());
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      throw new Error("Choose a port between 1024 and 65535.");
    }
    const current = connection(configuredPort());
    const kind = config.directKind ?? current.directKind;
    if (!["lan", "tailscale"].includes(kind)) throw new Error("Choose Wi-Fi or Tailscale.");
    const directUrl = config.directUrl === undefined ? current.directUrl : mobileSocketUrl(config.directUrl);
    const relayUrl = mode === "relay" ? mobileSocketUrl(config.relayUrl ?? current.relayUrl, true) : store.get("remote.relayUrl", "");
    store.set({
      "remote.mode": mode,
      "remote.port": port,
      "remote.directKind": kind,
      "remote.directUrl": directUrl,
      "remote.relayUrl": relayUrl,
    });
    if (mode === "direct" && current.mode === mode && current.port === port && host.status().listeningPort) {
      // Both direct routes use the same listener. Keep connected phones online.
      host.cancelPairing();
    } else {
      host.restart();
    }
    return currentStatus();
  });
  ipcMain.handle("outpost:remote-create-pairing", async () => {
    const status = currentStatus();
    if (!status.enabled || status.relay !== "connected" || !status.activeAddress) {
      throw new Error("Wait for the connection to be ready before pairing.");
    }
    if (status.mode === "direct" && !store.get("remote.directKind")) {
      store.set({ "remote.directKind": status.directKind });
    }
    const pairing = await host.createPairing();
    power?.refresh();
    return pairing;
  });
  ipcMain.handle("outpost:remote-cancel-pairing", () => host.cancelPairing());
  ipcMain.handle("outpost:remote-revoke-device", (_event, deviceId) => withMetadata(host.revokeDevice(String(deviceId || ""))));
  ipcMain.handle("outpost:remote-set-keep-awake", (_event, enabled) => {
    power?.setKeepAwake(Boolean(enabled));
    return currentStatus();
  });
  ipcMain.handle("outpost:remote-set-lid-closed-awake", async (_event, enabled) => {
    if (!power) throw new Error("Outpost is still starting. Try again in a moment.");
    await power.setLidClosed(Boolean(enabled));
    return currentStatus();
  });

  return {
    host,
    localChat,
    start() {
      host.start();
      if (powerOptions && !power) {
        power = createRemotePower({
          ...powerOptions,
          store,
          isRemoteEnabled: () => store.get("remote.enabled", false) === true,
          onChange: () => sendToRenderer("outpost:remote-status-changed", currentStatus()),
          log,
        });
        powerOptions.powerMonitor.on("resume", reconnectAfterWake);
      }
    },
    stop() {
      host.stop();
      localChat.close();
      if (power) powerOptions.powerMonitor.removeListener("resume", reconnectAfterWake);
      power?.dispose();
      power = null;
    },
    watchWindow(win) {
      win.webContents.on("did-start-navigation", (details) => {
        if (details.isMainFrame && !details.isSameDocument) rendererGone();
      });
      win.webContents.on("render-process-gone", rendererGone);
      win.on("closed", rendererGone);
    },
  };
}
