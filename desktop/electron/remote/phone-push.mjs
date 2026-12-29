import { sign } from "node:crypto";
import { connect } from "node:http2";
import { readFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const topic = String(process.env.ORBIT_APNS_TOPIC || "com.orbit.remote").trim();
let cached;
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

// Development builds use Apple's sandbox. The APNs signing key stays on the paired Mac.
async function bearer(now) {
  if (cached && now - cached.time < 2500) return cached.token;
  const teamId = String(process.env.ORBIT_APNS_TEAM_ID || "").trim();
  if (!teamId) throw new Error("Set ORBIT_APNS_TEAM_ID to enable Apple Push notifications.");
  const folder = join(homedir(), ".appstoreconnect", "apns");
  const files = (await readdir(folder)).filter((name) => /^AuthKey_[A-Z0-9]{10}\.p8$/.test(name));
  if (files.length !== 1) throw new Error("Expected one APNs key.");
  const key = await readFile(join(folder, files[0]));
  const header = encode({ alg: "ES256", kid: files[0].slice(8, -3) });
  const payload = encode({ iss: teamId, iat: now });
  const body = header + "." + payload;
  const token = body + "." + sign("sha256", Buffer.from(body), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  cached = { time: now, token };
  return token;
}

export async function deliver({ token, activity, payload, refresh }) {
  const now = Math.floor(Date.now() / 1000);
  const auth = await bearer(now);
  return new Promise((resolve, reject) => {
    const client = connect("https://api.sandbox.push.apple.com");
    const fail = () => {
      client.destroy();
      reject(new Error("Apple push unavailable."));
    };
    client.on("error", fail);
    client.setTimeout(10000, fail);
    const req = client.request({
      ":method": "POST",
      ":path": "/3/device/" + token,
      authorization: "bearer " + auth,
      "apns-push-type": activity ? "liveactivity" : "alert",
      "apns-expiration": String(now + 300),
      ...(refresh ? { "apns-priority": "5" } : {}),
      "apns-topic": activity ? topic + ".push-type.liveactivity" : topic,
    });
    req.on("error", fail);
    req.on("response", (headers) => {
      client.close();
      resolve(headers[":status"]);
    });
    req.resume();
    req.end(JSON.stringify(payload));
  });
}

export function changes(previous, next, registration, host, now = Math.floor(Date.now() / 1000), refresh = false) {
  if (!previous && !refresh) return [];
  const rows = (places) => places.flatMap((place) => place.threads);
  const old = new Map(rows(previous || []).map((t) => [t.lineage, t.status]));
  const prompts = (t) => t.status === "input" || t.status === "approval";
  const counts = (places) => ({
    running: rows(places).filter((t) => t.status === "working").length,
    waiting: rows(places).filter(prompts).length,
  });
  const events = [];
  const { token, activity, watched = [] } = registration;
  if (token && previous)
    for (const t of rows(next)) {
      const before = old.get(t.lineage);
      if (!t.lineage || before === t.status) continue;
      const finished = t.status === "idle" && ["working", "approval", "input"].includes(before) && watched.includes(t.lineage);
      if (!finished && !prompts(t)) continue;
      const body = finished
        ? "A run finished."
        : t.status === "approval"
          ? "An action needs your approval."
          : "Outpost has a question.";
      events.push({
        token,
        finished: finished ? t.lineage : null,
        payload: { aps: { alert: { title: "Outpost", body }, sound: "default" }, route: host + "|" + t.lineage },
      });
    }
  const state = counts(next);
  const unchanged = previous && JSON.stringify(state) === JSON.stringify(counts(previous));
  if (activity && (refresh || !unchanged)) {
    const end = !state.running && !state.waiting;
    events.push({
      token: activity,
      activity: true,
      // Quiet renewals don't consume the high-priority notification budget.
      refresh: Boolean(unchanged && !end),
      payload: {
        aps: {
          timestamp: now,
          event: end ? "end" : "update",
          "content-state": state,
          ...(end ? { "dismissal-date": now } : { "stale-date": now + 300 }),
        },
      },
    });
  }
  return events;
}
