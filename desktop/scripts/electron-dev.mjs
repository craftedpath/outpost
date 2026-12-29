import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { localTlsEnv } from "./dev-server.mjs";

const HOST = "127.0.0.1";

/** Resolves true when another process already listens on the port. */
export function portInUse(port, host = HOST) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", (error) => (error.code === "EADDRINUSE" ? resolve(true) : reject(error)));
    server.listen(port, host, () => server.close(() => resolve(false)));
  });
}

async function main() {
  const port = Number(process.env.ORBIT_DEV_PORT) || 5173;
  const devUrl = `http://${HOST}:${port}`;

  // A server left from an earlier run would answer the readiness check, and the new
  // Vite would then exit on --strictPort and take Electron down mid-launch.
  if (await portInUse(port)) {
    console.error(
      `Port ${port} is already in use, probably by a Vite server from an earlier run.\n` +
        `Find it with: lsof -nP -iTCP:${port} -sTCP:LISTEN\nStop it, then run this again.`,
    );
    process.exit(1);
  }

  // Vite runs in its own process group so shutdown reaches Vite itself, not only the npm wrapper.
  const vite = spawn("npm", ["run", "dev", "--", "--host", HOST, "--port", String(port), "--strictPort"], {
    stdio: "inherit",
    shell: false,
    detached: true,
  });
  let viteExited = false;
  let electron = null;
  const stopVite = () => {
    if (viteExited) return;
    try {
      process.kill(-vite.pid, "SIGTERM");
    } catch {
      // The group has already exited.
    }
  };
  vite.on("exit", (code) => {
    viteExited = true;
    if (!electron) process.exit(code || 1);
    if (code && code !== 0) electron.kill("SIGTERM");
  });
  process.on("exit", stopVite);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      stopVite();
      if (electron) electron.kill(signal);
      else process.exit(1);
    });
  }

  for (let attempt = 0; ; attempt += 1) {
    try {
      if ((await fetch(devUrl)).ok) break;
    } catch {
      // Vite is still starting.
    }
    if (attempt >= 80) {
      console.error("Vite did not start in time.");
      process.exit(1);
    }
    await delay(150);
  }

  electron = spawn("electron", ["."], {
    stdio: "inherit",
    shell: false,
    env: { ...process.env, ...localTlsEnv(), ORBIT_DEV_URL: devUrl },
  });
  electron.on("exit", (code) => {
    stopVite();
    process.exit(code ?? 0);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
