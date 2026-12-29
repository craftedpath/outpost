/** "12s", "3m 4s" — the desktop's work duration format. */
export function workDuration(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/** "1m 04s": a run's elapsed time on a Running row, as on the desktop. */
export function elapsed(milliseconds: number) {
  const seconds = Math.floor(Math.max(0, milliseconds) / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** When a snoozed chat comes back: "Dec 22, 9:00 AM", or "Indefinitely". */
export function snoozeLabel(until: number | "indefinite" | null | undefined) {
  if (typeof until !== "number") return "Indefinitely";
  return new Date(until).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Short relative age for thread rows: "now", "4m", "2h", "Mon", "Sep 3". */
export function shortAge(timestamp: number, now = Date.now()) {
  if (!timestamp) return "";
  const minutes = Math.floor((now - timestamp) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const date = new Date(timestamp);
  if (hours < 24 * 6) return date.toLocaleDateString(undefined, { weekday: "short" });
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** "~/Herd/Outpost" for a folder path under the user's home. */
export function shortPath(path: string) {
  return path.replace(/^\/Users\/[^/]+/, "~");
}
