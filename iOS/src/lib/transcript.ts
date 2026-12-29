import type { Message, Work, WorkGroup } from "./types";

export type PendingSend = { id: string; text: string; /** User messages the thread already had when this was sent. */ known: string[] };

/** A gallery or canvas the run made. It stays in view when the work around it folds away. */
export function isOutput(group: WorkGroup): group is Extract<WorkGroup, { kind: "generated" | "canvas" }> {
  return group.kind === "generated" || group.kind === "canvas";
}

/** Images from a Mac that does not say where in the run they were made; they can only follow the work. */
export function unplacedImages(work: Work | null) {
  if (!work?.images?.length || work.groups.some((group) => group.kind === "generated")) return [];
  return work.images;
}

/** The messages the transcript draws: a canvas a run shows where it was presented has no second card after the run. */
export function transcriptMessages(messages: Message[]) {
  const placed = new Set(messages.flatMap((message) => (message.kind === "assistant" ? message.work?.groups ?? [] : [])).flatMap((group) => (group.kind === "canvas" ? [group.messageId] : [])));
  return placed.size ? messages.filter((message) => !(message.kind === "notice" && placed.has(message.id))) : messages;
}

/** Sends the Mac has not shown yet. Each new user message settles the oldest one, so a message never appears twice. */
export function undeliveredSends(pending: PendingSend[], messages: Message[]) {
  if (!pending.length) return pending;
  const known = new Set(pending[0].known);
  const arrived = messages.filter((message) => message.kind === "user" && !known.has(message.id)).length;
  return pending.slice(arrived);
}

/** One width per column, so cells line up from row to row. `text` is each cell's plain text. */
export function columnWidths(rows: string[][], { min = 72, max = 240, character = 9.6, padding = 26 } = {}) {
  const count = Math.max(0, ...rows.map((row) => row.length));
  return Array.from({ length: count }, (_, column) => {
    const longest = Math.max(0, ...rows.map((row) => (row[column] || "").length));
    return Math.round(Math.min(max, Math.max(min, longest * character + padding)));
  });
}

/** A gallery's shape, from its tallest picture, within what fits a phone. */
export function galleryAspect(images: { aspect?: number }[]) {
  const known = images.map((image) => image.aspect || 0).filter((aspect) => aspect > 0);
  return known.length ? Math.min(4 / 3, Math.max(0.8, Math.min(...known))) : 4 / 3;
}
