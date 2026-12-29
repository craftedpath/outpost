import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";

/**
 * Rules for the inline browser pane that need no Electron: which permissions
 * are asked, granted quietly or refused, the per-site answer store, zoom steps,
 * download file names, and which page key presses come back to the Outpost window.
 */

// Granted without asking, as Chrome does: they need a user gesture or expose nothing private.
const QUIET_PERMISSIONS = new Set([
  "fullscreen",
  "pointerLock",
  "keyboardLock",
  "clipboard-sanitized-write",
  "storage-access",
  "top-level-storage-access",
  "fileSystem",
  "speaker-selection",
  "mediaKeySystem",
  "midi",
]);

// Asked once per site, then remembered. Labels finish "{site} wants to …".
export const SITE_PERMISSION_LABELS = {
  camera: "Use your camera",
  microphone: "Use your microphone",
  geolocation: "Know your location",
  notifications: "Show notifications",
  "clipboard-read": "See text and images you copy",
  midiSysex: "Control your MIDI devices",
  "idle-detection": "Know when you're away",
  openExternal: "Open another app",
  downloads: "Download files without asking",
};

/**
 * Whether a download an agent's page started waits for the user's OK. Pages
 * the user drives save straight to Downloads. An agent's download goes
 * straight through when the user turned on agent downloads in Settings or
 * chose "Always allow" for the page's site (Chrome's Automatic downloads).
 */
export function holdsAgentDownload({ inPane = false, agent = false, allowAll = false, siteAnswer = "" } = {}) {
  if (!inPane || !agent) return false;
  return !(allowAll || siteAnswer === "allow");
}

export const SITE_PERMISSION_NAMES = {
  downloads: "Automatic downloads",
  camera: "Camera",
  microphone: "Microphone",
  geolocation: "Location",
  notifications: "Notifications",
  "clipboard-read": "Clipboard",
  midiSysex: "MIDI devices",
  "idle-detection": "Idle detection",
  openExternal: "Other apps",
};

// Shortcuts a focused page hands back to the Outpost window. Cmd+B, Cmd+P and the
// editing keys stay with the page: web editors use them for bold, print and text.
const FORWARDED_KEYS = new Set(["l", "r", "f", "g", "t", "[", "]", "."]);

// Chrome's zoom steps.
// Sign-in providers whose popups hand the result back through window.opener.
const SIGN_IN_POPUP_HOSTS = new Set(["accounts.google.com", "login.microsoftonline.com", "login.live.com", "appleid.apple.com"]);
const POPUP_SIZE = { width: 520, height: 680 };

/**
 * Whether a page-opened window must be a real popup rather than a pane tab. Chrome opens a
 * window.open call that asks for window features (width, height, popup) as a popup window, and
 * sign-in flows such as Google Identity Services, Microsoft and Apple depend on it: they keep the
 * returned window, watch `closed`, and receive the result through `window.opener`. A pane tab is a
 * separate webview, so window.open would return null and the page reports the popup as blocked.
 * Links and forms with target="_blank" still open as pane tabs.
 */
export function opensAsPopup({ url = "", disposition = "" } = {}) {
  if (disposition === "new-window") return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && SIGN_IN_POPUP_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

/** Window options for a page's popup: a plain sandboxed window, sized from the page's request. */
export function popupWindowOptions({ features = "" } = {}) {
  const requested = Object.fromEntries(
    String(features).split(",").map((part) => part.split("=").map((value) => value.trim().toLowerCase())).filter(([key]) => key),
  );
  const size = (key) => Number.parseInt(requested[key], 10);
  return {
    width: Math.min(Math.max(size("width") || POPUP_SIZE.width, 320), 1400),
    height: Math.min(Math.max(size("height") || POPUP_SIZE.height, 240), 1000),
    show: true,
    autoHideMenuBar: true,
    backgroundColor: "#ffffff",
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, webviewTag: false },
  };
}

export const ZOOM_FACTORS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

export const MAX_DOWNLOADS = 30;

/**
 * The site-permission keys a request needs. Returns [] for permissions granted
 * without asking and null for ones Outpost refuses.
 */
