/**
 * Pure helpers for the inline browser pane: what a page's right-click menu
 * offers, how a failed load reads, download status lines, and one shared
 * listener per Electron event so every open tab does not add its own.
 */

const hubs = new Map();

/**
 * Subscribes to a `window.outpost.on…` bridge event through one shared listener.
 * `name` is the bridge method, such as "onBrowserGuestKey".
 */
export function onBrowserBridge(name, callback, api = globalThis.window?.outpost) {
  if (typeof api?.[name] !== "function") return () => {};
  let hub = hubs.get(name);
  if (!hub) {
    hub = { subscribers: new Set(), unsubscribe: null };
    hubs.set(name, hub);
  }
  hub.subscribers.add(callback);
  if (!hub.unsubscribe) {
    const current = hub;
    hub.unsubscribe = api[name]((value) => {
      for (const subscriber of [...current.subscribers]) subscriber(value);
    }) || (() => {});
  }
  return () => {
    if (!hub.subscribers.delete(callback) || hub.subscribers.size) return;
    hub.unsubscribe?.();
    hub.unsubscribe = null;
  };
}

const isWebUrl = (url) => /^https?:\/\//i.test(String(url || ""));

function quoteSelection(text = "", limit = 24) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1).trimEnd()}…` : clean;
}

/** Marks the first entry of every group after the first, which ContextMenu draws as a divider. */
function grouped(groups) {
  return groups.filter((group) => group.length).flatMap((group, index) => group.map((entry, position) => (
    index && !position ? { ...entry, separatorBefore: true } : entry
  )));
}

/**
 * The right-click menu for a point in a page, from Electron's context-menu
 * params: spelling fixes, link, image, selected text or editing actions, page
 * navigation when nothing more specific was clicked, and Inspect last.
 */
export function browserContextMenuEntries(params = {}, { canBack = false, canForward = false, searchLabel = "Google" } = {}) {
  const flags = params.editFlags || {};
  const groups = [];
  if (params.isEditable && params.misspelledWord) {
    const suggestions = (params.dictionarySuggestions || []).slice(0, 5);
    groups.push([
      ...(suggestions.length
        ? suggestions.map((word) => ({ id: `spelling:${word}`, action: "replace-misspelling", value: word, label: word }))
        : [{ id: "no-suggestions", label: "No spelling suggestions", disabled: true }]),
      { id: "add-to-dictionary", action: "add-to-dictionary", value: params.misspelledWord, label: "Add to dictionary" },
    ]);
  }
  const link = isWebUrl(params.linkURL) ? params.linkURL : "";
  if (link) {
    groups.push([
      { id: "open-link-tab", action: "open-tab", value: link, label: "Open link in new tab" },
      { id: "open-link-external", action: "open-external", value: link, label: "Open link in default browser" },
      { id: "copy-link", action: "copy-text", value: link, label: "Copy link address" },
    ]);
  }
  const image = params.mediaType === "image" && isWebUrl(params.srcURL) ? params.srcURL : "";
  if (image) {
    groups.push([
      { id: "open-image-tab", action: "open-tab", value: image, label: "Open image in new tab" },
      { id: "save-image", action: "download", value: image, label: "Save image to Downloads" },
      { id: "copy-image", action: "copy-image", label: "Copy image" },
      { id: "copy-image-address", action: "copy-text", value: image, label: "Copy image address" },
    ]);
  }
  const selection = String(params.selectionText || "").trim();
  if (params.isEditable) {
    groups.push([
      { id: "undo", action: "undo", label: "Undo", disabled: !flags.canUndo },
      { id: "redo", action: "redo", label: "Redo", disabled: !flags.canRedo },
    ]);
    groups.push([
      { id: "cut", action: "cut", label: "Cut", disabled: !flags.canCut },
      { id: "copy", action: "copy", label: "Copy", disabled: !flags.canCopy },
      { id: "paste", action: "paste", label: "Paste", disabled: !flags.canPaste },
      { id: "select-all", action: "select-all", label: "Select all", disabled: flags.canSelectAll === false },
    ]);
  } else if (selection) {
    groups.push([
      { id: "copy", action: "copy", label: "Copy" },
      { id: "search-selection", action: "search", value: selection, label: `Search ${searchLabel} for "${quoteSelection(selection)}"` },
    ]);
  }
  if (!link && !image && !selection && !params.isEditable) {
    groups.push([
      { id: "back", action: "back", label: "Back", disabled: !canBack },
      { id: "forward", action: "forward", label: "Forward", disabled: !canForward },
      { id: "reload", action: "reload", label: "Reload" },
    ]);
    groups.push([{ id: "print", action: "print", label: "Print…" }]);
  }
  groups.push([{ id: "inspect", action: "inspect", label: "Inspect" }]);
  return grouped(groups);
}

function hostOf(url = "") {
  try {
    return new URL(url).host.replace(/^www\./i, "");
  } catch {
    return String(url || "");
  }
}

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/i;

/**
 * What the pane says when a page fails to load, from the guest's did-fail-load:
 * a title, one line on what happened, and the Chromium error name. Returns null
 * for aborts, which are a new navigation replacing this one rather than a failure.
 */
export function browserLoadError({ errorCode, errorDescription = "", validatedURL = "" } = {}) {
  const code = Number(errorCode);
  if (!code || code === -3) return null;
  const host = hostOf(validatedURL);
  const local = LOCAL.test(host);
  const name = String(errorDescription || "").trim() || `Error ${code}`;
  const base = { code: name, url: validatedURL, host, local };
  if (code <= -200 && code > -300) {
    return { ...base, title: "Your connection is not private", detail: `${host} has a security certificate Outpost does not trust, so the page did not load.` };
  }
  if (code === -106) return { ...base, title: "You're offline", detail: "Check your internet connection, then try again." };
  if (code === -102) {
    return local
      ? { ...base, title: `Nothing is running at ${host}`, detail: "Start your dev server, then try again." }
      : { ...base, title: "This site can't be reached", detail: `${host} refused to connect.` };
  }
  if (code === -105 || code === -137) return { ...base, title: "This site can't be reached", detail: `Outpost could not find ${host}. Check the address for typos.` };
  if (code === -7 || code === -118) return { ...base, title: "This site can't be reached", detail: `${host} took too long to respond.` };
  if (code === -100 || code === -101 || code === -324) return { ...base, title: "This site can't be reached", detail: `${host} closed the connection without sending a page.` };
  return { ...base, title: "This page didn't load", detail: `Outpost could not open ${host || "this page"}.` };
}

export function formatBytes(bytes = 0) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value < 1000) return `${value} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = value / 1000;
  let unit = 0;
  while (size >= 1000 && unit < units.length - 1) {
    size /= 1000;
    unit += 1;
  }
  return `${size >= 10 || unit === 0 ? Math.round(size) : size.toFixed(1)} ${units[unit]}`;
}

