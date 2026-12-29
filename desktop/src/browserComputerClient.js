async function request(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const error = new Error(payload.error || `Computer request failed (${response.status}).`);
    Object.assign(error, payload);
    throw error;
  }
  return response.json();
}

export function status() {
  return request("/api/computer/status");
}

export function configure(payload = {}) {
  return request("/api/computer/configure", { method: "POST", body: JSON.stringify(payload) });
}

export function disconnect() {
  return request("/api/computer/disconnect", { method: "POST", body: "{}" });
}

export function stop(runId, keepTabId) {
  return request("/api/computer/stop", { method: "POST", body: JSON.stringify({ runId, keepTabId }) });
}
