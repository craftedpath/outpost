const FILE_NAME = /(?:^|\/)[^/\s]+\.[A-Za-z0-9]{1,12}$/;

export function looksLikeCodebaseFile(value) {
  const text = String(value || "").trim();
  if (!text || /\s/.test(text)) return false;
  if (/^(https?:|mailto:|tel:|data:|blob:|javascript:|#)/i.test(text)) return false;
  if (/^file:/i.test(text)) return true;
  if (text.startsWith("/") || text.startsWith("./") || text.startsWith("../")) return true;
  if (text.includes("/") && !text.includes("://")) return true;
  return FILE_NAME.test(text);
}

/**
 * Like `looksLikeCodebaseFile`, but also accepts absolute and home paths with
 * spaces, such as "~/Documents/Acme Studio/form.pdf". Only for lookups
 * that confirm the path on disk before acting on it.
 */
export function looksLikeLocalPath(value) {
  if (looksLikeCodebaseFile(value)) return true;
  const text = String(value || "").trim();
  return /^(\/|~\/)/.test(text) && !/[\r\n\t]/.test(text);
}

export function markdownUrlTransform(value, key) {
  const url = String(value || "");
  if (key === "src" && /^data:image\/[a-z0-9.+-]+;base64,/i.test(url)) return url;
  if (looksLikeCodebaseFile(url)) return url;
  if (/^(https?:|mailto:)/i.test(url)) return url;
  if (url && !url.includes(":")) return url;
  return "";
}

/** Returns the local file path an image `src` points at, or "" for web and inline images. */
export function localImagePath(src) {
  const value = String(src || "").trim();
  if (!value || /^(https?:|data:|blob:)/i.test(value)) return "";
  // Absolute paths may hold spaces: generated images save under "Application Support".
  if (!value.startsWith("/") && !looksLikeCodebaseFile(value)) return "";
  let path = value.replace(/^file:\/\/(localhost)?/i, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep the raw path when it is not a URI.
  }
  return path;
}

export function markdownFilePath(href, childrenText = "") {
  // A web link can have a filename for a label. Its destination wins.
  if (href) {
    if (!looksLikeCodebaseFile(href)) return "";
    const value = String(href).trim();
    if (/^file:/i.test(value)) return value;
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  const text = String(childrenText || "").trim();
  return looksLikeCodebaseFile(text) ? text : "";
}

export function codebaseRelativePath(workspace, value) {
  let next = String(value || "").trim();
  if (!next) return "";
  if (/^file:\/\//i.test(next)) next = next.replace(/^file:\/\/(localhost)?/i, "");
  try {
    next = decodeURIComponent(next);
  } catch {
    // Keep the raw path when it is not a URI.
  }
  next = next.replace(/\\/g, "/");
  const root = String(workspace || "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (root && (next === root || next.startsWith(`${root}/`))) {
    return next.slice(root.length + 1) || ".";
  }
  if (next.startsWith("/") || /^[A-Za-z]:\//.test(next)) {
    return next.split("/").filter(Boolean).at(-1) || "";
  }
  return next.replace(/^\.\//, "");
}

/** Image types the code host can read with `readCodeImage`, matching `IMAGE_MIME_TYPES` in `electron/code/code-files.mjs`. */
const CODE_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg"]);

/**
 * Returns "svg" for SVG files, which are also editable text, "raster" for
 * other images the file viewer can preview, and "" for everything else.
 */
export function codeImageKind(value) {
  const name = String(value || "").split(/[?#]/)[0].split("/").at(-1);
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (!CODE_IMAGE_EXTENSIONS.has(extension)) return "";
  return extension === "svg" ? "svg" : "raster";
}
