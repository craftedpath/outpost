import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import worker, { cacheControlFor, contentRange, contentTypeFor, latestDiskImageName, releaseFileName } from "../update-worker/index.js";
import { parseOptions as parseDeployOptions, readWorkerBucket, resolveAccountId } from "../scripts/deploy-update-server.mjs";
import { electronBuilderArgs, resolveConfiguredUpdateUrl, updateFeedUrl } from "../scripts/dist-mac.mjs";
import { accountIdFromWhoami, parseStoredCredentials, partRanges, r2Credentials, signS3Request, uploadFileToR2 } from "../scripts/r2-upload.mjs";
import { buildMacRelease, DEFAULT_KEYCHAIN_PROFILE, ensureUploadCredentials, FEED_NAME, hasNotarizationCredentials, useDefaultKeychainProfile, isDeveloperIdSignature, isStableOutpostRequirement, nextVersion, parseOptions as parseReleaseOptions, parseUpdateFeed, releaseCommitMessage, updateZipNames, uploadPlan, VERSION_FILES, withVersion } from "../scripts/release-mac.mjs";
import { ensureUpdateConfig, parseOptions as parseInstallOptions, replaceApp } from "../scripts/install-mac.mjs";
import { updateButtonLabel } from "../src/appUpdate.js";
import { signWithRetries, TIMESTAMP_ATTEMPTS } from "../scripts/sign-mac.mjs";
import { isKeychainLookupFailure, notaryAuthArgs, runNotaryTool } from "../scripts/notarize-mac.mjs";
import { autoUpdatesSupported, FIRST_UPDATE_CHECK_DELAY_MS, INSTALL_CHECK_TIMEOUT_MS, SQUIRREL_STAGING_TIMEOUT_MS, startAutoUpdates, UPDATE_CHECK_INTERVAL_MS } from "../electron/app-updater.mjs";