/** One line under a download's name: progress while it runs, then its size or how it ended. */
export function browserDownloadStatus(download = {}) {
  if (download.awaitingApproval) return "Waiting for your OK";
  if (download.state === "completed") return formatBytes(download.totalBytes || download.receivedBytes);
  if (download.state === "cancelled") return "Canceled";
  if (download.state === "interrupted") return "Failed";
  if (download.paused) return "Paused";
  if (!download.path && !download.held) return "Choose where to save it";
  return download.totalBytes
    ? `${formatBytes(download.receivedBytes)} of ${formatBytes(download.totalBytes)}`
    : formatBytes(download.receivedBytes);
}

/** Progress from 0 to 1, or null when the size is unknown. */
export function browserDownloadProgress(download = {}) {
  if (download.state === "completed") return 1;
  if (!download.totalBytes) return null;
  return Math.min(1, Math.max(0, download.receivedBytes / download.totalBytes));
}

/** The zoom chip's label, or "" at 100%. */
export function browserZoomLabel(factor = 1) {
  const percent = Math.round((Number(factor) || 1) * 100);
  return percent === 100 ? "" : `${percent}%`;
}

/** A page title worth showing on a tab: not blank and not just the address again. */
export function browserTabTitle(title = "", url = "") {
  const clean = String(title || "").replace(/\s+/g, " ").trim();
  if (!clean || clean === url || clean === url.replace(/^https?:\/\//i, "")) return "";
  return clean;
}

/**
 * The tab title after a title change. Dev servers with hot reload remove and re-add <title> on every
 * update, and Chromium reports the address in between, so a page keeps its last real title until it
 * loads a new document.
 */
export function browserTabTitleUpdate(current = "", title = "", url = "", newDocument = false) {
  return browserTabTitle(title, url) || (newDocument ? "" : current);
}
