import assert from "node:assert/strict";
import test from "node:test";
import { configure, codexUsage, fireworksUsage, refreshCatalogs, run, selectHandoffModel, selectModel, selectOpenRouterRouting, setModelEnabled, signOut, stop } from "../src/browserAiProviderClient.js";

test("localhost provider configuration sends credentials only to the dev-server endpoint", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ providerId: "fireworks", configured: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const result = await configure("fireworks", "fw-test");
    assert.equal(result.configured, true);
    assert.equal(request.path, "/api/ai/configure");
    assert.deepEqual(JSON.parse(request.options.body), { providerId: "fireworks", apiKey: "fw-test" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost provider configuration can connect without changing the default", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ providerId: "codex", savedProviderIds: ["antigravity"] }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const result = await configure("antigravity", "", { makeDefault: false });
    assert.equal(result.providerId, "codex");
    assert.equal(request.path, "/api/ai/configure");
    assert.deepEqual(JSON.parse(request.options.body), { providerId: "antigravity", apiKey: "", makeDefault: false });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost model selection switches provider and model atomically", async () => {
  const originalFetch = globalThis.fetch;
  let body;
  globalThis.fetch = async (_path, options) => {
    body = JSON.parse(options.body);
    return new Response(JSON.stringify({ model: body.model }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const result = await selectModel("accounts/fireworks/models/kimi-k2p6", "fireworks");
    assert.equal(result.model, "accounts/fireworks/models/kimi-k2p6");
    assert.deepEqual(body, { model: "accounts/fireworks/models/kimi-k2p6", providerId: "fireworks" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost provider sign out names the account-backed provider", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ providerId: "codex", configured: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    await signOut("antigravity");
    assert.equal(request.path, "/api/ai/sign-out");
    assert.deepEqual(JSON.parse(request.options.body), { providerId: "antigravity" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost OpenRouter routing selection sends the model and preference", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ openRouterRouting: { mode: "provider" } }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    await selectOpenRouterRouting("anthropic/claude-sonnet-4", { mode: "provider", provider: "anthropic", allowFallbacks: true });
    assert.equal(request.path, "/api/ai/select-openrouter-routing");
    assert.deepEqual(JSON.parse(request.options.body), {
      model: "anthropic/claude-sonnet-4",
      routing: { mode: "provider", provider: "anthropic", allowFallbacks: true },
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost catalog refresh pulls the live Fireworks list", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ handoffModels: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    await refreshCatalogs();
    assert.equal(request.path, "/api/ai/refresh-catalogs");
    assert.equal(request.options.method, "POST");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost model enablement posts the Fireworks toggle", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ disabledModels: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    await setModelEnabled("accounts/fireworks/models/text-agent", false);
    assert.equal(request.path, "/api/ai/set-model-enabled");
    assert.deepEqual(JSON.parse(request.options.body), { model: "accounts/fireworks/models/text-agent", enabled: false });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost browser-helper selection posts the vision model", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ handoffModel: "accounts/fireworks/models/kimi-k2p6" }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    await selectHandoffModel("accounts/fireworks/models/kimi-k2p6");
    assert.equal(request.path, "/api/ai/select-handoff-model");
    assert.deepEqual(JSON.parse(request.options.body), { model: "accounts/fireworks/models/kimi-k2p6" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost Codex usage requests the app-server rate-limit snapshot", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ source: "codex", primary: { usedPercent: 25 } }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const result = await codexUsage();
    assert.equal(result.source, "codex");
    assert.equal(request.path, "/api/ai/codex-usage");
    assert.equal(request.options.method, "POST");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost Fireworks usage sends only the requested period", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ promptTokens: 12, completionTokens: 3 }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const result = await fireworksUsage("2026-08-01T00:00:00.000Z", "2026-08-08T00:00:00.000Z");
    assert.equal(result.promptTokens, 12);
    assert.equal(request.path, "/api/ai/fireworks-usage");
    assert.deepEqual(JSON.parse(request.options.body), { startTime: "2026-08-01T00:00:00.000Z", endTime: "2026-08-08T00:00:00.000Z" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost agent runs forward real streamed events", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response([
    JSON.stringify({ runId: "run-1", type: "thread.started", threadId: "thread-1" }),
    JSON.stringify({ runId: "run-1", type: "agent.message", text: "A real response" }),
    JSON.stringify({ runId: "run-1", type: "run.completed", threadId: "thread-1" }),
    "",
  ].join("\n"), { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
  const events = [];
  try {
    await run({ runId: "run-1" }, (event) => events.push(event));
    assert.deepEqual(events.map((event) => event.type), ["thread.started", "agent.message", "run.completed"]);
    assert.equal(events[1].text, "A real response");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost agent run rejects a stream that closes without a terminal event", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(`${JSON.stringify({ runId: "run-1", type: "run.heartbeat" })}\n`, {
    status: 200,
    headers: { "Content-Type": "application/x-ndjson" },
  });
  try {
    await assert.rejects(() => run({ runId: "run-1" }), /closed before a final response/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost agent stop targets the live run", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ stopped: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const result = await stop("run-2");
    assert.equal(result.stopped, true);
    assert.equal(request.path, "/api/ai/stop");
    assert.deepEqual(JSON.parse(request.options.body), { runId: "run-2" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
