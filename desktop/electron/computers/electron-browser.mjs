import { BrowserWindow, WebContentsView, ipcMain, webContents, session } from "electron";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createBrowserHarnessBridge } from "./browser-harness-bridge.mjs";
import { SCREENSHOT_JPEG_QUALITY, createCdpTab, browserUrl } from "./browser-cdp.mjs";
import { createHeldKeys } from "./browser-held-keys.mjs";
import { createBrowserService } from "./browser-service.mjs";
import { createBrowserSleep } from "./browser-sleep.mjs";
import { createInputLock, pointerTravelMs } from "./browser-pointer.mjs";
import { opensAsPopup, popupWindowOptions } from "./browser-pane-rules.mjs";

const directory = dirname(fileURLToPath(import.meta.url));
const PARTITION = "persist:orbit-code-browser";
const INITIAL_TOOLBAR_HEIGHT = 80;
// A busy or just-reloaded Outpost window may take a moment to answer.
const INLINE_ACCEPT_TIMEOUT_MS = 5000;
const WINDOW_LOAD_TIMEOUT_MS = 10000;
const INLINE_REGISTER_TIMEOUT_MS = 15000;
const INPUT_TIMEOUT_MS = 10000;
const CAPTURE_TIMEOUT_MS = 3000;
// A painting tab captures in a frame or two; a hidden one fails at once. This only bounds a stall.
const DIRECT_CAPTURE_TIMEOUT_MS = 1000;
// How long the pane gets to mark a newly used tab as painting before a screenshot retries.
const PAINT_SETTLE_MS = 300;
// Lists the Code pane browser pages in the Outpost window with each webview's source and attachment.
const PANE_PAGES_PROBE = `(() => [...document.querySelectorAll(".code-pane__page--browser")].map((page) => {
  const view = page.querySelector("webview");
  let webContentsId = 0;
  try { webContentsId = view ? view.getWebContentsId() : 0; } catch {}
  return { key: page.dataset.codePaneKey || "", tab: page.dataset.codePaneTab || "", src: view ? view.getAttribute("src") || "" : "", webContentsId };
}))()`;
// Switching directly between two webviews can leave Chromium routing keys
// to the old guest even though document.activeElement reports the new one.
// Route the transition through the host without moving the scroll position.
const focusInHost = `(element) => {
  if (document.activeElement.tagName === "WEBVIEW" && element.tagName === "WEBVIEW") {
    const proxy = document.createElement("span");
    proxy.tabIndex = -1;
    document.body.append(proxy);
    proxy.focus({ preventScroll: true });
    proxy.remove();
  }
  element.focus({ preventScroll: true });
}`;
const beginGuestInput = (webContentsId, keyboard) => `(() => {
  const guest = [...document.querySelectorAll("webview")].find((node) => { try { return node.getWebContentsId() === ${Number(webContentsId)}; } catch { return false; } });
  const previous = document.activeElement;
  window.__outpostAgentHostFocus = { previous, guest };
  if (guest && guest !== previous && (${Boolean(keyboard)} || previous.tagName === "WEBVIEW"))
    (${focusInHost})(guest);
  // The page the person was typing in, or 0 for Outpost's own window.
  try { return previous.tagName === "WEBVIEW" ? previous.getWebContentsId() : 0; } catch { return 0; }
})()`;
const RESTORE_HOST_FOCUS = `(() => {
  const { previous, guest } = window.__outpostAgentHostFocus || {};
  window.__outpostAgentHostFocus = null;
  // A newer user selection always wins.
  if (previous?.isConnected && previous !== document.body && previous !== guest && document.activeElement === guest)
    (${focusInHost})(previous);
  const active = document.activeElement;
  try { return active.tagName === "WEBVIEW" ? active.getWebContentsId() : 0; } catch { return 0; }
})()`;
// Text for a field inside an embedded frame can only be sent through keyboard focus.
const FOCUS_IN_FRAME = `(() => {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element?.tagName === "IFRAME" || element?.tagName === "FRAME";
})()`;
// Whether the pane is drawing this guest: visible by CSS, even if transparent, and laid out.
// A hidden guest can still hand back its last frame for a moment, so capture only when this holds.
const guestPaintingScript = (webContentsId) => `(() => {
  const guest = [...document.querySelectorAll("webview")].find((node) => { try { return node.getWebContentsId() === ${Number(webContentsId)}; } catch { return false; } });
  if (!guest) return false;
  const box = guest.getBoundingClientRect();
  return getComputedStyle(guest).visibility === "visible" && box.width > 0 && box.height > 0;
})()`;
// The guests on screen, drawn for a run, or holding annotations the user has not sent. These never sleep.
const SHOWN_GUESTS_PROBE = `[...document.querySelectorAll("webview")].flatMap((guest) => {
  const box = guest.getBoundingClientRect();
  const shown = getComputedStyle(guest).visibility === "visible" && box.width > 0 && box.height > 0;
  if (!shown && !guest.closest("[data-keep-awake]")) return [];
  try { return [guest.getWebContentsId()]; } catch { return []; }
})`;
// A press holds the window's input lock until its release, or this long if the release never arrives.
const HELD_INPUT_LOCK_MS = 15000;
const inputLocks = new WeakMap();
function inputLockFor(host) {
  if (!inputLocks.has(host)) inputLocks.set(host, createInputLock());
  return inputLocks.get(host);
}

