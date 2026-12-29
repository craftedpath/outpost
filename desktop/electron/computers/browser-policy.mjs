/**
 * Renderer-safe Browser Use helpers. Do not import Node modules here.
 */

export const BROWSER_USE_ID = "orbit:browser-use";
export const BROWSER_USE_MCP_NAME = "outpost_browser";
export const BROWSER_USE_LABEL = "Browser Use";

export function browserUseConnected(connection = {}) {
  return Boolean(connection?.configured);
}

export function browserUseStatusShape({
  enabled = false,
  ready = false,
  busy = false,
  activeBotName = null,
  error = "",
} = {}) {
  const configured = Boolean(enabled);
  return {
    driver: "browser",
    driverLabel: BROWSER_USE_LABEL,
    provider: "browser",
    configured,
    enabled: configured,
    ready: Boolean(ready || configured),
    local: true,
    isolated: true,
    label: configured ? "Browser Use on" : "Browser Use off",
    busy: Boolean(busy),
    activeBotName: activeBotName || null,
    error: error || null,
  };
}

/**
 * Browser runs stay in Outpost's inline browser. The user's Chrome, meaning shared
 * extension tabs and the Cua Chrome fallback, is only for runs whose message
 * asks for it: Chrome by name, the user's own or an external browser, or tabs
 * the user already has open.
 */
export function requestsUserChrome(prompt = "") {
  return /\b(google\s+)?chrome\b|\bmy\s+(own\s+|real\s+|regular\s+|normal\s+|default\s+)?browser\b|\bexternal\s+browser\b|\bmy\s+(open|existing|current)\s+tabs?\b|\b(tab|tabs)\s+(i\s+)?(already\s+)?(have\s+)?open\b/i.test(String(prompt || ""));
}
