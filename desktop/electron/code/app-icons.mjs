import { execFile } from "node:child_process";

/**
 * Draws an app's Finder icon at `side` points (twice that in pixels) through
 * NSWorkspace and returns PNG base64. This is the icon Electron's
 * `app.getFileIcon` returns, for places without Electron such as the Vite dev
 * server.
 */
const ICON_SCRIPT = `
ObjC.import("AppKit");
function run(argv) {
  const side = Number(argv[1]) || 32;
  const icon = $.NSWorkspace.sharedWorkspace.iconForFile(argv[0]);
  const canvas = $.NSImage.alloc.initWithSize($.NSMakeSize(side, side));
  canvas.lockFocus;
  icon.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, side, side), $.NSZeroRect, $.NSCompositingOperationSourceOver, 1);
  canvas.unlockFocus;
  const rep = $.NSBitmapImageRep.imageRepWithData(canvas.TIFFRepresentation);
  return rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).base64EncodedStringWithOptions(0).js;
}`;

const icons = new Map();

/** The app's icon as a PNG data URL, or "" off macOS or when it cannot be read. Cached per app and size. */
export function readAppIcon(appPath, { side = 32, platform = process.platform } = {}) {
  if (platform !== "darwin" || !appPath) return Promise.resolve("");
  const key = `${appPath}@${side}`;
  if (!icons.has(key)) {
    icons.set(key, new Promise((done) => {
      execFile("osascript", ["-l", "JavaScript", "-e", ICON_SCRIPT, appPath, String(side)], { maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
        const base64 = String(stdout || "").trim();
        done(!error && base64 ? `data:image/png;base64,${base64}` : "");
      });
    }));
  }
  return icons.get(key);
}
