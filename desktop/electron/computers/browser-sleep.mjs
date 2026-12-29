import { setTimeout as delay } from "node:timers/promises";

/** How long a tab stays hidden before its page is unloaded. */
export const SLEEP_AFTER_MS = 10 * 60_000;
const SWEEP_MS = 60_000;
const RELOAD_START_MS = 1000;
const READ_MS = 1000;
const WAKE_TIMEOUT_MS = 15_000;

/** The process of a page and of every frame in it. A site's pages often share one process. */
function processesOf(contents) {
  const ids = new Set([contents.getOSProcessId()]);
  try {
    for (const frame of contents.mainFrame.framesInSubtree) ids.add(frame.osProcessId);
  } catch {
    // A sleeping or crashed page has no frames left to read.
  }
  return ids;
}

/**
 * Unloads browser pages nobody has looked at for a while, as Chrome's Memory
 * Saver does. Each page costs 50 to 300 MB for as long as its tab exists. The
 * page's process ends but the tab stays, with its address, title and history,
 * and the page loads again when someone shows the tab or a run uses it.
 *
 * Ending a process ends every page in it, so pages that share one sleep
 * together or not at all.
 *
 * @param {{
 *   shownGuests: () => Promise<number[] | null>, busy: (contents: object) => boolean,
 *   everyPage: () => object[], onSleep?: (contents: object) => void,
 * }} options `shownGuests` lists the pages to leave alone, or null when the window cannot say.
 */
export function createBrowserSleep({ shownGuests, busy, everyPage, onSleep = () => {}, log = () => {}, now = Date.now, setTimer = setInterval, clearTimer = clearInterval, reloadStartMs = RELOAD_START_MS }) {
  const guests = new Map();
  let timer = null;
  let sweeping = false;

  function settleTimer() {
    if (guests.size && timer === null) {
      timer = setTimer(() => void sweep().catch(() => {}), SWEEP_MS);
      timer?.unref?.();
    } else if (!guests.size && timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  }

  function track(contents, { hasUnsavedInput }) {
    guests.set(contents.id, { contents, hasUnsavedInput, hiddenAt: 0, asleep: false, waking: null, scroll: null });
    contents.once("destroyed", () => {
      guests.delete(contents.id);
      settleTimer();
    });
    settleTimer();
  }

  // isBeingCaptured() is no use here: it is true for every page a run has ever controlled.
  function mustStay({ contents, asleep, waking }) {
    return asleep || waking || contents.isDestroyed() || contents.isLoading() || contents.isCurrentlyAudible()
      || contents.isDevToolsOpened() || !/^https?:/i.test(contents.getURL()) || busy(contents);
  }

  /** The pages that would go with this one, or null when one of them has to stay. */
  function companions(guest, due) {
    const processId = guest.contents.getOSProcessId();
    const window = guest.contents.hostWebContents;
    if (!processId || window?.getOSProcessId() === processId) return null;
    const group = [];
    for (const page of everyPage()) {
      // The window lists every tab's page among its own frames.
      if (page === window || page.isDestroyed() || !processesOf(page).has(processId)) continue;
      const other = guests.get(page.id);
      // A page only framing this site would lose that frame, so it counts as sharing too.
      if (!other || !due.has(other) || page.getOSProcessId() !== processId) return null;
      group.push(other);
    }
    return group;
  }

  async function sweep() {
    if (sweeping) return;
    sweeping = true;
    try {
      const shown = await shownGuests();
      if (!shown) return;
      const at = now();
      for (const guest of guests.values()) {
        // A tab a run has just finished with waits the full time too.
        if (shown.includes(guest.contents.id) || busy(guest.contents)) guest.hiddenAt = 0;
        else guest.hiddenAt ||= at;
      }
      const isDue = (guest) => guest.hiddenAt && at - guest.hiddenAt >= SLEEP_AFTER_MS && !mustStay(guest);
      const settled = new Set();
      for (const guest of guests.values()) {
        if (settled.has(guest) || !isDue(guest)) continue;
        const allDue = () => new Set([...guests.values()].filter(isDue));
        const group = companions(guest, allDue());
        if (!group?.length) continue;
        for (const member of group) settled.add(member);
        const unsaved = await Promise.all(group.map((member) => member.hasUnsavedInput().catch(() => true)));
        if (unsaved.includes(true)) {
          // Look again after another full wait instead of asking the page every minute.
          for (const member of group) if (member.hiddenAt) member.hiddenAt = at;
          continue;
        }
        await Promise.all(group.map(async (member) => {
          member.scroll = await Promise.race([member.contents.executeJavaScript("[scrollX, scrollY]").catch(() => null), delay(READ_MS, null)]);
        }));
        // Someone may have opened one of these tabs, or a run used it, while the pages answered.
        const still = guest.contents.isDestroyed() ? null : companions(guest, allDue());
        if (!still || still.length !== group.length || still.some((member) => !group.includes(member))) continue;
        for (const member of group) {
          member.asleep = true;
          onSleep(member.contents);
        }
        guest.contents.forcefullyCrashRenderer();
        log("tabs-slept", { webContentsIds: group.map((member) => member.contents.id) });
      }
    } finally {
      sweeping = false;
    }
  }

  async function load({ contents, scroll }) {
    let loaded;
    const stopped = new Promise((resolve) => { loaded = resolve; });
    let started = false;
    const onStart = (details) => { if (details.isMainFrame && !details.isSameDocument) started = true; };
    const onStop = () => { if (started) loaded(); };
    contents.on("did-start-navigation", onStart);
    contents.on("did-stop-loading", onStop);
    contents.once("destroyed", loaded);
    try {
      contents.reload();
      await Promise.race([stopped, delay(reloadStartMs)]);
      // Chromium will not repeat a form submission by itself. Open the address instead of sending the form twice.
      if (!started && !contents.isDestroyed()) contents.loadURL(contents.getURL()).catch(() => {});
      await Promise.race([stopped, delay(WAKE_TIMEOUT_MS)]);
      if (scroll?.some(Boolean) && !contents.isDestroyed()) contents.executeJavaScript(`scrollTo({ left: ${Number(scroll[0])}, top: ${Number(scroll[1])}, behavior: "instant" })`).catch(() => {});
    } finally {
      contents.removeListener("did-start-navigation", onStart);
      contents.removeListener("did-stop-loading", onStop);
      contents.removeListener("destroyed", loaded);
    }
  }

  /** Resolves once the page is loaded. It loads a sleeping one, and does not count as someone using the tab. */
  async function ready(webContentsId) {
    const guest = guests.get(webContentsId);
    if (!guest) return;
    if (guest.asleep) {
      guest.asleep = false;
      guest.hiddenAt = 0;
      log("tab-woken", { webContentsId });
      guest.waking = load(guest).finally(() => { guest.waking = null; });
    }
    await guest.waking;
  }

  return {
    track,
    sweep,
    ready,
    isAsleep: (webContentsId) => Boolean(guests.get(webContentsId)?.asleep),
    /** Call when someone opens the tab. */
    shown(webContentsId) {
      const guest = guests.get(webContentsId);
      if (guest) guest.hiddenAt = 0;
      return ready(webContentsId);
    },
    dispose() {
      guests.clear();
      settleTimer();
    },
  };
}
