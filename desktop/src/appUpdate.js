/** The tooltip and accessible name for the sidebar's restart-to-update button. */
export function updateButtonLabel(version = "", status = "ready") {
  if (status === "relaunch") return "Restart Outpost to finish updating";
  return version ? `Restart to update to Outpost ${version}` : "Restart to update Outpost";
}

/** A download percent clamped to 0–100, or null while the size is still unknown. */
export function updateDownloadPercent(percent) {
  const value = Number(percent);
  if (percent === null || percent === undefined || percent === "" || !Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** The tooltip and accessible name for the sidebar's downloading indicator. */
export function updateDownloadLabel(version = "", percent = null) {
  const name = version ? `Outpost ${version}` : "the Outpost update";
  const value = updateDownloadPercent(percent);
  return value === null ? `Downloading ${name}` : `Downloading ${name} (${value}%)`;
}
