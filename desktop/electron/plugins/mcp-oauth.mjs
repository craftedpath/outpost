import { APP_SLUG } from "../../src/appIdentity.js";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

let mcpOAuthSdkPromise = null;
let UnauthorizedErrorClass = null;
function loadMcpOAuthSdk() {
  return (mcpOAuthSdkPromise ??= Promise.all([
    import("@modelcontextprotocol/sdk/client/index.js"),
    import("@modelcontextprotocol/sdk/client/streamableHttp.js"),
    import("@modelcontextprotocol/sdk/client/auth.js"),
  ]).then(([{ Client }, { StreamableHTTPClientTransport }, { UnauthorizedError }]) => {
    UnauthorizedErrorClass = UnauthorizedError;
    return { Client, StreamableHTTPClientTransport, UnauthorizedError };
  }));
}

const DEFAULT_AUTHORIZE_TIMEOUT_MS = 2 * 60 * 1000;
const CONNECT_TIMEOUT_MS = 20_000;

function randomState() {
  return randomBytes(16).toString("hex");
}

function persistedOauthState(state = {}) {
  return {
    ...(state.clientInformation ? { clientInformation: state.clientInformation } : {}),
    ...(state.tokens ? { tokens: state.tokens } : {}),
    ...(state.discoveryState ? { discoveryState: state.discoveryState } : {}),
  };
}

export function parseStoredOauthState(value) {
  if (!value) return null;
  if (typeof value === "object") {
    return Object.keys(persistedOauthState(value)).length ? persistedOauthState(value) : null;
  }
  try {
    return parseStoredOauthState(JSON.parse(value));
  } catch {
    return null;
  }
}

export function isMcpAuthRequired(error) {
  if (!error) return false;
  if (error.code === "MCP_AUTH_REQUIRED" || error.code === 401) return true;
  if (error.name === "UnauthorizedError" || (UnauthorizedErrorClass && error instanceof UnauthorizedErrorClass)) return true;
  return /\b401\b|unauthori[sz]ed|invalid_token|authentication required/i.test(String(error.message || ""));
}

export function isMcpRouteMissing(error) {
  if (!error) return false;
  if (error.code === 404) return true;
  return /could not be found|\b404\b/i.test(String(error.message || ""));
}

export function friendlyMcpConnectError(error, definition = {}) {
  const name = definition.displayName || definition.name || "This connector";
  if (isMcpAuthRequired(error)) return mcpAuthRequiredError(definition);
  if (isMcpRouteMissing(error)) {
    return new Error(`${name} isn't reachable at that URL. The server has no MCP route there.`);
  }
  const message = String(error?.message || "MCP server verification failed.");
  if (/Streamable HTTP error:/i.test(message)) {
    return new Error(`${name} could not connect. ${message.replace(/^Streamable HTTP error:\s*/i, "")}`);
  }
  return error instanceof Error ? error : new Error(message);
}

export function mcpAuthRequiredError(definition = {}) {
  const name = definition.displayName || definition.name || "this connector";
  const error = new Error(`Sign in to ${name} in this chat to continue.`);
  error.code = "MCP_AUTH_REQUIRED";
  error.mcpId = definition.id;
  error.mcpName = definition.name;
  error.displayName = name;
  error.url = definition.url;
  return error;
}

export function mcpAuthRequestFromDefinition(definition = {}) {
  const name = definition.displayName || definition.name || "this connector";
  return {
    mcpId: definition.id,
    name: definition.name,
    displayName: name,
    reason: `Sign in to ${name} to continue.`,
    url: definition.url || "",
    needsOauth: true,
    found: true,
    needsUrl: !definition.url,
    mode: "update",
  };
}

export function mcpDefinitionsNeedingOauth(definitions = []) {
  return (Array.isArray(definitions) ? definitions : []).filter((definition) => (
    definition
    && definition.transport !== "stdio"
    && definition.needsOauth
    && !definition.oauth?.tokens?.access_token
  ));
}

function oauthConnectError(error) {
  const message = String(error?.message || "Sign-in failed.");
  if (/register|client.?id|dynamic client/i.test(message)) {
    return "This connector did not accept Outpost as an OAuth client. Try again, or ask for a different sign-in method.";
  }
  if (isMcpAuthRequired(error) && !/timed out|timeout/i.test(message)) {
    return "This connector needs a browser sign-in. Use the card in this chat.";
  }
  return message;
}

export function createMcpOAuthProvider({
  redirectUrl,
  state = {},
  persist,
  onRedirect,
  onState,
} = {}) {
  const snapshot = {
    clientInformation: state.clientInformation || null,
    tokens: state.tokens || null,
    codeVerifier: state.codeVerifier || "",
    discoveryState: state.discoveryState || null,
    oauthState: state.oauthState || randomState(),
  };

  async function write() {
    await persist?.(persistedOauthState(snapshot));
  }

  return {
    get redirectUrl() {
      return redirectUrl;
    },
    get clientMetadata() {
      return {
        client_name: "Outpost",
        redirect_uris: [String(redirectUrl)],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      };
    },
    state() {
      onState?.(snapshot.oauthState);
      return snapshot.oauthState;
    },
    clientInformation() {
      return snapshot.clientInformation || undefined;
    },
    async saveClientInformation(clientInformation) {
      snapshot.clientInformation = clientInformation;
      await write();
    },
    tokens() {
      return snapshot.tokens || undefined;
    },
    async saveTokens(tokens) {
      snapshot.tokens = tokens;
      snapshot.codeVerifier = "";
      await write();
    },
    async redirectToAuthorization(authorizationUrl) {
      await onRedirect?.(authorizationUrl);
    },
    async saveCodeVerifier(codeVerifier) {
      snapshot.codeVerifier = codeVerifier;
    },
    codeVerifier() {
      if (!snapshot.codeVerifier) throw new Error("Missing the sign-in verifier. Try Sign in again.");
      return snapshot.codeVerifier;
    },
    async saveDiscoveryState(discoveryState) {
      snapshot.discoveryState = discoveryState;
      await write();
    },
    discoveryState() {
      return snapshot.discoveryState || undefined;
    },
    async invalidateCredentials(scope) {
      if (scope === "all" || scope === "client") snapshot.clientInformation = null;
      if (scope === "all" || scope === "tokens") snapshot.tokens = null;
      if (scope === "all" || scope === "verifier") snapshot.codeVerifier = "";
      if (scope === "all" || scope === "discovery") snapshot.discoveryState = null;
      await write();
    },
    snapshot() {
      return persistedOauthState(snapshot);
    },
  };
}

