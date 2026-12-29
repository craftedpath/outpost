import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ANTIGRAVITY_CLI_VERSION } from "./antigravity-install.mjs";
import { antigravityHome } from "./antigravity-provider.mjs";

const hosts = ["daily-cloudcode-pa.googleapis.com", "cloudcode-pa.googleapis.com"];

function quotaWindows(report, summary, requestedAt) {
  const windows = [];
  function add(id, name, quota) {
    if (!id || !Number.isFinite(quota?.remainingFraction)) return;
    windows.push({ id, name, usedPercent: 100 * (1 - Math.min(1, Math.max(0, quota.remainingFraction))),
      resetsAt: Number.isFinite(Date.parse(quota.resetTime)) ? quota.resetTime : null });
  }
  if (summary) {
    const groups = report.groups?.some((group) => group.buckets?.length) ? report.groups : [{ buckets: report.buckets }];
    for (const group of groups) {
      for (const bucket of group.buckets || []) {
        if (bucket.disabled) continue;
        const period = { weekly: "Weekly", "5h": "5-hour" }[bucket.window] || bucket.displayName;
        const name = group.displayName || bucket.displayName || bucket.bucketId;
        // A full, untouched bucket may report a rolling timestamp on every check.
        const duration = { weekly: 7 * 24, "5h": 5 }[bucket.window];
        const rollingReset = duration && bucket.remainingFraction === 1 && bucket.description == null
          && Math.abs(Date.parse(bucket.resetTime) - requestedAt - duration * 3_600_000) <= 60_000;
        add(bucket.bucketId, period && period !== name ? name + " · " + period : name,
          rollingReset ? { ...bucket, resetTime: null } : bucket);
      }
    }
  } else {
    for (const [id, model] of Object.entries(report.models || {})) {
      add(id, model.displayName || id, model.quotaInfo);
      add(id + ":weekly", (model.displayName || id) + " · Weekly", model.weeklyQuotaInfo);
    }
  }
  return windows;
}

export async function loadAntigravityUsage(userDataPath, { fetchImpl = fetch } = {}) {
  const file = join(antigravityHome(userDataPath), ".gemini", "antigravity-cli", "antigravity-oauth-token");
  let token;
  try {
    token = JSON.parse(await readFile(file, "utf8")).token;
  } catch {
    throw new Error("Sign in to Antigravity in Settings > Models to check quota.");
  }
  if (!token?.access_token || Date.parse(token.expiry) <= Date.now()) {
    throw new Error("Open an Antigravity chat to renew your sign-in, then refresh usage.");
  }
  for (const operation of ["retrieveUserQuotaSummary", "fetchAvailableModels"]) {
    const responses = await Promise.all(hosts.map(async (host) => {
      try {
        const requestedAt = Date.now();
        const response = await fetchImpl(`https://${host}/v1internal:${operation}`, {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
          headers: { "User-Agent": `antigravity/cli/${ANTIGRAVITY_CLI_VERSION} (aidev_client; os_type=${process.platform}; arch=${process.arch})`, Authorization: `Bearer ${token.access_token}`, "Content-Type": "application/json" }, body: "{}",
        });
        return response.ok ? quotaWindows(await response.json(), operation === "retrieveUserQuotaSummary", requestedAt) : [];
      } catch {
        return [];
      }
    }));
    const windows = new Map();
    for (const entry of responses.flat()) if (!windows.has(entry.id)) windows.set(entry.id, entry);
    if (windows.size) return { windows: [...windows.values()] };
  }
  throw new Error("Google did not return Antigravity quota information. Try refreshing usage.");
}
