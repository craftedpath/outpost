import assert from "node:assert/strict";
import test from "node:test";
import { createPiEventAdapter, piImageParts } from "../electron/ai/pi-events.mjs";

test("Pi image parts use data and mimeType", () => {
  assert.deepEqual(piImageParts([{ dataUrl: "data:image/png;base64,c2NyZWVu", mimeType: "image/png" }]), [
    { type: "image", data: "c2NyZWVu", mimeType: "image/png" },
  ]);
  assert.deepEqual(piImageParts([]), []);
});

test("Pi text deltas accumulate and tool rounds keep earlier text", () => {
  const events = [];
  const adapter = createPiEventAdapter({ onEvent: (event) => events.push(event) });
  adapter.handle({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "First" } });
  adapter.handle({
    type: "tool_execution_start",
    toolCallId: "bash-1",
    toolName: "bash",
    args: { command: "ls" },
  });
  adapter.handle({
    type: "tool_execution_end",
    toolCallId: "bash-1",
    toolName: "bash",
    args: { command: "ls" },
  });
  adapter.handle({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: " pass" } });
  adapter.handle({
    type: "agent_end",
    messages: [{ role: "assistant", content: [{ type: "text", text: "First pass" }] }],
  });
  assert.equal(adapter.text(), "First pass");
  const messages = events.filter((event) => event.type === "agent.message");
  assert.equal(messages[0].text, "First");
  assert.equal(messages.at(-1).text, "First pass");
  assert.ok(events.some((event) => event.type === "activity" && event.activity.kind === "command"));
});

test("Pi preserves token bytes, repeated tokens, and separate assistant rounds", () => {
  const adapter = createPiEventAdapter();
  const delta = (text) => adapter.handle({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: text } });
  adapter.handle({ type: "message_start", message: { role: "assistant" } });
  for (const chunk of ["https", "://", "example", ".com", "/api", "/user", "/1", "\n", "ha", "ha"]) delta(chunk);
  const first = "https://example.com/api/user/1\nhaha";
  assert.equal(adapter.text(), first);
  adapter.handle({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: first }] } });
  adapter.handle({ type: "message_start", message: { role: "assistant" } });
  for (const chunk of ['item.status === "', 're', 'jected', '"']) delta(chunk);
  const last = 'item.status === "rejected"';
  adapter.handle({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: last }] } });
  adapter.handle({ type: "agent_end", messages: [{ role: "assistant", content: [{ type: "text", text: last }] }] });
  assert.equal(adapter.text(), `${first}\n\n${last}`);
});

test("native refusals remain failed in Pi activity", () => {
  const events = [];
  const adapter = createPiEventAdapter({ onEvent: (event) => events.push(event) });
  adapter.handle({ type: "tool_execution_end", toolCallId: "cua-1", toolName: "cua_press_key", result: { details: { activity: { type: "browser", title: "Cua browser", status: "failed" } } } });
  assert.equal(events[0].activity.status, "failed");
  assert.equal(events[0].activity.label, "Cua browser");
});
