const NETWORK_CODES = [
  "ECONNREFUSED",
  "ECONNRESET",
  "ENETDOWN",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
];
const NETWORK_MESSAGE = new RegExp(`fetch failed|connection error|network error|socket hang up|unable to connect|\\b(${NETWORK_CODES.join("|")})\\b`, "i");

export const SCHEDULED_RUN_ATTEMPTS = 3;
export const SCHEDULED_RUN_RETRY_DELAYS_MS = [30_000, 120_000];
export const SCHEDULED_RUN_OFFLINE_WAIT_MS = 10 * 60_000;

function networkCode(error) {
  const code = String(error?.cause?.code || error?.code || "");
  if (NETWORK_CODES.includes(code)) return code;
  return String(error?.message || "").match(new RegExp(`\\b(${NETWORK_CODES.join("|")})\\b`))?.[1] || "";
}

/**
 * Node's fetch reports every connection failure as `TypeError: fetch failed` with the real reason on `cause`.
 * Pi and Claude Code rethrow provider failures as plain errors, so their text is matched too.
 */
export function isNetworkError(error) {
  if (!error || error.name === "AbortError") return false;
  return Boolean(networkCode(error)) || NETWORK_MESSAGE.test(String(error.message || ""));
}

/** The text shown when a run fails, with connection failures explained instead of shown as `fetch failed`. */
export function runErrorMessage(error) {
  if (error?.name === "AbortError") return "Run stopped";
  if (isNetworkError(error)) {
    const code = networkCode(error);
    return `Outpost could not reach the network${code ? ` (${code})` : ""}. Check your connection and try again.`;
  }
  return String(error?.message || error || "Agent run failed.");
}

/**
 * Whether a run event shows the agent did something a retry would repeat: wrote text, called a tool, asked the user.
 * Run start, phases, thinking, session ids and skill-load notes are not progress.
 */
export function isRunProgressEvent(payload = {}) {
  if (["run.started", "run.phase", "run.persistent", "thread.started", "thinking"].includes(payload.type)) return false;
  if (payload.type === "agent.message") return Boolean(String(payload.text || "").trim());
  if (payload.type === "activity") return !String(payload.activity?.id || "").startsWith("skill-audit-");
  return true;
}

function pause(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

/**
 * Waits before a scheduled run tries again: the backoff for this attempt, then until the machine is online,
 * up to `maxOfflineMs`. Resolves false when stopped or still offline.
 */
export async function waitToRetryScheduledRun({
  attempt,
  signal,
  isOnline = () => true,
  delays = SCHEDULED_RUN_RETRY_DELAYS_MS,
  maxOfflineMs = SCHEDULED_RUN_OFFLINE_WAIT_MS,
  pollMs = 5_000,
  sleep = pause,
} = {}) {
  await sleep(delays[Math.min(attempt, delays.length) - 1] ?? delays.at(-1) ?? 0, signal);
  for (let waited = 0; !isOnline() && waited < maxOfflineMs; waited += pollMs) {
    if (signal?.aborted) return false;
    await sleep(pollMs, signal);
  }
  return !signal?.aborted && isOnline();
}
