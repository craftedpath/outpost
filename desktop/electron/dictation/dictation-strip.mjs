import { join } from "node:path";

const WIDTH = 440;
const HEIGHT = 150;
const HIDE_AFTER_MS = 260;

/**
 * The strip that floats over other apps. It never takes focus or clicks, so
 * the app being dictated into keeps its cursor. The window is made on first
 * use and then kept, because opening one takes longer than a short sentence.
 */
export function createDictationStrip({ BrowserWindow, screen, preload, load }) {
  let win = null;
  let loaded = null;
  let hideTimer = null;
  let current = null;

  function open() {
    if (win && !win.isDestroyed()) return;
    win = new BrowserWindow({
      show: false, width: WIDTH, height: HEIGHT, type: "panel",
      frame: false, transparent: true, backgroundColor: "#00000000", hasShadow: false,
      focusable: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true, title: "Dictation",
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    win.setAlwaysOnTop(true, "screen-saver");
    // Without skipTransformProcessType, Electron takes Outpost out of the Dock to do this.
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    win.setIgnoreMouseEvents(true);
    win.setHiddenInMissionControl?.(true);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    loaded = new Promise((resolve) => win.webContents.once("did-finish-load", resolve));
    load(win);
  }

  /** Bottom center of the display the pointer is on, above the Dock. */
  function place() {
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    win.setBounds({
      x: Math.round(workArea.x + (workArea.width - WIDTH) / 2), y: Math.round(workArea.y + workArea.height - HEIGHT), width: WIDTH, height: HEIGHT,
    });
  }

  function send(channel, value) {
    if (win && !win.isDestroyed()) win.webContents.send(channel, value);
  }

  return {
    async show(state) {
      const fresh = !current;
      current = state;
      if (!state) {
        send("outpost:dictation-strip", null);
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => { if (!current && win && !win.isDestroyed()) win.hide(); }, HIDE_AFTER_MS);
        return;
      }
      clearTimeout(hideTimer);
      open();
      await loaded;
      if (!current || win.isDestroyed()) return;
      send("outpost:dictation-strip", current);
      if (fresh || !win.isVisible()) {
        place();
        win.showInactive();
      }
    },
    level: (db) => send("outpost:dictation-level", db),
    window: () => win,
    dispose() {
      clearTimeout(hideTimer);
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
    },
  };
}
