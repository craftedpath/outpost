import { existsSync } from "node:fs";
import { join } from "node:path";
import { startDictationHelper } from "./dictation-helper.mjs";
import { createDictationModels } from "./dictation-models.mjs";
import { createDictationService } from "./dictation-service.mjs";
import { createDictationStrip } from "./dictation-strip.mjs";

/** Connects dictation to Electron: windows, permissions, the clipboard and the main window's requests. */
export function createDictationMain({ electron, store, getMainWindow, log }) {
  const { app, BrowserWindow, clipboard, ipcMain, screen, shell, systemPreferences, webContents } = electron;
  const directory = import.meta.dirname;
  const helperPath = app.isPackaged
    ? join(process.resourcesPath, "dictation", "outpost-dictation")
    : join(directory, "../../build/dictation", `darwin-${process.arch}`, "outpost-dictation");
  const available = process.platform === "darwin" && existsSync(helperPath);

  const strip = createDictationStrip({
    BrowserWindow, screen, preload: join(directory, "strip-preload.cjs"),
    load(win) {
      const devUrl = process.env.ORBIT_DEV_URL;
      if (devUrl) {
        const url = new URL(devUrl);
        url.search = "?surface=dictation";
        void win.loadURL(url.href);
      } else void win.loadFile(join(directory, "../../dist/client/index.html"), { query: { surface: "dictation" } });
    },
  });
  const send = (channel, value) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, value);
  };

  const service = createDictationService({
    store,
    models: createDictationModels({ directory: join(app.getPath("userData"), "dictation") }),
    startHelper: (handlers) => startDictationHelper({ path: helperPath, ...handlers }),
    log,
    copy: (text) => clipboard.writeText(text),
    permissions: {
      microphone: () => systemPreferences.getMediaAccessStatus("microphone"),
      askMicrophone: () => systemPreferences.askForMediaAccess("microphone"),
      accessibility: () => systemPreferences.isTrustedAccessibilityClient(false),
      askAccessibility: () => systemPreferences.isTrustedAccessibilityClient(true),
      open: (pane) => void shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?Privacy_${pane}`),
    },
    loginItem: {
      get: () => app.getLoginItemSettings().openAtLogin,
      set: (openAtLogin) => app.setLoginItemSettings({ openAtLogin }),
    },
    windows: {
      outpostFocused: () => Boolean(BrowserWindow.getFocusedWindow()),
      /** Types into whatever has the cursor in Outpost, including a page in the browser pane. */
      insert(text) {
        const focused = webContents.getFocusedWebContents();
        if (!focused) return false;
        void focused.insertText(text).catch(() => clipboard.writeText(text));
        return true;
      },
      status: (status) => send("outpost:dictation-status", { available, ...status }),
      composer: (event) => send("outpost:dictation-event", event),
      strip: (state) => void strip.show(state),
      level: (where, db) => (where === "strip" ? strip.level(db) : send("outpost:dictation-level", db)),
    },
  });

  const handle = (name, run) => ipcMain.handle(`outpost:dictation-${name}`, async (event, value) => {
    if (event.sender !== getMainWindow()?.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid dictation request.");
    return run(value);
  });
  const full = (status) => ({ available, ...status });
  handle("state", () => full(service.refresh()));
  handle("update", async (patch) => full(await service.update(patch)));
  handle("listen", () => (available ? service.listen() : "off"));
  handle("finish", () => service.finish());
  handle("cancel", () => service.cancel());
  handle("claim", (request) => service.claim(request?.id, request?.target));
  handle("preview-sound", () => service.previewSound());
  handle("download", () => service.download());
  handle("allow", async (permission) => full(await service.allow(permission)));
  handle("open-at-login", (open) => full(service.setOpenAtLogin(open)));

  return {
    start() { if (available) service.start(); },
    dispose() {
      service.dispose();
      strip.dispose();
    },
  };
}
