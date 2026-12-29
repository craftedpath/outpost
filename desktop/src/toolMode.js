export const TOOL_MODE_REQUEST = "request";
export const TOOL_MODE_REVIEW = "review";
export const TOOL_MODE_FULL = "full";
export const PERMISSION_ALLOW_CHAT = "chat";
export const PERMISSION_ALLOW_ALWAYS = "always";

/** True when an answer should also stop repeat prompts in this chat. */
export function isStandingPermission(answer) {
  return answer === PERMISSION_ALLOW_CHAT || answer === PERMISSION_ALLOW_ALWAYS;
}

export function normalizeToolMode(value) {
  const mode = String(value || "").trim();
  if (mode === TOOL_MODE_REQUEST || mode === "chat") return TOOL_MODE_REQUEST;
  if (mode === TOOL_MODE_FULL) return TOOL_MODE_FULL;
  return TOOL_MODE_REVIEW;
}

export function isRequestPermissionMode(value) {
  return normalizeToolMode(value) === TOOL_MODE_REQUEST;
}

export function permissionAllowedFromChoice({ status, answer } = {}) {
  if (status === "dismissed") return false;
  return /^\s*(?:always\s+)?allow\b/i.test(String(answer || ""));
}

export function permissionRememberedFromChoice({ status, answer } = {}) {
  if (status === "dismissed") return false;
  return /^\s*allow for this chat\b/i.test(String(answer || ""));
}

/**
 * The `remember` value for the permission gate: "always" for every chat,
 * `true` for this chat, `false` for this call only.
 */
export function permissionRememberFromChoice({ status, answer } = {}) {
  if (status === "dismissed") return false;
  if (/^\s*always allow\b/i.test(String(answer || ""))) return PERMISSION_ALLOW_ALWAYS;
  return permissionRememberedFromChoice({ status, answer });
}

/**
 * `wait` resolves to false, true, PERMISSION_ALLOW_CHAT when the user chose to
 * stop being asked about the same kind of call in this chat, or
 * PERMISSION_ALLOW_ALWAYS when the renderer also saved it for every chat.
 * `remember` is `true` or "chat" for this chat and "always" for every chat.
 * A wait may carry the prompt's `id`; an answer that names a different prompt
 * is ignored, so a stale card cannot answer the question that replaced it.
 */
export function createToolPermissionGate() {
  const pending = new Map();
  return {
    wait(runId, { signal, id = "" } = {}) {
      return new Promise((resolve) => {
        pending.get(runId)?.(false);
        const settle = (allowed) => {
          if (pending.get(runId) !== settle) return;
          pending.delete(runId);
          signal?.removeEventListener("abort", onAbort);
          resolve(isStandingPermission(allowed) ? allowed : Boolean(allowed));
        };
        settle.id = String(id || "");
        const onAbort = () => settle(false);
        pending.set(runId, settle);
        if (signal?.aborted) {
          settle(false);
          return;
        }
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    },
    answer(runId, allowed, { remember = false, id = "" } = {}) {
      const settle = pending.get(runId);
      if (!settle) return false;
      if (id && settle.id && String(id) !== settle.id) return false;
      if (!allowed) settle(false);
      else if (remember === PERMISSION_ALLOW_ALWAYS) settle(PERMISSION_ALLOW_ALWAYS);
      else settle(remember ? PERMISSION_ALLOW_CHAT : true);
      return true;
    },
    reject(runId) {
      return this.answer(runId, false);
    },
  };
}
