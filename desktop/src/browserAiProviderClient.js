async function jsonRequest(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `AI provider request failed (${response.status}).`);
  return payload;
}

export function status() {
  return jsonRequest("/api/ai/status");
}

export function refreshCatalogs() {
  return jsonRequest("/api/ai/refresh-catalogs", { method: "POST", body: "{}" });
}

export function updateClaudeCode() {
  return jsonRequest("/api/ai/claude-code/update", { method: "POST", body: "{}" });
}

export function configure(providerId, apiKey = "", options = {}) {
  return jsonRequest("/api/ai/configure", {
    method: "POST",
    body: JSON.stringify({ providerId, apiKey, ...(options.action && { action: options.action }), ...(options.makeDefault === false ? { makeDefault: false } : {}) }),
  });
}

export function fireworksUsage(startTime, endTime) {
  return jsonRequest("/api/ai/fireworks-usage", {
    method: "POST",
    body: JSON.stringify({ startTime, endTime }),
  });
}

export function codexUsage() {
  return jsonRequest("/api/ai/codex-usage", { method: "POST", body: "{}" });
}

export function codexConsumeResetCredit(request) {
  return jsonRequest("/api/ai/codex-reset-credit", { method: "POST", body: JSON.stringify({ idempotencyKey: request?.idempotencyKey }) });
}

export function openRouterUsage() {
  return jsonRequest("/api/ai/openrouter-usage", { method: "POST", body: "{}" });
}

export function grokUsage() {
  return jsonRequest("/api/ai/grok-usage", { method: "POST", body: "{}" });
}

export function antigravityUsage() {
  return jsonRequest("/api/ai/antigravity-usage", { method: "POST", body: "{}" });
}

export function claudeCodeUsage() {
  return jsonRequest("/api/ai/claude-code-usage", { method: "POST", body: "{}" });
}

export function selectModel(model, providerId) {
  return jsonRequest("/api/ai/select-model", {
    method: "POST",
    body: JSON.stringify({ model, ...(providerId ? { providerId } : {}) }),
  });
}

export function selectOpenRouterRouting(model, routing) {
  return jsonRequest("/api/ai/select-openrouter-routing", {
    method: "POST",
    body: JSON.stringify({ model, routing }),
  });
}

export function setModelEnabled(model, enabled) {
  return jsonRequest("/api/ai/set-model-enabled", {
    method: "POST",
    body: JSON.stringify({ model, enabled }),
  });
}

export function selectHandoffModel(model) {
  return jsonRequest("/api/ai/select-handoff-model", {
    method: "POST",
    body: JSON.stringify({ model }),
  });
}

export function disconnect() {
  return jsonRequest("/api/ai/disconnect", { method: "POST", body: "{}" });
}

export function signOut(providerId) {
  return jsonRequest("/api/ai/sign-out", {
    method: "POST",
    body: JSON.stringify({ providerId }),
  });
}

export function stop(runId, keepTabId) {
  return jsonRequest("/api/ai/stop", { method: "POST", body: JSON.stringify({ runId, keepTabId }) });
}

export function steer(payload) {
  return jsonRequest("/api/ai/steer", { method: "POST", body: JSON.stringify(payload || {}) });
}

export function followUp(payload) {
  return jsonRequest("/api/ai/follow-up", { method: "POST", body: JSON.stringify(payload || {}) });
}

export function answerPermission(payload) {
  return jsonRequest("/api/ai/answer-permission", { method: "POST", body: JSON.stringify(payload || {}) });
}

/** Connected tools by server, saved from runs, for Settings > Permissions. */
export function mcpToolCatalog() {
  if (globalThis.window?.outpost?.mcpToolCatalog) return globalThis.window.outpost.mcpToolCatalog();
  return jsonRequest("/api/mcp-tool-catalog");
}

export function nameChat(payload) {
  return jsonRequest("/api/ai/name-chat", {
    method: "POST",
    body: JSON.stringify(payload || {}),
  });
}

export async function run(payload, onEvent = () => {}) {
  const response = await fetch("/api/ai/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.error || `Agent run failed (${response.status}).`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let terminalEvent = null;
  const forward = (line) => {
    if (!line.trim()) return;
    const event = JSON.parse(line);
    if (event.type === "run.completed" || event.type === "run.failed") terminalEvent = event.type;
    onEvent(event);
  };
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) forward(line);
    if (done) break;
  }
  forward(buffer);
  if (!terminalEvent) throw new Error("The agent run connection closed before a final response arrived.");
}
