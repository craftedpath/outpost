import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const LOCAL_CERTIFICATE_AUTHORITIES = [
  join(homedir(), "Library", "Application Support", "Herd", "config", "valet", "CA", "LaravelValetCASelfSigned.pem"),
  join(homedir(), ".config", "valet", "CA", "LaravelValetCASelfSigned.pem"),
];

/**
 * Development server entry point for the desktop renderer.
 * Herd/Valet self-signed certificate authority. Node only trusts it through
 * NODE_EXTRA_CA_CERTS, so resolve the local CA when the caller has not
 * already provided one.
 */
export function localTlsEnv({ env = process.env, authorities = LOCAL_CERTIFICATE_AUTHORITIES } = {}) {
  if (env.NODE_EXTRA_CA_CERTS) return {};
  const certificate = authorities.find((path) => existsSync(path));
  return certificate ? { NODE_EXTRA_CA_CERTS: certificate } : {};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const vite = spawn("vite", ["--host", "127.0.0.1", "--port", "5174", "--strictPort", ...process.argv.slice(2)], {
    stdio: "inherit",
    shell: false,
    env: { ...process.env, ...localTlsEnv() },
  });
  vite.on("exit", (code) => process.exit(code ?? 0));
}
