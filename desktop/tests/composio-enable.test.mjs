import assert from "node:assert/strict";
import test from "node:test";
import {
  COMPOSIO_MAX_ACCOUNTS_PER_TOOLKIT,
  COMPOSIO_SOURCE,
  composioAccountIds,
  composioConnectorPayload,
  composioMcpId,
  composioSessionAccountConfig,
  composioSessionToolConfig,
  finishComposioEnable,
  listComposioToolkitAccounts,
  listComposioToolkitTools,
  markCatalogItemsEnabled,
  normalizeComposioAccount,
  normalizeComposioTool,
  startComposioEnable,
  updateComposioToolkitTools,
  withToolEnablement,
} from "../electron/plugins/composio-enable.mjs";

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

test("composio MCP ids stay stable per toolkit", () => {
  assert.equal(composioMcpId("Gmail"), "orbit:composio:gmail");
  assert.equal(COMPOSIO_SOURCE.id, "composio");
});

test("startComposioEnable reuses an active connected account", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const path = String(url);
    if (path.includes("/connected_accounts?")) return json({ items: [{ id: "ca_1", status: "ACTIVE" }] });
    throw new Error(`unexpected ${path}`);
  };
  try {
    const started = await startComposioEnable("ak_test", { slug: "gmail", name: "Gmail" });
    assert.equal(started.status, "ready");
    assert.equal(started.connectedAccountId, "ca_1");
    assert.deepEqual(started.connectedAccountIds, ["ca_1"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("startComposioEnable treats no-auth toolkits as ready", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const path = String(url);
    if (path.includes("/connected_accounts?")) return json({ items: [] });
    throw new Error(`unexpected ${path}`);
  };
  try {
    const started = await startComposioEnable("ak_test", { slug: "hackernews", name: "Hacker News", authMode: "No auth" });
    assert.equal(started.status, "ready");
    assert.equal(started.connectedAccountId, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("startComposioEnable opens a managed auth link when needed", async () => {
  const originalFetch = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = async (url, options = {}) => {
    const path = String(url);
    if (options.body) bodies.push({ path, body: JSON.parse(options.body) });
    if (path.includes("/connected_accounts?")) return json({ items: [] });
    if (path.includes("/auth_configs?")) return json({ items: [] });
    if (path.endsWith("/auth_configs")) return json({ auth_config: { id: "ac_1" } });
    if (path.endsWith("/connected_accounts/link")) return json({ redirect_url: "https://connect.composio.dev/link/x", connected_account_id: "ca_new" });
    throw new Error(`unexpected ${path}`);
  };
  try {
    const started = await startComposioEnable("ak_test", { slug: "gmail", name: "Gmail" });
    assert.equal(started.status, "needs_auth");
    assert.equal(started.redirectUrl, "https://connect.composio.dev/link/x");
    assert.equal(started.connectedAccountId, "ca_new");
    assert.equal(bodies.at(-1).body.user_id, "orbit");
    assert.equal(bodies.at(-1).body.auth_config_id, "ac_1");
    assert.equal(bodies.at(-1).body.allow_multiple, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("finishComposioEnable waits until the account is active then attaches a scoped session", async () => {
  const originalFetch = globalThis.fetch;
  let accountReads = 0;
  let sessionBody;
  globalThis.fetch = async (url, options = {}) => {
    const path = String(url);
    if (path.includes("/connected_accounts/ca_new")) {
      accountReads += 1;
      return json({ status: accountReads === 1 ? "INITIATED" : "ACTIVE" });
    }
    if (path.endsWith("/tool_router/session")) {
      sessionBody = JSON.parse(options.body);
      return json({ session_id: "sess_1", mcp: { url: "https://mcp.composio.dev/s/1" } });
    }
    throw new Error(`unexpected ${path}`);
  };
  try {
    const pending = await finishComposioEnable("ak_test", { slug: "gmail", connectedAccountId: "ca_new" });
    assert.equal(pending.status, "pending");
    const on = await finishComposioEnable("ak_test", { slug: "gmail", name: "Gmail", connectedAccountId: "ca_new" });
    assert.equal(on.status, "on");
    assert.equal(on.url, "https://mcp.composio.dev/s/1");
    assert.equal(on.sessionId, "sess_1");
    assert.deepEqual(sessionBody.toolkits.enable, ["gmail"]);
    assert.equal(sessionBody.manage_connections.enable, false);
    assert.equal(sessionBody.workbench.enable, false);
    assert.deepEqual(sessionBody.connected_accounts.gmail, ["ca_new"]);
    assert.equal(sessionBody.multi_account, undefined);
    assert.deepEqual(on.connectedAccountIds, ["ca_new"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("finishComposioEnable retries the session without preload if Composio rejects it", async () => {
  const originalFetch = globalThis.fetch;
  let sessionCalls = 0;
  globalThis.fetch = async (url, options = {}) => {
    const path = String(url);
    if (path.endsWith("/tool_router/session")) {
      sessionCalls += 1;
      if (sessionCalls === 1) return json({ error: { message: "preload is not supported" } }, 400);
      return json({ session_id: "sess_2", mcp: { url: "https://mcp.composio.dev/s/2" } });
    }
    throw new Error(`unexpected ${path}`);
  };
  try {
    const on = await finishComposioEnable("ak_test", { slug: "hackernews", name: "Hacker News" });
    assert.equal(on.status, "on");
    assert.equal(on.url, "https://mcp.composio.dev/s/2");
    assert.equal(sessionCalls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Composio toolkit tools can be listed and disabled on the session", async () => {
  const originalFetch = globalThis.fetch;
  let patchBody;
  globalThis.fetch = async (url, options = {}) => {
    const path = String(url);
    if (path.includes("/tools?")) {
      return json({
        items: [
          { slug: "GMAIL_CREATE_DRAFT", name: "Create draft" },
          { slug: "GMAIL_SEND_MESSAGE", name: "Send message" },
        ],
      });
    }
    if (path.includes("/tool_router/session/") && options.method === "PATCH") {
      patchBody = JSON.parse(options.body);
      return json({ session_id: "sess_1", mcp: { url: "https://mcp.composio.dev/s/1" } });
    }
    throw new Error(`unexpected ${path}`);
  };
  try {
    const tools = await listComposioToolkitTools("ak_test", "gmail");
    assert.deepEqual(tools.map((item) => item.name), ["Create draft", "Send message"]);
    assert.deepEqual(withToolEnablement(tools, ["GMAIL_SEND_MESSAGE"]).map((item) => item.enabled), [true, false]);
    assert.deepEqual(composioSessionToolConfig("gmail", ["GMAIL_SEND_MESSAGE"]), {
      tools: { gmail: { disable: ["GMAIL_SEND_MESSAGE"] } },
    });
    await updateComposioToolkitTools("ak_test", {
      slug: "gmail",
      sessionId: "sess_1",
      disabledToolSlugs: ["GMAIL_SEND_MESSAGE"],
    });
    assert.deepEqual(patchBody.tools.gmail.disable, ["GMAIL_SEND_MESSAGE"]);
    assert.equal(normalizeComposioTool({ slug: "GMAIL_REPLY" }).name, "Gmail Reply");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("markCatalogItemsEnabled only turns on verified Composio records", () => {
  const items = markCatalogItemsEnabled(
    [{ slug: "gmail", name: "Gmail" }, { slug: "slack", name: "Slack" }],
    [{ source: COMPOSIO_SOURCE, toolkit: "gmail" }, { source: { id: "other" }, toolkit: "slack" }],
  );
  assert.equal(items[0].enabled, true);
  assert.equal(items[1].enabled, false);
});

test("startComposioEnable reuses every active connected account", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const path = String(url);
    if (path.includes("/connected_accounts?")) {
      return json({ items: [{ id: "ca_1", status: "ACTIVE" }, { id: "ca_2", status: "ACTIVE" }, { id: "ca_old", status: "EXPIRED" }] });
    }
    throw new Error(`unexpected ${path}`);
  };
  try {
    const started = await startComposioEnable("ak_test", { slug: "gmail", name: "Gmail" });
    assert.equal(started.status, "ready");
    assert.deepEqual(started.connectedAccountIds, ["ca_1", "ca_2"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("startComposioEnable requests another Gmail account with allow_multiple", async () => {
  const originalFetch = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = async (url, options = {}) => {
    const path = String(url);
    if (options.body) bodies.push(JSON.parse(options.body));
    if (path.includes("/connected_accounts?")) return json({ items: [{ id: "ca_1", status: "ACTIVE" }] });
    if (path.includes("/auth_configs?")) return json({ items: [{ id: "ac_1", toolkit: { slug: "gmail" } }] });
    if (path.endsWith("/connected_accounts/link")) return json({ redirect_url: "https://connect.composio.dev/link/y", connected_account_id: "ca_2" });
    throw new Error(`unexpected ${path}`);
  };
  try {
    const started = await startComposioEnable("ak_test", { slug: "gmail", name: "Gmail", addAccount: true, attachedCount: 1 });
    assert.equal(started.status, "needs_auth");
    assert.equal(started.connectedAccountId, "ca_2");
    assert.equal(bodies.at(-1).allow_multiple, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("startComposioEnable refuses a sixth attached account", async () => {
  await assert.rejects(
    () => startComposioEnable("ak_test", { slug: "gmail", addAccount: true, attachedCount: COMPOSIO_MAX_ACCOUNTS_PER_TOOLKIT }),
    /maximum number of accounts/,
  );
});

test("multi-account sessions pin every inbox and require an explicit pick", async () => {
  const originalFetch = globalThis.fetch;
  let sessionBody;
  globalThis.fetch = async (url, options = {}) => {
    const path = String(url);
    if (path.includes("/connected_accounts/ca_2")) return json({ status: "ACTIVE" });
    if (path.endsWith("/tool_router/session")) {
      sessionBody = JSON.parse(options.body);
      return json({ session_id: "sess_multi", mcp: { url: "https://mcp.composio.dev/s/m" } });
    }
    throw new Error(`unexpected ${path}`);
  };
  try {
    const on = await finishComposioEnable("ak_test", {
      slug: "gmail",
      name: "Gmail",
      connectedAccountId: "ca_2",
      connectedAccountIds: ["ca_1", "ca_2"],
    });
    assert.equal(on.status, "on");
    assert.deepEqual(on.connectedAccountIds, ["ca_1", "ca_2"]);
    assert.deepEqual(sessionBody.connected_accounts.gmail, ["ca_1", "ca_2"]);
    assert.equal(sessionBody.multi_account.enable, true);
    assert.equal(sessionBody.multi_account.require_explicit_selection, true);
    assert.equal(sessionBody.multi_account.max_accounts_per_toolkit, COMPOSIO_MAX_ACCOUNTS_PER_TOOLKIT);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("connected account labels prefer alias then email then word id", () => {
  assert.equal(normalizeComposioAccount({
    id: "ca_1",
    alias: "work-gmail",
    data: { email: "work@example.com" },
    status: "ACTIVE",
  }).label, "work-gmail");
  assert.equal(normalizeComposioAccount({
    id: "ca_2",
    word_id: "gmail_red-castle",
    state: { val: { email: "home@example.com" } },
    status: "ACTIVE",
  }).label, "home@example.com");
  assert.equal(normalizeComposioAccount({
    id: "ca_3",
    word_id: "gmail_red-castle",
    status: "ACTIVE",
  }).label, "red castle");
  assert.deepEqual(composioAccountIds({ connectedAccountId: "ca_1" }, ["ca_1", "ca_2"]), ["ca_1", "ca_2"]);
  assert.deepEqual(composioSessionAccountConfig("gmail", ["ca_1"]).connected_accounts.gmail, ["ca_1"]);
  assert.equal(composioSessionAccountConfig("gmail", ["ca_1"]).multi_account, undefined);
});

test("composio connector payload keeps an explicit account list after a remove", () => {
  const stored = composioConnectorPayload(
    { slug: "gmail", name: "Gmail", url: "https://mcp.composio.dev/s/2", sessionId: "sess_2", connectedAccountIds: ["ca_2"] },
    {},
    { toolkit: "gmail", connectedAccountIds: ["ca_1", "ca_2"], connectedAccountId: "ca_1" },
  );
  assert.deepEqual(stored.connectedAccountIds, ["ca_2"]);
  assert.equal(stored.connectedAccountId, "ca_2");
});

test("listComposioToolkitAccounts returns attached inboxes in saved order", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const path = String(url);
    if (path.includes("/connected_accounts?")) {
      return json({
        items: [
          { id: "ca_2", alias: "home", status: "ACTIVE", data: { email: "home@example.com" } },
          { id: "ca_1", alias: "work", status: "ACTIVE", data: { email: "work@example.com" } },
        ],
      });
    }
    throw new Error(`unexpected ${path}`);
  };
  try {
    const accounts = await listComposioToolkitAccounts("ak_test", "gmail", ["ca_1", "ca_2"]);
    assert.deepEqual(accounts.map((item) => item.id), ["ca_1", "ca_2"]);
    assert.equal(accounts[0].label, "work");
    assert.equal(accounts[1].email, "home@example.com");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
