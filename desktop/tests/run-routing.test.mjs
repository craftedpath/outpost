import assert from "node:assert/strict";
import test from "node:test";
import { canDispatchQueuedRun, hasSelectedMcpCapability, shouldUseComputerRuntime } from "../src/runRouting.js";

test("computer runtime is retired", () => {
  assert.equal(hasSelectedMcpCapability([{ type: "mcp", id: "marketing", name: "marketing_tool" }]), true);
  assert.equal(shouldUseComputerRuntime({ computerConfigured: true }), false);
  assert.equal(shouldUseComputerRuntime({
    computerConfigured: true,
    capabilities: [{ type: "mcp", name: "marketing_tool" }],
  }), false);
});

test("queued runs are not blocked by a retired computer runtime", () => {
  const chatting = [{ id: "director", status: "working", activityRuntime: "tools" }];
  const onComputer = [{ id: "director", status: "working", activityRuntime: "computer" }];
  assert.equal(canDispatchQueuedRun({
    message: { id: "handoff-1", handoff: { id: "h1" } },
    conversations: chatting,
    computerConfigured: true,
  }), true);
  assert.equal(canDispatchQueuedRun({
    message: { id: "desktop-1" },
    conversations: onComputer,
    computerConfigured: true,
  }), true);
});
