import { randomUUID } from "node:crypto";
import { dictationLanguage } from "../../src/dictationLanguages.js";
import { dictationText, parseNames } from "../../src/dictationText.js";
import { normalizeDictationSettings } from "../../src/dictationOptions.js";

const CLAIM_LIMIT_MS = 300;
const FINISH_LIMIT_MS = 15_000;
const NOTICE_MS = 3600;
const GRANT_CHECK_MS = 4000;
const RESTART_WINDOW_MS = 60_000;
const RESTARTS = 3;
const COPIED = "No text field was selected. Your words are copied, so you can paste them.";

/**
 * Dictation for the whole Mac. The native helper hears the hold key and the
 * microphone; this decides where the words show and where they go:
 *
 * - `composer`: a chat is in front, so its message box is the recorder.
 * - `field`: another field in Outpost has the cursor.
 * - `app`: any other app is in front. The helper pastes.
 * - `none`: Outpost is in front with nowhere to type. The text is copied.
 *
 * The last three show the floating strip.
 */
export function createDictationService({
  store, models, startHelper, permissions, windows, copy, loginItem,
  log = () => {}, now = Date.now, wait = setTimeout, stopWaiting = clearTimeout,
}) {
  let settings = normalizeDictationSettings(store.get("dictation", {}));
  let helper = null;
  let helperStarts = [];
  let failed = "";
  let watching = false;
  let restartedForGrant = false;
  let devices = [];
  let download = null;
  let downloadError = "";
  let session = null;
  let last = "";
  let grantCheck = null;
  let noticeTimer = null;
  let disposed = false;
  const pastes = new Map();

  function status() {
    return {
      settings,
      ready: models.ready(settings.language),
      bytes: models.bytes(settings.language),
      download: download && { received: download.received, total: download.total },
      error: downloadError || failed,
      watching,
      devices,
      permissions: { microphone: permissions.microphone(), accessibility: permissions.accessibility() },
      openAtLogin: loginItem.get(),
      last,
    };
  }
  const tell = () => { if (!disposed) windows.status(status()); };

  // Helper

  function configure() {
    helper?.send({
      type: "configure", ...models.paths(settings.language), language: dictationLanguage(settings.language).code,
      key: settings.key, microphone: settings.microphone, words: settings.words, mute: settings.mute,
      sounds: settings.sounds, sound: settings.sound, volume: settings.volume,
    });
  }

  function stopHelper() {
    const running = helper;
    helper = null;
    watching = false;
    clearInterval(grantCheck);
    grantCheck = null;
    running?.stop();
  }

  /** The helper runs only while dictation is on and set up, so nobody who never uses it pays for it. */
  function sync() {
    if (disposed) return;
    if (!settings.enabled || !models.ready(settings.language)) {
      if (session) end();
      stopHelper();
      return;
    }
    if (helper) return configure();
    helperStarts = helperStarts.filter((at) => now() - at < RESTART_WINDOW_MS);
    if (helperStarts.length >= RESTARTS) {
      failed = "Dictation keeps stopping. Turn it off and on to try again.";
      return;
    }
    helperStarts.push(now());
    const started = startHelper({
      onEvent: (event) => { if (helper === started) hear(event); },
      onExit() {
        if (helper !== started) return;
        log("dictation.helper-exited");
        helper = null;
        watching = false;
        if (session) fail("Dictation stopped. Try again.");
        sync();
        tell();
      },
    });
    helper = started;
    configure();
    helper.send({ type: "devices" });
    grantCheck ??= setInterval(checkGrant, GRANT_CHECK_MS);
    grantCheck.unref?.();
  }

  /** macOS does not announce a new Accessibility grant, and the key cannot be watched before it. */
  function checkGrant() {
    if (watching || !helper || session || !permissions.accessibility()) return;
    configure();
  }

  // Showing a dictation

  const text = (final) => ({
    committed: dictationText(session.words, { language: settings.language, names: settings.words, final }),
    partial: dictationText(session.partial, { language: settings.language, names: settings.words }),
  });

  function show() {
    if (!session?.target) return;
    const state = { id: session.id, phase: session.phase, ...text(session.phase === "finishing") };
    if (session.target === "composer") windows.composer({ type: "words", ...state });
    else windows.strip({ ...state, label: session.label });
  }

  function hideStrip() {
    stopWaiting(noticeTimer);
    noticeTimer = null;
    windows.strip(null);
  }

  function notice(message, label = "") {
    stopWaiting(noticeTimer);
    windows.strip({ id: randomUUID(), phase: "notice", committed: "", partial: "", notice: message, label });
    noticeTimer = wait(hideStrip, NOTICE_MS);
    noticeTimer?.unref?.();
  }

  function end() {
    if (!session) return;
    const { id, target, finishTimer } = session;
    session = null;
    stopWaiting(finishTimer);
    if (target === "composer") windows.composer({ type: "end", id });
    else hideStrip();
  }

  function fail(message) {
    const target = session?.target;
    helper?.send({ type: "cancel" });
    end();
    if (target === "composer") windows.composer({ type: "error", message });
    else notice(message);
  }

  function begin(app, target = "") {
    if (noticeTimer) hideStrip();
    session = { id: randomUUID(), words: [], partial: [], phase: "listening", target, label: app, app, finishTimer: null, claimed: null };
    const mine = session;
    if (target) {
      mine.claimed = Promise.resolve();
      windows.composer({ type: "start", id: mine.id });
      return;
    }
    if (!windows.outpostFocused()) {
      mine.target = "app";
      mine.claimed = Promise.resolve();
      show();
      return;
    }
    // Only the page knows whether the message box or some other field has the cursor.
    mine.claimed = new Promise((resolve) => {
      const settle = (answer) => {
        stopWaiting(timer);
        mine.settle = null;
        mine.target = answer;
        if (answer !== "composer") mine.label = answer === "none" ? "Clipboard" : "Outpost";
        if (session === mine) show();
        resolve();
      };
      const timer = wait(() => settle("field"), CLAIM_LIMIT_MS);
      mine.settle = settle;
    });
    windows.composer({ type: "start", id: mine.id });
  }

  async function deliver(mine) {
    await mine.claimed;
    if (session !== mine) return;
    const words = text(true).committed;
    if (!words) return end();
    last = words;
    if (mine.target === "composer") {
      session = null;
      stopWaiting(mine.finishTimer);
      windows.composer({ type: "text", id: mine.id, text: words });
      return tell();
    }
    end();
    let taken = false;
    if (mine.target === "app") {
      const id = randomUUID();
      const pasted = new Promise((resolve) => pastes.set(id, resolve));
      helper?.send({ type: "paste", id, text: words });
      taken = helper ? await pasted : false;
    } else if (mine.target === "field") {
      taken = windows.insert(words);
    }
    if (!taken) {
      copy(words);
      if (!session) notice(COPIED, "Clipboard");
    }
    tell();
  }

  function hear(event) {
    switch (event.type) {
      case "tap":
        watching = event.active;
        // A helper that started before the grant may not see it. A new one does.
        if (!watching && !restartedForGrant && permissions.accessibility()) {
          restartedForGrant = true;
          stopHelper();
          sync();
        }
        return tell();
      case "devices":
        devices = event.devices || [];
        return tell();
      case "pasted":
        pastes.get(event.id)?.(event.taken);
        pastes.delete(event.id);
        return undefined;
      case "hold":
        if (session) return undefined;
        if (event.microphone) return begin(event.app || "");
        return void askForMicrophone().then((allowed) => { if (!allowed) notice("Outpost can't use the microphone. Allow it in Settings, under Dictation."); });
      case "abort":
        return end();
      case "error":
        log("dictation.error", { message: event.message });
        return fail(event.message || "Dictation stopped. Try again.");
      default:
    }
    if (!session) return undefined;
    const mine = session;
    if (event.type === "level") {
      if (mine.target === "composer") windows.level("composer", event.db);
      else if (mine.target) windows.level("strip", event.db);
    } else if (event.type === "asr") {
      for (const item of event.events) {
        if (item.type === "commit") { mine.words.push(...item.words); mine.partial = []; }
        else if (item.type === "replace") mine.words = item.words;
        else if (item.type === "partial") mine.partial = [...item.open, ...item.tail];
      }
      show();
    } else if (event.type === "release") {
      finishing(mine);
    } else if (event.type === "final") {
      void deliver(mine);
    }
    return undefined;
  }

  function finishing(mine) {
    if (mine.phase === "finishing") return;
    mine.phase = "finishing";
    mine.finishTimer = wait(() => { if (session === mine) fail("Dictation took too long. Try again."); }, FINISH_LIMIT_MS);
    mine.finishTimer?.unref?.();
    show();
  }

  async function askForMicrophone() {
    if (permissions.microphone() === "not-determined") await permissions.askMicrophone();
    const allowed = permissions.microphone() === "granted";
    tell();
    return allowed;
  }

  // Requests from Outpost's own window

  async function startDownload() {
    if (download || disposed) return;
    const language = settings.language;
    const controller = new AbortController();
    download = { controller, received: 0, total: models.bytes(language) };
    downloadError = "";
    tell();
    try {
      await models.download(language, {
        signal: controller.signal,
        onProgress(progress) { Object.assign(download, progress); tell(); },
      });
    } catch (error) {
      if (!controller.signal.aborted) {
        log("dictation.download-failed", { message: error.message });
        downloadError = error.message === "fetch failed" ? "The speech model could not be downloaded. Check your connection and try again." : error.message;
      }
    } finally {
      download = null;
    }
    sync();
    tell();
    // The language changed while the old one was arriving.
    if (!downloadError && language !== settings.language && settings.enabled && !models.ready(settings.language)) await startDownload();
  }

  return {
    status,
    start: sync,
    /** The microphone button in a chat. Returns what still stands in the way, or "" once it is listening. */
    async listen() {
      if (!settings.enabled || disposed) return "off";
      if (!models.ready(settings.language)) {
        void startDownload();
        return "download";
      }
      if (!await askForMicrophone()) return "microphone";
      if (session) return "";
      if (!helper) sync();
      if (!helper) return "error";
      begin("", "composer");
      helper.send({ type: "start" });
      return "";
    },
    finish() {
      if (!session) return;
      helper?.send({ type: "stop" });
      finishing(session);
    },
    cancel() {
      if (!session) return;
      helper?.send({ type: "cancel" });
      end();
    },
    claim(id, target) {
      if (session?.id === id && ["composer", "field", "none"].includes(target)) session.settle?.(target);
    },
    async update(patch = {}) {
      const before = settings;
      settings = normalizeDictationSettings({ ...settings, ...patch, ...(typeof patch.words === "string" ? { words: parseNames(patch.words) } : {}) });
      store.set("dictation", settings);
      failed = "";
      if (settings.enabled && !before.enabled) helperStarts = [];
      // Someone already set up expects a new language to work without a second step.
      if (settings.language !== before.language && settings.enabled && models.ready(before.language) && !models.ready(settings.language)) void startDownload();
      sync();
      tell();
      return status();
    },
    download() { void startDownload(); },
    async allow(permission) {
      if (permission === "microphone") { if (!await askForMicrophone()) permissions.open("Microphone"); }
      else if (permission === "accessibility") { permissions.askAccessibility(); permissions.open("Accessibility"); }
      return status();
    },
    /** Settings calls this when it comes back into view, for new microphones and permissions. */
    refresh() {
      helper?.send({ type: "devices" });
      checkGrant();
      return status();
    },
    previewSound() { if (!session) helper?.send({ type: "preview" }); },
    setOpenAtLogin(open) {
      loginItem.set(Boolean(open));
      return status();
    },
    dispose() {
      disposed = true;
      download?.controller.abort();
      session = null;
      stopWaiting(noticeTimer);
      stopHelper();
    },
  };
}
