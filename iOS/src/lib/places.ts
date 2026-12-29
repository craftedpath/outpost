import type { Place, ThreadState, ThreadSummary } from "./types";

export type PlaceSummary = { open: number; waiting: number; working: number; lastActivityAt: number };

export type PlacedThread = { place: Place; thread: ThreadSummary };

/** When a snoozed chat comes back, or 0 when it is not snoozed. */
function snoozeDeadline(thread: ThreadSummary) {
  return thread.snoozedUntil === "indefinite" ? Infinity : thread.snoozedUntil || 0;
}

export function isSnoozed(thread: ThreadSummary, now = Date.now()) {
  return snoozeDeadline(thread) > now;
}

/** The state a row's mark shows. Macs that predate `state` can't tell a failed run from a finished one. */
export function threadState(thread: ThreadSummary): ThreadState {
  if (thread.state !== undefined) return thread.state;
  if (thread.status !== "idle") return thread.status;
  return thread.unread ? "finished" : "";
}

/** The threads listed under a place: snoozed ones and running ones have their own sections. */
export function placeThreads(place: Place, now = Date.now()) {
  return place.threads.filter((thread) => thread.status !== "working" && !isSnoozed(thread, now));
}

/**
 * What a place's row says about its threads, by the desktop sidebar's rules
 * (desktop/src/codebases.js): how many are open, how many wait on you (a
 * question, an approval, or an unread result), and how many are running.
 */
export function placeSummary(place: Place, now = Date.now()): PlaceSummary {
  const awaiting = (status: string) => status === "approval" || status === "input";
  const threads = place.threads.filter((thread) => !isSnoozed(thread, now));
  return {
    open: threads.length,
    waiting: threads.filter((thread) => awaiting(thread.status) || (thread.unread && thread.status !== "working")).length,
    working: threads.filter((thread) => thread.status === "working").length,
    lastActivityAt: Math.max(0, ...threads.map((thread) => thread.updatedAt)),
  };
}

/**
 * The sidebar shows one place at a time. Every other place with an open thread
 * that is not working lists under Needs you, those that wait on you first and
 * then newest activity. Running and Snoozed list threads from every place, this
 * one included: runs stay with their folder, the folder with the newest run
 * first, and snoozed threads go by when they come back. The counts are totals
 * across the other places.
 */
export function placeSections(places: Place[] | null | undefined, currentId: string | undefined, now = Date.now()) {
  const all = places || [];
  const others = all.filter((place) => place.id !== currentId);
  const summaries = new Map(all.map((place) => [place.id, placeSummary(place, now)]));
  const of = (place: Place) => summaries.get(place.id)!;
  const newestFirst = (left: Place, right: Place) => of(right).lastActivityAt - of(left).lastActivityAt;
  const waitingFirst = (left: Place, right: Place) => Number(of(right).waiting > 0) - Number(of(left).waiting > 0) || newestFirst(left, right);
  const rows = all.flatMap((place) => place.threads.map((thread) => ({ place, thread })));
  const byFolder = new Map<string, PlacedThread[]>();
  rows.filter(({ thread }) => thread.status === "working" && !isSnoozed(thread, now))
    .sort((left, right) => (right.thread.startedAt || 0) - (left.thread.startedAt || 0))
    .forEach((row) => byFolder.set(row.place.id, [...(byFolder.get(row.place.id) || []), row]));
  return {
    summaries,
    needsYou: others.filter((place) => of(place).open > of(place).working).sort(waitingFirst),
    running: [...byFolder.values()].flat(),
    snoozed: rows.filter(({ thread }) => isSnoozed(thread, now)).sort((left, right) => {
      const [a, b] = [snoozeDeadline(left.thread), snoozeDeadline(right.thread)];
      return a === b ? 0 : a - b;
    }),
    waitingCount: others.reduce((total, place) => total + of(place).waiting, 0),
    workingCount: others.reduce((total, place) => total + of(place).working, 0),
  };
}

/** The open thread count after a place's name: "(4)", "(99+)" past 99, and nothing for zero. */
export function openThreadCountLabel(count: number) {
  if (count <= 0) return "";
  return `(${count > 99 ? "99+" : count})`;
}

export function homeSections(places: Place[] | null, now = Date.now()) {
  const rows = (places ?? []).flatMap(place => place.threads.filter(thread => !isSnoozed(thread, now)).map(thread => ({ thread, place })))
    .sort((a,b) => b.thread.updatedAt - a.thread.updatedAt);
  return [
    { label: "Needs you", rows: rows.filter(({thread:t}) => t.status === "approval" || t.status === "input") },
    { label: "Running", rows: rows.filter(({thread:t}) => t.status === "working") },
    { label: "New results", rows: rows.filter(({thread:t}) => t.status === "idle" && t.unread) },
  ];
}
