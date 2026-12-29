function nextPaint() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(resolve, 0));
    else setTimeout(resolve, 0);
  });
}

/** Publishes a read-only preview, then enables saves only after full hydration. */
export async function hydrateDesktopWorkspace({ api, apply, holdRuns, isCancelled = () => false, yieldToPaint = nextPaint }) {
  const liveRunIds = new Set(await (api.runJournalIds?.().catch(() => []) ?? []));
  holdRuns([...liveRunIds]);
  const initial = await api.getStartupState?.();
  if (isCancelled()) return;
  if (initial) {
    apply(initial, liveRunIds, false);
    await yieldToPaint();
  }
  if (isCancelled()) return;
  const saved = await api.getState();
  if (!isCancelled()) apply(saved, liveRunIds, true);
}
