import { BrowserWindow, ipcMain, shell, webContents as allWebContents } from "electron";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { MAX_DOWNLOADS, SITE_PERMISSION_LABELS, createSitePermissionStore, forwardsGuestKey, holdsAgentDownload, nextZoomFactor, siteOrigin, sitePermissionCheckKeys, sitePermissionKeys, uniqueDownloadPath } from "./browser-pane-rules.mjs";

/**
 * Browser behavior for the chat's inline browser pane: per-site permission
 * prompts, downloads, HTTP sign-in prompts, and the shortcuts, sound and zoom
 * a page guest reports back to the Outpost window. Pages in the agent's Outpost
 * Browser window and extension windows never prompt; they are refused.
 */

function downloadShape(record) {
  const { item: _item, contents: _contents, heldPath, ...shape } = record;
  return { ...shape, held: Boolean(heldPath) };
}

export function createBrowserPane({
  browserSession,
  userDataPath,
  downloadsPath,
  mainWindow,
  extensionPermission = () => null,
  isAgentGuest = () => false,
  agentDownloadsAllowed = () => false,
  onDownloadFinished = () => {},
  platform = process.platform,
  log = () => {},
}) {
  const permissions = createSitePermissionStore(join(userDataPath, "browser-site-permissions.json"));
  // Agent downloads wait here for the user's OK. Anything left from a previous launch was never allowed.
  const heldDownloadsPath = join(userDataPath, "held-downloads");
  rmSync(heldDownloadsPath, { recursive: true, force: true });
  const prompts = new Map();
  const downloads = new Map();
  const watched = new WeakSet();
  let downloadsTimer = null;

  const host = () => {
    const window = mainWindow();
    return window && !window.isDestroyed() && !window.webContents.isDestroyed() ? window.webContents : null;
  };
  const send = (channel, payload) => host()?.send(channel, payload);

  /** A webview in the Outpost window, which is where the inline browser pane lives. */
  function isPaneGuest(contents) {
    const outpost = host();
    return Boolean(outpost && contents && !contents.isDestroyed() && contents.getType() === "webview" && contents.hostWebContents === outpost);
  }

  function paneGuest(webContentsId) {
    const contents = allWebContents.fromId(Number(webContentsId));
    return isPaneGuest(contents) ? contents : null;
  }

  function promptList() {
    return [...prompts.values()].map(({ settle: _settle, ...prompt }) => prompt);
  }

  function publishPrompts() {
    send("outpost:browser-prompts", promptList());
  }

  /**
   * Dismisses a page's open prompts when it navigates away or closes, as Chrome
   * does. A download's prompt outlives navigation because the download is not
   * the page's; when the tab closes, its Allow stays on the Downloads row.
   */
  function watchPrompts(contents) {
    if (watched.has(contents)) return;
    watched.add(contents);
    const dismiss = (closing) => {
      let changed = false;
      for (const [id, prompt] of prompts) {
        if (prompt.webContentsId !== contents.id || (prompt.kind === "download" && !closing)) continue;
        prompts.delete(id);
        if (prompt.kind !== "download") prompt.settle(null);
        changed = true;
      }
      if (changed) publishPrompts();
    };
    contents.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) dismiss(false);
    });
    contents.once("destroyed", () => dismiss(true));
  }

  function ask(contents, prompt, settle) {
    const existing = [...prompts.values()].find((item) => item.kind === "permission" && prompt.kind === "permission"
      && item.webContentsId === contents.id && item.origin === prompt.origin && item.keys.join() === prompt.keys.join());
    if (existing) {
      const previous = existing.settle;
      existing.settle = (answer) => { previous(answer); settle(answer); };
      return;
    }
    const id = randomUUID();
    prompts.set(id, { id, webContentsId: contents.id, ...prompt, settle });
    watchPrompts(contents);
    publishPrompts();
  }

  function requestPermission(contents, permission, callback, details = {}) {
    const extension = extensionPermission(permission, details.requestingUrl);
    if (extension !== null && extension !== undefined) return callback(Boolean(extension));
    const keys = sitePermissionKeys(permission, details);
    if (!keys) return callback(false);
    if (!keys.length) return callback(true);
    const origin = siteOrigin(details.requestingUrl || contents?.getURL?.());
    if (!origin || !isPaneGuest(contents)) return callback(false);
    const answers = keys.map((key) => permissions.get(origin, key));
    if (answers.includes("block")) return callback(false);
    const unanswered = keys.filter((_key, index) => answers[index] !== "allow");
    if (!unanswered.length) return callback(true);
    log("permission-asked", { origin, permission: unanswered.join(",") });
    ask(contents, {
      kind: "permission",
      origin,
      keys: unanswered,
      labels: unanswered.map((key) => SITE_PERMISSION_LABELS[key]),
      externalUrl: permission === "openExternal" ? String(details.externalURL || "") : "",
    }, (answer) => callback(Boolean(answer?.allow)));
  }

  function checkPermission(contents, permission, requestingOrigin, details = {}) {
    if (String(requestingOrigin || "").startsWith("chrome-extension://")) return true;
    const keys = sitePermissionCheckKeys(permission, details);
    if (!keys) return false;
    if (!keys.length) return true;
    const origin = siteOrigin(requestingOrigin);
    return Boolean(origin) && keys.every((key) => permissions.get(origin, key) === "allow");
  }

  browserSession.setPermissionRequestHandler(requestPermission);
  browserSession.setPermissionCheckHandler(checkPermission);

  /** HTTP Basic and Digest sign-in for pages in the pane. Other pages keep Electron's default, which cancels. */
  function login(event, contents, details, authInfo, callback) {
    if (!isPaneGuest(contents)) return;
    event.preventDefault();
    const origin = siteOrigin(details?.url) || `${authInfo?.scheme || "https"}://${authInfo?.host || ""}`;
    log("sign-in-asked", { origin, proxy: Boolean(authInfo?.isProxy) });
    ask(contents, {
      kind: "auth",
      origin,
      host: authInfo?.isProxy ? `${authInfo.host}:${authInfo.port}` : authInfo?.host || "",
      realm: authInfo?.realm || "",
      proxy: Boolean(authInfo?.isProxy),
      secure: String(details?.url || "").startsWith("https:"),
    }, (answer) => {
      if (answer?.allow && typeof answer.username === "string") callback(answer.username, String(answer.password || ""));
      else callback();
    });
  }

  function answerPrompt({ id, allow = false, remember = true, username, password } = {}) {
    const prompt = prompts.get(id);
    if (!prompt) return false;
    prompts.delete(id);
    if (prompt.kind === "permission" && remember) {
      for (const key of prompt.keys) permissions.set(prompt.origin, key, allow ? "allow" : "block");
    }
    // "Always allow" on a download prompt remembers the page's site, so its
    // later agent downloads go straight to Downloads. Site info can reset it.
    if (prompt.kind === "download" && allow && remember === "always" && prompt.pageOrigin) {
      permissions.set(prompt.pageOrigin, "downloads", "allow");
    }
    prompt.settle({ allow: Boolean(allow), username, password });
    publishPrompts();
    return true;
  }

  function downloadList() {
    return [...downloads.values()].map(downloadShape).sort((a, b) => b.startedAt - a.startedAt);
  }

  function publishDownloads({ now = false } = {}) {
    if (now) {
      clearTimeout(downloadsTimer);
      downloadsTimer = null;
      send("outpost:browser-downloads", downloadList());
      return;
    }
    if (downloadsTimer) return;
    downloadsTimer = setTimeout(() => {
      downloadsTimer = null;
      send("outpost:browser-downloads", downloadList());
    }, 200);
  }

  /** Drops the oldest finished downloads past the list's cap. */
  function trimDownloads() {
    const finished = downloadList().filter((record) => record.state !== "progressing" && !record.awaitingApproval).reverse();
    while (downloads.size > MAX_DOWNLOADS && finished.length) downloads.delete(finished.shift().id);
  }

  /** Moves a held download that finished into Downloads, without overwriting anything there. */
  function releaseHeldDownload(record) {
    const target = uniqueDownloadPath(downloadsPath(), record.filename);
    try {
      renameSync(record.heldPath, target);
    } catch (error) {
      if (error?.code !== "EXDEV") throw error;
      copyFileSync(record.heldPath, target);
    }
    rmSync(dirname(record.heldPath), { recursive: true, force: true });
    record.heldPath = "";
    record.path = target;
    record.filename = basename(target);
    onDownloadFinished(target);
  }

  function releaseOrFail(record) {
    try {
      releaseHeldDownload(record);
    } catch (error) {
      log("download-release-failed", { message: error?.message || String(error) });
      discardHeldDownload(record);
      record.state = "interrupted";
    }
  }

  /** Drops a held download's file, finished or not. */
  function discardHeldDownload(record) {
    if (record.item && record.state === "progressing") record.item.cancel();
    else if (record.heldPath) rmSync(dirname(record.heldPath), { recursive: true, force: true });
    record.state = "cancelled";
  }

  /**
   * Answers a download an agent's page started. Allow moves the file into
   * Downloads, now or when it finishes. Cancel stops it and deletes what arrived.
   */
  function settleDownloadApproval(id, allow) {
    const record = downloads.get(id);
    if (!record?.awaitingApproval) return;
    record.awaitingApproval = false;
    for (const [promptId, prompt] of prompts) {
      if (prompt.kind === "download" && prompt.downloadId === id) prompts.delete(promptId);
    }
    log("download-answered", { allow: Boolean(allow), host: siteOrigin(record.url) });
    if (!allow) discardHeldDownload(record);
    else if (record.state === "completed") releaseOrFail(record);
    publishPrompts();
    publishDownloads({ now: true });
  }

  browserSession.on("will-download", (_event, item, contents) => {
    const id = randomUUID();
    // Pages in the pane save straight to Downloads, like Chrome. A page an agent
    // is driving saves into a private holding folder, and the file moves into
    // Downloads only once the user allows it over the page or in the Downloads
    // list. Pages outside the pane ask where to save instead.
    const inPane = isPaneGuest(contents);
    const agent = inPane && isAgentGuest(contents.id);
    const pageOrigin = inPane ? siteOrigin(contents.getURL()) : "";
    const allowAll = agent && agentDownloadsAllowed() === true;
    const siteAnswer = agent && pageOrigin ? permissions.get(pageOrigin, "downloads") : "";
    const awaitingApproval = holdsAgentDownload({ inPane, agent, allowAll, siteAnswer });
    let heldPath = "";
    if (awaitingApproval) {
      const folder = join(heldDownloadsPath, id);
      mkdirSync(folder, { recursive: true });
      heldPath = uniqueDownloadPath(folder, item.getFilename());
      item.setSavePath(heldPath);
    } else if (inPane) {
      item.setSavePath(uniqueDownloadPath(downloadsPath(), item.getFilename()));
    }
    const savePath = heldPath ? "" : item.getSavePath() || "";
    const record = {
      id,
      item,
      contents,
      filename: basename(heldPath || savePath) || item.getFilename(),
      url: item.getURL(),
      path: savePath,
      heldPath,
      state: "progressing",
      paused: false,
      awaitingApproval,
      receivedBytes: 0,
      totalBytes: item.getTotalBytes(),
      startedAt: Date.now(),
    };
    downloads.set(id, record);
    trimDownloads();
    log("download-started", { inPane, agent, awaitingApproval, allowedBy: agent && !awaitingApproval ? (allowAll ? "setting" : "site") : "", host: siteOrigin(record.url) });
    if (awaitingApproval) {
      ask(contents, {
        kind: "download",
        downloadId: id,
        origin: siteOrigin(record.url) || siteOrigin(contents.getURL()),
        pageOrigin: siteOrigin(contents.getURL()),
        filename: record.filename,
        totalBytes: record.totalBytes,
      }, (answer) => settleDownloadApproval(id, Boolean(answer?.allow)));
    }
    item.on("updated", (_updated, state) => {
      if (!record.heldPath) {
        record.path = item.getSavePath() || record.path;
        if (record.path) record.filename = basename(record.path);
      }
      record.state = state === "interrupted" ? "interrupted" : "progressing";
      record.paused = item.isPaused();
      record.receivedBytes = item.getReceivedBytes();
      record.totalBytes = item.getTotalBytes();
      publishDownloads();
    });
    item.once("done", (_done, state) => {
      record.item = null;
      record.contents = null;
      record.receivedBytes = item.getReceivedBytes();
      record.totalBytes = item.getTotalBytes() || record.receivedBytes;
      if (record.heldPath) {
        if (state === "completed") {
          record.state = "completed";
          if (!record.awaitingApproval) releaseOrFail(record);
        } else {
          settleDownloadApproval(id, false);
          discardHeldDownload(record);
          record.state = state;
        }
        publishDownloads({ now: true });
        return;
      }
      record.path = item.getSavePath() || record.path;
      if (record.path) record.filename = basename(record.path);
      record.state = state;
      if (state === "completed" && record.path) onDownloadFinished(record.path);
      publishDownloads({ now: true });
    });
    publishDownloads({ now: true });
  });

  function downloadAction({ id, action } = {}) {
    const record = downloads.get(id);
    if (!record) return downloadList();
    if ((action === "allow" || action === "cancel") && record.awaitingApproval) settleDownloadApproval(id, action === "allow");
    else if (action === "cancel" && record.item && record.state === "progressing") record.item.cancel();
    else if (action === "show" && record.path && existsSync(record.path)) shell.showItemInFolder(record.path);
    else if (action === "open" && record.state === "completed" && record.path && existsSync(record.path)) void shell.openPath(record.path);
    else if (action === "remove" && record.state !== "progressing") downloads.delete(id);
    publishDownloads({ now: true });
    return downloadList();
  }

  function clearDownloads() {
    for (const record of downloads.values()) if (record.state !== "progressing" && !record.awaitingApproval) downloads.delete(record.id);
    publishDownloads({ now: true });
    return downloadList();
  }

  /** Wires a pane webview: shortcuts a focused page would swallow, and its sound state. */
  function attachGuest(guest) {
    guest.on("before-input-event", (event, input) => {
      if (!forwardsGuestKey(input, platform)) return;
      event.preventDefault();
      send("outpost:browser-guest-key", {
        webContentsId: guest.id,
        key: input.key,
        code: input.code,
        shift: Boolean(input.shift),
        alt: Boolean(input.alt),
        meta: Boolean(input.meta),
        control: Boolean(input.control),
      });
    });
    guest.on("audio-state-changed", (event) => {
      send("outpost:browser-audio", { webContentsId: guest.id, audible: Boolean(event.audible), muted: guest.isAudioMuted() });
    });
  }

  function setMuted({ webContentsId, muted } = {}) {
    const guest = paneGuest(webContentsId);
    if (!guest) return false;
    guest.setAudioMuted(Boolean(muted));
    send("outpost:browser-audio", { webContentsId: guest.id, audible: guest.isCurrentlyAudible(), muted: guest.isAudioMuted() });
    return true;
  }

  /**
   * The pages behind and ahead of a pane guest, nearest first, for the menu that
   * Back and Forward open on right-click or hold. `offset` is what goToOffset takes.
   */
  function navHistory({ webContentsId } = {}) {
    const guest = paneGuest(webContentsId);
    if (!guest) return { back: [], forward: [] };
    const history = guest.navigationHistory;
    const entries = history.getAllEntries();
    const at = history.getActiveIndex();
    const entry = (index) => ({ offset: index - at, url: entries[index]?.url || "", title: entries[index]?.title || "" });
    const back = [];
    for (let index = at - 1; index >= 0 && back.length < 15; index--) back.push(entry(index));
    const forward = [];
    for (let index = at + 1; index < entries.length && forward.length < 15; index++) forward.push(entry(index));
    return { back, forward };
  }

  function navGo({ webContentsId, offset } = {}) {
    const guest = paneGuest(webContentsId);
    const step = Math.trunc(Number(offset));
    if (!guest || !step || !guest.navigationHistory.canGoToOffset(step)) return false;
    guest.navigationHistory.goToOffset(step);
    return true;
  }

  /**
   * File > Close and View > Zoom act on the focused page when it is a pane guest:
   * Cmd+W closes its tab and zoom changes only that page. With focus in the
   * pane's own bar, `closeBrowserTab` asks the Outpost window to close that tab.
   * Elsewhere they keep their usual window behavior.
   */
  async function menuAction(type, closeBrowserTab = () => {}) {
    const focused = allWebContents.getFocusedWebContents();
    const guest = isPaneGuest(focused) ? focused : null;
    if (type === "close") {
      if (guest) {
        send("outpost:browser-close-guest", { webContentsId: guest.id });
        return;
      }
      const window = BrowserWindow.getFocusedWindow();
      const outpost = host();
      if (window && outpost && window.webContents === outpost) {
        const inBrowser = await outpost.executeJavaScript("Boolean(document.activeElement?.closest?.('.code-pane__page--browser'))", true).catch(() => false);
        if (inBrowser) {
          closeBrowserTab();
          return;
        }
      }
      if (window && !window.isDestroyed()) window.close();
      return;
    }
    const direction = type === "zoom-in" ? 1 : type === "zoom-out" ? -1 : 0;
    if (guest) {
      const factor = nextZoomFactor(guest.getZoomFactor(), direction);
      guest.setZoomFactor(factor);
      send("outpost:browser-zoom", { webContentsId: guest.id, factor });
      return;
    }
    const target = focused && !focused.isDestroyed() ? focused : BrowserWindow.getFocusedWindow()?.webContents;
    if (target) target.setZoomLevel(direction ? target.getZoomLevel() + direction * 0.5 : 0);
  }

  function copyImageAt({ webContentsId, x, y } = {}) {
    const guest = paneGuest(webContentsId);
    if (!guest || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    guest.copyImageAt(Math.round(x), Math.round(y));
    return true;
  }

  const trusted = (event) => {
    const outpost = host();
    if (!outpost || event.sender !== outpost || event.senderFrame !== outpost.mainFrame) throw new Error("Invalid browser request.");
  };
  const handlers = {
    "outpost:browser-prompts": () => promptList(),
    "outpost:browser-answer-prompt": (_event, answer) => answerPrompt(answer),
    "outpost:browser-site-permissions": (_event, url) => permissions.list(siteOrigin(url)),
    "outpost:browser-reset-site-permission": (_event, { url, key } = {}) => {
      const origin = siteOrigin(url);
      if (origin) permissions.reset(origin, key);
      return permissions.list(origin);
    },
    "outpost:browser-downloads": () => downloadList(),
    "outpost:browser-download-action": (_event, request) => downloadAction(request),
    "outpost:browser-downloads-clear": () => clearDownloads(),
    "outpost:browser-set-muted": (_event, request) => setMuted(request),
    "outpost:browser-nav-history": (_event, request) => navHistory(request),
    "outpost:browser-nav-go": (_event, request) => navGo(request),
    "outpost:browser-copy-image": (_event, request) => copyImageAt(request),
    "outpost:browser-add-dictionary-word": (_event, word) => browserSession.addWordToSpellCheckerDictionary(String(word || "")),
  };
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, ...args) => {
      trusted(event);
      return handler(event, ...args);
    });
  }

  /** A page with an open prompt or a running download must stay loaded. */
  function isBusy(webContentsId) {
    return [...prompts.values()].some((prompt) => prompt.webContentsId === webContentsId)
      || [...downloads.values()].some((record) => record.contents?.id === webContentsId);
  }

  return {
    attachGuest,
    isBusy,
    login,
    menuAction,
    isPaneGuest,
    dispose() {
      for (const channel of Object.keys(handlers)) ipcMain.removeHandler(channel);
      for (const prompt of prompts.values()) prompt.settle(null);
      prompts.clear();
      clearTimeout(downloadsTimer);
      return permissions.flush();
    },
  };
}
