import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { codexCandidatePaths, codexDaemonRunning, createCodexUpdater, readCodexVersion, resolveCodexExecutable, updateCodex } from "../electron/ai/codex-executable.mjs";

test("Codex resolves from PATH first, then the usual install locations", () => {
  const paths = codexCandidatePaths({ env: { PATH: "/custom/bin:/usr/bin" }, home: "/Users/me", platform: "darwin" });
  assert.deepEqual(paths.slice(0, 2), ["/custom/bin/codex", "/usr/bin/codex"]);
  for (const path of ["/opt/homebrew/bin/codex", "/usr/local/bin/codex", "/Users/me/.npm-global/bin/codex", "/Users/me/.bun/bin/codex"]) {
    assert.ok(paths.includes(path), `checks ${path}`);
  }
  const found = resolveCodexExecutable({ env: { PATH: "/usr/bin" }, home: "/Users/me", platform: "darwin", exists: (path) => path === "/opt/homebrew/bin/codex" });
  assert.equal(found, "/opt/homebrew/bin/codex");
});

test("npm's node_modules/.bin folders never supply Codex", () => {
  const env = { PATH: "/Users/me/node_modules/.bin:/Users/me/project/node_modules/.bin/:/Users/me/.local/bin" };
  const paths = codexCandidatePaths({ env, home: "/Users/me", platform: "darwin" });
  assert.ok(!paths.some((path) => path.includes("node_modules")));
  const found = resolveCodexExecutable({ env, home: "/Users/me", platform: "darwin", exists: (path) => path.endsWith("/codex") });
  assert.equal(found, "/Users/me/.local/bin/codex");
});

test("a missing Codex resolves to nothing instead of a bundled copy", () => {
  assert.equal(resolveCodexExecutable({ env: { PATH: "/usr/bin" }, home: "/Users/me", exists: () => false }), "");
  assert.equal(resolveCodexExecutable({ env: { ORBIT_CODEX_PATH: "/opt/codex" }, exists: (path) => path === "/opt/codex" }), "/opt/codex");
  assert.equal(resolveCodexExecutable({ env: { ORBIT_CODEX_PATH: "/opt/codex" }, exists: () => false }), "", "a broken override does not fall back");
});

test("Outpost runs the user's installed Codex and ships neither the CLI nor the SDK", async () => {
  const [pkg, main, executable] = await Promise.all([
    readFile(new URL("../package.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/ai/codex-executable.mjs", import.meta.url), "utf8"),
  ]);
  assert.equal(pkg.dependencies["@openai/codex-sdk"], undefined);
  assert.doesNotMatch(executable, /app\.asar\.unpacked|codex-darwin/);
  assert.match(main, /loadCodexUsage\(\{ command: resolveCodexExecutable\(\), env: \{ \.\.\.process\.env, CODEX_HOME: codexHomeDir\(app\.getPath\("userData"\)\) \} \}\)/, "usage reads the account Outpost's Codex is signed in to");
  assert.match(main, /readCodexStatus\(\{ client: codexClient, executable: resolveCodexExecutable\(\), readVersion: readCodexVersion \}\)/);
});

test("updates run Codex's own updater, and its background server is detected first", async () => {
  const calls = [];
  const execFile = (file, args, _options, callback) => {
    calls.push([file, ...args]);
    if (args[0] === "--version") callback(null, "codex-cli 0.181.0\n", "");
    else if (args[0] === "app-server") callback(new Error("no socket"), "", "failed to connect");
    else callback(null, "Update ran successfully!\n", "");
  };
  assert.equal(await readCodexVersion({ executable: "/bin/codex", execFile }), "0.181.0");
  assert.equal(await codexDaemonRunning({ executable: "/bin/codex", execFile }), false);
  assert.deepEqual(await updateCodex({ executable: "/bin/codex", execFile }), { ok: true, error: "" });
  assert.deepEqual(calls.at(-1), ["/bin/codex", "update"]);
  const failing = (_file, _args, _options, callback) => callback(new Error("exit 1"), "", "Could not reach chatgpt.com\n");
  assert.deepEqual(await updateCodex({ executable: "/bin/codex", execFile: failing }), { ok: false, error: "Could not reach chatgpt.com" });
});

test("Codex is never updated while it is working", async () => {
  let updates = 0;
  let busy = true;
  const updater = createCodexUpdater({
    status: { refresh: async () => ({ installed: true, executable: "/bin/codex", version: "0.180.0" }) },
    update: async () => { updates += 1; return { ok: true, error: "" }; },
    isBusy: async () => busy,
    now: () => 5,
  });
  await updater.check();
  assert.equal(updates, 0);
  busy = false;
  assert.equal((await updater.check()).checkedAt, 5);
  assert.equal(updates, 1);
});
