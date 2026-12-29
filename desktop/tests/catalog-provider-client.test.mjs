import assert from "node:assert/strict";
import test from "node:test";
import { catalogProviderStatus, configureCatalogProvider, disableCatalogItem, enableCatalogItem, listCatalogItemAccounts, listCatalogItemTools, listCatalogProvider, removeCatalogItemAccount, selectCatalogProvider, updateCatalogItemTools, verifyCatalogItem } from "../src/agentPluginClient.js";

test("localhost catalog status reads the saved provider without exposing a key", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ provider: "composio", connected: true, apiKeyMask: "ak_••••••••1234" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const result = await catalogProviderStatus();
    assert.equal(request.path, "/api/plugins/catalog-provider");
    assert.equal(result.apiKeyMask, "ak_••••••••1234");
    assert.equal(result.connected, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost catalog provider selection posts only the provider id", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ provider: "composio", connected: false, apiKeyMask: null }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const result = await selectCatalogProvider({ provider: "composio" });
    assert.equal(request.path, "/api/plugins/catalog-provider");
    assert.equal(request.options.method, "POST");
    assert.deepEqual(JSON.parse(request.options.body), { provider: "composio" });
    assert.equal(result.provider, "composio");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost catalog configure posts the key only to the configure endpoint", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ provider: "composio", connected: true, apiKeyMask: "ak_••••••••9999" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await configureCatalogProvider({ provider: "composio", apiKey: "ak_live_9999" });
    assert.equal(request.path, "/api/plugins/catalog-provider/configure");
    assert.deepEqual(JSON.parse(request.options.body), { provider: "composio", apiKey: "ak_live_9999" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost catalog listing sends provider and query as search params", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return new Response(JSON.stringify({ provider: "composio", items: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await listCatalogProvider({ provider: "composio", query: "gmail" });
    assert.equal(request.path, "/api/plugins/catalog-provider/items?provider=composio&q=gmail");
    assert.equal(request.options?.method || "GET", "GET");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost catalog enable verify and disable post the toolkit slug", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (path, options) => {
    requests.push({ path, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ provider: "composio", enable: { status: "on", slug: "gmail" } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await enableCatalogItem({ slug: "gmail", name: "Gmail", authMode: "OAuth" });
    await verifyCatalogItem({ slug: "gmail", connectedAccountId: "ca_1" });
    await disableCatalogItem({ slug: "gmail" });
    assert.deepEqual(requests.map((item) => item.path), [
      "/api/plugins/catalog-provider/enable",
      "/api/plugins/catalog-provider/verify",
      "/api/plugins/catalog-provider/disable",
    ]);
    assert.equal(requests[0].body.slug, "gmail");
    assert.equal(requests[1].body.connectedAccountId, "ca_1");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost catalog tools list and update the selected toolkit", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (path, options = {}) => {
    requests.push({ path, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
    return new Response(JSON.stringify({ tools: [{ slug: "GMAIL_CREATE_DRAFT", name: "Create draft", enabled: true }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await listCatalogItemTools({ slug: "gmail" });
    await updateCatalogItemTools({ slug: "gmail", disabledToolSlugs: ["GMAIL_SEND_MESSAGE"] });
    assert.equal(requests[0].path, "/api/plugins/catalog-provider/tools?slug=gmail");
    assert.equal(requests[1].path, "/api/plugins/catalog-provider/tools");
    assert.deepEqual(requests[1].body.disabledToolSlugs, ["GMAIL_SEND_MESSAGE"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("localhost catalog accounts list and remove the selected inbox", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (path, options = {}) => {
    requests.push({ path, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
    return new Response(JSON.stringify({ accounts: [{ id: "ca_1", label: "work@example.com" }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await listCatalogItemAccounts({ slug: "gmail" });
    await removeCatalogItemAccount({ slug: "gmail", connectedAccountId: "ca_2" });
    assert.equal(requests[0].path, "/api/plugins/catalog-provider/accounts?slug=gmail");
    assert.equal(requests[1].path, "/api/plugins/catalog-provider/accounts/remove");
    assert.deepEqual(requests[1].body, { slug: "gmail", connectedAccountId: "ca_2" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
