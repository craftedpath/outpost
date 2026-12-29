const RELOAD_DELAY_MS = 250;
const MAX_RELOADS = 3;
const RELOAD_WINDOW_MS = 60_000;

/**
 * Reloads a window whose renderer process died (killed, crashed, out of memory) so Outpost
 * comes back on its own instead of sitting on a dead page. Runs live in the main process,
 * so a reload loses no work. A clean exit or an app quit is left alone, and a renderer that
 * keeps dying stops being reloaded after a few tries so it cannot loop.
 */
export function recoverWindowRenderer(win, {
  log = () => {},
  isQuitting = () => false,
  now = Date.now,
  schedule = (callback, ms) => setTimeout(callback, ms),
  delayMs = RELOAD_DELAY_MS,
  maxReloads = MAX_RELOADS,
  windowMs = RELOAD_WINDOW_MS,
} = {}) {
  let reloads = [];
  win.webContents.on("render-process-gone", (_event, details = {}) => {
    const reason = details.reason || "unknown";
    if (reason === "clean-exit" || isQuitting() || win.isDestroyed()) return;
    const at = now();
    reloads = reloads.filter((time) => at - time < windowMs);
    if (reloads.length >= maxReloads) {
      log("renderer-recovery-stopped", { reason, reloads: reloads.length });
      return;
    }
    reloads.push(at);
    const attempt = reloads.length;
    schedule(() => {
      if (isQuitting() || win.isDestroyed()) return;
      log("renderer-reloading", { reason, attempt });
      win.webContents.reload();
    }, delayMs);
  });
}
