import { copyChatImage } from "./codeHost";

/** Draws an already-loaded image onto a canvas and returns it as PNG, the one image type the clipboard takes everywhere. */
function pngBlob(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext("2d").drawImage(image, 0, 0);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not read that image."))), "image/png");
    };
    image.onerror = () => reject(new Error("Could not read that image."));
    image.src = source;
  });
}

/**
 * Copies a thread image. Files in the chat's folder go through the desktop
 * host so the clipboard gets the original file; web and inline images are
 * copied from what the renderer already shows.
 */
export async function copyThreadImage({ localPath = "", fileRoot = "", src = "" } = {}) {
  if (localPath) {
    const result = await copyChatImage({ path: fileRoot, file: localPath });
    if (result?.ok) return true;
  }
  if (!src || !navigator.clipboard?.write || typeof ClipboardItem === "undefined") return false;
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob(src) })]);
    return true;
  } catch {
    return false;
  }
}
