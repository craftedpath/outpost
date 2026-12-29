import type { Place, Thread } from "./types";

/** `fresh` means the Mac sent this thread on the current subscription; a cached copy is not fresh. */
export type OpenEntry = { thread: Thread | null; missing: boolean; fresh: boolean };

export type OpenThread = {
  /** The thread to show, or null while the right one loads. */
  thread: Thread | null;
  /** The key the open chat moved to, or "" to stay. */
  moveTo: string;
  /** The chat this screen shows from now on, by lineage. */
  lineage: string;
  /** The chat was closed or deleted on the Mac. */
  gone: boolean;
};

/**
 * Which chat a thread screen shows. A key does not name one chat for long:
 * `live` is whichever chat its place has open, and the Mac gives a chat a new
 * key each time it parks or reopens it. A chat's lineage (its first message
 * id) never changes, so the screen commits to a lineage and follows it.
 *
 * `expected` is that lineage, or "" before the screen has one. Only what the
 * Mac says now moves the screen: a fresh thread with another lineage, or a
 * missing key. A cached thread for another chat is hidden until the Mac
 * answers, so a reused key never shows the chat it held before.
 */
export function resolveOpenThread({ key, expected, entry, places }: { key: string; expected: string; entry: OpenEntry; places: Place[] | null | undefined }): OpenThread {
  const summaries = places?.flatMap((place) => place.threads) || [];
  const elsewhere = expected ? summaries.find((thread) => thread.lineage === expected && thread.key !== key) : undefined;
  const { thread } = entry;

  if (entry.missing) {
    if (elsewhere) return { thread: null, moveTo: elsewhere.key, lineage: expected, gone: false };
    return { thread: thread && (!expected || thread.lineage === expected) ? thread : null, moveTo: "", lineage: expected, gone: true };
  }
  if (thread && entry.fresh) {
    if (expected && thread.lineage !== expected) {
      if (elsewhere) return { thread: null, moveTo: elsewhere.key, lineage: expected, gone: false };
      // The chat this screen showed is no longer listed. An empty key means it was closed; otherwise the key holds another chat now.
      if (!thread.lineage) return { thread: null, moveTo: "", lineage: expected, gone: true };
      return { thread, moveTo: "", lineage: thread.lineage, gone: false };
    }
    return { thread, moveTo: "", lineage: thread.lineage || expected, gone: false };
  }
  if (thread) {
    if (expected) return { thread: thread.lineage === expected ? thread : null, moveTo: "", lineage: expected, gone: false };
    const listed = summaries.find((summary) => summary.key === key);
    if (!listed) return { thread, moveTo: "", lineage: "", gone: false };
    return listed.lineage === thread.lineage ? { thread, moveTo: "", lineage: thread.lineage, gone: false } : { thread: null, moveTo: "", lineage: "", gone: false };
  }
  return { thread: null, moveTo: "", lineage: expected, gone: false };
}