function writeCallbackPage(response, status, title, body) {
  response.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  response.end(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><p>${body}</p></body></html>`);
}

export function createMcpOAuthCallbackServer({ timeoutMs = DEFAULT_AUTHORIZE_TIMEOUT_MS } = {}) {
  let resolveCode;
  let rejectCode;
  let settled = false;
  const pending = new Promise((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  let expectedState = "";

  function finish(error, code) {
    if (settled) return;
    settled = true;
    if (error) rejectCode(error);
    else resolveCode(code);
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    if (url.pathname !== "/oauth/callback") {
      writeCallbackPage(response, 404, "Not found", "This page is not part of Outpost sign-in.");
      return;
    }
    const error = url.searchParams.get("error");
    const description = url.searchParams.get("error_description");
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (error) {
      writeCallbackPage(response, 400, "Sign-in failed", "Authorization failed. You can close this tab and return to Outpost.");
      finish(new Error(description || error));
      return;
    }
    if (expectedState && state !== expectedState) {
      writeCallbackPage(response, 400, "Sign-in failed", "Authorization state mismatch. You can close this tab and try again from Outpost.");
      finish(new Error("Authorization state mismatch."));
      return;
    }
    if (!code) {
      writeCallbackPage(response, 400, "Sign-in failed", "No authorization code was returned. You can close this tab and try again from Outpost.");
      finish(new Error("Sign-in did not return an authorization code."));
      return;
    }
    writeCallbackPage(response, 200, "Signed in", "You can return to Outpost.");
    finish(null, code);
  });

  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const timer = setTimeout(() => {
        finish(new Error("Sign-in timed out. Try again from the chat card."));
      }, timeoutMs);
      pending.finally(() => clearTimeout(timer));
      resolve({
        redirectUrl: `http://127.0.0.1:${port}/oauth/callback`,
        setExpectedState(value) {
          expectedState = String(value || "");
        },
        waitForCode: () => pending,
        async close() {
          clearTimeout(timer);
          if (!settled) finish(new Error("Sign-in cancelled."));
          await new Promise((done) => server.close(() => done()));
        },
      });
    });
    server.on("error", reject);
  });
}

async function withTimeout(promise, timeoutMs, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} did not respond in time.`)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function connectWithProvider(url, headers, provider) {
  const { Client, StreamableHTTPClientTransport } = await loadMcpOAuthSdk();
  const client = new Client({ name: APP_SLUG, version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers },
    authProvider: provider,
  });
  try {
    await withTimeout(client.connect(transport), CONNECT_TIMEOUT_MS, "MCP sign-in");
    await client.close();
  } catch (error) {
    await Promise.allSettled([client.close(), transport.close?.()]);
    throw error;
  }
}

export async function authorizeMcpHttp({
  url,
  headers = {},
  state = {},
  persist,
  openAuthorizationUrl,
  timeoutMs = DEFAULT_AUTHORIZE_TIMEOUT_MS,
} = {}) {
  if (!url) throw new Error("Enter the MCP server URL before signing in.");
  if (typeof openAuthorizationUrl !== "function") throw new Error("Outpost could not open the sign-in page.");
  const callback = await createMcpOAuthCallbackServer({ timeoutMs });
  let redirected = false;
  try {
    const provider = createMcpOAuthProvider({
      redirectUrl: callback.redirectUrl,
      state,
      persist,
      onRedirect: async (authorizationUrl) => {
        redirected = true;
        await openAuthorizationUrl(String(authorizationUrl));
      },
      onState: (oauthState) => callback.setExpectedState(oauthState),
    });
    try {
      await connectWithProvider(url, headers, provider);
      return provider.snapshot();
    } catch (error) {
      if (!redirected) throw new Error(oauthConnectError(error));
    }
    const code = await callback.waitForCode();
    if (!code) throw new Error("Sign-in did not return an authorization code.");
    const { StreamableHTTPClientTransport } = await loadMcpOAuthSdk();
    const finishTransport = new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers },
      authProvider: provider,
    });
    try {
      await finishTransport.finishAuth(code);
    } finally {
      await finishTransport.close();
    }
    await connectWithProvider(url, headers, provider);
    return provider.snapshot();
  } finally {
    await callback.close();
  }
}

export function createRuntimeOAuthProvider(definition = {}) {
  const tokens = definition.oauth?.tokens;
  if (!tokens?.access_token) return null;
  return createMcpOAuthProvider({
    redirectUrl: definition.oauth.clientInformation?.redirect_uris?.[0] || "http://127.0.0.1/oauth/callback",
    state: definition.oauth,
    persist: definition.persistOauth,
  });
}