/** Lets a finished or failed download settle, as it has by the time a later check runs. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

function parseRangeHeader(headers) {
  const raw = headers?.get?.("range") || "";
  const match = raw.match(/^bytes=(\d*)-(\d*)$/);
  if (!match) return null;
  if (match[1] === "") return { suffix: Number(match[2]) };
  const offset = Number(match[1]);
  return match[2] === "" ? { offset } : { offset, length: Number(match[2]) - offset + 1 };
}

class MemoryR2 {
  objects = new Map();
  async get(key, options = {}) {
    if (!this.objects.has(key)) return null;
    const value = this.objects.get(key);
    const range = options.range ? parseRangeHeader(options.range) : null;
    const size = value.length;
    let body = value;
    if (range) {
      const offset = Number.isFinite(range.offset) ? range.offset : Math.max(0, size - range.suffix);
      if (offset >= size) throw new Error("get: The requested range is not satisfiable");
      const length = Number.isFinite(range.length) ? Math.min(range.length, size - offset) : size - offset;
      body = value.slice(offset, offset + length);
      return { size, httpEtag: '"release"', body, range: { offset, length } };
    }
    return { size, httpEtag: '"release"', body };
  }
}

function environment(files = {}) {
  const releases = new MemoryR2();
  for (const [name, value] of Object.entries(files)) releases.objects.set(name, value);
  return { RELEASES: releases };
}

const feedText = [
  "version: 0.2.0",
  "files:",
  "  - url: Outpost-0.2.0-arm64-mac.zip",
  "    sha512: abc",
  "    size: 10",
  "  - url: Outpost-0.2.0-arm64.dmg",
  "    sha512: def",
  "    size: 12",
  "path: Outpost-0.2.0-arm64-mac.zip",
  "releaseDate: '2026-08-24T10:00:00.000Z'",
].join("\n");

test("update server serves the feed uncached and canvases immutably", async () => {
  const env = environment({ "latest-mac.yml": feedText, "Outpost-0.2.0-arm64-mac.zip": "zip-bytes!" });
  const feed = await worker.fetch(new Request("https://updates.example.com/latest-mac.yml"), env);
  assert.equal(feed.status, 200);
  assert.equal(feed.headers.get("cache-control"), "no-store");
  assert.equal(feed.headers.get("x-robots-tag"), "noindex, nofollow, noarchive");
  assert.match(await feed.text(), /version: 0\.2\.0/);

  const canvas = await worker.fetch(new Request("https://updates.example.com/Outpost-0.2.0-arm64-mac.zip"), env);
  assert.equal(canvas.status, 200);
  assert.equal(canvas.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(canvas.headers.get("content-type"), "application/zip");
  assert.equal(canvas.headers.get("content-length"), "10");
});

test("update server honors range requests for differential downloads", async () => {
  const env = environment({ "Outpost-0.2.0-arm64-mac.zip": "0123456789" });
  const partial = await worker.fetch(new Request("https://updates.example.com/Outpost-0.2.0-arm64-mac.zip", {
    headers: { Range: "bytes=2-5" },
  }), env);
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get("content-range"), "bytes 2-5/10");
  assert.equal(await partial.text(), "2345");

  const unsatisfiable = await worker.fetch(new Request("https://updates.example.com/Outpost-0.2.0-arm64-mac.zip", {
    headers: { Range: "bytes=99-" },
  }), env);
  assert.equal(unsatisfiable.status, 416);
});

test("update server stays read-only and hides everything else", async () => {
  const env = environment({ "latest-mac.yml": feedText });
  assert.equal((await worker.fetch(new Request("https://updates.example.com/latest-mac.yml", { method: "PUT", body: "x" }), env)).status, 405);
  assert.equal((await worker.fetch(new Request("https://updates.example.com/../secrets"), env)).status, 404);
  assert.equal((await worker.fetch(new Request("https://updates.example.com/missing.zip"), env)).status, 404);
  const robots = await worker.fetch(new Request("https://updates.example.com/robots.txt"), env);
  assert.match(await robots.text(), /Disallow: \//);
  assert.equal(robots.headers.get("x-robots-tag"), "noindex, nofollow, noarchive");
});

test("update server redirects the stable download link to the newest disk image", async () => {
  const env = environment({ "latest-mac.yml": feedText, "Outpost-0.2.0-arm64.dmg": "dmg-bytes" });
  const redirect = await worker.fetch(new Request("https://updates.example.com/download"), env);
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get("location"), "https://updates.example.com/Outpost-0.2.0-arm64.dmg");
  assert.equal(redirect.headers.get("cache-control"), "no-store");
  assert.equal(redirect.headers.get("x-robots-tag"), "noindex, nofollow, noarchive");
  const head = await worker.fetch(new Request("https://updates.example.com/download", { method: "HEAD" }), env);
  assert.equal(head.status, 302);

  const image = await worker.fetch(new Request(redirect.headers.get("location")), env);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "application/x-apple-diskimage");

  env.RELEASES.objects.set("latest-mac.yml", feedText.replaceAll("0.2.0", "0.3.0"));
  const next = await worker.fetch(new Request("https://updates.example.com/download"), env);
  assert.equal(next.headers.get("location"), "https://updates.example.com/Outpost-0.3.0-arm64.dmg");
});

test("the download link is hidden until a release with a disk image exists", async () => {
  assert.equal((await worker.fetch(new Request("https://updates.example.com/download"), environment())).status, 404);
  const zipOnly = environment({ "latest-mac.yml": "version: 0.2.0\nfiles:\n  - url: Outpost-0.2.0-arm64-mac.zip\npath: Outpost-0.2.0-arm64-mac.zip" });
  assert.equal((await worker.fetch(new Request("https://updates.example.com/download"), zipOnly)).status, 404);
  assert.equal((await worker.fetch(new Request("https://updates.example.com/download", { method: "POST" }), zipOnly)).status, 405);
  assert.equal(latestDiskImageName(feedText), "Outpost-0.2.0-arm64.dmg");
  assert.equal(latestDiskImageName("  - url: 'Outpost-0.2.0-arm64.dmg'"), "Outpost-0.2.0-arm64.dmg");
  assert.equal(latestDiskImageName("  - url: https://elsewhere.example.com/Outpost.dmg"), "");
  assert.equal(latestDiskImageName("  - url: ../Outpost.dmg"), "");
});

test("update server deploy picks the account from the environment, then the saved release credentials", async () => {
  assert.equal(await resolveAccountId({ CLOUDFLARE_ACCOUNT_ID: " env-account " }, async () => "stored-account"), "env-account");
  assert.equal(await resolveAccountId({}, async () => "stored-account"), "stored-account");
  assert.equal(await resolveAccountId({}, async () => ""), "");
});

test("release file names accept versioned canvases only", () => {
  assert.equal(releaseFileName("/latest-mac.yml"), "latest-mac.yml");
  assert.equal(releaseFileName("/Outpost-0.2.0-arm64-mac.zip.blockmap"), "Outpost-0.2.0-arm64-mac.zip.blockmap");
  assert.equal(releaseFileName("/nested/file.zip"), "");
  assert.equal(releaseFileName("/.hidden.zip"), "");
  assert.equal(releaseFileName("/app.exe"), "");
  assert.equal(cacheControlFor("latest-mac.yml"), "no-store");
  assert.equal(contentTypeFor("Outpost.dmg"), "application/x-apple-diskimage");
  assert.deepEqual(contentRange({ suffix: 4 }, 10), { offset: 6, length: 4, header: "bytes 6-9/10" });
});

test("update server deploy reads domain from flag or ORBIT_UPDATE_DOMAIN", async () => {
  assert.deepEqual(parseDeployOptions([], {}), { domain: "", dryRun: false, help: false });
  assert.equal(parseDeployOptions([], { ORBIT_UPDATE_DOMAIN: "updates.example.com" }).domain, "updates.example.com");
  assert.equal(parseDeployOptions(["--domain", "Updates.Example.com"], {}).domain, "updates.example.com");
  assert.throws(() => parseDeployOptions(["--rotate-token"]), /Unknown option/);
  assert.equal(await readWorkerBucket(), "orbit-app-updates");
});

test("macOS packaging configures publish URL only when ORBIT_UPDATE_URL or ORBIT_UPDATE_DOMAIN is set", async () => {
  assert.equal(updateFeedUrl({}), "");
  assert.deepEqual(electronBuilderArgs({}), ["--mac", "--publish", "never"]);
  assert.equal(updateFeedUrl({ ORBIT_UPDATE_DOMAIN: "updates.example.com" }), "https://updates.example.com");
  assert.deepEqual(electronBuilderArgs({ ORBIT_UPDATE_URL: "https://updates.example.com/" }), [
    "--mac",
    "--publish",
    "never",
    "-c.publish.provider=generic",
    "-c.publish.url=https://updates.example.com",
  ]);
  assert.throws(() => updateFeedUrl({ ORBIT_UPDATE_URL: "http://updates.example.com" }), /must use https/);
  assert.equal(await resolveConfiguredUpdateUrl({}, async () => "https://updates.example.com/"), process.platform === "darwin" ? "https://updates.example.com" : "");
  assert.match(await readFile(new URL("../scripts/dist-mac.mjs", import.meta.url), "utf8"), /async function main\(\) \{[\s\S]*?const url = await resolveConfiguredUpdateUrl\(\);/, "every packaged build uses the saved address, not only installs and releases");
  assert.equal(await resolveConfiguredUpdateUrl({ ORBIT_UPDATE_URL: "https://override.example.com" }, async () => "https://updates.example.com"), "https://override.example.com");
});

test("release forwards the resolved update URL to the dist:mac process", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-release-build-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { updateUrl } = parseReleaseOptions(["--url", "https://release.example.com/mac/"], {});
  await writeFile(join(dir, "package.json"), JSON.stringify({
    scripts: { "dist:mac": `node -e "if (process.env.ORBIT_UPDATE_URL !== 'https://release.example.com/mac') process.exit(1)"` },
  }));
  await buildMacRelease(updateUrl, dir);
});

test("release rejects a stale feed even when the package version was not bumped", () => {
  assert.equal(parseUpdateFeed(feedText, "0.2.0").version, "0.2.0");
  assert.throws(() => parseUpdateFeed(feedText, "0.3.0"), /latest-mac\.yml is for 0\.2\.0, but package\.json specifies 0\.3\.0/);
});

test("release upload plan ships every canvas before the feed", () => {
  const feed = parseUpdateFeed(feedText);
  assert.equal(feed.version, "0.2.0");
  assert.deepEqual(feed.files, ["Outpost-0.2.0-arm64-mac.zip", "Outpost-0.2.0-arm64.dmg"]);
  const plan = uploadPlan(feed, [
    FEED_NAME,
    "Outpost-0.2.0-arm64-mac.zip",
    "Outpost-0.2.0-arm64-mac.zip.blockmap",
    "Outpost-0.2.0-arm64.dmg",
    "client",
  ]);
  assert.deepEqual(plan, [
    "Outpost-0.2.0-arm64-mac.zip",
    "Outpost-0.2.0-arm64-mac.zip.blockmap",
    "Outpost-0.2.0-arm64.dmg",
    FEED_NAME,
  ]);
  assert.equal(plan.at(-1), FEED_NAME);
  assert.throws(() => uploadPlan(feed, [FEED_NAME]), /not in dist/);
  assert.throws(() => parseUpdateFeed("releaseDate: today"), /missing a version/);
  assert.deepEqual(parseReleaseOptions(["--skip-build", "--dry-run"], {}), { skipBuild: true, dryRun: true, help: false, bump: null, updateUrl: "" });
  assert.equal(parseReleaseOptions(["--url", "https://updates.example.com/"], {}).updateUrl, "https://updates.example.com");
});

test("a release bumps the patch version by default and only when it builds something new", () => {
  assert.equal(parseReleaseOptions([]).bump, "patch");
  assert.equal(parseReleaseOptions(["--bump=minor"]).bump, "minor");
  assert.equal(parseReleaseOptions(["--no-bump"]).bump, null);
  assert.equal(parseReleaseOptions(["--skip-build"]).bump, null, "uploading existing canvases keeps their version");
  assert.equal(parseReleaseOptions(["--dry-run"]).bump, null, "a dry run never changes files");
  assert.throws(() => parseReleaseOptions(["--bump=huge"]), /--bump must be one of/);

  assert.equal(nextVersion("0.2.3"), "0.2.4");
  assert.equal(nextVersion("0.2.3", "minor"), "0.3.0");
  assert.equal(nextVersion("0.2.3", "major"), "1.0.0");
  assert.throws(() => nextVersion("0.2.3-beta.1"), /plain MAJOR.MINOR.PATCH/);
  assert.equal(releaseCommitMessage("0.2.4"), "Release Outpost 0.2.4");
  assert.deepEqual(VERSION_FILES, ["package.json", "package-lock.json"]);
});

test("the version bump rewrites package.json and the lockfile root entries only", () => {
  const lock = `${JSON.stringify({ name: "orbit", version: "0.2.3", lockfileVersion: 3, packages: { "": { name: "orbit", version: "0.2.3" }, "node_modules/x": { version: "0.2.3" } } }, null, 2)}\n`;
  const bumped = JSON.parse(withVersion("package-lock.json", lock, "0.2.4"));
  assert.equal(bumped.version, "0.2.4");
  assert.equal(bumped.packages[""].version, "0.2.4");
  assert.equal(bumped.packages["node_modules/x"].version, "0.2.3", "dependency versions stay put");

  const pkg = `${JSON.stringify({ name: "orbit", version: "0.2.3", dependencies: { x: "0.2.3" } }, null, 2)}\n`;
  const next = withVersion("package.json", pkg, "0.2.4");
  assert.equal(next, pkg.replace('"version": "0.2.3"', '"version": "0.2.4"'));
});

test("release signs R2 requests with AWS Signature Version 4", () => {
  // AWS's published S3 GET Object example.
  const headers = signS3Request({
    method: "GET",
    host: "examplebucket.s3.amazonaws.com",
    path: "/test.txt",
    headers: { Range: "bytes=0-9" },
    payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    region: "us-east-1",
    date: new Date("2013-05-24T00:00:00Z"),
  });
  assert.equal(headers.authorization, "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
  assert.equal(headers["x-amz-date"], "20130524T000000Z");
  assert.equal(headers.host, undefined);
});

test("release needs R2 S3 credentials before it builds", async () => {
  assert.equal(r2Credentials({}), null);
  await assert.rejects(ensureUploadCredentials({}, async () => null), /R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY/);
  const stored = parseStoredCredentials('{"accountId":"acct","accessKeyId":"id","secretAccessKey":"secret"}');
  assert.deepEqual(stored, { accessKeyId: "id", secretAccessKey: "secret", accountId: "acct" });
  assert.equal(parseStoredCredentials("not json"), null);
  assert.deepEqual(await ensureUploadCredentials({}, async () => stored), stored);
  const fromEnv = await ensureUploadCredentials({ R2_ACCESS_KEY_ID: "env-id", R2_SECRET_ACCESS_KEY: "env-secret" }, async () => { throw new Error("should not read the Keychain"); });
  assert.equal(fromEnv.accessKeyId, "env-id");
  assert.deepEqual(r2Credentials({ R2_ACCESS_KEY_ID: "id", R2_SECRET_ACCESS_KEY: "secret", CLOUDFLARE_ACCOUNT_ID: "acct" }), { accessKeyId: "id", secretAccessKey: "secret", accountId: "acct" });
  const single = "│ Example Studio │ 0123456789abcdef0123456789abcdef │";
  assert.equal(accountIdFromWhoami(single), "0123456789abcdef0123456789abcdef");
  assert.equal(accountIdFromWhoami(`${single}\n│ Other │ ffffffffffffffffffffffffffffffff │`), "");
  assert.deepEqual(partRanges(25, 10), [{ number: 1, offset: 0, length: 10 }, { number: 2, offset: 10, length: 10 }, { number: 3, offset: 20, length: 5 }]);
});

function fakeR2({ failPart = 0 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    const body = init.body ? Buffer.from(init.body) : Buffer.alloc(0);
    calls.push({ method: init.method, pathname, query: Object.fromEntries(searchParams), body, headers: init.headers });
    if (init.method === "POST" && searchParams.has("uploads")) return new Response("<InitiateMultipartUploadResult><UploadId>up-1</UploadId></InitiateMultipartUploadResult>");
    if (init.method === "PUT" && searchParams.has("partNumber")) {
      if (Number(searchParams.get("partNumber")) === failPart) return new Response("<Error><Code>InternalError</Code><Message>boom</Message></Error>", { status: 500 });
      return new Response("", { headers: { etag: `"etag-${searchParams.get("partNumber")}"` } });
    }
    return new Response("");
  };
  return { calls, fetchImpl };
}

test("release uploads large canvases to R2 in multipart parts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-r2-upload-"));
  try {
    const path = join(dir, "Outpost-0.2.0-arm64-mac.zip");
    await writeFile(path, Buffer.from("abcdefghijklmnopqrstuvwxy"));
    const credentials = { accessKeyId: "id", secretAccessKey: "secret", accountId: "acct" };
    const options = { path, key: "Outpost-0.2.0-arm64-mac.zip", bucket: "orbit-app-updates", contentType: "application/zip", credentials, partSize: 10, singlePutLimit: 10 };

    const ok = fakeR2();
    await uploadFileToR2({ ...options, fetchImpl: ok.fetchImpl });
    assert.deepEqual(ok.calls.map((call) => `${call.method} ${call.query.partNumber || Object.keys(call.query).join(",")}`), ["POST uploads", "PUT 1", "PUT 2", "PUT 3", "POST uploadId"]);
    assert.equal(ok.calls[0].pathname, "/orbit-app-updates/Outpost-0.2.0-arm64-mac.zip");
    assert.equal(ok.calls[0].headers["content-type"], "application/zip");
    assert.equal(Buffer.concat(ok.calls.slice(1, 4).map((call) => call.body)).toString(), "abcdefghijklmnopqrstuvwxy");
    assert.match(ok.calls.at(-1).body.toString(), /<Part><PartNumber>3<\/PartNumber><ETag>"etag-3"<\/ETag><\/Part><\/CompleteMultipartUpload>$/);

    const failing = fakeR2({ failPart: 2 });
    await assert.rejects(uploadFileToR2({ ...options, fetchImpl: failing.fetchImpl }), /500 InternalError: boom/);
    assert.equal(failing.calls.filter((call) => call.query.partNumber === "2").length, 3, "a failed part retries before giving up");
    assert.equal(failing.calls.at(-1).method, "DELETE", "a failed upload is aborted");

    const small = fakeR2();
    await uploadFileToR2({ ...options, singlePutLimit: 100, fetchImpl: small.fetchImpl });
    assert.deepEqual(small.calls.map((call) => call.method), ["PUT"]);
    assert.equal(small.calls[0].body.toString(), "abcdefghijklmnopqrstuvwxy");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("release falls back to the stored notarytool profile", async () => {
  const withProfile = {};
  assert.equal(await useDefaultKeychainProfile(withProfile, async (profile) => profile === DEFAULT_KEYCHAIN_PROFILE), true);
  assert.equal(withProfile.APPLE_KEYCHAIN_PROFILE, DEFAULT_KEYCHAIN_PROFILE);

  const withoutProfile = {};
  assert.equal(await useDefaultKeychainProfile(withoutProfile, async () => false), false);
  assert.equal(withoutProfile.APPLE_KEYCHAIN_PROFILE, undefined);

  const explicit = { APPLE_KEYCHAIN_PROFILE: "custom" };
  assert.equal(await useDefaultKeychainProfile(explicit, async () => { throw new Error("should not probe"); }), true);
  assert.equal(explicit.APPLE_KEYCHAIN_PROFILE, "custom");
});

test("notarization retries flaky keychain profile lookups only", async () => {
  const missing = { code: 69, output: "Error: No Keychain password item found for profile: orbit-release" };
  let calls = 0;
  const flaky = async () => (++calls < 3 ? missing : { code: 0, output: "{\"status\":\"Accepted\"}" });
  const result = await runNotaryTool(["history"], { run: flaky, delayMs: 0, log: () => {} });
  assert.equal(result.code, 0);
  assert.equal(calls, 3);

  calls = 0;
  const rejected = async () => { calls += 1; return { code: 1, output: "Error: HTTP status code: 401" }; };
  assert.equal((await runNotaryTool(["history"], { run: rejected, delayMs: 0, log: () => {} })).code, 1);
  assert.equal(calls, 1);

  calls = 0;
  const alwaysMissing = async () => { calls += 1; return missing; };
  assert.equal((await runNotaryTool(["history"], { run: alwaysMissing, delayMs: 0, attempts: 4, log: () => {} })).code, 69);
  assert.equal(calls, 4);

  assert.equal(isKeychainLookupFailure(missing.output), true);
  assert.equal(isKeychainLookupFailure("Error: HTTP status code: 401"), false);
});

/** Signs like osx-sign: skips ignored files, asks for each file's options, then signs it. */
function fakeSigner(files, failures) {
  const attempts = [];
  const sign = async ({ ignore, optionsForFile }) => {
    for (const file of files) {
      if (ignore(file)) continue;
      optionsForFile(file);
      attempts.push(file);
      const failure = failures.shift();
      if (failure) throw new Error(failure);
    }
  };
  return { sign, attempts };
}

