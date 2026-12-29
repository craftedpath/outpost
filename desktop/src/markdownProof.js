/**
 * A proof image captured by browser_capture_proof, or a clip recorded by
 * browser_record_proof, carries its metadata in the markdown image title:
 * `orbit-proof <ISO timestamp> <https://...> steps=<seconds>:<label>,...`, with the
 * page and the steps optional, so the chat can show it as evidence: the caption (the
 * image's alt text), the page and time it came from, and a clip's chapters.
 * See electron/computers/browser-tools.mjs.
 */
const PROOF_TITLE = /^orbit-proof (\S+)((?: \S+){0,2})$/;

/** A clip's chapters from its `steps=` value, in time order. Malformed pairs are skipped. */
export function proofSteps(value) {
  const steps = [];
  for (const pair of String(value || "").split(",")) {
    const split = pair.indexOf(":");
    if (split < 1) continue;
    const at = Number(pair.slice(0, split));
    let label = "";
    try {
      label = decodeURIComponent(pair.slice(split + 1)).replace(/\s+/g, " ").trim().slice(0, 60);
    } catch {
      continue;
    }
    if (Number.isFinite(at) && at >= 0 && label) steps.push({ at, label });
  }
  return steps.sort((a, b) => a.at - b.at).slice(0, 12);
}

/** The capture time, page and steps of a proof title, or null for any other image. */
export function proofSource(title) {
  const match = String(title || "").trim().match(PROOF_TITLE);
  if (!match) return null;
  const capturedAt = Number.isNaN(Date.parse(match[1])) ? "" : match[1];
  const rest = match[2].trim() ? match[2].trim().split(" ") : [];
  const stepsToken = rest.find((token) => token.startsWith("steps="));
  const page = rest.find((token) => !token.startsWith("steps=")) || "";
  const steps = stepsToken ? proofSteps(stepsToken.slice(6)) : [];
  let url = "";
  let host = "";
  try {
    const parsed = new URL(page);
    if (/^https?:$/.test(parsed.protocol)) {
      url = parsed.href;
      host = parsed.host.replace(/^www\./, "");
    }
  } catch {
    // A page with no address shows only its time.
  }
  return { capturedAt, url, host, steps };
}

/** True for a markdown image node that is a proof picture. */
export function isProofImage(node) {
  return node?.type === "image" && Boolean(proofSource(node.title));
}

/**
 * Where a proof clip plays from. Recorded clips are saved in Outpost's media folder and
 * stream through orbit-media://, which answers byte ranges so the player can seek.
 * Web addresses play as they are; any other local file has no source.
 */
export function proofVideoUrl(src) {
  const value = String(src || "").trim();
  if (/^(https?:|blob:|orbit-media:)/i.test(value)) return value;
  let path = value.replace(/^file:\/\/(localhost)?/i, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep the raw path when it is not a URI.
  }
  const match = /\/workspace-state\/media\/([A-Za-z0-9][A-Za-z0-9._-]*\.(?:mp4|webm))$/i.exec(path);
  return match ? `orbit-media://image/media/${encodeURIComponent(match[1])}` : "";
}
