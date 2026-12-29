import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { configure } from "../src/browserComputerClient.js";

test("localhost configure enables Browser Use", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ provider: "browser", configured: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const result = await configure({ enabled: true });
    assert.equal(result.configured, true);
    assert.equal(request.path, "/api/computer/configure");
    assert.deepEqual(JSON.parse(request.options.body), { enabled: true });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("the Orgo-era computer controls are gone: no action, display, or run endpoints", async () => {
  const [client, app, main, preload, devServer] = await Promise.all([
    readFile(new URL("../src/browserComputerClient.js", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8"),
    readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8"),
  ]);
  assert.doesNotMatch(client, /export (async )?function (action|display|run)\b/);
  assert.doesNotMatch(main + preload, /computer-action|computerAction/);
  assert.doesNotMatch(devServer, /\/api\/computer\/(action|display|run)"/);
  assert.doesNotMatch(app, /provider: "orgo"|controlComputer|computer\.ready|COMPUTER_PREVIEW_FIXTURE|computer-actions/);
});