const NO_TIMESTAMP = "Command failed: codesign b\nb: A timestamp was expected but was not found.";

test("signing resumes at the file whose timestamp request failed", async () => {
  const { sign, attempts } = fakeSigner(["a", "b", "skip", "c", "Outpost.app"], [null, NO_TIMESTAMP, NO_TIMESTAMP, null, null, NO_TIMESTAMP]);
  const options = { ignore: (file) => file === "skip", optionsForFile: () => ({}) };
  await signWithRetries(options, { sign, delay: async () => {}, log: () => {} });
  assert.deepEqual(attempts, ["a", "b", "b", "b", "c", "Outpost.app", "Outpost.app"]);
});

test("signing gives up with a clear reason when no timestamp ever arrives", async () => {
  const { sign, attempts } = fakeSigner(["a"], Array(TIMESTAMP_ATTEMPTS + 5).fill(NO_TIMESTAMP));
  await assert.rejects(signWithRetries({}, { sign, delay: async () => {}, log: () => {} }), /timestamp\.apple\.com.*did not answer/);
  assert.equal(attempts.length, TIMESTAMP_ATTEMPTS);
});

test("any other signing error starts over and stops after four attempts", async () => {
  const { sign, attempts } = fakeSigner(["a", "b"], [null, "denied", null, "denied", null, "denied", null, "denied"]);
  await assert.rejects(signWithRetries({}, { sign, delay: async () => {}, log: () => {} }), /denied/);
  assert.deepEqual(attempts, ["a", "b", "a", "b", "a", "b", "a", "b"]);
});