export function sitePermissionKeys(permission, details = {}) {
  if (QUIET_PERMISSIONS.has(permission)) return [];
  if (permission === "media") {
    const types = details.mediaTypes || [];
    const keys = [];
    if (types.includes("video")) keys.push("camera");
    if (types.includes("audio")) keys.push("microphone");
    return keys.length ? keys : null;
  }
  return SITE_PERMISSION_LABELS[permission] ? [permission] : null;
}

/** The site-permission keys a permission check reads. Same shape as `sitePermissionKeys`. */
export function sitePermissionCheckKeys(permission, details = {}) {
  if (QUIET_PERMISSIONS.has(permission)) return [];
  if (permission === "media") {
    if (details.mediaType === "video") return ["camera"];
    if (details.mediaType === "audio") return ["microphone"];
    return null;
  }
  return SITE_PERMISSION_LABELS[permission] ? [permission] : null;
}

export function siteOrigin(url) {
  try {
    const parsed = new URL(String(url || ""));
    return /^https?:$/.test(parsed.protocol) ? parsed.origin : "";
  } catch {
    return "";
  }
}

/** The next zoom factor in Chrome's steps, `direction` 1 for in, -1 for out, 0 for reset. */
export function nextZoomFactor(current = 1, direction = 0) {
  if (!direction) return 1;
  const value = Number(current) || 1;
  if (direction > 0) return ZOOM_FACTORS.find((step) => step > value + 0.001) ?? ZOOM_FACTORS.at(-1);
  return [...ZOOM_FACTORS].reverse().find((step) => step < value - 0.001) ?? ZOOM_FACTORS[0];
}

/** A file name that does not overwrite anything in `directory`: "report.pdf", then "report (1).pdf". */
export function uniqueDownloadPath(directory, filename, exists = existsSync) {
  const clean = basename(String(filename || "").replace(/[\\/:]/g, "-")).replace(/^\.+/, "").trim() || "download";
  const extension = extname(clean);
  const stem = extension ? clean.slice(0, -extension.length) : clean;
  let candidate = join(directory, clean);
  for (let index = 1; exists(candidate) && index < 1000; index++) candidate = join(directory, `${stem} (${index})${extension}`);
  return candidate;
}

/** Whether a page's key press is a browser shortcut the Outpost window should handle. */
export function forwardsGuestKey(input = {}, platform = process.platform) {
  if (input.type !== "keyDown" || input.alt) return false;
  const modifier = platform === "darwin" ? input.meta && !input.control : input.control && !input.meta;
  if (!modifier) return false;
  const key = String(input.key || "").toLowerCase();
  if (key === "c") return Boolean(input.shift);
  return FORWARDED_KEYS.has(key);
}

/** Per-site Allow or Block answers, saved as `{ [origin]: { [key]: "allow" | "block" } }`. */
export function createSitePermissionStore(file) {
  let sites = {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (parsed && typeof parsed === "object") sites = parsed;
  } catch {
    // No answers saved yet.
  }
  let saving = Promise.resolve();
  const save = () => {
    const body = JSON.stringify(sites, null, 2);
    saving = saving.then(() => mkdir(dirname(file), { recursive: true })).then(() => writeFile(file, body)).catch(() => {});
    return saving;
  };
  return {
    get: (origin, key) => sites[origin]?.[key] || "",
    set(origin, key, value) {
      if (!origin || !SITE_PERMISSION_LABELS[key] || !["allow", "block"].includes(value)) return;
      sites[origin] = { ...(sites[origin] || {}), [key]: value };
      void save();
    },
    reset(origin, key) {
      if (!sites[origin]) return;
      const { [key]: _removed, ...rest } = sites[origin];
      if (Object.keys(rest).length) sites[origin] = rest;
      else delete sites[origin];
      void save();
    },
    list: (origin) => Object.entries(sites[origin] || {})
      .filter(([key]) => SITE_PERMISSION_NAMES[key])
      .map(([key, value]) => ({ key, name: SITE_PERMISSION_NAMES[key], value })),
    flush: () => saving,
  };
}
