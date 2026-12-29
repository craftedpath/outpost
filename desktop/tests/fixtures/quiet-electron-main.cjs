/**
 * Loaded into every Electron test app through NODE_OPTIONS. Test windows must
 * still paint (screenshots and input need a real compositor), so instead of
 * hiding them they turn fully transparent and click-through, show without
 * activating, and never take focus. On macOS the app runs as an accessory, with
 * no Dock icon. Set ORBIT_SHOW_TEST_WINDOWS=1 to watch a test run.
 *
 * The electron module is not initialized while NODE_OPTIONS preloads run, so
 * the patch waits for the app's first require("electron") (CommonJS mains) or
 * the next tick (ES module mains, which do not pass through Module._load).
 */
if (process.versions.electron && process.type === "browser" && process.env.ORBIT_SHOW_TEST_WINDOWS !== "1") {
  const Module = require("module");
  let patched = false;
  const quiet = (electron) => {
    if (patched || !electron?.app || !electron?.BrowserWindow) return;
    patched = true;
    global.__outpostQuietWindows = true;
    const { app, BrowserWindow } = electron;
    const background = () => {
      if (process.platform !== "darwin") return;
      app.setActivationPolicy?.("accessory");
      app.dock?.hide();
    };
    background();
    app.on("will-finish-launching", background);
    app.whenReady().then(background).catch(() => {});

    // Showing or focusing a window activates the app on macOS; keep the user's app in front.
    const proto = BrowserWindow.prototype;
    const showInactive = proto.showInactive;
    proto.show = function show() {
      return showInactive.call(this);
    };
    proto.focus = function focus() {};
    proto.moveTop = function moveTop() {};
    app.focus = () => {};

    app.on("browser-window-created", (_event, window) => {
      window.setOpacity(0);
      window.setIgnoreMouseEvents(true);
    });
  };
  const load = Module._load;
  Module._load = function loadWithQuietWindows(request) {
    const result = load.apply(this, arguments);
    if (request === "electron") quiet(result);
    return result;
  };
  setImmediate(() => {
    try {
      quiet(require("electron"));
    } catch {
      // Electron is not ready; the Module._load hook covers CommonJS mains.
    }
  });
}