test("notarization uses the credentials electron-builder reads", () => {
  assert.equal(notaryAuthArgs({}), null);
  assert.deepEqual(notaryAuthArgs({ APPLE_KEYCHAIN_PROFILE: "orbit-release" }), ["--keychain-profile", "orbit-release"]);
  assert.deepEqual(notaryAuthArgs({ APPLE_KEYCHAIN_PROFILE: "p", APPLE_KEYCHAIN: "k" }), ["--keychain", "k", "--keychain-profile", "p"]);
  assert.deepEqual(notaryAuthArgs({ APPLE_API_KEY: "a", APPLE_API_KEY_ID: "b", APPLE_API_ISSUER: "c" }), ["--key", "a", "--key-id", "b", "--issuer", "c"]);
});

test("release requires notarization credentials and a Developer ID signature", () => {
  assert.equal(hasNotarizationCredentials({}), false);
  assert.equal(hasNotarizationCredentials({ APPLE_KEYCHAIN_PROFILE: "orbit-release" }), true);
  assert.equal(hasNotarizationCredentials({ APPLE_API_KEY: "key.p8", APPLE_API_KEY_ID: "key-id" }), false);
  assert.equal(hasNotarizationCredentials({ APPLE_API_KEY: "key.p8", APPLE_API_KEY_ID: "key-id", APPLE_API_ISSUER: "issuer" }), true);
  assert.equal(isDeveloperIdSignature('Authority=Developer ID Application: Example Studio, LLC (ABC1234567)\nTeamIdentifier=ABC1234567'), true);
  assert.equal(isDeveloperIdSignature('Signature=adhoc\nTeamIdentifier=not set'), false);
  assert.equal(isDeveloperIdSignature('Authority=Apple Development: Example Studio, LLC (ABC1234567)\nTeamIdentifier=ABC1234567'), false);
  assert.equal(isStableOutpostRequirement('designated => identifier "com.orbit.desktop" and anchor apple generic and certificate leaf[subject.OU] = ABC1234567'), true);
  assert.equal(isStableOutpostRequirement('designated => cdhash H"41d705cda5d80d8464d5d2749232c9bdeb816aa9"'), false);
});

