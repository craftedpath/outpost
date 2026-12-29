import assert from "node:assert/strict";
import test from "node:test";
import {
  appendMcpInstallRequest,
  applyMcpInstallResolution,
  buildMcpInstallOutcomeRelay,
  createMcpInstallRequestMessage,
  declinedMcpInstallIds,
  mcpInstallPermissionCopy,
  resolveMcpInstallMessage,
  shouldSuppressRunFailureForMcpAuth,
  skippedMcpIdsForRun,
} from "../src/mcpInstall.js";

test("OAuth connector cards ask the user to sign in in chat", () => {
  const copy = mcpInstallPermissionCopy({
    displayName: "outpostOS",
    needsOauth: true,
  });
  assert.equal(copy.title, "Sign in to outpostOS?");
  assert.equal(copy.approveLabel, "Sign in to outpostOS");
  const message = createMcpInstallRequestMessage({
    id: "mcp-1",
    mcpId: "orbit:connector:orbitos",
    name: "outpostOS",
    displayName: "outpostOS",
    needsOauth: true,
    found: true,
    url: "https://example.com/mcp/orbitos",
  });
  assert.equal(message.needsOauth, true);
  assert.equal(resolveMcpInstallMessage(message, "approved").text, "Signed in to outpostOS");
  assert.match(buildMcpInstallOutcomeRelay({
    confirmationId: "mcp-1",
    displayName: "outpostOS",
    approved: true,
    needsOauth: true,
  }).prompt, /signed in to outpostOS/i);
  assert.equal(shouldSuppressRunFailureForMcpAuth({ reason: "mcp-auth" }, {}), true);
  assert.equal(shouldSuppressRunFailureForMcpAuth({ runId: "run-1" }, { messages: [message] }), true);
  assert.equal(shouldSuppressRunFailureForMcpAuth({ error: "Streamable HTTP error" }, { messages: [] }), false);
});

test("skipping an OAuth connector does not ask again unless the user retries", () => {
  const request = {
    mcpId: "orbit:composio:notion",
    name: "notion",
    displayName: "Notion",
    needsOauth: true,
  };
  const pending = appendMcpInstallRequest({ messages: [] }, request, { id: "mcp-1" });
  const skipped = applyMcpInstallResolution(pending, { messageId: "mcp-1", status: "cancelled" });
  assert.deepEqual(declinedMcpInstallIds(skipped.messages), ["orbit:composio:notion"]);
  assert.deepEqual(skippedMcpIdsForRun(skipped.messages, { capabilities: [] }), ["orbit:composio:notion"]);
  assert.deepEqual(skippedMcpIdsForRun(skipped.messages, {
    capabilities: [{ type: "mcp", id: "orbit:composio:notion", name: "notion" }],
  }), []);
  assert.equal(appendMcpInstallRequest(skipped, request, { id: "mcp-2" }), skipped);
  assert.equal(appendMcpInstallRequest(skipped, request, { id: "mcp-2", retry: true }).messages.at(-1).id, "mcp-2");
});

test("skipping an OAuth connector drops queued repeats for the same server", () => {
  const request = {
    mcpId: "orbit:composio:notion",
    name: "notion",
    displayName: "Notion",
    needsOauth: true,
  };
  const queued = {
    ...appendMcpInstallRequest({ messages: [] }, request, { id: "mcp-1" }),
    mcpInstallQueue: [{ id: "mcp-2", ...request }],
  };
  const skipped = applyMcpInstallResolution(queued, { messageId: "mcp-1", status: "cancelled" });
  assert.equal(skipped.mcpInstallQueue.length, 0);
  assert.equal(skipped.messages.filter((message) => message.installStatus === "pending").length, 0);
  assert.equal(skipped.messages.at(-1).text, "Skipped Notion");
});
