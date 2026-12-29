/**
 * Saved secrets from the renderer. Values go in only: list returns names, env
 * vars, hosts, and a masked tail, never a value.
 */
function desktop() {
  return globalThis.window?.outpost;
}

async function jsonRequest(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Secret request failed (${response.status}).`);
  return payload;
}

/** Electron prefixes IPC errors with the channel; the user only needs the reason. */
function cleanError(error) {
  const message = String(error?.message || error || "").replace(/^Error invoking remote method '[^']+':\s*(?:\w*Error:\s*)?/, "");
  return new Error(message || "Outpost could not update the secret.");
}

export async function listSecrets() {
  const outpost = desktop();
  try {
    return outpost?.listSecrets ? await outpost.listSecrets() : await jsonRequest("/api/secrets");
  } catch (error) {
    throw cleanError(error);
  }
}

export async function saveSecret({ name, value, env, hosts, description } = {}) {
  const request = { name, value, env, hosts, description };
  const outpost = desktop();
  try {
    return outpost?.saveSecret ? await outpost.saveSecret(request) : await jsonRequest("/api/secrets", { method: "POST", body: JSON.stringify(request) });
  } catch (error) {
    throw cleanError(error);
  }
}

export async function deleteSecret(name) {
  const outpost = desktop();
  try {
    return outpost?.deleteSecret ? await outpost.deleteSecret({ name }) : await jsonRequest(`/api/secrets/${encodeURIComponent(name)}`, { method: "DELETE" });
  } catch (error) {
    throw cleanError(error);
  }
}

/** "fal.run, queue.fal.run" → ["fal.run", "queue.fal.run"]. */
export function parseHostList(value) {
  return String(value || "").split(/[\s,]+/).map((host) => host.trim()).filter(Boolean);
}
