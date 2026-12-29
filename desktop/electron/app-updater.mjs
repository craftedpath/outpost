import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

export const FIRST_UPDATE_CHECK_DELAY_MS = 15_000;
export const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
// Squirrel.Mac unzips and verifies the update after electron-updater finishes downloading it.
// If it neither stages nor errors in this time, the tile leaves 100% instead of sitting there.
export const SQUIRREL_STAGING_TIMEOUT_MS = 10 * 60 * 1000;
// Restart checks the feed once more before it installs. A feed that takes longer than this
// does not hold the restart up.
export const INSTALL_CHECK_TIMEOUT_MS = 5_000;
export const IDLE_UPDATE_STATE = Object.freeze({ status: "idle", version: "" });

function defaultHasUpdateConfig() {
  if (!process.resourcesPath) return true;
  return existsSync(join(process.resourcesPath, "app-update.yml"));
}

export function autoUpdatesSupported({ isPackaged, platform, hasUpdateConfig = true } = {}) {
  return Boolean(isPackaged) && platform === "darwin" && Boolean(hasUpdateConfig);
}

function defaultReadBundleIdentity(execPath = process.execPath) {
  if (!execPath) return null;
  try {
    const info = statSync(execPath);
    return `${info.dev}:${info.ino}:${Math.trunc(info.mtimeMs)}`;
  } catch {
    return null;
  }
}

async function defaultLoadAutoUpdater() {
  const module = await import("electron-updater");
  return module?.default?.autoUpdater || module?.autoUpdater || null;
}

async function defaultLoadNativeUpdater() {
  const module = await import("electron");
  return module?.default?.autoUpdater || module?.autoUpdater || null;
}

