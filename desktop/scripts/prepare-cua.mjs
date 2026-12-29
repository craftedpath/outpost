import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { access, chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const run = promisify(execFile);
export const CUA_VERSION = "0.88.1";
export const CUA_SOURCE_COMMIT = "3dd9b2cb23741fd0ddd2727b51afb965645d43b3";
export const CUA_RUST_VERSION = "1.97.1";
export const CUA_RELEASES = {
  arm64: { target: "aarch64-apple-darwin" },
  x64: { target: "x86_64-apple-darwin" },
};

function sha256(bytes) { return createHash("sha256").update(bytes).digest("hex"); }

export function validManifest(manifest, binary, arch) {
  return manifest.version === CUA_VERSION && manifest.sourceCommit === CUA_SOURCE_COMMIT &&
    manifest.rustVersion === CUA_RUST_VERSION && manifest.target === CUA_RELEASES[arch]?.target &&
    manifest.binarySha256 === sha256(binary);
}

export async function prepareCua({ arch = process.arch } = {}) {
  const release = CUA_RELEASES[arch];
  if (!release) throw new Error(`Unsupported Cua package architecture: ${arch}`);
  const output = join(root, "build", "cua", `darwin-${arch}`);
  const executable = join(output, "cua-driver");
  try {
    const manifest = JSON.parse(await readFile(join(output, "manifest.json"), "utf8"));
    if (validManifest(manifest, await readFile(executable), arch)) {
      await access(executable, 1);
      return executable;
    }
  } catch { /* A missing or stale build is prepared below. */ }

  const temporary = await mkdtemp(join(tmpdir(), "outpost-cua-source-"));
  try {
    const source = join(temporary, "cua");
    await run("git", ["clone", "--depth", "1", "--filter=blob:none", "--sparse", "--branch", `cua-driver-rs-v${CUA_VERSION}`, "https://github.com/trycua/cua.git", source], { timeout: 120_000 });
    const { stdout: commit } = await run("git", ["-C", source, "rev-parse", "HEAD"]);
    if (commit.trim() !== CUA_SOURCE_COMMIT) throw new Error("Cua source tag does not match Outpost's pinned commit.");
    // The driver's shared crates pull in Cua's setup skills and telemetry catalogs.
    await run("git", ["-C", source, "sparse-checkout", "set",
      "libs/cua-driver/rust", "libs/cua/crates/cua-agent-setup", "libs/cua/crates/cua-home",
      "libs/cua/crates/cua-telemetry", "libs/cua/crates/cua-teleport/src/ux", "libs/cua/skills", "libs/images",
    ], { timeout: 120_000 });

    const environment = { ...process.env, CARGO_PROFILE_RELEASE_STRIP: "none", MACOSX_DEPLOYMENT_TARGET: "11.0" };
    // This host's macOS 27 command-line tools pair Swift with the 26.5 SDK.
    // The default 27.0 SDK has a mismatched Swift module compiler signature.
    if (!environment.SDKROOT) {
      const { stdout: macOsVersion } = await run("sw_vers", ["-productVersion"]);
      const compatibleSdk = "/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk";
      if (Number.parseInt(macOsVersion, 10) >= 27) {
        try { await access(compatibleSdk); environment.SDKROOT = compatibleSdk; } catch { /* Use the installed default SDK. */ }
      }
    }
    environment.CLANG_MODULE_CACHE_PATH ||= join(temporary, "clang-cache");
    const cargo = join(source, "libs", "cua-driver", "rust");
    // Check from the Cargo workspace so rustup applies Cua's pinned rust-toolchain.toml.
    const { stdout: rustVersion } = await run("rustc", ["--version"], { cwd: cargo, env: environment, timeout: 10 * 60_000 });
    if (!rustVersion.startsWith(`rustc ${CUA_RUST_VERSION} `)) throw new Error(`Build Cua with Rust ${CUA_RUST_VERSION}; found ${rustVersion.trim()}.`);
    await run("cargo", ["build", "-p", "cua-driver", "--release", "--locked", "--target", release.target], {
      cwd: cargo, env: environment, timeout: 30 * 60_000, maxBuffer: 16 * 1024 * 1024,
    });
    const built = join(cargo, "target", release.target, "release", "cua-driver");
    const { stdout: version } = await run(built, ["--version"]);
    if (!version.includes(CUA_VERSION)) throw new Error(`Unexpected Cua driver version: ${version.trim()}`);
    await mkdir(output, { recursive: true });
    const staged = join(output, `cua-driver-${process.pid}`);
    await copyFile(built, staged);
    await chmod(staged, 0o755);
    const binarySha256 = sha256(await readFile(staged));
    await rename(staged, executable);
    await writeFile(join(output, "manifest.json"), JSON.stringify({
      version: CUA_VERSION, sourceCommit: CUA_SOURCE_COMMIT, rustVersion: CUA_RUST_VERSION,
      target: release.target, binarySha256,
    }));
    return executable;
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

export default async function beforePack(context) {
  if (context.electronPlatformName !== "darwin") throw new Error("The bundled Cua build currently supports macOS only.");
  const arch = ({ 1: "x64", 3: "arm64" })[context.arch];
  if (!arch) throw new Error("Build separate arm64 and x64 Outpost bundles for Cua.");
  await prepareCua({ arch });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(await prepareCua());
}
