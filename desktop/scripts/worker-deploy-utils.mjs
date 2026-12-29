export function normalizeDomain(value) {
  const raw = String(value || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const labels = raw.split(".");
  const valid = raw.length <= 253
    && labels.length > 1
    && labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
  if (!valid) {
    throw new Error("--domain must be a hostname such as updates.example.com.");
  }
  return raw;
}

export function deploymentTargetFromOutput(records = [], fallback = "") {
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const targets = Array.isArray(records[index]?.targets) ? records[index].targets : [];
    const target = targets.find((value) => /^https:\/\//i.test(String(value || "")));
    if (target) return String(target).replace(/\/+$/, "");
  }
  const matches = String(fallback || "").match(/https:\/\/[^\s]+/g) || [];
  const target = matches.reverse().find((value) => /(?:workers\.dev|\.[a-z]{2,})(?:\/|$)/i.test(value));
  return String(target || "").replace(/[),.;]+$/, "").replace(/\/+$/, "");
}

export async function verifyEndpoint(endpoint, {
  fetchImpl = fetch,
  wait = (milliseconds) => new Promise((resolveWait) => setTimeout(resolveWait, milliseconds)),
  delays = [0, 500, 1_000, 2_000, 4_000, 7_500, 12_000, 20_000, 30_000, 45_000, 60_000, 60_000, 60_000],
} = {}) {
  let lastResult = "no response";
  for (let attempt = 0; attempt < delays.length; attempt += 1) {
    if (delays[attempt] > 0) await wait(delays[attempt]);
    try {
      const checkUrl = `${endpoint}/robots.txt?deployment-check=${Date.now()}-${attempt}`;
      const response = await fetchImpl(checkUrl, {
        redirect: "error",
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
      });
      const robots = await response.text();
      const robotsHeader = response.headers.get("x-robots-tag") || "";
      if (response.ok && /noindex/i.test(robotsHeader) && /disallow:\s*\//i.test(robots)) return;
      lastResult = `HTTP ${response.status}; X-Robots-Tag: ${robotsHeader || "missing"}`;
    } catch (error) {
      lastResult = error?.message || "request failed";
    }
  }
  throw new Error(`The deployed endpoint did not pass its security-header check after ${delays.length} attempts: ${endpoint} (${lastResult})`);
}
