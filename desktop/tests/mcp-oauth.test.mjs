import assert from "node:assert/strict";
import test from "node:test";
import {
  createMcpOAuthCallbackServer,
  createMcpOAuthProvider,
  friendlyMcpConnectError,
  isMcpAuthRequired,
  isMcpRouteMissing,
  mcpAuthRequiredError,
  mcpDefinitionsNeedingOauth,
  parseStoredOauthState,
} from "../electron/plugins/mcp-oauth.mjs";

test("isMcpAuthRequired detects 401 and Unauthorized errors", () => {
  assert.equal(isMcpAuthRequired({ code: 401, message: "Streamable HTTP error: Error POSTing to endpoint: {}" }), true);
  assert.equal(isMcpAuthRequired({ name: "UnauthorizedError", message: "Unauthorized" }), true);
  assert.equal(isMcpAuthRequired({ code: "MCP_AUTH_REQUIRED" }), true);
  assert.equal(isMcpAuthRequired({ message: "The route mcp/orbitos could not be found." }), false);
  assert.equal(isMcpAuthRequired({ message: "Streamable HTTP error: Error POSTing to endpoint: {\"message\":\"Not Found\"}" }), false);
  assert.equal(isMcpRouteMissing({ code: 404 }), true);
  assert.equal(isMcpRouteMissing({ message: "The route mcp/orbitos could not be found." }), true);
  assert.match(
    friendlyMcpConnectError({ code: 404, message: "The route mcp/orbitos could not be found." }, { name: "outpostOS" }).message,
    /isn't reachable at that URL/,
  );
});

test("parseStoredOauthState keeps tokens and drops empty values", () => {
  assert.equal(parseStoredOauthState(""), null);
  assert.deepEqual(parseStoredOauthState({
    tokens: { access_token: "tok", token_type: "Bearer" },
    codeVerifier: "secret",
  }), {
    tokens: { access_token: "tok", token_type: "Bearer" },
  });
});

test("OAuth provider persists tokens without the PKCE verifier", async () => {
  const writes = [];
  const provider = createMcpOAuthProvider({
    redirectUrl: "http://127.0.0.1:9/oauth/callback",
    persist: async (state) => writes.push(state),
  });
  await provider.saveCodeVerifier("verifier");
  await provider.saveTokens({ access_token: "tok", token_type: "Bearer" });
  assert.equal(writes.at(-1).tokens.access_token, "tok");
  assert.equal(writes.at(-1).codeVerifier, undefined);
  assert.equal(provider.snapshot().tokens.access_token, "tok");
});

test("the localhost callback server returns the authorization code", async () => {
  const callback = await createMcpOAuthCallbackServer({ timeoutMs: 2_000 });
  callback.setExpectedState("state-1");
  const response = await fetch(`${callback.redirectUrl}?code=auth-code&state=state-1`);
  assert.equal(response.status, 200);
  assert.equal(await callback.waitForCode(), "auth-code");
  await callback.close();
});

test("unsigned OAuth connectors are listed until tokens exist", () => {
  const unsigned = {
    id: "orbit:connector:orbitos",
    name: "outpostOS",
    needsOauth: true,
    transport: "http",
    oauth: null,
  };
  assert.equal(mcpDefinitionsNeedingOauth([unsigned])[0].id, unsigned.id);
  assert.deepEqual(mcpDefinitionsNeedingOauth([{
    ...unsigned,
    oauth: { tokens: { access_token: "tok" } },
  }]), []);
  assert.equal(mcpAuthRequiredError(unsigned).code, "MCP_AUTH_REQUIRED");
});
