/**
 * Images in a thread, for Outpost Remote. The phone cannot read the Mac's files,
 * so it asks for each image a reply shows; the desktop sends a phone-sized JPEG
 * that fits in one encrypted relay frame.
 */

/** Below the host's 900,000-character frame cap, with room for the reply envelope. */
export const REMOTE_IMAGE_CHARS = 700_000;
const SIZES = [[1600, 0.82], [1200, 0.76], [900, 0.7], [640, 0.65]];

/** The phone may only ask for images that a message in that thread names. */
export function threadMentionsImage(thread, src) {
  const source = String(src || "").trim();
  if (!source) return false;
  const spellings = imagePathSpellings(source);
  return (thread?.messages || []).some((message) => {
    const text = JSON.stringify(message);
    return spellings.some((spelling) => text.includes(spelling));
  });
}

/** A reply can write a path raw or percent-encoded, and the phone's markdown parser may hand back the other form. */
function imagePathSpellings(source) {
  const spellings = new Set([source]);
  try {
    spellings.add(decodeURI(source));
    spellings.add(encodeURI(source));
  } catch {
    // Keep the path as it came when it is not valid URI text.
  }
  return [...spellings];
}

function blobDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Could not read the image."));
    reader.readAsDataURL(blob);
  });
}

/**
 * Waits for the load event rather than image.decode(). decode() goes through
 * the compositor, which rejects images past its memory budget (about ten of
 * these screenshots at once) and never resolves in a hidden window, and this
 * renderer is often hidden while someone reads on their phone.
 */
function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not read that image."));
    image.src = dataUrl;
  });
}

/** Re-encodes an image as a JPEG small enough for the relay, stepping down in size until it fits. */
export async function phoneSizedImage(dataUrl, { maxChars = REMOTE_IMAGE_CHARS } = {}) {
  const image = await loadImage(dataUrl);
  const longest = Math.max(image.naturalWidth, image.naturalHeight) || 1;
  for (const [side, quality] of SIZES) {
    const scale = Math.min(1, side / longest);
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    // JPEG has no transparency; the desktop's page color stands in for it.
    context.fillStyle = "#0c0c0c";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const output = await blobDataUrl(await canvas.convertToBlob({ type: "image/jpeg", quality }));
    if (output.length <= maxChars) return { dataUrl: output, width, height };
  }
  throw new Error("That image is too large to send to your phone.");
}
