/** The Images page's calls into main (`outpost:images-*` in electron/main.mjs). */

function desktop() {
  return globalThis.window?.outpost;
}

const NO_DESKTOP = { ok: false, error: "The Images page needs the Outpost desktop app.", images: [] };

function call(method, request) {
  const run = desktop()?.[method];
  if (!run) return Promise.resolve(NO_DESKTOP);
  return run(request).catch((error) => ({ ok: false, error: error.message, images: [] }));
}

/** `{ ok, images: [{ kind, name, bytes, modifiedAt }] }` for both library folders. */
export function listLibraryImages() {
  return call("listImages");
}

/** Moves `[{ kind, name }]` to the image trash, so Undo can bring them back. */
export function trashLibraryImages(images) {
  return call("trashImages", { images });
}

export function restoreLibraryImages(images) {
  return call("restoreImages", { images });
}

/** Saves one library image with a Save dialog. `fileName` is the name to suggest. */
export function saveLibraryImage({ kind, name, fileName }) {
  return call("saveLibraryImage", { kind, name, fileName });
}
