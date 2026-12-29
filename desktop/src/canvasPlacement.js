export function canvasProjectControlLabel(placement, busy = false) {
  if (busy) return placement?.project?.name ? "Moving…" : "Adding…";
  return placement?.project?.name || "Add to Project";
}

export function canvasProjectControlActionLabel(title, placement) {
  const label = title || "this canvas";
  return placement?.project ? `Move ${label} to a different Project` : `Add ${label} to a Project`;
}

/**
 * Returns the distinct projects touched by a placement change (the Project the
 * canvas is moving out of, if any, and the Project it lands in), so callers can
 * refresh every affected Project detail view.
 */
export function canvasPlacementProjectsToRefresh(previousPlacement, nextPlacement) {
  const candidates = [previousPlacement?.project, nextPlacement?.project].filter(Boolean);
  const seen = new Set();
  return candidates.filter((project) => {
    const key = `${project.providerId}:${project.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
