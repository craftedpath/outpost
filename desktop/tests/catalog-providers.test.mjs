import assert from "node:assert/strict";
import test from "node:test";
import {
  catalogProviderDefinition,
  filterCatalogItems,
  maskedCatalogApiKey,
  normalizeCatalogItem,
  normalizeCatalogProvider,
} from "../electron/plugins/catalog-providers.mjs";

test("catalog providers stay first-party and mask saved keys", () => {
  assert.equal(normalizeCatalogProvider("Composio"), "composio");
  assert.equal(normalizeCatalogProvider("missing"), "none");
  assert.equal(normalizeCatalogProvider("nango"), "none");
  assert.equal(catalogProviderDefinition("composio").label, "Composio");
  assert.equal(maskedCatalogApiKey("composio", "ak_live_abcd1234"), "ak_••••••••1234");
  assert.equal(maskedCatalogApiKey("nango", "secret-9876"), null);
  assert.equal(maskedCatalogApiKey("none", "secret"), null);
});

test("Composio catalog rows normalize for in-app search", () => {
  const composio = normalizeCatalogItem("composio", {
    slug: "gmail",
    name: "Gmail",
    no_auth: false,
    auth_schemes: ["OAUTH2"],
    meta: {
      description: "Read and send email",
      logo: "https://example.com/gmail.png",
      categories: [{ name: "communication" }],
      tools_count: 42,
    },
  });
  assert.equal(composio.id, "composio:gmail");
  assert.equal(composio.authMode, "OAuth");
  assert.equal(composio.toolCount, 42);
  assert.deepEqual(composio.categories, ["communication"]);
  assert.equal(normalizeCatalogItem("nango", { name: "google-drive" }), null);

  const slack = normalizeCatalogItem("composio", {
    slug: "slack",
    name: "Slack",
    auth_schemes: ["OAUTH2"],
    meta: { description: "Workspace chat", categories: [{ name: "communication" }] },
  });
  assert.deepEqual(filterCatalogItems([composio, slack], "gmail").map((item) => item.id), ["composio:gmail"]);
  assert.deepEqual(filterCatalogItems([composio, slack], "oauth").map((item) => item.slug), ["gmail", "slack"]);
});

test("Composio catalog requests send the API key and filter search locally", async () => {
  const { fetchComposioCatalog } = await import("../electron/plugins/catalog-providers.mjs");
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url: String(url), options };
    return new Response(JSON.stringify({
      items: [
        { slug: "gmail", name: "Gmail", auth_schemes: ["OAUTH2"], meta: { tools_count: 3 } },
        { slug: "notion", name: "Notion", auth_schemes: ["OAUTH2"], meta: { description: "Notes" } },
      ],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const items = await fetchComposioCatalog("ak_test_key", { query: "not", limit: 20 });
    assert.deepEqual(items.map((item) => item.slug), ["notion"]);
    assert.match(request.url, /toolkits/);
    assert.equal(request.url.includes("search="), false);
    assert.equal(request.options.headers["x-api-key"], "ak_test_key");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
