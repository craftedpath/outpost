const RELEASE_FILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}\.(yml|zip|dmg|blockmap)$/;
const CONTENT_TYPES = {
  yml: "text/yaml; charset=utf-8",
  zip: "application/zip",
  dmg: "application/x-apple-diskimage",
  blockmap: "application/octet-stream",
};
const FEED_NAME = "latest-mac.yml";
const DOWNLOAD_PATH = "/download";
const BASE_HEADERS = {
  "Accept-Ranges": "bytes",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};

export function releaseFileName(pathname) {
  let decoded = "";
  try {
    decoded = decodeURIComponent(String(pathname || ""));
  } catch {
    return "";
  }
  const name = decoded.replace(/^\/+/, "");
  return RELEASE_FILE_PATTERN.test(name) ? name : "";
}

export function cacheControlFor(name) {
  // Feed files flip on every release; artifact names embed the version and never change.
  return name.endsWith(".yml") ? "no-store" : "public, max-age=31536000, immutable";
}

export function contentTypeFor(name) {
  return CONTENT_TYPES[String(name).split(".").pop()] || "application/octet-stream";
}

export function contentRange(range, size) {
  const offset = Number.isFinite(range?.offset) ? range.offset : (Number.isFinite(range?.suffix) ? Math.max(0, size - range.suffix) : 0);
  const length = Number.isFinite(range?.length) ? range.length : size - offset;
  return { offset, length, header: `bytes ${offset}-${offset + length - 1}/${size}` };
}

/** The disk image named in the release feed, or "" when the feed has none. */
export function latestDiskImageName(feedText) {
  const match = /^\s*-?\s*url:\s*['"]?([^\s'"]+\.dmg)['"]?\s*$/m.exec(String(feedText || ""));
  return match ? releaseFileName(match[1]) : "";
}

function notFound() {
  return new Response("Not found", { status: 404, headers: { ...BASE_HEADERS, "Cache-Control": "no-store" } });
}

async function serveRelease(request, env, name) {
  const wantsRange = Boolean(request.headers.get("range"));
  let object;
  try {
    object = await env.RELEASES.get(name, wantsRange ? { range: request.headers } : undefined);
  } catch {
    return new Response("Range not satisfiable", { status: 416, headers: { ...BASE_HEADERS, "Cache-Control": "no-store" } });
  }
  if (!object) return notFound();
  const headers = new Headers(BASE_HEADERS);
  headers.set("Cache-Control", cacheControlFor(name));
  headers.set("Content-Type", contentTypeFor(name));
  headers.set("ETag", object.httpEtag);
  let status = 200;
  let length = object.size;
  if (wantsRange && object.range) {
    const range = contentRange(object.range, object.size);
    headers.set("Content-Range", range.header);
    status = 206;
    length = range.length;
  }
  headers.set("Content-Length", String(length));
  return new Response(request.method === "HEAD" ? null : object.body, { status, headers });
}

/** Sends the stable download link to the newest disk image, so the link never changes between releases. */
async function redirectToLatestDiskImage(request, env) {
  const feed = await env.RELEASES.get(FEED_NAME);
  const name = feed ? latestDiskImageName(await new Response(feed.body).text()) : "";
  if (!name) return notFound();
  return new Response(null, {
    status: 302,
    headers: { ...BASE_HEADERS, "Cache-Control": "no-store", Location: new URL(`/${name}`, request.url).href },
  });
}

export default {
  async fetch(request, env) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { ...BASE_HEADERS, "Cache-Control": "no-store" } });
    }
    const url = new URL(request.url);
    if (url.pathname === "/robots.txt") {
      return new Response("User-agent: *\nDisallow: /\n", {
        headers: { ...BASE_HEADERS, "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    if (url.pathname === DOWNLOAD_PATH) return redirectToLatestDiskImage(request, env);
    const name = releaseFileName(url.pathname);
    if (!name) return notFound();
    return serveRelease(request, env, name);
  },
};
