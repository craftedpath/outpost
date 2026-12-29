import { BrowserWindow, dialog, ipcMain, nativeImage, session } from "electron";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ElectronChromeExtensions } from "electron-chrome-extensions";
import {
  addedAccess,
  compareVersions,
  describeExtensionAccess,
  downloadCrx,
  originCovered,
  parseUpdateCheck,
  parseWebStoreId,
  pinExtensionKey,
  readExtensionManifest,
  unpackArchive,
  verifyCrx,
  webStoreDownloadUrl,
  webStoreUpdateCheckUrl,
} from "./browser-extension-store.mjs";

export const BROWSER_PARTITION = "persist:orbit-code-browser";
const WEB_STORE_ORIGIN = "https://chromewebstore.google.com";
const WEB_STORE_PRELOAD = join(dirname(fileURLToPath(import.meta.url)), "web-store-preload.cjs");
const EXTENSION_COMPAT_PRELOAD = join(dirname(fileURLToPath(import.meta.url)), "extension-compat-preload.cjs");
const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const FIRST_UPDATE_DELAY_MS = 60 * 1000;
const EXTENSION_WINDOW_SIZE = { width: 460, height: 640 };
// Websites an extension opens, such as a sign-in page, get a normal browser window.
const WEB_WINDOW_SIZE = { width: 1100, height: 820 };
// Browser permissions an extension page may use, keyed by the manifest permission that grants them.
const EXTENSION_PAGE_PERMISSIONS = {
  "clipboard-sanitized-write": "clipboardWrite",
  "clipboard-read": "clipboardRead",
  notifications: "notifications",
};

const extensionIdOf = (url) => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "chrome-extension:" ? parsed.hostname : "";
  } catch {
    return "";
  }
};
const isWebUrl = (url) => /^https?:\/\//i.test(String(url || ""));

/**
 * Chrome extensions for Outpost's browser session only. Extensions install from
 * the Chrome Web Store after the package's developer and store signatures
 * verify and the user approves the access it asks for. They never load into
 * Outpost's own window, and agent browser tools never see extension pages.
 */
