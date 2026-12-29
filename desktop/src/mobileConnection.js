export function isTailscaleIpv4(ip) {
  const parts = String(ip || "").split(".").map(Number);
  return parts.length === 4 && parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

/** Cloudflare supplies an HTTPS address. Outpost connects to that origin over WSS. */
export function mobileSocketUrl(value, relay = false) {
  const raw = String(value ?? "").trim();
  if (!raw && !relay) return "";
  let url;
  try { url = new URL(raw); } catch { /* Show the same actionable error for malformed input. */ }
  if (relay && url?.protocol === "https:") url.protocol = "wss:";
  if (!url || !/^(wss?|https):\/\/[^/]/i.test(raw) || !["ws:", "wss:"].includes(url.protocol) ||
      (relay && url.protocol !== "wss:") || url.username || url.password || /[?#]/.test(raw) ||
      (relay && url.pathname !== "/") || raw.length > 512) {
    throw new Error(relay ? "Enter the relay's https:// or wss:// address without a path or credentials."
      : "Enter a ws:// or wss:// address without credentials, query or fragment.");
  }
  return url.href.replace(/\/+$/, "");
}
