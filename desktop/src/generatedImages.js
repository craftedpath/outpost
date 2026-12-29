/**
 * Images the agent makes with `generate_image`, as the chat shows them. Each
 * call is a tool item in the run's work transcript whose `image` field (set by
 * `imageToolActivity` in electron/ai/image-generation.mjs) holds the prompt,
 * the requested size, and once saved, the file's path.
 */

/** Width over height for a `generate_image` size; `auto` and unknown sizes are square. */
export function imageAspectRatio(size) {
  const match = /^(\d+)x(\d+)$/.exec(String(size || ""));
  return match ? Number(match[1]) / Number(match[2]) : 1;
}

export function imageSizeLabel(size) {
  const ratio = imageAspectRatio(size);
  const shape = ratio > 1 ? "Landscape" : ratio < 1 ? "Portrait" : "Square";
  return /^\d+x\d+$/.test(String(size || "")) ? `${shape} ${String(size).replace("x", " × ")}` : shape;
}

/** "7s", then "1m 04s". */
export function formatElapsed(ms) {
  const seconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

export function isImageCallRunning(call) {
  return call.phase === "generating";
}

/**
 * One line for a group of calls: "Generating 3 images", "1 of 3 ready",
 * "2 ready, 1 failed". A picture still arriving on screen already counts as
 * ready; `stopped` covers calls cut off when a run stopped, `cancelled` calls
 * stopped one by one.
 */
export function imageGroupSummary(calls) {
  const visible = calls.filter((call) => call.phase !== "pending");
  const total = visible.length;
  const done = visible.filter((call) => call.phase === "done" || call.phase === "developing").length;
  const failed = visible.filter((call) => call.phase === "failed").length;
  const cancelled = visible.filter((call) => call.phase === "cancelled").length;
  const stopped = visible.filter((call) => call.phase === "stopped").length;
  const deleted = visible.filter((call) => call.phase === "deleted").length;
  const running = visible.filter(isImageCallRunning).length;
  const noun = (count) => `${count} image${count === 1 ? "" : "s"}`;
  if (!total) return "";
  const failedNote = failed ? `, ${failed} failed` : "";
  if (running && !done) return `Generating ${noun(running)}${failedNote}`;
  if (running) return `${done} of ${total} ready${failedNote}`;
  if (done === total) return `${noun(total)} ready`;
  return [done ? `${done} ready` : "", failed ? `${failed} failed` : "", cancelled ? `${cancelled} cancelled` : "", stopped ? `${stopped} stopped` : "", deleted ? `${deleted} deleted` : ""].filter(Boolean).join(", ");
}

/**
 * The `generate_image` calls in a work message, in the order the agent made
 * them. `running` is whether the run is still live: a call still in progress
 * once the run has ended was cut off, so it reads as stopped.
 *
 * A call whose picture was deleted from the Images page is "deleted": `src` is
 * empty and `path` still names the file, so the reply skips its markdown.
 *
 * @returns {Array<{ id: string, prompt: string, size: string, src: string, path: string, phase: "generating"|"done"|"failed"|"stopped"|"deleted", message: string, startedAt: number|undefined, elapsedMs: number|undefined }>}
 */
export function generatedImageCalls(work, { running = false } = {}) {
  const items = Array.isArray(work?.items) ? work.items : [];
  return items.filter((item) => item.type === "tool" && item.image).map((item) => {
    const path = String(item.image.path || "");
    let phase = "generating";
    if (item.image.deleted) phase = "deleted";
    else if (item.status === "failed") phase = "failed";
    else if (item.status === "completed") phase = path ? "done" : "failed";
    else if (item.status === "interrupted" || !running) phase = "stopped";
    return {
      id: item.id,
      prompt: String(item.image.prompt || ""),
      size: String(item.image.size || "auto"),
      src: phase === "deleted" ? "" : path,
      path,
      phase,
      message: phase === "failed" ? String(item.error || (path ? "" : "The image was not saved.")) : "",
      elapsedMs: item.durationMs,
    };
  });
}

/** Turns a markdown image URL into the path it points at, for comparing with saved image paths. */
function markdownImagePath(url) {
  let path = String(url || "").trim().replace(/^<|>$/g, "").replace(/^file:\/\/(localhost)?/i, "");
  try {
    path = decodeURI(path);
  } catch {
    // Keep the raw URL when it is not URI-encoded.
  }
  return path;
}

const MARKDOWN_IMAGE = /!\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;

/**
 * The reply text without the markdown images the generated images block
 * already shows, so each picture appears once. Agents are told to embed the
 * saved path; anything else they embed stays.
 */
export function withoutGeneratedImages(text, paths) {
  const shown = new Set((paths || []).filter(Boolean));
  if (!shown.size) return String(text || "");
  return String(text || "")
    .replace(MARKDOWN_IMAGE, (match, url) => (shown.has(markdownImagePath(url)) || shown.has(String(url).trim().replace(/^<|>$/g, "")) ? "" : match))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
