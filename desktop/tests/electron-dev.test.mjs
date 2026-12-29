import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { portInUse } from "../scripts/electron-dev.mjs";

const script = fileURLToPath(new URL("../scripts/electron-dev.mjs", import.meta.url));

async function listen() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

test("portInUse reports a port another process holds", async () => {
  const server = await listen();
  const { port } = server.address();
  assert.equal(await portInUse(port), true);
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await portInUse(port), false);
});

test("desktop dev refuses to launch when a stale server holds the Vite port", async () => {
  const server = await listen();
  const { port } = server.address();
  try {
    const child = spawn(process.execPath, [script], {
      env: { ...process.env, ORBIT_DEV_PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const code = await new Promise((resolve) => child.on("exit", resolve));
    assert.equal(code, 1);
    assert.match(stderr, new RegExp(`Port ${port} is already in use`));
    assert.match(stderr, new RegExp(`lsof -nP -iTCP:${port} -sTCP:LISTEN`));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