export function startAutoUpdates({
  isPackaged = false,
  platform = process.platform,
  hasUpdateConfig = defaultHasUpdateConfig(),
  loadAutoUpdater = defaultLoadAutoUpdater,
  loadNativeUpdater = defaultLoadNativeUpdater,
  readBundleIdentity = defaultReadBundleIdentity,
  relaunchApp = null,
  onUpdateState = null,
  timers = globalThis,
  log = console,
} = {}) {
  if (!autoUpdatesSupported({ isPackaged, platform, hasUpdateConfig })) return null;
  let updater = null;
  let nativeUpdater = null;
  let state = IDLE_UPDATE_STATE;
  const initialBundle = readBundleIdentity?.() ?? null;
  const isBundleReplaced = () => {
    if (initialBundle === null) return false;
    const current = readBundleIdentity?.() ?? null;
    return current !== null && current !== initialBundle;
  };
  // electron-updater reports update-downloaded before Squirrel.Mac has fetched and verified the zip.
  // quitAndInstall before Squirrel stages it waits for a Squirrel event that never comes if staging
  // fails, so the restart button only appears once both have finished.
  let downloadedVersion = null;
  let squirrelStaged = false;
  // Electron reports some Squirrel failures (such as an unreadable signature on the running app)
  // from setFeedURL, before electron-updater emits update-downloaded. A download that already
  // failed must not come back as "downloading 100%" when that late event arrives.
  let downloadFailed = false;
  let stagingTimer = null;
  // The staged update that a newer download is replacing. Squirrel.Mac keeps it installable until
  // the newer one is staged, so the restart button goes back to it if the newer one fails.
  let stagedBefore = null;
  // A replacement that failed. Restart does not try it again, or a release that cannot download
  // would turn every click on the restart button into another failed download.
  let failedReplacement = "";
  let restartRequested = false;
  let installing = false;
  // electron-updater's download, which runs until Squirrel has fetched the zip from it.
  let downloadInFlight = false;
  const setState = (next) => {
    state = next;
    onUpdateState?.(next);
  };
  const clearStagingTimer = () => {
    if (stagingTimer === null) return;
    timers.clearTimeout(stagingTimer);
    stagingTimer = null;
  };
  const leaveDownload = () => {
    if (!stagedBefore) {
      setState(IDLE_UPDATE_STATE);
      return;
    }
    failedReplacement = state.version;
    setState(stagedBefore);
    stagedBefore = null;
  };
  const requireRelaunch = () => {
    clearStagingTimer();
    downloadedVersion = null;
    stagedBefore = null;
    downloadFailed = true;
    if (state.status !== "relaunch") setState({ status: "relaunch", version: "" });
  };
  const stopDownload = () => {
    clearStagingTimer();
    downloadedVersion = null;
    if (state.status !== "downloading") return;
    downloadFailed = true;
    leaveDownload();
  };
  // The feed is checked with autoDownload off, so this decides what to fetch. A staged update is
  // left alone while the feed still names it, and replaced when the feed names another version,
  // so a restart installs the newest release instead of the first one that happened to download.
  const startDownload = (info) => {
    const version = String(info?.version || state.version || "");
    if (installing || downloadInFlight) return;
    if (isBundleReplaced()) {
      requireRelaunch();
      return;
    }
    // Squirrel is staging a finished download. The staging timeout ends that wait, not another check.
    if (state.status === "downloading" && downloadedVersion !== null) return;
    if (state.status === "ready" && (version === state.version || (restartRequested && version === failedReplacement))) return;
    clearStagingTimer();
    stagedBefore = state.status === "ready" ? state : null;
    downloadedVersion = null;
    squirrelStaged = false;
    downloadFailed = false;
    setState({ status: "downloading", version, percent: null });
    downloadInFlight = true;
    updater.downloadUpdate().catch(stopDownload).finally(() => { downloadInFlight = false; });
  };
  // Progress only reaches the renderer when the whole percent changes, so a fast download sends at most about 100 updates.
  const reportProgress = (progress) => {
    if (state.status !== "downloading") return;
    const value = Number(progress?.percent);
    if (!Number.isFinite(value)) return;
    const percent = Math.min(100, Math.max(0, Math.floor(value)));
    if (state.percent === percent) return;
    setState({ status: "downloading", version: state.version, percent });
  };
  const finishDownload = (info) => {
    if (downloadFailed) return;
    downloadedVersion = String(info?.version || "");
    if (squirrelStaged || !nativeUpdater) {
      stagedBefore = null;
      setState({ status: "ready", version: downloadedVersion });
    } else if (state.status !== "ready") {
      setState({ status: "downloading", version: downloadedVersion || state.version, percent: 100 });
      clearStagingTimer();
      stagingTimer = timers.setTimeout(() => {
        stagingTimer = null;
        if (state.status !== "downloading") return;
        log.warn?.(`Auto-update failed: Squirrel.Mac did not stage Outpost ${downloadedVersion} within ${SQUIRREL_STAGING_TIMEOUT_MS / 60_000} minutes.`);
        // Keep downloadedVersion so a staging event that arrives late still shows the restart button.
        leaveDownload();
      }, SQUIRREL_STAGING_TIMEOUT_MS);
    }
  };
  const finishStaging = () => {
    clearStagingTimer();
    squirrelStaged = true;
    if (downloadedVersion === null) return;
    stagedBefore = null;
    setState({ status: "ready", version: downloadedVersion });
  };
  let checkFailure = null;
  let pendingCheck = null;
  /**
   * Checks the feed once. Background checks ignore the result; Check for
   * Updates in the app menu reports it. A check already under way is shared.
   *
   * @returns {Promise<{ status: "ready" | "relaunch" | "downloading" | "current" | "failed" | "unavailable", version?: string, error?: string }>}
   */
  const runCheck = async () => {
    checkFailure = null;
    if (state.status === "relaunch" || isBundleReplaced()) {
      requireRelaunch();
      return { status: "relaunch", version: "" };
    }
    try {
      if (!updater) {
        updater = await loadAutoUpdater();
        if (!updater) return { status: "unavailable" };
        nativeUpdater = await loadNativeUpdater();
        updater.autoDownload = false;
        updater.autoInstallOnAppQuit = true;
        updater.on("update-available", startDownload);
        updater.on("download-progress", reportProgress);
        updater.on("update-not-available", stopDownload);
        updater.on("update-downloaded", finishDownload);
        nativeUpdater?.on("update-downloaded", finishStaging);
        // Update failures (offline, feed unreachable) stay quiet: a stalled download clears and the next interval retries.
        updater.on("error", (error) => {
          log.warn?.(`Auto-update failed: ${error?.message || error}`);
          checkFailure = error;
          if (isBundleReplaced()) requireRelaunch();
          else stopDownload();
        });
      }
      await updater.checkForUpdates();
    } catch (error) {
      log.warn?.(`Auto-update check failed: ${error?.message || error}`);
      if (isBundleReplaced()) {
        requireRelaunch();
        return { status: "relaunch", version: "" };
      }
      stopDownload();
      return { status: "failed", error: String(error?.message || error) };
    }
    if (state.status === "relaunch") return { status: "relaunch", version: "" };
    if (state.status === "ready" || state.status === "downloading") return { status: state.status, version: state.version };
    if (checkFailure) return { status: "failed", error: String(checkFailure?.message || checkFailure) };
    return { status: "current" };
  };
  // Checks keep running while an update waits for a restart, so a newer release replaces it.
  const check = () => {
    if (!pendingCheck) pendingCheck = runCheck().finally(() => { pendingCheck = null; });
    return pendingCheck;
  };
  const initialTimer = timers.setTimeout(check, FIRST_UPDATE_CHECK_DELAY_MS);
  const intervalTimer = timers.setInterval(check, UPDATE_CHECK_INTERVAL_MS);
  return {
    check,
    state: () => state,
    /**
     * Restart was asked for. Checks the feed once more so the restart never installs a release that
     * has already been replaced: a newer one starts downloading instead, and the restart button
     * comes back when it is staged. A check that fails or runs past INSTALL_CHECK_TIMEOUT_MS does
     * not hold the restart up.
     *
     * @returns {Promise<boolean>} Whether the staged update is the one to install now.
     */
    async prepareInstall() {
      if (state.status === "relaunch") {
        if (installing) return false;
        installing = true;
        return true;
      }
      if (state.status !== "ready" || !updater || restartRequested || installing) return false;
      restartRequested = true;
      let timer = null;
      const timeout = new Promise((resolve) => { timer = timers.setTimeout(resolve, INSTALL_CHECK_TIMEOUT_MS); });
      await Promise.race([check(), timeout]);
      timers.clearTimeout(timer);
      restartRequested = false;
      if (state.status !== "ready" && state.status !== "relaunch") return false;
      // A check that outlived the timeout must not start a download while the app is quitting.
      installing = true;
      return true;
    },
    installUpdate() {
      if (state.status === "relaunch") {
        if (!relaunchApp) return false;
        relaunchApp();
        return true;
      }
      if (state.status !== "ready" || !updater) return false;
      updater.quitAndInstall();
      return true;
    },
    stop() {
      clearStagingTimer();
      timers.clearTimeout(initialTimer);
      timers.clearInterval(intervalTimer);
    },
  };
}
