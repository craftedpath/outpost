import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { chmod, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);
export const ANTIGRAVITY_CLI_VERSION = "1.5.12";
const MAC_RELEASES = {
  arm64: { size: 85_295_784, sha256: "fa2bb0e6646db70e6610ed41382f9ff23e260b8f649427c4ef1361aaa8a8dbcb" },
  x64: { size: 90_841_040, sha256: "934b7023768637cd2f827bcb76b0c38875a8beb3502845ef1daa2f125cf458f0" },
};

export function managedAntigravityRelease(userDataPath, { platform = process.platform, arch = process.arch } = {}) {
  const release = platform === "darwin" ? MAC_RELEASES[arch] : null;
  if (!release) return null;
  const root = join(userDataPath, "agents", "agy");
  return {
    ...release,
    root,
    version: ANTIGRAVITY_CLI_VERSION,
    path: join(root, ANTIGRAVITY_CLI_VERSION, "agy"),
    url: `https://github.com/google-antigravity/antigravity-cli/releases/download/${ANTIGRAVITY_CLI_VERSION}/agy_cli_mac_${arch}.tar.gz`,
  };
}

/** Install into a fresh directory and publish only after a successful ACP probe. */
export async function installAntigravity(release, { validate, signal, fetchImpl = fetch } = {}) {
  if (!release) throw new Error("Install the Antigravity CLI on this computer, then try again.");
  await mkdir(join(release.root, release.version), { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(release.root, "install-"));
  try {
    const archive = join(staging, "release.tar.gz");
    const deadline = AbortSignal.timeout(180_000);
    const timeout = signal ? AbortSignal.any([deadline, signal]) : deadline;
    const response = await fetchImpl(release.url, { signal: timeout });
    if (!response.ok || !response.body) throw new Error(`Antigravity download failed (HTTP ${response.status}).`);
    const hash = createHash("sha256");
    let bytes = 0;
    const count = new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > release.size) {
          callback(new Error("The Antigravity download exceeded the expected size."));
          return;
        }
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), count, createWriteStream(archive, { mode: 0o600 }), { signal: timeout });
    if (bytes !== release.size || hash.digest("hex") !== release.sha256) {
      throw new Error("The Antigravity download did not match Google's release checksum.");
    }
    const listing = await exec("/usr/bin/tar", ["-tf", archive], { timeout: 30_000 });
    if (listing.stdout.trim() !== "antigravity") throw new Error("The Antigravity archive contents are unexpected.");
    await exec("/usr/bin/tar", ["-xf", archive, "-C", staging, "antigravity"], { timeout: 30_000 });
    const binary = join(staging, "antigravity");
    await chmod(binary, 0o700);
    await validate(binary);
    timeout.throwIfAborted();
    await rename(binary, release.path);
    return release.path;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