/**
 * Load options that carry a page-opened window's form POST and referrer into
 * its new tab. Sign-in buttons that post a one-time token to a new window,
 * such as a host's one-click WordPress login, fail without them.
 */
export function windowOpenLoadOptions({ postBody, referrer } = {}) {
  const options = {};
  if (postBody?.data?.length) {
    options.postData = postBody.data;
    options.extraHeaders = `Content-Type: ${postBody.contentType}${postBody.boundary ? `; boundary=${postBody.boundary}` : ""}`;
  }
  if (referrer?.url) options.httpReferrer = referrer;
  return options;
}

/** Fails a browser command that never answers, such as one sent to a hung page. */
function withTimeout(method, command) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Browser command timed out: ${method}. Inspect the page before retrying.`)), INPUT_TIMEOUT_MS);
  });
  return Promise.race([command, timeout]).finally(() => clearTimeout(timer));
}

/** Drops the query and hash, which can hold sign-in tokens, before a URL reaches the log. */
function loggableUrl(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return "";
  }
}

/**
 * agentWindowFallback lets harnesses without an Outpost window (tests, benchmarks) host agent tabs in
 * the separate browser window. The app leaves it off: agent tabs never open a new window there.
 */
/**
 * `onTab(contents, window)` hears about every browser tab so Chrome extensions can track it.
 * `guestBusy(webContentsId)` says a pane page has an open prompt or download, so it must stay loaded.
 */
export function createElectronBrowser({ enabled, mainWindow, onChange = () => {}, inlineRegisterTimeoutMs = INLINE_REGISTER_TIMEOUT_MS, agentWindowFallback = false, log = () => {}, onTab = () => {}, guestBusy = () => false }) {
  let window = null;
  let toolbarHeight = INITIAL_TOOLBAR_HEIGHT;
  let activeId = "";
  let quitting = false;
  let harnessBridge;
  const owned = new Map();
  const guests = new Map();
  const guestTabs = new Map();
  // Recent guest registrations, so an inline open that times out can say what the pane actually sent.
  const registrations = [];
  const noteRegistration = (entry) => {
    registrations.push({ at: Date.now(), ...entry });
    if (registrations.length > 20) registrations.shift();
  };
  const inlineRequests = new Map();
  // Popup windows each guest has open. A sign-in popup reports back to the page that opened it.
  const openPopups = new Map();
  const sleep = createBrowserSleep({
    log,
    everyPage: () => webContents.getAllWebContents(),
    async shownGuests() {
      const main = mainWindow();
      if (!main || main.isDestroyed() || main.webContents.isDestroyed() || main.webContents.isLoading()) return null;
      return main.webContents.executeJavaScript(SHOWN_GUESTS_PROBE);
    },
    busy: ({ id }) => Boolean(openPopups.get(id)) || guestBusy(id) || service.tabBusy(guests.get(id)),
    onSleep(contents) {
      guestTabs.get(contents.id)?.invalidate();
      if (contents.debugger.isAttached()) contents.debugger.detach();
      // Sent before the process ends, so the pane does not call this a crash.
      contents.hostWebContents?.send("outpost:browser-guest-sleeping", { webContentsId: contents.id });
    },
  });
  const favicons = new Map();
  const service = createBrowserService({
    enabled,
    createTab,
    onPreview(id, sandbox) {
      const main = mainWindow();
      const webContentsId = [...guests].find(([, tabId]) => tabId === id)?.[0];
      if (!webContentsId || !main || main.isDestroyed() || main.webContents.isDestroyed()) return;
      // Select the inline page without raising Outpost or moving keyboard focus into the guest.
      main.webContents.send("outpost:browser-focus-guest", { webContentsId, previewSandbox: sandbox });
    },
    onGroup(ids, group) {
      const main = mainWindow();
      const webContentsIds = [...guests].filter(([, id]) => ids.includes(id)).map(([guest]) => guest);
      if (!main || main.isDestroyed() || webContentsIds.length !== ids.length) throw new Error("These tabs are no longer in the pane.");
      main.webContents.send("outpost:browser-group-inline", { webContentsIds, group });
    },
    onChange: (state) => {
      if (window && !window.isDestroyed())
        window.webContents.send("outpost-browser:state", windowState(state));
      onChange(state);
    },
    onAgentUse: () => {
      const main = mainWindow();
      if (!main || main.isDestroyed()) return;
      main.webContents.send("outpost:browser-agent-guests", agentGuests());
      main.webContents.send("outpost:browser-agent-current", agentCurrentGuests());
    },
  });

  /** Inline guests a run is using, as { [webContentsId]: runId }, for the pane's "Outpost is using this browser" state. */
  function agentGuests() {
    const using = service.agentTabs();
    return Object.fromEntries([...guests].filter(([, tabId]) => using[tabId]).map(([webContentsId, tabId]) => [webContentsId, using[tabId]]));
  }

  /** Inline guests each run is working in right now, as webContents ids; the rest of a run's guests are only held. */
  function agentCurrentGuests() {
    const current = new Set(service.agentCurrentTabs());
    return [...guests].filter(([, tabId]) => current.has(tabId)).map(([webContentsId]) => webContentsId);
  }

  function contentsFor(id) {
    if (owned.has(id)) return owned.get(id).webContents;
    const guest = [...guests].find(([, tabId]) => tabId === id);
    return guest ? webContents.fromId(guest[0]) : null;
  }
  /**
   * The Outpost Browser window draws Chrome-style tabs, so it gets favicon,
   * loading, and history details that agent observations do not need.
   */
  function windowState(state) {
    return {
      ...state,
      activeId,
      fullScreen: Boolean(window && !window.isDestroyed() && window.isFullScreen()),
      tabs: state.tabs.map((tab) => {
        const contents = contentsFor(tab.id);
        if (!contents || contents.isDestroyed()) return tab;
        return {
          ...tab,
          favicon: favicons.get(contents.id) || "",
          loading: contents.isLoading(),
          canGoBack: contents.navigationHistory.canGoBack(),
          canGoForward: contents.navigationHistory.canGoForward(),
        };
      }),
    };
  }

  function layout() {
    if (!window || window.isDestroyed()) return;
    const [width, height] = window.getContentSize();
    for (const [id, view] of owned) {
      view.setVisible(id === activeId);
      view.setBounds({ x: 0, y: toolbarHeight, width, height: Math.max(0, height - toolbarHeight) });
    }
  }
  function host() {
    if (window && !window.isDestroyed()) return window;
    window = new BrowserWindow({
      width: 1200,
      height: 860,
      minWidth: 620,
      minHeight: 420,
      title: "Outpost Browser",
      backgroundColor: "#171717",
      // Traffic lights sit in the tab strip, as in Chrome.
      ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 14, y: 14 } } : {}),
      webPreferences: {
        preload: join(directory, "browser-preload.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    if (process.env.ORBIT_DEV_URL) {
      const url = new URL(process.env.ORBIT_DEV_URL);
      url.searchParams.set("surface", "browser");
      window.loadURL(url.href);
    } else {
      window.loadFile(join(directory, "../../dist/client/index.html"), { query: { surface: "browser" } });
    }
    window.on("resize", layout);
    window.on("enter-full-screen", () => service.changed());
    window.on("leave-full-screen", () => service.changed());
    window.on("close", (event) => {
      if (owned.size && !quitting) {
        event.preventDefault();
        window.hide();
        service.pause();
      }
    });
    window.on("closed", () => {
      window = null;
    });
    window.webContents.on("did-finish-load", () => service.changed());
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    return window;
  }
  function adapter(contents, { focus, close, source, scope = "", host = null }) {
    let lastPointer = null;
    // A person can interact with a held tab without pressing Take over.
    // CDP input for the agent must not count as a personal interaction.
    let sendingInput = 0;
    let userInput = false;
    // The person typed in this document. A form check cannot see drafts in rich text editors.
    let typed = false;
    let keys = null;
    const keepOnInput = (_event, input) => {
      if (keys || sendingInput || (input.type !== "mouseDown" && input.type !== "keyDown")) return;
      userInput = true;
      if (input.type === "keyDown" && (input.key?.length === 1 || ["Enter", "Backspace"].includes(input.key))) typed = true;
      service.keepTab(guests.get(contents.id), undefined, { interaction: true });
    };
    contents.on("before-mouse-event", keepOnInput);
    contents.on("before-input-event", keepOnInput);
    // Set between this tab's mousePressed and mouseReleased.
    let heldInput = null;
    /** Gives the person's keyboard back, with the keys they pressed while the agent had it. */
    const returnFocus = async () => {
      const active = await host.executeJavaScript(RESTORE_HOST_FOCUS).catch(() => 0);
      const target = active ? webContents.fromId(active) : host;
      const releasing = keys;
      keys = null;
      if (!host.isDestroyed()) releasing?.release(target);
    };
    const releaseHeldInput = () => {
      if (!heldInput) return;
      clearTimeout(heldInput.timer);
      heldInput.release();
      heldInput = null;
    };
    contents.once("destroyed", releaseHeldInput);

    /** Only the standalone browser needs to select its view. Inline tabs use CDP focus emulation. */
    const reveal = async () => {
      if (host) return;
      const ownedTab = [...owned].find(([, view]) => view.webContents === contents);
      if (ownedTab && activeId !== ownedTab[0]) {
        activeId = ownedTab[0];
        layout();
        service.changed();
      }
      contents.focus();
    };
    const tab = createCdpTab({
      metadata: () => ({
        url: contents.isDestroyed() ? "" : contents.getURL(),
        title: contents.isDestroyed() ? "Closed tab" : contents.getTitle(),
        source,
        scope,
      }),
      focus,
      activate: () => reveal(),
      reload: async () => {
        if (contents.isDestroyed()) throw new Error("This browser tab was closed.");
        if (sleep.isAsleep(contents.id)) await sleep.ready(contents.id);
        else contents.reload();
      },
      capture: async ({ width, height, rect = null, maxWidth = 1600, quality = SCREENSHOT_JPEG_QUALITY } = {}) => {
        const cropRect = rect ? (() => {
          const zoom = typeof contents.getZoomFactor === "function" ? contents.getZoomFactor() || 1 : 1;
          const x = Math.max(0, Math.floor(rect.x * zoom));
          const y = Math.max(0, Math.floor(rect.y * zoom));
          const maxW = Math.max(1, Math.floor(width * zoom) - x);
          const maxH = Math.max(1, Math.floor(height * zoom) - y);
          return {
            x,
            y,
            width: Math.max(1, Math.min(maxW, Math.ceil(rect.width * zoom))),
            height: Math.max(1, Math.min(maxH, Math.ceil(rect.height * zoom))),
          };
        })() : null;
        // capturePage fails or stalls when the page is not painting; never let a screenshot hang the agent.
        const grab = async (timeoutMs, { refresh = false } = {}) => {
          let timer;
          // A transparent tab's newest frame is only composited when a copy asks for it, so
          // after page changes the first copy can be one frame old. The second is current.
          const copy = async () => {
            if (refresh) await contents.capturePage();
            return cropRect ? contents.capturePage(cropRect) : contents.capturePage();
          };
          const image = await Promise.race([
            copy(),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Capture timed out.")), timeoutMs); }),
          ]).finally(() => clearTimeout(timer));
          if (image.isEmpty()) throw new Error("The page has not painted.");
          if (cropRect) {
            const size = image.getSize();
            if (size.width > maxWidth) {
              const targetWidth = maxWidth;
              const targetHeight = Math.max(1, Math.round((size.height * maxWidth) / size.width));
              return { data: image.resize({ width: targetWidth, height: targetHeight, quality: "good" }).toJPEG(quality).toString("base64"), width: targetWidth, height: targetHeight };
            }
            return { data: image.toJPEG(quality).toString("base64"), width: size.width, height: size.height };
          }
          return image.resize({ width, height, quality: "good" }).toJPEG(SCREENSHOT_JPEG_QUALITY).toString("base64");
        };
        // Inline tabs paint in place even behind a user's tab. Retry a cold
        // frame without changing the selected tab or opening the pane.
        if (host) {
          const painting = () => host.executeJavaScript(guestPaintingScript(contents.id), true).catch(() => false);
          if (await painting()) {
            try {
              return await grab(DIRECT_CAPTURE_TIMEOUT_MS, { refresh: true });
            } catch {
              // A navigation may have invalidated the frame.
            }
          }
          await delay(PAINT_SETTLE_MS);
          if (!await painting()) throw new Error("The page has not painted.");
          return grab(CAPTURE_TIMEOUT_MS, { refresh: true });
        }
        await reveal();
        await delay(120);
        return grab(CAPTURE_TIMEOUT_MS);
      },
      // The inline host draws the agent cursor, then input lands when it arrives.
      pointer: async ({ x, y, kind }) => {
        if (!host || host.isDestroyed()) return;
        const durationMs = pointerTravelMs(lastPointer, { x, y });
        lastPointer = { x, y };
        host.send("outpost:browser-pointer", { webContentsId: contents.id, x, y, kind, durationMs });
        await delay(durationMs);
      },
      // The pane owns the phone preview so its Mobile view button stays in step with the agent.
      mobile: host
        ? async (on) => {
          if (contents.isDestroyed()) throw new Error("This browser tab was closed.");
          host.send("outpost:browser-mobile-guest", { webContentsId: contents.id, mobile: Boolean(on) });
        }
        : null,
      close,
      async send(method, params = {}) {
        await sleep.ready(contents.id);
        if (contents.isDestroyed()) throw new Error("This browser tab was closed.");
        if (!contents.debugger.isAttached()) {
          contents.debugger.attach("1.3");
          await contents.debugger.sendCommand("Page.enable");
          if (host) await contents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
        }
        const mouseType = method === "Input.dispatchMouseEvent" ? params.type : "";
        // Typing straight into the page leaves the person's keyboard focus alone.
        if (method === "Input.insertText" && host) {
          const focus = await withTimeout(method, contents.debugger.sendCommand("Runtime.evaluate", { expression: FOCUS_IN_FRAME, returnByValue: true }));
          if (focus.result?.value === false) {
            userInput = false;
            await withTimeout(method, contents.insertText(String(params.text ?? "")));
            return {};
          }
        }
        const textInput = method === "Input.insertText" || method === "Input.dispatchKeyEvent";
        const borrowFocus = host && !host.isDestroyed() && (textInput || ["mousePressed", "mouseReleased"].includes(mouseType));
        let release = null;
        if (borrowFocus && !heldInput) release = await inputLockFor(host).acquire();
        if (release && mouseType === "mousePressed") {
          heldInput = { release, timer: setTimeout(() => void returnFocus().finally(releaseHeldInput), HELD_INPUT_LOCK_MS) };
          release = null;
        }
        if (borrowFocus && mouseType !== "mouseReleased") {
          if (!keys) {
            keys = createHeldKeys();
            keys.watch(host);
            keys.watch(contents);
          }
          const previous = await host.executeJavaScript(beginGuestInput(contents.id, textInput)).catch(() => 0);
          // A key can reach the person's page just before the held ones are replayed into it.
          if (previous) keys?.watch(webContents.fromId(previous));
        }
        let pressFailed = false;
        if (mouseType === "mousePressed" || textInput) userInput = false;
        if (mouseType || textInput) sendingInput++;
        try {
          return await withTimeout(method, contents.debugger.sendCommand(method, params));
        } catch (error) {
          pressFailed = mouseType === "mousePressed";
          throw error;
        } finally {
          if (mouseType || textInput) sendingInput--;
          if (borrowFocus && (mouseType !== "mousePressed" || pressFailed))
            await returnFocus();
          if (mouseType === "mouseReleased" || pressFailed) releaseHeldInput();
          release?.();
        }
      },
    });
    contents.on("did-start-navigation", (details) => {
      // Ad and analytics frames navigate constantly and change nothing about the tab.
      if (!details.isMainFrame) return;
      if (!details.isSameDocument) {
        favicons.delete(contents.id);
        typed = false;
      }
      tab.invalidate();
      service.changed();
    });
    contents.on("did-start-loading", () => service.changed());
    contents.on("did-stop-loading", () => service.changed());
    contents.on("page-favicon-updated", (_event, icons) => {
      favicons.set(contents.id, icons.find((icon) => /^https?:|^data:image\//i.test(icon)) || "");
      service.changed();
    });
    contents.once("destroyed", () => {
      favicons.delete(contents.id);
      openPopups.delete(contents.id);
    });
    contents.on("page-title-updated", () => service.changed());
    contents.debugger.on("detach", () => tab.detached());
    contents.debugger.on("message", (_event, method, params) => tab.handleEvent(method, params));
    contents.setWindowOpenHandler((details) => {
      const { url } = details;
      if (opensAsPopup(details)) {
        try {
          // window.open("", name, features) starts blank and navigates once the page has the window.
          if (url) browserUrl(url);
        } catch {
          return { action: "deny" };
        }
        log("window-open", { url: loggableUrl(url), scope, disposition: details.disposition, popup: true });
        // Allowing the open keeps the popup in the opener's browsing context group and session,
        // so window.opener, postMessage, window.closed and window.close() all work as in Chrome.
        return { action: "allow", outlivesOpener: false, overrideBrowserWindowOptions: popupWindowOptions(details) };
      }
      try {
        browserUrl(url);
        const load = windowOpenLoadOptions(details);
        log("window-open", { url: loggableUrl(url), scope, disposition: details.disposition, post: Boolean(load.postData) });
        const agent = !userInput && agentGuests()[contents.id];
        void service.openChild(agent ? guests.get(contents.id) : undefined, {
          url, scope, load,
          group: agent ? service.groupFor(guests.get(contents.id)) : undefined,
          openerWebContentsId: !agent && guests.has(contents.id) ? contents.id : undefined,
          foreground: details.disposition !== "background-tab" && !agent,
        }).catch(() => {});
      } catch {
        /* Do not open non-web protocols. */
      }
      return { action: "deny" };
    });
    contents.on("did-create-window", (popup) => {
      // A sign-in window depends on its opener until the user finishes.
      const opener = guests.get(contents.id);
      registerPopup(popup, scope);
      openPopups.set(contents.id, (openPopups.get(contents.id) || 0) + 1);
      popup.once("closed", () => openPopups.set(contents.id, openPopups.get(contents.id) - 1));
      if (opener) service.keepTab(opener);
    });
    contents.on("will-navigate", (event, url) => {
      try {
        browserUrl(url);
      } catch {
        event.preventDefault();
      }
    });
    if (host) sleep.track(contents, { hasUnsavedInput: async () => typed || !(await tab.canAutoClose()) });
    return tab;
  }
  /**
   * Ask the Outpost window to open the page in the chat's inline browser pane.
   * Returns null when no pane can host it, so the caller opens a window instead.
   */
  async function openInline({ url, scope, load = {}, foreground, group, openerWebContentsId }) {
    const main = mainWindow();
    if (!scope || !main || main.isDestroyed() || main.webContents.isDestroyed()) {
      log("inline-unavailable", { url, scope, reason: !scope ? "no scope" : "no Outpost window" });
      return null;
    }
    const requestId = randomUUID();
    const startedAt = Date.now();
    const request = {};
    request.accepted = new Promise((resolve) => { request.accept = resolve; });
    request.registered = new Promise((resolve) => { request.register = resolve; });
    inlineRequests.set(requestId, request);
    const timeout = (ms) => delay(ms, null);
    const waitForLoad = async ({ tab, contents }) => {
      // The pane's webview loads its src with a GET. A page-opened form POST, such as a
      // one-click sign-in, is sent again here so its token reaches the new tab.
      if (load.postData) {
        log("inline-post-replayed", { requestId, url: loggableUrl(url), scope });
        await contents.loadURL(url, load).catch((error) => {
          if (error.code !== "ERR_ABORTED") throw error;
        });
      }
      if (contents.isLoading()) {
        await Promise.race([
          new Promise((resolve) => contents.once("did-stop-loading", resolve)),
          timeout(INLINE_REGISTER_TIMEOUT_MS),
        ]);
      }
      return tab;
    };
    try {
      if (main.webContents.isLoading()) {
        await Promise.race([
          new Promise((resolve) => main.webContents.once("did-finish-load", resolve)),
          timeout(WINDOW_LOAD_TIMEOUT_MS),
        ]);
      }
      log("inline-requested", { requestId, url, scope, windowLoading: main.webContents.isLoading() });
      main.webContents.send("outpost:browser-open-inline", { requestId, scope, url, foreground, group, openerWebContentsId });
      const accepted = await Promise.race([request.accepted, timeout(INLINE_ACCEPT_TIMEOUT_MS).then(() => "timeout")]);
      if (accepted !== true) {
        log("inline-declined", { requestId, url, scope, reason: accepted === "timeout" ? "no answer from the Outpost window" : "no pane for this scope" });
        return null;
      }
      const registered = await Promise.race([request.registered, timeout(inlineRegisterTimeoutMs)]);
      if (!registered) {
        // The pane may never have sent its registration. Look for the page in the Outpost window
        // and register an attached webview directly; otherwise report what the window shows.
        const pages = await main.webContents.executeJavaScript(PANE_PAGES_PROBE, true).catch((error) => [{ error: error.message }]);
        const page = pages.find((item) => item.src && (item.src === url || item.src.replace(/\/$/, "") === url.replace(/\/$/, "")));
        if (page?.webContentsId) {
          try {
            registerGuest(main.webContents, { webContentsId: page.webContentsId, scope, requestId });
          } catch { /* Reported below. */ }
          const recovered = await Promise.race([request.registered, timeout(0)]);
          if (recovered) {
            log("inline-recovered", { requestId, url, scope });
            return waitForLoad(recovered);
          }
        }
        const seen = registrations.filter((entry) => entry.at >= startedAt);
        const summary = seen.length
          ? seen.map((entry) => `${entry.outcome}${entry.requestId ? entry.requestId === requestId ? " (this request)" : " (another request)" : " (no request ID)"}`).join(", ")
          : "none";
        const where = !page ? `no pane page has this URL (${pages.length} browser page${pages.length === 1 ? "" : "s"} in the window)`
          : page.webContentsId ? "its webview is attached but could not be registered"
            : "its pane page exists but the webview never attached";
        log("inline-register-timeout", { requestId, url, scope, seen, pages });
        throw new Error(`The inline browser pane accepted the page, but it did not register within ${Math.round(inlineRegisterTimeoutMs / 1000)} seconds: ${where}. Registrations seen: ${summary}. Call browser.open again.`);
      }
      log("inline-opened", { requestId, url, scope });
      return waitForLoad(registered);
    } finally {
      inlineRequests.delete(requestId);
    }
  }
  /**
   * Lists a page's popup window as a browser tab so the user and agents can work in it. It closes
   * with its opener, or when the page calls window.close() after sign-in finishes.
   */
  function registerPopup(popup, scope) {
    const contents = popup.webContents;
    // The popup is a plain window, so it navigates and opens tabs like any browser page.
    popup.removeMenu?.();
    const tab = adapter(contents, {
      source: "outpost-popup",
      scope,
      focus: async () => {
        if (popup.isDestroyed()) throw new Error("This popup window was closed.");
        popup.show();
        popup.focus();
      },
      close: async () => {
        if (!popup.isDestroyed()) popup.close();
      },
    });
    const id = service.register(tab);
    onTab(contents, popup);
    contents.once("destroyed", () => service.remove(id));
    return id;
  }
  async function createTab({ url, scope, user = false, foreground = user, group, load = {}, openerWebContentsId }) {
    const inline = await openInline({ url, scope, load, foreground, group, openerWebContentsId });
    if (inline) return inline;
    // Agent and page-opened tabs stay in the chat's pane. Only the user opens the separate browser window.
    if (!user && !agentWindowFallback) {
      log("window-fallback-refused", { url, scope });
      throw new Error("Outpost could not show this page in the chat's browser pane. Keep the chat open in Outpost and call browser.open again.");
    }
    const win = host();
    const view = new WebContentsView({
      webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    let id;
    const tab = adapter(view.webContents, {
      source: "outpost",
      scope,
      focus: async () => {
        activeId = id;
        layout();
        win.show();
        service.changed();
      },
      close: async () => {
        owned.delete(id);
        if (!win.isDestroyed()) win.contentView.removeChildView(view);
        if (!view.webContents.isDestroyed()) view.webContents.close();
        if (activeId === id) activeId = owned.keys().next().value || "";
        service.remove(id);
        layout();
      },
    });
    id = service.register(tab);
    owned.set(id, view);
    win.contentView.addChildView(view);
    activeId = id;
    layout();
    win.showInactive();
    view.webContents.on("destroyed", () => {
      owned.delete(id);
      service.remove(id);
    });
    // Permissions for this session come from browser-pane.mjs, which refuses web pages outside the inline pane.
    onTab(view.webContents, win);
    let navigationTimer;
    try {
      const loading = view.webContents.loadURL(url, load);
      // Observe from the start of navigation so load-time errors and failed requests are captured.
      // A tab that has not started loading cannot answer DevTools commands yet.
      void tab.startObserving().catch(() => {});
      await Promise.race([
        loading,
        new Promise((_, reject) => {
          navigationTimer = setTimeout(
            () => reject(new Error("The page did not finish loading within 15 seconds.")),
            15000,
          );
        }),
      ]);
    } catch (error) {
      clearTimeout(navigationTimer);
      if (error.code !== "ERR_ABORTED") {
        await tab.close();
        throw error;
      }
    }
    clearTimeout(navigationTimer);
    service.changed();
    return tab;
  }
  function assertMain(event) {
    const main = mainWindow();
    if (!main || event.sender !== main.webContents || event.senderFrame !== main.webContents.mainFrame)
      throw new Error("Browser access is available only from Outpost.");
  }
  ipcMain.handle("outpost:browser-state", (event) => {
    assertMain(event);
    return service.list();
  });
  ipcMain.handle("outpost:browser-agent-guests", (event) => {
    assertMain(event);
    return agentGuests();
  });
  ipcMain.handle("outpost:browser-agent-current", (event) => {
    assertMain(event);
    return agentCurrentGuests();
  });
  ipcMain.handle("outpost:browser-open", async (event, url = "about:blank") => {
    assertMain(event);
    return service.execute("open", { url }, { user: true });
  });
  ipcMain.handle("outpost:browser-pause", (event, paused) => {
    assertMain(event);
    if (paused) service.pause();
    else service.resume();
    return service.list();
  });
  ipcMain.handle("outpost:browser-answer-inline", (event, { requestId, accepted }) => {
    assertMain(event);
    inlineRequests.get(requestId)?.accept(Boolean(accepted));
    return {};
  });
  ipcMain.handle("outpost:browser-edit-group", (event, { id, name }) => {
    assertMain(event);
    service.editTaskGroup(id, name);
  });
  ipcMain.handle("outpost:browser-guest-shown", (event, { webContentsId } = {}) => {
    assertMain(event);
    void sleep.shown(Number(webContentsId));
  });
  ipcMain.handle("outpost:browser-register-guest", (event, request) => {
    assertMain(event);
    return registerGuest(event.sender, request);
  });
  /** Registers a Code pane webview hosted by the Outpost window as a browser tab. */
  function registerGuest(host, { webContentsId, scope = "", requestId = "" }) {
    const contents = webContents.fromId(webContentsId);
    const rejected = !contents ? "missing contents"
      : contents.getType() !== "webview" ? `type ${contents.getType()}`
        : contents.hostWebContents !== host ? "different host"
          : contents.session !== session.fromPartition(PARTITION) ? "different session" : "";
    noteRegistration({
      requestId,
      scope,
      outcome: rejected || (guests.has(contents.id) ? "already registered" : requestId && !inlineRequests.has(requestId) ? "unknown request" : "registered"),
    });
    if (rejected) throw new Error("This page is not an Outpost browser guest.");
    if (guests.has(contents.id)) {
      // The pane reused a guest that is already registered, such as an earlier
      // agent page or a user preview. Hand that tab to the waiting agent request.
      const existing = guestTabs.get(contents.id);
      if (requestId && existing) inlineRequests.get(requestId)?.register({ tab: existing, contents });
      return guests.get(contents.id);
    }
    const inlineRequest = requestId ? inlineRequests.get(requestId) : null;
    const tab = adapter(contents, {
      source: inlineRequest ? "outpost-inline" : "outpost-preview",
      scope,
      host,
      focus: async () => {
        mainWindow()?.show();
        mainWindow()?.focus();
        host.send("outpost:browser-focus-guest", { scope, webContentsId });
        let visible = false;
        for (let attempt = 0; attempt < 40 && !visible; attempt++) {
          visible = await host.executeJavaScript(
            `(() => {
            const guest = [...document.querySelectorAll('webview')].find(node => { try { return node.getWebContentsId() === ${webContentsId}; } catch { return false; } });
            if (!guest || guest.closest('[inert],[aria-hidden="true"]') || !guest.getClientRects().length) return false;
            guest.focus(); return true;
          })()`,
            true,
          );
          if (!visible) await delay(50);
        }
        if (!visible)
          throw new Error("The browser preview is hidden. Open its browser panel, then inspect again.");
        contents.focus();
      },
      close: async () => {
        if (!inlineRequest) throw new Error("Close a Code preview with its browser panel control.");
        if (!host.isDestroyed()) host.send("outpost:browser-close-inline", { webContentsId });
      },
    });
    const id = service.register(tab);
    guests.set(contents.id, id);
    guestTabs.set(contents.id, tab);
    inlineRequest?.register({ tab, contents });
    onTab(contents, BrowserWindow.fromWebContents(host));
    contents.on("destroyed", () => {
      guests.delete(contents.id);
      guestTabs.delete(contents.id);
      service.remove(id);
    });
    return id;
  }
  ipcMain.handle("outpost-browser:command", async (event, request) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame)
      throw new Error("Invalid browser window.");
    if (request.operation === "layout") {
      const height = Number(request.input?.height);
      if (Number.isFinite(height) && height >= 60 && height <= 300) {
        toolbarHeight = height;
        layout();
      }
      return {};
    }
    if (request.operation === "state") return windowState(service.list());
    if (request.operation === "pause") {
      service.pause();
      return service.list();
    }
    if (request.operation === "resume") {
      service.resume();
      return service.list();
    }
    // User navigation remains available while the agent is paused.
    if (
      request.operation === "open" ||
      request.operation === "focus" ||
      request.operation === "close" ||
      request.operation === "act"
    ) {
      return service.execute(request.operation, request.input || {}, { user: true });
    }
    throw new Error("Unknown browser command.");
  });
  return {
    service,
    /** Whether a run is driving this inline guest. */
    isAgentGuest: (webContentsId) => Boolean(agentGuests()[webContentsId]),
    /** Looks now for tabs to unload, instead of waiting for the next minute. */
    sleepIdleTabs: () => sleep.sweep(),
    takeOverGuest: (webContentsId, runId) => service.keepTab(guests.get(webContentsId), runId),
    async harnessEndpoint() {
      harnessBridge ||= await createBrowserHarnessBridge({
        service,
        createTab: async options => { const tab = await createTab(options); return service.register(tab); },
        contentsFor,
        wake: async (id) => { const contents = contentsFor(id); if (contents) await sleep.ready(contents.id); },
      });
      return harnessBridge.url;
    },
    async show() {
      host().show();
      service.changed();
    },
    async dispose() {
      quitting = true;
      sleep.dispose();
      await harnessBridge?.close();
      await service.dispose();
      if (window && !window.isDestroyed()) window.destroy();
      for (const channel of [
        "outpost:browser-state",
        "outpost:browser-agent-guests",
        "outpost:browser-agent-current",
        "outpost:browser-open",
        "outpost:browser-pause",
        "outpost:browser-edit-group",
        "outpost:browser-register-guest",
        "outpost:browser-guest-shown",
        "outpost:browser-answer-inline",
        "outpost-browser:command",
      ])
        ipcMain.removeHandler(channel);
    },
  };
}