export function createBrowserExtensions({ userDataPath, parentWindow = () => null, log = () => {}, fetchImpl = fetch, chromeVersion = process.versions.chrome }) {
  const browserSession = session.fromPartition(BROWSER_PARTITION);
  const extensionsApi = browserSession.extensions;
  const root = join(userDataPath, "BrowserExtensions");
  const extensionWindows = new Set();
  const popupSizing = new Map();
  const blockedUpdates = new Map();
  const loadErrors = new Map();
  // Localized descriptions; Electron resolves `__MSG_` names but not descriptions.
  const descriptions = new Map();
  const subscribers = new Set();
  let updateTimer = null;
  let installing = false;

  const crx = new ElectronChromeExtensions({
    session: browserSession,
    createTab: async (details) => {
      const win = openExtensionWindow(details.url);
      return [win.webContents, win];
    },
    selectTab: (_tab, win) => {
      if (extensionWindows.has(win) && !win.isDestroyed()) win.show();
    },
    removeTab: (_tab, win) => {
      if (extensionWindows.has(win) && !win.isDestroyed()) win.close();
    },
    createWindow: async (details) => {
      const url = Array.isArray(details.url) ? details.url[0] : details.url;
      return openExtensionWindow(url, details);
    },
    removeWindow: (win) => {
      if (extensionWindows.has(win) && !win.isDestroyed()) win.close();
    },
    requestPermissions: async (extension, permissions) => {
      const access = describeExtensionAccess({ permissions: permissions.permissions, host_permissions: permissions.origins });
      const { response } = await dialog.showMessageBox(parentWindow() || undefined, {
        type: "question",
        buttons: ["Allow", "Deny"],
        defaultId: 1,
        cancelId: 1,
        message: `${extension.name} wants more access in Outpost's browser`,
        detail: access.length ? access.map((line) => `• ${line}`).join("\n") : "It asked for an extra permission.",
      });
      return response === 0;
    },
  });
  // The session's permission handler lives in browser-pane.mjs: it asks `extensionPermission`
  // for extension pages, which get only what their manifest declares, and asks the user for web pages.
  // electron-chrome-extensions compares host patterns as exact strings, so an extension granted
  // https://*/* is told it lacks https://account.example.com/*. Chrome treats that as covered;
  // answer contains() with Chrome's matching and skip prompts for access already granted.
  const router = crx.ctx?.router;
  const permissionsApi = crx.api?.permissions;
  const libraryRequest = router?.handlers?.get("permissions.request");
  if (router && permissionsApi && libraryRequest) {
    const hasPermissions = (extension, request = {}) => {
      const current = permissionsApi.getAll({ extension }) || { permissions: [], origins: [] };
      return (request.permissions || []).every((permission) => current.permissions.includes(permission))
        && (request.origins || []).every((origin) => originCovered(current.origins, origin));
    };
    router.handle("permissions.contains", ({ extension }, request) => hasPermissions(extension, request));
    router.handle("permissions.request", (event, request) => (hasPermissions(event.extension, request) ? true : libraryRequest.callback(event, request)));
  } else {
    log("extension-permissions-override-unavailable", {});
  }
  // Chrome's tabs.getCurrent() is the tab the calling page runs in, so a popup or service
  // worker gets undefined. The library returns the active page tab instead, which makes
  // popups such as Proton Pass think they were opened in a full tab and collapse their size.
  const tabsApi = crx.api?.tabs;
  const tabStore = crx.ctx?.store;
  if (router && tabsApi?.getTabDetails && tabStore?.tabs) {
    router.handle("tabs.getCurrent", (event) => {
      const sender = event.type === "frame" ? event.sender : null;
      return sender && tabStore.tabs.has(sender) ? tabsApi.getTabDetails(sender) : undefined;
    });
  } else {
    log("extension-tabs-override-unavailable", {});
  }
  // The library learns the active tab only from selectTab, and switching tabs in Outpost's pane
  // does not focus the page. A popup asks for the active tab to find the site it is for, so a
  // toolbar click selects the tab it names before the library opens the popup.
  const libraryActivate = router?.handlers?.get("browserAction.activate");
  if (router && libraryActivate && tabStore?.getTabById) {
    router.handle(
      "browserAction.activate",
      (event, details) => {
        selectTab(details?.tabId);
        return libraryActivate.callback(event, details);
      },
      { allowRemote: libraryActivate.allowRemote, extensionContext: libraryActivate.extensionContext, permission: libraryActivate.permission },
    );
  } else {
    log("extension-activate-override-unavailable", {});
  }
  // Registered after the library's own preloads so `browser` sees the completed `chrome`.
  for (const type of ["service-worker", "frame"]) {
    browserSession.registerPreloadScript({ id: `outpost-extension-compat-${type}`, type, filePath: EXTENSION_COMPAT_PRELOAD });
  }
  crx.on("browser-action-popup-created", (popup) => {
    const contents = popup.browserWindow?.webContents;
    if (!contents) return;
    guardExtensionContents(contents);
    fitPopup(popup);
  });

  /**
   * Sizes extension popups the way Chrome does. The library shrinks a loaded popup to 25px
   * until the page reports its size, and pages that copy their window size into their layout
   * (Proton Pass) then stay 25px wide. Outpost skips that reset, keeps the popup hidden until it
   * has a real size, and uses the page's own CSS size when its html element declares one.
   */
  function fitPopup(popup) {
    const win = popup.browserWindow;
    const contents = win.webContents;
    const bounds = popup.constructor?.BOUNDS || { minWidth: 25, minHeight: 25, maxWidth: 800, maxHeight: 600 };
    const librarySetSize = popup.setSize.bind(popup);
    const libraryShow = popup.show.bind(popup);
    let declared = null;
    let ready = false;
    let showRequested = false;
    const reveal = () => {
      ready = true;
      if (showRequested && !popup.isDestroyed()) libraryShow();
    };
    popup.setSize = (rect = {}) => {
      if (declared) return librarySetSize(declared);
      if (rect.width <= bounds.minWidth && rect.height <= bounds.minHeight) return undefined;
      librarySetSize(rect);
      if (!ready) setTimeout(reveal, 150);
      return undefined;
    };
    popup.show = () => {
      showRequested = true;
      if (ready) libraryShow();
    };
    popupSizing.set(contents.id, (size) => {
      if (popup.isDestroyed()) return;
      declared = {
        width: Math.min(Math.max(size.width, bounds.minWidth), bounds.maxWidth),
        height: Math.min(Math.max(size.height, bounds.minHeight), bounds.maxHeight),
      };
      librarySetSize(declared);
      popup.updatePosition?.();
      // A page that copies its window size may have measured before this resize arrived.
      // One small resize after load gives it a resize event at the final size.
      contents.once("did-finish-load", () => setTimeout(() => {
        if (popup.isDestroyed()) return;
        librarySetSize({ width: declared.width + 1, height: declared.height });
        librarySetSize(declared);
        reveal();
      }, 250));
    });
    contents.once("destroyed", () => popupSizing.delete(contents.id));
    // Pages that never report a size or a preferred size still appear.
    setTimeout(reveal, 1500);
  }

  /** Extension pages may open web pages and their own pages, never other schemes or other extensions. */
  function allowedExtensionTarget(url, ownerId) {
    if (isWebUrl(url)) return true;
    const id = extensionIdOf(url);
    return Boolean(id) && (!ownerId || id === ownerId) && Boolean(extensionsApi.getExtension(id));
  }

  function guardExtensionContents(contents) {
    const ownerId = () => extensionIdOf(contents.getURL());
    contents.setWindowOpenHandler(({ url }) => {
      if (allowedExtensionTarget(url, ownerId())) openExtensionWindow(url);
      return { action: "deny" };
    });
    contents.on("will-navigate", (event, url) => {
      if (!allowedExtensionTarget(url, ownerId())) event.preventDefault();
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
  }

  /** Extension option pages, pop-out vaults and pages extensions open get their own small window. */
  function openExtensionWindow(url, { width, height, focused = true } = {}) {
    if (!allowedExtensionTarget(url)) throw new Error("Extensions can open web pages and their own pages only.");
    const size = isWebUrl(url) ? WEB_WINDOW_SIZE : EXTENSION_WINDOW_SIZE;
    const win = new BrowserWindow({
      width: Math.min(Math.max(Number(width) || size.width, 320), 1400),
      height: Math.min(Math.max(Number(height) || size.height, 240), 1000),
      show: false,
      backgroundColor: "#ffffff",
      title: "Outpost",
      webPreferences: {
        session: browserSession,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        webviewTag: false,
      },
    });
    extensionWindows.add(win);
    guardExtensionContents(win.webContents);
    crx.addTab(win.webContents, win);
    win.on("closed", () => extensionWindows.delete(win));
    win.once("ready-to-show", () => (focused === false ? win.showInactive() : win.show()));
    void win.loadURL(url).catch((error) => log("extension-window-failed", { message: error.message }));
    return win;
  }

  /** Decides browser permissions for extension pages; returns null for ordinary web pages. */
  function extensionPermission(permission, requestingUrl) {
    const id = extensionIdOf(requestingUrl);
    if (!id) return null;
    const extension = extensionsApi.getExtension(id);
    const required = EXTENSION_PAGE_PERMISSIONS[permission];
    return Boolean(extension && required && (extension.manifest.permissions || []).includes(required));
  }

  /** Loads an installed folder and refuses it unless Electron gives it the verified Web Store ID. */
  async function loadVerified(id, path) {
    const extension = await extensionsApi.loadExtension(path);
    if (extension.id !== id) {
      extensionsApi.removeExtension(extension.id);
      throw new Error("The installed extension does not match its Chrome Web Store ID.");
    }
    descriptions.set(id, await readExtensionManifest(path).then((manifest) => manifest.description).catch(() => ""));
    return extension;
  }

  async function versionDirectories(id) {
    try {
      const entries = await readdir(join(root, id), { withFileTypes: true });
      return entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
        .map((entry) => entry.name)
        .sort((left, right) => compareVersions(right, left));
    } catch {
      return [];
    }
  }

  /** Loads every installed extension, keeping only its newest version on disk. */
  async function loadInstalled() {
    await mkdir(root, { recursive: true });
    const ids = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory() && /^[a-p]{32}$/.test(entry.name));
    for (const { name: id } of ids) {
      const [newest, ...older] = await versionDirectories(id);
      for (const version of older) await rm(join(root, id, version), { recursive: true, force: true });
      await rm(join(root, id, ".staging"), { recursive: true, force: true });
      if (!newest) continue;
      try {
        await loadVerified(id, join(root, id, newest));
        loadErrors.delete(id);
      } catch (error) {
        loadErrors.set(id, error.message);
        log("extension-load-failed", { id, message: error.message });
      }
    }
    changed();
  }

  function iconFor(extension) {
    const manifest = extension.manifest || {};
    const sets = [manifest.action?.default_icon, manifest.browser_action?.default_icon, manifest.icons];
    for (const icons of sets) {
      if (!icons) continue;
      const path = typeof icons === "string"
        ? icons
        : Object.entries(icons).sort(([left], [right]) => Math.abs(Number(left) - 32) - Math.abs(Number(right) - 32))[0]?.[1];
      if (!path || typeof path !== "string" || path.includes("..")) continue;
      const image = nativeImage.createFromPath(join(extension.path, path.replace(/^\//, "")));
      if (!image.isEmpty()) return image.resize({ width: 32, height: 32 }).toDataURL();
    }
    return "";
  }

  function list() {
    const loaded = extensionsApi.getAllExtensions().map((extension) => ({
      id: extension.id,
      name: extension.name,
      version: extension.version,
      description: descriptions.get(extension.id) || "",
      icon: iconFor(extension),
      hasAction: Boolean(extension.manifest?.action || extension.manifest?.browser_action),
      access: describeExtensionAccess(extension.manifest),
      updateNeedsApproval: blockedUpdates.get(extension.id) || null,
    }));
    const failed = [...loadErrors].filter(([id]) => !loaded.some((extension) => extension.id === id)).map(([id, error]) => ({ id, name: id, version: "", icon: "", hasAction: false, access: [], error }));
    return { extensions: [...loaded, ...failed].sort((left, right) => left.name.localeCompare(right.name)), installing };
  }

  function changed() {
    const state = list();
    for (const subscriber of subscribers) subscriber(state);
  }

  /** Downloads, verifies and unpacks one Web Store package into a staging folder. */
  async function stage(id, url) {
    const { archive, publicKey } = verifyCrx(await downloadCrx(url, { fetchImpl }), id);
    const staging = join(root, id, ".staging", randomUUID());
    await mkdir(staging, { recursive: true });
    try {
      await unpackArchive(archive, staging);
      await pinExtensionKey(staging, publicKey);
      const manifest = await readExtensionManifest(staging);
      if (Number(manifest.manifest_version) < 3) throw new Error("Outpost supports Manifest V3 extensions only.");
      if (!manifest.version) throw new Error("This extension has no version.");
      return { staging, manifest };
    } catch (error) {
      await rm(staging, { recursive: true, force: true });
      throw error;
    }
  }

  async function commit(id, { staging, manifest }) {
    const target = join(root, id, manifest.version);
    await rm(target, { recursive: true, force: true });
    await rename(staging, target);
    await rm(join(root, id, ".staging"), { recursive: true, force: true });
    return target;
  }

  async function confirmInstall(manifest, staging) {
    const access = describeExtensionAccess(manifest);
    const iconPath = Object.entries(manifest.icons || {}).sort(([left], [right]) => Number(right) - Number(left))[0]?.[1];
    const icon = iconPath && !String(iconPath).includes("..") ? nativeImage.createFromPath(join(staging, String(iconPath).replace(/^\//, ""))) : null;
    const { response } = await dialog.showMessageBox(parentWindow() || undefined, {
      type: "question",
      icon: icon && !icon.isEmpty() ? icon.resize({ width: 64, height: 64 }) : undefined,
      buttons: ["Add extension", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      message: `Add "${manifest.name}" to Outpost's browser?`,
      detail: [
        access.length ? `It can:\n${access.map((line) => `• ${line}`).join("\n")}` : "It asks for no special access.",
        "It runs only in Outpost's browser. Outpost's agent cannot open or read extension windows.",
      ].join("\n\n"),
    });
    return response === 0;
  }

  async function install(input) {
    const id = parseWebStoreId(input);
    if (!id) throw new Error("Paste a Chrome Web Store link or a 32-letter extension ID.");
    if (extensionsApi.getExtension(id)) throw new Error("That extension is already added.");
    if (installing) throw new Error("Another extension is installing.");
    installing = true;
    changed();
    try {
      await mkdir(join(root, id), { recursive: true });
      const staged = await stage(id, webStoreDownloadUrl(id, chromeVersion));
      if (!(await confirmInstall(staged.manifest, staged.staging))) {
        await rm(join(root, id), { recursive: true, force: true });
        return { ...list(), added: null };
      }
      const path = await commit(id, staged);
      await loadVerified(id, path);
      loadErrors.delete(id);
      log("extension-installed", { id, version: staged.manifest.version });
      return { ...list(), added: id };
    } catch (error) {
      if (!extensionsApi.getExtension(id)) await rm(join(root, id), { recursive: true, force: true });
      throw error;
    } finally {
      installing = false;
      changed();
    }
  }

  async function remove(id) {
    if (!/^[a-p]{32}$/.test(String(id))) throw new Error("Unknown extension.");
    if (extensionsApi.getExtension(id)) extensionsApi.removeExtension(id);
    // An extension's saved data, such as a password vault cache, goes with it.
    await browserSession.clearStorageData({ origin: `chrome-extension://${id}` }).catch(() => {});
    await rm(join(root, id), { recursive: true, force: true });
    blockedUpdates.delete(id);
    loadErrors.delete(id);
    changed();
    return list();
  }

  /**
   * Installs newer Web Store versions. An update that asks for more access
   * than the user approved waits for the user instead of installing silently.
   */
  async function checkForUpdates() {
    for (const extension of extensionsApi.getAllExtensions()) {
      try {
        const response = await fetchImpl(webStoreUpdateCheckUrl(extension.id, extension.version, chromeVersion));
        if (!response.ok) continue;
        const update = parseUpdateCheck(await response.text(), extension.id);
        if (!update || compareVersions(update.version, extension.version) <= 0) continue;
        const staged = await stage(extension.id, update.codebase);
        const added = addedAccess(extension.manifest, staged.manifest);
        if (added.length) {
          await rm(staged.staging, { recursive: true, force: true });
          blockedUpdates.set(extension.id, { version: staged.manifest.version, access: added });
          log("extension-update-needs-approval", { id: extension.id, version: staged.manifest.version });
          continue;
        }
        await applyUpdate(extension, staged);
      } catch (error) {
        log("extension-update-failed", { id: extension.id, message: error.message });
      }
    }
    changed();
  }

  async function applyUpdate(extension, staged) {
    const previous = extension.path;
    const path = await commit(extension.id, staged);
    extensionsApi.removeExtension(extension.id);
    try {
      await loadVerified(extension.id, path);
      if (previous !== path) await rm(previous, { recursive: true, force: true });
      blockedUpdates.delete(extension.id);
      log("extension-updated", { id: extension.id, version: staged.manifest.version });
    } catch (error) {
      await rm(path, { recursive: true, force: true });
      await loadVerified(extension.id, previous);
      throw error;
    }
  }

  /** Installs an update the user approved after it asked for more access. */
  async function approveUpdate(id) {
    const extension = extensionsApi.getExtension(id);
    const blocked = blockedUpdates.get(id);
    if (!extension || !blocked) return list();
    const staged = await stage(id, webStoreDownloadUrl(id, chromeVersion));
    if (!(await confirmInstall(staged.manifest, staged.staging))) {
      await rm(staged.staging, { recursive: true, force: true });
      return list();
    }
    await applyUpdate(extension, staged);
    changed();
    return list();
  }

  function addTab(contents, win) {
    if (!contents || contents.isDestroyed() || contents.session !== browserSession || !win) return;
    crx.addTab(contents, win);
    contents.on("focus", () => {
      if (!contents.isDestroyed()) crx.selectTab(contents);
    });
    // The library removes a tab and fires tabs.onRemoved itself when its contents are
    // destroyed. Calling crx.removeTab from here throws, because it reads the destroyed session.
  }

  /** Makes a tracked page the active tab, as switching to its tab does in Chrome. */
  function selectTab(tabId) {
    const tab = tabStore?.getTabById?.(Number(tabId));
    if (tab && !tab.isDestroyed() && tab.session === browserSession) crx.selectTab(tab);
  }

  async function confirmRemove(id) {
    const extension = extensionsApi.getExtension(String(id));
    if (!extension) return true;
    const { response } = await dialog.showMessageBox(parentWindow() || undefined, {
      type: "warning",
      buttons: ["Remove", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      message: `Remove "${extension.name}" from Outpost's browser?`,
      detail: "Its saved data in Outpost's browser, such as a signed-in session, is deleted too.",
    });
    return response === 0;
  }

  const onPopupSize = (event, size) => {
    const apply = popupSizing.get(event.sender.id);
    if (!apply || event.sender.session !== browserSession || !/^chrome-extension:/.test(event.senderFrame?.url || "")) return;
    const width = Number(size?.width);
    const height = Number(size?.height);
    if (Number.isFinite(width) && Number.isFinite(height)) apply({ width, height });
  };
  ipcMain.on("outpost:extension-popup-size", onPopupSize);

  const assertMain = (event) => {
    const main = parentWindow();
    if (!main || event.sender !== main.webContents || event.senderFrame !== main.webContents.mainFrame)
      throw new Error("Extension settings are available only from Outpost.");
  };
  const handlers = {
    "outpost:browser-extensions": () => list(),
    "outpost:browser-extension-install": (_event, input) => install(input),
    "outpost:browser-extension-remove": async (_event, id) => ((await confirmRemove(id)) ? remove(id) : list()),
    "outpost:browser-extension-approve-update": (_event, id) => approveUpdate(id),
    "outpost:browser-extension-select-tab": (_event, tabId) => selectTab(tabId),
  };
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, ...args) => {
      assertMain(event);
      return handler(event, ...args);
    });
  }
  // Add to Outpost and Remove from Outpost on Web Store listings. Only the store's top frame in
  // Outpost's browser session may call these; installs still verify and ask the user.
  browserSession.registerPreloadScript({ id: "outpost-web-store", type: "frame", filePath: WEB_STORE_PRELOAD });
  const webStoreHandlers = {
    "outpost-webstore:installed": (_event, id) => Boolean(extensionsApi.getExtension(String(id))),
    "outpost-webstore:install": async (_event, id) => {
      const extensionId = parseWebStoreId(id);
      if (!extensionId || extensionsApi.getExtension(extensionId) || installing) return false;
      try {
        return Boolean((await install(extensionId)).added);
      } catch (error) {
        await dialog.showMessageBox(parentWindow() || undefined, { type: "error", message: "The extension was not added.", detail: error.message });
        return false;
      }
    },
    "outpost-webstore:remove": async (_event, id) => {
      if (!extensionsApi.getExtension(String(id)) || !(await confirmRemove(id))) return false;
      await remove(id);
      return true;
    },
  };
  for (const [channel, handler] of Object.entries(webStoreHandlers)) {
    ipcMain.handle(channel, (event, ...args) => {
      const frame = event.senderFrame;
      if (event.sender.session !== browserSession || !frame || frame !== event.sender.mainFrame || frame.origin !== WEB_STORE_ORIGIN) return undefined;
      return handler(event, ...args);
    });
  }

  const ready = loadInstalled().then(() => {
    updateTimer = setTimeout(function scheduled() {
      void checkForUpdates().finally(() => {
        updateTimer = setTimeout(scheduled, UPDATE_INTERVAL_MS);
        updateTimer.unref?.();
      });
    }, FIRST_UPDATE_DELAY_MS);
    updateTimer.unref?.();
  });

  return {
    ready,
    list,
    install,
    remove,
    approveUpdate,
    checkForUpdates,
    addTab,
    selectTab,
    extensionPermission,
    subscribe(callback) {
      subscribers.add(callback);
      return () => subscribers.delete(callback);
    },
    dispose() {
      clearTimeout(updateTimer);
      for (const channel of [...Object.keys(handlers), ...Object.keys(webStoreHandlers)]) ipcMain.removeHandler(channel);
      ipcMain.removeListener("outpost:extension-popup-size", onPopupSize);
      for (const id of ["outpost-web-store", "outpost-extension-compat-service-worker", "outpost-extension-compat-frame"]) browserSession.unregisterPreloadScript?.(id);
      for (const win of extensionWindows) if (!win.isDestroyed()) win.destroy();
    },
  };
}
