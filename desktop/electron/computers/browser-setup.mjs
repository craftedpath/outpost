/**
 * Playwright for the localhost web build only (scripts/orgo-dev-plugin.mjs).
 * The packaged app uses Electron's own browser, so Playwright is a dev dependency.
 */
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { execFile } from "node:child_process";

const require = createRequire(import.meta.url);
const execFileAsync = promisify(execFile);
const desktopRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function readPackage(pkgPath, readImpl) {
  return readImpl(pkgPath);
}

function packageBin(pkg, binName) {
  if (typeof pkg?.bin === "string") return pkg.bin;
  return pkg?.bin?.[binName] || "cli.js";
}

function resolvePackageCli(name, binName, {
  resolveImpl = require.resolve,
  existsSyncImpl = existsSync,
  readPackageImpl = require,
  fallbackRoot = desktopRoot,
} = {}) {
  const candidates = [];
  try {
    candidates.push(resolveImpl(`${name}/package.json`));
  } catch {
    // Missing package or an exports map that hides package.json.
  }

  const fallback = join(fallbackRoot, "node_modules", name, "package.json");
  if (!candidates.includes(fallback)) {
    candidates.push(fallback);
  }

  for (const pkgPath of candidates) {
    if (!pkgPath || !existsSyncImpl(pkgPath)) continue;
    try {
      const cli = join(dirname(pkgPath), packageBin(readPackage(pkgPath, readPackageImpl), binName));
      if (existsSyncImpl(cli)) return cli;
    } catch {
      // Try the next candidate.
    }
  }

  return "";
}

export function resolvePlaywrightCli(options = {}) {
  return resolvePackageCli("playwright", "playwright", options);
}

export function playwrightNodeEnv(env = process.env) {
  return { ...env, ELECTRON_RUN_AS_NODE: "1" };
}

export async function ensurePlaywrightChromium({
  nodePath = process.execPath,
  cli = resolvePlaywrightCli(),
  execFileImpl = execFileAsync,
  timeoutMs = 180_000,
} = {}) {
  if (!cli) {
    throw new Error("Browser Use is missing Playwright. Reinstall Outpost, then try again.");
  }
  await execFileImpl(nodePath, [cli, "install", "chromium"], {
    env: playwrightNodeEnv(),
    timeout: timeoutMs,
  });
  return { ok: true, browser: "chromium" };
}
