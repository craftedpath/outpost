async function jsonRequest(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Canvas request failed (${response.status}).`);
  return payload;
}

function desktop() {
  return globalThis.window?.outpost;
}

export function loadCanvas(id, version = null) {
  const query = version ? `?version=${encodeURIComponent(version)}` : "";
  return desktop()?.loadCanvas?.({ id, version }) || jsonRequest(`/api/canvases/${encodeURIComponent(id)}${query}`);
}

export function loadCanvasMarkup(id, version) {
  return desktop()?.loadCanvasMarkup?.({ id, version }) || jsonRequest(`/api/canvases/${encodeURIComponent(id)}/markup?version=${encodeURIComponent(version)}`);
}

export function saveCanvasMarkup(id, { version, width, shapes }) {
  return desktop()?.saveCanvasMarkup?.({ id, version, width, shapes }) || jsonRequest(`/api/canvases/${encodeURIComponent(id)}/markup`, {
    method: "POST",
    body: JSON.stringify({ version, width, shapes }),
  });
}

export function canvasRevision(id) {
  return desktop()?.canvasRevision?.({ id }) || jsonRequest(`/api/canvases/${encodeURIComponent(id)}/revision`);
}

/** Compiles a canvas written inline in a chat reply: { id, bundle }. */
export async function compileInlineCanvas(source) {
  try {
    return await (desktop()?.compileInlineCanvas?.({ source }) || jsonRequest("/api/canvases/inline/compile", {
      method: "POST",
      body: JSON.stringify({ source }),
    }));
  } catch (error) {
    // Electron prefixes errors from main with the IPC channel name.
    throw new Error(String(error?.message || error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ""));
  }
}

export function setCanvasState(id, key, value) {
  return desktop()?.setCanvasState?.({ id, key, value }) || jsonRequest(`/api/canvases/${encodeURIComponent(id)}/state`, {
    method: "POST",
    body: JSON.stringify({ key, value }),
  });
}

export function deleteCanvas(id, canvasId = "") {
  return desktop()?.deleteCanvas?.({ id, canvasId }) || jsonRequest(`/api/canvases/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function openExternal(url) {
  const href = String(url || "").trim();
  if (!/^https?:\/\//i.test(href)) return Promise.resolve(false);
  if (desktop()?.openExternal) return desktop().openExternal(href);
  globalThis.open?.(href, "_blank", "noopener,noreferrer");
  return Promise.resolve(true);
}

export function openPath(filePath) {
  const path = String(filePath || "").trim();
  if (!path) return Promise.resolve(false);
  return desktop()?.openPath?.(path) || Promise.resolve(false);
}

export function openCodeTerminal(path, title) {
  const folder = String(path || "").trim();
  if (!folder) return Promise.resolve({ ok: false, error: "Choose a codebase folder first." });
  return desktop()?.openCodeTerminal?.({ path: folder, title }) || Promise.resolve({ ok: false, error: "Open Outpost to launch Ghostty." });
}
