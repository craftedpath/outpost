// Compatibility fixes for extension service workers and extension pages in Outpost's browser.
// Runs after electron-chrome-extensions' own preload.
const { contextBridge, ipcRenderer } = require("electron");

const isWorker = process.type === "service-worker";
const isExtensionPage = !isWorker && globalThis.location?.protocol === "chrome-extension:";

// Chromium exposes a native `browser` global in extension contexts that is a separate object
// from `chrome`. electron-chrome-extensions adds the APIs Electron lacks (permissions, action,
// windows and more) to `chrome` only, so extensions that use `browser`, including every
// extension built on webextension-polyfill, find those APIs missing and fail at startup.
// In Chrome both names are the same object.
if ((isWorker || isExtensionPage) && "executeInMainWorld" in contextBridge) {
  contextBridge.executeInMainWorld({
    func: () => {
      if (globalThis.chrome?.runtime?.id && globalThis.browser !== globalThis.chrome) globalThis.browser = globalThis.chrome;
    },
  });
}

// Chrome sizes a popup to its content before the page's scripts run. When a page gives its
// html element a fixed size in CSS, report that size once parsing ends, before deferred
// scripts run, so Outpost can size the popup to it. Outpost ignores reports from other pages.
if (isExtensionPage && process.isMainFrame) {
  document.addEventListener("readystatechange", () => {
    if (document.readyState !== "interactive") return;
    const rect = document.documentElement.getBoundingClientRect();
    // An html element as wide as the window is sized by the window, not by the page.
    if (rect.width > 0 && rect.height > 0 && Math.abs(rect.width - window.innerWidth) > 1) {
      ipcRenderer.send("outpost:extension-popup-size", { width: Math.ceil(rect.width), height: Math.ceil(rect.height) });
    }
  });
}