test("local install parses its options", () => {
  assert.deepEqual(parseInstallOptions([]), { skipBuild: false, open: true, help: false });
  assert.deepEqual(parseInstallOptions(["--skip-build", "--no-open"]), { skipBuild: true, open: false, help: false });
  assert.throws(() => parseInstallOptions(["--upload"]), /Unknown option/);
});

test("local install swaps the app in place and leaves no staging copies", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-install-"));
  try {
    const source = join(dir, "build", "Outpost.app");
    const target = join(dir, "Applications", "Outpost.app");
    await mkdir(join(source, "Contents"), { recursive: true });
    await mkdir(join(target, "Contents"), { recursive: true });
    await writeFile(join(source, "Contents", "version"), "new");
    await writeFile(join(target, "Contents", "version"), "old");
    await writeFile(join(target, "Contents", "stale"), "old");
    // Exercise the real ditto on macOS and the same swap logic on Linux CI.
    const copy = process.platform === "darwin" ? undefined : (from, to) => cp(from, to, { recursive: true });
    await replaceApp(source, target, copy);
    assert.equal(await readFile(join(target, "Contents", "version"), "utf8"), "new");
    assert.deepEqual(await readdir(join(target, "Contents")), ["version"]);
    assert.deepEqual(await readdir(join(dir, "Applications")), ["Outpost.app"]);
    await assert.rejects(replaceApp(join(dir, "missing.app"), target), /Missing built app/);
    assert.equal(await readFile(join(target, "Contents", "version"), "utf8"), "new");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("auto updates run only in the packaged macOS app when app-update.yml is present", () => {
  assert.equal(autoUpdatesSupported({ isPackaged: true, platform: "darwin" }), true);
  assert.equal(autoUpdatesSupported({ isPackaged: true, platform: "darwin", hasUpdateConfig: false }), false);
  assert.equal(autoUpdatesSupported({ isPackaged: false, platform: "darwin" }), false);
  assert.equal(autoUpdatesSupported({ isPackaged: true, platform: "win32" }), false);
  assert.equal(startAutoUpdates({ isPackaged: false, platform: "darwin" }), null);
  assert.equal(startAutoUpdates({ isPackaged: true, platform: "darwin", hasUpdateConfig: false }), null);
});

test("auto updates configure the updater once and keep failures quiet", async () => {
  const events = {};
  const updater = {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    checks: 0,
    installs: 0,
    on(name, handler) { events[name] = handler; },
    async checkForUpdates() { this.checks += 1; if (this.checks === 2) throw new Error("offline"); },
    quitAndInstall() { this.installs += 1; },
  };
  let loads = 0;
  const warnings = [];
  const stateChanges = [];
  const timers = {
    scheduled: [],
    setTimeout(callback, delay) { this.scheduled.push({ kind: "timeout", callback, delay }); return 1; },
    setInterval(callback, delay) { this.scheduled.push({ kind: "interval", callback, delay }); return 2; },
    clearTimeout() {}, clearInterval() {},
  };
  const handle = startAutoUpdates({
    isPackaged: true,
    platform: "darwin",
    timers,
    log: { warn: (message) => warnings.push(message) },
    loadAutoUpdater: async () => { loads += 1; return updater; },
    onUpdateState: (state) => stateChanges.push(state),
  });
  assert.deepEqual(timers.scheduled.map((entry) => [entry.kind, entry.delay]), [
    ["timeout", FIRST_UPDATE_CHECK_DELAY_MS],
    ["interval", UPDATE_CHECK_INTERVAL_MS],
  ]);
  await handle.check();
  assert.equal(updater.autoDownload, false, "the updater decides what to download, so a staged update is not fetched again");
  assert.equal(updater.autoInstallOnAppQuit, true);
  assert.equal(typeof events.error, "function");
  await handle.check();
  assert.equal(loads, 1);
  assert.equal(updater.checks, 2);
  assert.deepEqual(warnings, ["Auto-update check failed: offline"]);
  events.error(new Error("feed unreachable"));
  assert.deepEqual(warnings.at(-1), "Auto-update failed: feed unreachable");

  assert.deepEqual(handle.state(), { status: "idle", version: "" });
  assert.equal(handle.installUpdate(), false);
  assert.equal(updater.installs, 0);
  events["update-downloaded"]({ version: "0.2.0" });
  assert.deepEqual(handle.state(), { status: "ready", version: "0.2.0" });
  assert.deepEqual(stateChanges, [{ status: "ready", version: "0.2.0" }]);
  assert.equal(handle.installUpdate(), true);
  assert.equal(updater.installs, 1);
  handle.stop();
});

test("auto updates report download progress, clear failed downloads, and keep a ready update", async () => {
  const events = {};
  const updater = {
    downloads: 0,
    on(name, handler) { events[name] = handler; },
    async checkForUpdates() {},
    async downloadUpdate() { this.downloads += 1; },
    quitAndInstall() {},
  };
  const stateChanges = [];
  const timers = { setTimeout() { return 1; }, setInterval() { return 2; }, clearTimeout() {}, clearInterval() {} };
  const handle = startAutoUpdates({
    isPackaged: true,
    platform: "darwin",
    timers,
    log: { warn() {} },
    loadAutoUpdater: async () => updater,
    onUpdateState: (state) => stateChanges.push(state),
  });
  await handle.check();

  events["update-available"]({ version: "0.4.0" });
  assert.deepEqual(handle.state(), { status: "downloading", version: "0.4.0", percent: null });
  events["download-progress"]({ percent: 41.2 });
  events["download-progress"]({ percent: 41.9 });
  events["download-progress"]({ percent: "not a number" });
  events["download-progress"]({ percent: 140 });
  assert.deepEqual(stateChanges.map((state) => state.percent), [null, 41, 100], "only whole-percent changes are sent");
  assert.equal(handle.installUpdate(), false, "a download in progress cannot be installed");

  events.error(new Error("connection reset"));
  assert.deepEqual(handle.state(), { status: "idle", version: "" }, "a failed download hides the indicator");
  events["download-progress"]({ percent: 50 });
  assert.deepEqual(handle.state(), { status: "idle", version: "" }, "late progress from a failed download is ignored");
  await settle();

  events["update-available"]({ version: "0.4.0" });
  events["update-downloaded"]({ version: "0.4.0" });
  assert.equal(updater.downloads, 2);
  await settle();
  events["update-available"]({ version: "0.4.0" });
  assert.deepEqual(handle.state(), { status: "ready", version: "0.4.0" });
  assert.equal(updater.downloads, 2, "a later check does not fetch the staged update again");

  events["update-available"]({ version: "0.5.0" });
  assert.deepEqual(handle.state(), { status: "downloading", version: "0.5.0", percent: null }, "a newer release replaces the staged one");
  assert.equal(handle.installUpdate(), false);
  events["download-progress"]({ percent: 10 });
  events.error(new Error("offline"));
  assert.deepEqual(handle.state(), { status: "ready", version: "0.4.0" }, "the staged update comes back when the newer one fails");
  await settle();

  events["update-available"]({ version: "0.5.0" });
  events["update-downloaded"]({ version: "0.5.0" });
  assert.deepEqual(handle.state(), { status: "ready", version: "0.5.0" }, "the next check tries the newer release again");
  assert.equal(updater.downloads, 4);
  handle.stop();
});

test("the restart button waits for Squirrel.Mac to stage the update", async () => {
  const events = {};
  const nativeEvents = {};
  const updater = {
    installs: 0,
    on(name, handler) { events[name] = handler; },
    async checkForUpdates() {},
    async downloadUpdate() {},
    quitAndInstall() { this.installs += 1; },
  };
  const nativeUpdater = { on(name, handler) { nativeEvents[name] = handler; } };
  const timers = { setTimeout() { return 1; }, setInterval() { return 2; }, clearTimeout() {}, clearInterval() {} };
  const handle = startAutoUpdates({
    isPackaged: true,
    platform: "darwin",
    timers,
    log: { warn() {} },
    loadAutoUpdater: async () => updater,
    loadNativeUpdater: async () => nativeUpdater,
  });
  await handle.check();

  events["update-available"]({ version: "0.2.2" });
  events["update-downloaded"]({ version: "0.2.2" });
  assert.deepEqual(handle.state(), { status: "downloading", version: "0.2.2", percent: 100 }, "downloaded but not yet staged");
  assert.equal(handle.installUpdate(), false);
  assert.equal(updater.installs, 0);

  events.error(new Error("Code signature did not pass validation"));
  assert.deepEqual(handle.state(), { status: "idle", version: "" }, "a failed Squirrel staging hides the indicator so the next check retries");
  nativeEvents["update-downloaded"]();
  assert.deepEqual(handle.state(), { status: "idle", version: "" }, "a staging event with no download behind it is ignored");
  await settle();

  events["update-available"]({ version: "0.2.2" });
  events["update-downloaded"]({ version: "0.2.2" });
  nativeEvents["update-downloaded"]();
  assert.deepEqual(handle.state(), { status: "ready", version: "0.2.2" });
  assert.equal(handle.installUpdate(), true);
  assert.equal(updater.installs, 1);
  handle.stop();
});

function stagingFixture() {
  const events = {};
  const nativeEvents = {};
  const warnings = [];
  const updater = {
    downloads: 0,
    installs: 0,
    feed: "",
    on(name, handler) { events[name] = handler; },
    // A check announces whatever the feed names, the way electron-updater does with autoDownload off.
    async checkForUpdates() {
      if (this.hold) await this.hold;
      if (this.feed) events["update-available"]({ version: this.feed });
    },
    async downloadUpdate() { this.downloads += 1; },
    quitAndInstall() { this.installs += 1; },
  };
  const nativeUpdater = { on(name, handler) { nativeEvents[name] = handler; } };
  const timers = {
    pending: new Map(),
    next: 10,
    setTimeout(callback, delay) { const id = this.next++; this.pending.set(id, { callback, delay }); return id; },
    clearTimeout(id) { this.pending.delete(id); },
    setInterval() { return 2; },
    clearInterval() {},
    fire(delay) {
      for (const [id, entry] of [...this.pending]) {
        if (entry.delay !== delay) continue;
        this.pending.delete(id);
        entry.callback();
      }
    },
  };
  const handle = startAutoUpdates({
    isPackaged: true,
    platform: "darwin",
    timers,
    log: { warn: (message) => warnings.push(message) },
    loadAutoUpdater: async () => updater,
    loadNativeUpdater: async () => nativeUpdater,
  });
  /** Downloads and stages a release the way a background check does. */
  const stage = async (version) => {
    updater.feed = version;
    await handle.check();
    events["update-downloaded"]({ version });
    nativeEvents["update-downloaded"]();
    await settle();
  };
  return { events, nativeEvents, warnings, timers, handle, updater, stage };
}

test("a Squirrel error that arrives before update-downloaded does not leave the tile at 100%", async () => {
  const { events, nativeEvents, handle } = stagingFixture();
  await handle.check();
  events["update-available"]({ version: "0.2.4" });
  events["download-progress"]({ percent: 99.6 });
  // Electron raises "Could not get code signature for running application" from setFeedURL,
  // which electron-updater calls before it emits update-downloaded.
  events.error(new Error("Could not get code signature for running application"));
  events["update-downloaded"]({ version: "0.2.4" });
  assert.deepEqual(handle.state(), { status: "idle", version: "" });
  nativeEvents["update-downloaded"]();
  assert.deepEqual(handle.state(), { status: "idle", version: "" }, "the failed download stays failed");
  await settle();

  events["update-available"]({ version: "0.2.4" });
  events["update-downloaded"]({ version: "0.2.4" });
  assert.deepEqual(handle.state(), { status: "downloading", version: "0.2.4", percent: 100 }, "the next check starts clean");
  handle.stop();
});

test("a Squirrel staging that never finishes returns to idle, and a late staging still shows restart", async () => {
  const { events, nativeEvents, warnings, timers, handle } = stagingFixture();
  await handle.check();
  events["update-available"]({ version: "0.2.4" });
  events["update-downloaded"]({ version: "0.2.4" });
  assert.deepEqual(handle.state(), { status: "downloading", version: "0.2.4", percent: 100 });

  timers.fire(SQUIRREL_STAGING_TIMEOUT_MS);
  assert.deepEqual(handle.state(), { status: "idle", version: "" });
  assert.match(warnings.at(-1), /did not stage Outpost 0\.2\.4 within 10 minutes/);

  nativeEvents["update-downloaded"]();
  assert.deepEqual(handle.state(), { status: "ready", version: "0.2.4" });

  const staged = stagingFixture();
  await staged.handle.check();
  staged.events["update-available"]({ version: "0.2.5" });
  staged.events["update-downloaded"]({ version: "0.2.5" });
  staged.nativeEvents["update-downloaded"]();
  assert.equal([...staged.timers.pending.values()].some((entry) => entry.delay === SQUIRREL_STAGING_TIMEOUT_MS), false, "staging clears the timeout");
  staged.handle.stop();
  handle.stop();
});

test("release checks every update zip in the feed", () => {
  const feed = parseUpdateFeed("version: 0.2.4\nfiles:\n  - url: Outpost-0.2.4-arm64-mac.zip\n  - url: Outpost-0.2.4-arm64.dmg\n");
  assert.deepEqual(updateZipNames(feed), ["Outpost-0.2.4-arm64-mac.zip"]);
});

test("a check reports what it found for Check for Updates", async () => {
  const events = {};
  let outcome = "none";
  let checks = 0;
  let downloads = 0;
  let release = () => {};
  const updater = {
    on(name, handler) { events[name] = handler; },
    async checkForUpdates() {
      checks += 1;
      if (outcome === "slow") await new Promise((resolve) => { release = resolve; });
      if (outcome === "offline") throw new Error("offline");
      if (outcome === "error-event") events.error(new Error("feed unreachable"));
      if (outcome === "available") events["update-available"]({ version: "0.6.0" });
    },
    async downloadUpdate() { downloads += 1; },
    quitAndInstall() {},
  };
  const timers = { setTimeout() { return 1; }, setInterval() { return 2; }, clearTimeout() {}, clearInterval() {} };
  const handle = startAutoUpdates({ isPackaged: true, platform: "darwin", timers, log: { warn() {} }, loadAutoUpdater: async () => updater });

  assert.deepEqual(await handle.check(), { status: "current" });
  outcome = "offline";
  assert.deepEqual(await handle.check(), { status: "failed", error: "offline" });
  outcome = "error-event";
  assert.deepEqual(await handle.check(), { status: "failed", error: "feed unreachable" });

  outcome = "slow";
  const first = handle.check();
  const second = handle.check();
  await Promise.resolve();
  release();
  assert.deepEqual(await first, { status: "current" });
  assert.equal(await second, await first, "a check already under way is shared");
  assert.equal(checks, 4);

  outcome = "available";
  assert.deepEqual(await handle.check(), { status: "downloading", version: "0.6.0" });
  events["update-downloaded"]({ version: "0.6.0" });
  await settle();
  assert.deepEqual(await handle.check(), { status: "ready", version: "0.6.0" });
  assert.equal(checks, 6, "the feed is still checked while an update waits for a restart");
  assert.equal(downloads, 1, "a ready update is not downloaded again");
  handle.stop();
});

test("a newer release replaces a staged update once Squirrel.Mac has staged it", async () => {
  const { events, nativeEvents, timers, handle, updater, stage } = stagingFixture();
  await stage("0.6.1");
  assert.deepEqual(handle.state(), { status: "ready", version: "0.6.1" });

  updater.feed = "0.6.2";
  assert.deepEqual(await handle.check(), { status: "downloading", version: "0.6.2" }, "Check for Updates reports the newer release, not the staged one");
  events["download-progress"]({ percent: 60 });
  assert.deepEqual(handle.state(), { status: "downloading", version: "0.6.2", percent: 60 });
  events["update-downloaded"]({ version: "0.6.2" });
  assert.deepEqual(handle.state(), { status: "downloading", version: "0.6.2", percent: 100 });
  await handle.check();
  assert.equal(updater.downloads, 2, "a check while Squirrel stages the download does not start it over");
  nativeEvents["update-downloaded"]();
  assert.deepEqual(handle.state(), { status: "ready", version: "0.6.2" });
  await settle();

  updater.feed = "0.6.3";
  await handle.check();
  events["update-downloaded"]({ version: "0.6.3" });
  events.error(new Error("Code signature did not pass validation"));
  assert.deepEqual(handle.state(), { status: "ready", version: "0.6.2" }, "Squirrel keeps the earlier update staged when the newer one fails to stage");
  await settle();

  await handle.check();
  events["update-downloaded"]({ version: "0.6.3" });
  timers.fire(SQUIRREL_STAGING_TIMEOUT_MS);
  assert.deepEqual(handle.state(), { status: "ready", version: "0.6.2" }, "a staging that never finishes returns to the earlier update");
  nativeEvents["update-downloaded"]();
  assert.deepEqual(handle.state(), { status: "ready", version: "0.6.3" }, "a late staging still switches to the newer release");
  handle.stop();
});

test("restart checks the feed first and installs only the newest release", async () => {
  const { events, nativeEvents, timers, handle, updater, stage } = stagingFixture();
  assert.equal(await handle.prepareInstall(), false, "nothing is staged yet");
  await stage("0.6.1");

  assert.equal(await handle.prepareInstall(), true, "the staged update is still the newest");
  assert.equal(updater.downloads, 1);
  assert.equal(await handle.prepareInstall(), false, "a second click does not start a second install");
  assert.equal(handle.installUpdate(), true);
  assert.equal(updater.installs, 1);
  handle.stop();

  const replaced = stagingFixture();
  await replaced.stage("0.6.1");
  replaced.updater.feed = "0.6.2";
  assert.equal(await replaced.handle.prepareInstall(), false, "a newer release downloads instead of restarting into the old one");
  assert.deepEqual(replaced.handle.state(), { status: "downloading", version: "0.6.2", percent: null });
  replaced.events.error(new Error("sha512 checksum mismatch"));
  assert.deepEqual(replaced.handle.state(), { status: "ready", version: "0.6.1" });
  await settle();
  assert.equal(await replaced.handle.prepareInstall(), true, "a release that failed to download does not block the restart again");
  assert.equal(replaced.updater.downloads, 2);
  replaced.handle.stop();

  const offline = stagingFixture();
  await offline.stage("0.6.1");
  offline.updater.checkForUpdates = async () => { throw new Error("offline"); };
  assert.equal(await offline.handle.prepareInstall(), true, "a failed check does not hold the restart up");
  offline.handle.stop();
});

test("a slow feed does not hold the restart up or start a download while the app quits", async () => {
  const { handle, timers, updater, stage } = stagingFixture();
  await stage("0.6.1");
  let release = () => {};
  updater.hold = new Promise((resolve) => { release = resolve; });
  updater.feed = "0.6.2";
  const prepared = handle.prepareInstall();
  await settle();
  timers.fire(INSTALL_CHECK_TIMEOUT_MS);
  assert.equal(await prepared, true);
  release();
  await settle();
  assert.deepEqual(handle.state(), { status: "ready", version: "0.6.1" }, "the late check leaves the staged update alone");
  assert.equal(updater.downloads, 1);
  assert.equal(handle.installUpdate(), true);
  handle.stop();
});

test("local install requires app-update.yml so auto-updates stay enabled", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-update-config-"));
  try {
    const appDir = join(dir, "Outpost.app");
    await mkdir(join(appDir, "Contents", "Resources"), { recursive: true });
    await assert.rejects(ensureUpdateConfig(appDir), /Missing .*app-update\.yml/);
    await writeFile(join(appDir, "Contents", "Resources", "app-update.yml"), "provider: generic\nurl: https://updates.example.com\n");
    await ensureUpdateConfig(appDir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("replaced app bundle on disk prompts a clean relaunch instead of failing at 100%", async () => {
  let identity = "dev:1:100";
  let relaunches = 0;
  const events = {};
  const nativeEvents = {};
  const updater = {
    checks: 0,
    downloads: 0,
    installs: 0,
    on(name, handler) { events[name] = handler; },
    async checkForUpdates() { this.checks += 1; events["update-available"]({ version: "0.7.36" }); },
    async downloadUpdate() { this.downloads += 1; },
    quitAndInstall() { this.installs += 1; },
  };
  const nativeUpdater = { on(name, handler) { nativeEvents[name] = handler; } };
  const timers = { setTimeout() { return 1; }, setInterval() { return 2; }, clearTimeout() {}, clearInterval() {} };
  const handle = startAutoUpdates({
    isPackaged: true,
    platform: "darwin",
    timers,
    log: { warn() {} },
    readBundleIdentity: () => identity,
    relaunchApp: () => { relaunches += 1; },
    loadAutoUpdater: async () => updater,
    loadNativeUpdater: async () => nativeUpdater,
  });

  // Replacing the bundle before a check avoids a doomed 250 MB download.
  identity = "dev:2:200";
  assert.deepEqual(await handle.check(), { status: "relaunch", version: "" });
  assert.deepEqual(handle.state(), { status: "relaunch", version: "" });
  assert.equal(updater.checks, 0);
  assert.equal(updater.downloads, 0);
  assert.equal(updateButtonLabel("", "relaunch"), "Restart Outpost to finish updating");
  assert.equal(await handle.prepareInstall(), true);
  assert.equal(await handle.prepareInstall(), false, "a second click does not start a second relaunch");
  assert.equal(handle.installUpdate(), true);
  assert.equal(relaunches, 1);
  assert.equal(updater.installs, 0);
  handle.stop();

  // Replacing the bundle mid-download turns Squirrel's signature failure into relaunch instead of vanishing.
  let midIdentity = "dev:1:100";
  const midEvents = {};
  const midUpdater = {
    downloads: 0,
    on(name, handler) { midEvents[name] = handler; },
    async checkForUpdates() { midEvents["update-available"]({ version: "0.7.36" }); },
    async downloadUpdate() { this.downloads += 1; },
    quitAndInstall() {},
  };
  const midHandle = startAutoUpdates({
    isPackaged: true,
    platform: "darwin",
    timers,
    log: { warn() {} },
    readBundleIdentity: () => midIdentity,
    relaunchApp: () => {},
    loadAutoUpdater: async () => midUpdater,
    loadNativeUpdater: async () => ({ on() {} }),
  });
  await midHandle.check();
  assert.deepEqual(midHandle.state(), { status: "downloading", version: "0.7.36", percent: null });
  midIdentity = "dev:2:200";
  midEvents.error(new Error("Could not get code signature for running application"));
  assert.deepEqual(midHandle.state(), { status: "relaunch", version: "" });
  midHandle.stop();
});

test("no window opens while an update installs or the app quits", async () => {
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.match(main, /async function installDownloadedUpdate\(\) \{[\s\S]*?appQuitting = true;\s*await cleanUpBeforeQuit\(\);\s*if \(appUpdates\.installUpdate\(\)\)/, "quit cleanup releases the Outpost Browser window before windows close for the install");
  assert.match(main, /async function installDownloadedUpdate\(\) \{[\s\S]*?if \(!\(await appUpdates\.prepareInstall\(\)\)\) return false;[\s\S]*?appQuitting = true;/, "restart looks for a newer release before it commits to quitting");
  assert.match(main, /ipcMain\.handle\("outpost:install-update", installDownloadedUpdate\);/);
  assert.match(main, /if \(response === 0\) installDownloadedUpdate\(\);/, "Restart Now from the menu installs the same way");
  assert.match(main, /app\.on\("before-quit", \(event\) => \{\s*appQuitting = true;/);
  assert.match(main, /app\.on\("activate", \(\) => \{\s*if \(appQuitting\) return;/);
  assert.match(main, /app\.on\("second-instance", \(\) => \{\s*if \(!app\.isReady\(\) \|\| appQuitting\) return;/);
});

test("a release runs the desktop tests before it bumps, builds or uploads anything", async () => {
  const source = await readFile(new URL("../scripts/release-mac.mjs", import.meta.url), "utf8");
  const main = source.slice(source.indexOf("export async function main("));
  const tests = main.indexOf("await ensureTestsPass();");
  assert.ok(tests > 0);
  for (const step of ["await bumpVersion(", "await buildMacRelease(", "await uploadRelease("]) assert.ok(main.indexOf(step) > tests, step);
  assert.match(source, /"scripts", "check\.mjs"\), "desktop", "--tests"\]/);
});
