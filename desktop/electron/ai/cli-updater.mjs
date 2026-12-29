export const CLI_UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * Keeps one of the user's own agent programs (Claude Code, Codex) current with
 * its own updater: a check shortly after launch, then on an interval. A check
 * never runs while `isBusy`; the next one catches up.
 */
export function createCliUpdater({
  label,
  status,
  update,
  isBusy = () => false,
  intervalMs = CLI_UPDATE_INTERVAL_MS,
  initialDelayMs = 20_000,
  now = Date.now,
  onChange = () => {},
} = {}) {
  let state = { checkedAt: 0, updating: false, updated: false, fromVersion: "", toVersion: "", error: "" };
  let pending = null;
  let timers = [];

  function set(next) {
    state = next;
    onChange(state);
    return state;
  }

  async function check({ manual = false } = {}) {
    if (pending) return pending;
    pending = (async () => {
      const current = await status.refresh({ force: true });
      if (!current.installed) return state;
      if (await isBusy(current)) {
        return manual ? set({ ...state, error: `${label} is working on a run. Try again when it finishes.` }) : state;
      }
      set({ ...state, updating: true, error: "" });
      const result = await update({ executable: current.executable });
      const after = await status.refresh({ force: true });
      return set({
        checkedAt: now(),
        updating: false,
        updated: Boolean(current.version && after.version && current.version !== after.version),
        fromVersion: current.version,
        toVersion: after.version || current.version,
        error: result.ok ? "" : result.error,
      });
    })().catch((error) => set({ ...state, updating: false, error: String(error?.message || error).slice(0, 300) }))
      .finally(() => { pending = null; });
    return pending;
  }

  return {
    state: () => state,
    check,
    start() {
      if (timers.length) return;
      const first = setTimeout(() => { void check(); }, initialDelayMs);
      const repeat = setInterval(() => { void check(); }, intervalMs);
      first.unref?.();
      repeat.unref?.();
      timers = [first, repeat];
    },
    stop() {
      clearTimeout(timers[0]);
      clearInterval(timers[1]);
      timers = [];
    },
  };
}
