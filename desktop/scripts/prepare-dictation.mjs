import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { access, chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { DICTATION_SOUNDS } from "../src/dictationOptions.js";

/** Builds the dictation helper: TinyASR at a pinned commit, linked into native/dictation/main.swift. */
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const run = promisify(execFile);
const native = join(root, "native", "dictation");
export const TINYASR_COMMIT = "c2e03f26442ab2e4b9e14c3919a85eede2f86d84";
const TARGETS = {
  arm64: { rust: "aarch64-apple-darwin", swift: "arm64-apple-macos13.0" },
  x64: { rust: "x86_64-apple-darwin", swift: "x86_64-apple-macos13.0" },
};

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export const SOUND_FILES = DICTATION_SOUNDS.flatMap(({ value }) => [`${value}-start.wav`, `${value}-stop.wav`]);

/** Changes when the helper's own source or sounds do, so an edit rebuilds it. */
export async function dictationSourceHash() {
  const files = await Promise.all(["main.swift", "tinyasr-bridge.h", ...SOUND_FILES.map((name) => join("sounds", name))].map((name) => readFile(join(native, name))));
  return sha256(Buffer.concat(files));
}

export function validDictationManifest(manifest, { binary, source, arch }) {
  return manifest.tinyasrCommit === TINYASR_COMMIT && manifest.sourceSha256 === source && manifest.arch === arch &&
    manifest.binarySha256 === sha256(binary);
}

export async function prepareDictation({ arch = process.arch } = {}) {
  const target = TARGETS[arch];
  if (!target) throw new Error(`Unsupported dictation package architecture: ${arch}`);
  const output = join(root, "build", "dictation", `darwin-${arch}`);
  const executable = join(output, "outpost-dictation");
  const source = await dictationSourceHash();
  try {
    const manifest = JSON.parse(await readFile(join(output, "manifest.json"), "utf8"));
    if (validDictationManifest(manifest, { binary: await readFile(executable), source, arch })) {
      await access(executable, 1);
      return executable;
    }
  } catch { /* A missing or stale build is prepared below. */ }

  await mkdir(output, { recursive: true });
  const temporary = await mkdtemp(join(tmpdir(), "outpost-dictation-source-"));
  try {
    const checkout = join(temporary, "tinyasr");
    // The repository also holds about 1.4 GB of models, so take only the library.
    await run("git", ["clone", "--filter=blob:none", "--no-checkout", "--depth", "1", "https://github.com/dkaraush/tinyasr.git", checkout], { timeout: 120_000 });
    await run("git", ["-C", checkout, "sparse-checkout", "set", "--no-cone", "/src/", "/include/", "/Cargo.toml", "/Cargo.lock", "/LICENSE", "/README.md"]);
    await run("git", ["-C", checkout, "fetch", "--depth", "1", "--filter=blob:none", "origin", TINYASR_COMMIT], { timeout: 120_000 });
    await run("git", ["-C", checkout, "checkout", "--detach", TINYASR_COMMIT], { timeout: 120_000 });

    const environment = { ...process.env, MACOSX_DEPLOYMENT_TARGET: "13.0", PATH: [process.env.PATH, join(homedir(), ".cargo", "bin")].join(delimiter) };
    await run("cargo", ["build", "--release", "--features", "c-api", "--target", target.rust], {
      cwd: checkout, env: environment, timeout: 10 * 60_000, maxBuffer: 16 * 1024 * 1024,
    });
    const staged = join(output, `outpost-dictation-${process.pid}`);
    await run("xcrun", ["swiftc", "-O", "-swift-version", "5", "-target", target.swift,
      "-import-objc-header", join(native, "tinyasr-bridge.h"), "-Xcc", `-I${join(checkout, "include")}`,
      join(native, "main.swift"), join(checkout, "target", target.rust, "release", "libtinyasr.a"), "-o", staged,
    ], { env: { ...environment, CLANG_MODULE_CACHE_PATH: join(temporary, "clang-cache") }, timeout: 5 * 60_000, maxBuffer: 16 * 1024 * 1024 });
    await run("strip", ["-x", staged]);
    await chmod(staged, 0o755);
    const binarySha256 = sha256(await readFile(staged));
    await rename(staged, executable);
    await copyFile(join(checkout, "LICENSE"), join(output, "TINYASR-LICENSE"));
    // Packaging takes every sound in this folder, so one that was removed must not linger.
    for (const name of await readdir(output)) if (name.endsWith(".wav") || name === "HANDY-LICENSE") await rm(join(output, name));
    for (const name of SOUND_FILES) await copyFile(join(native, "sounds", name), join(output, name));
    await writeFile(join(output, "manifest.json"), JSON.stringify({ tinyasrCommit: TINYASR_COMMIT, sourceSha256: source, arch, binarySha256 }));
    return executable;
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(await prepareDictation());
}
