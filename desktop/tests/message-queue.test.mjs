import test from "node:test";
import assert from "node:assert/strict";
import { clearVisibleQueue, createQueueHolds, editInQueue, moveToQueueFront, removeFromQueue, visibleQueue } from "../src/messageQueue.js";

const queued = (id, extra = {}) => ({ id, text: id, prompt: id, ...extra });
const thread = () => ({ status: "working", messageQueue: [queued("a"), queued("relay", { internalRelay: true }), queued("b"), queued("c")] });
const ids = (conversation) => conversation.messageQueue.map((message) => message.id);

test("only the user's own messages are visible, and Clear keeps Outpost's turns", () => {
  assert.deepEqual(visibleQueue(thread()).map((message) => message.id), ["a", "b", "c"]);
  assert.deepEqual(visibleQueue({ messageQueue: [queued("x", { handoff: {} }), queued("y", { groupChatId: "g" })] }), []);
  assert.deepEqual(visibleQueue(null), []);
  assert.deepEqual(ids(clearVisibleQueue(thread())), ["relay"]);
});

test("removing, moving and editing leave the rest of the line in place", () => {
  assert.deepEqual(ids(removeFromQueue(thread(), "b")), ["a", "relay", "c"]);
  assert.deepEqual(ids(moveToQueueFront(thread(), "c")), ["c", "a", "relay", "b"]);
  const edited = editInQueue(thread(), "b", "better");
  assert.deepEqual(ids(edited), ["a", "relay", "b", "c"]);
  assert.equal(edited.messageQueue[2].text, "better");
  assert.equal(edited.messageQueue[2].prompt, "better");
});

test("moving an unknown message changes nothing", () => {
  const before = thread();
  assert.equal(moveToQueueFront(before, "gone"), before);
});

test("saving empty text removes the message, as the desktop editor does", () => {
  assert.deepEqual(ids(editInQueue(thread(), "b", "   ")), ["a", "relay", "c"]);
});

test("an edit keeps a message's attached context", () => {
  const conversation = { messageQueue: [{ id: "a", text: "look", prompt: "look\n\n[browser context]", attachments: [{ name: "shot.png" }] }] };
  const [message] = editInQueue(conversation, "a", "look closer").messageQueue;
  assert.equal(message.prompt, "look closer\n\n[browser context]");
  assert.deepEqual(message.attachments, [{ name: "shot.png" }]);
});

function fakeTimers() {
  const pending = new Set();
  return {
    setTimer: (callback) => { const timer = { callback }; pending.add(timer); return timer; },
    clearTimer: (timer) => pending.delete(timer),
    fire: () => { for (const timer of [...pending]) { pending.delete(timer); timer.callback(); } },
    pending,
  };
}

test("a phone's hold lapses without a renewal, so a dropped phone cannot stall the queue", () => {
  const timers = fakeTimers();
  let changes = 0;
  const holds = createQueueHolds({ ...timers, onChange: () => { changes += 1; } });
  holds.hold("a");
  assert.equal(holds.has("a"), true);
  assert.equal(changes, 1);
  timers.fire();
  assert.equal(holds.has("a"), false);
  assert.equal(changes, 2);
});

test("renewing a hold replaces its timer without waking the dispatcher", () => {
  const timers = fakeTimers();
  let changes = 0;
  const holds = createQueueHolds({ ...timers, onChange: () => { changes += 1; } });
  holds.hold("a");
  holds.hold("a");
  assert.equal(timers.pending.size, 1);
  assert.equal(changes, 1);
});

test("releasing a hold wakes the dispatcher once and clears its timer", () => {
  const timers = fakeTimers();
  let changes = 0;
  const holds = createQueueHolds({ ...timers, onChange: () => { changes += 1; } });
  holds.hold("a");
  holds.release("a");
  holds.release("a");
  assert.equal(holds.has("a"), false);
  assert.equal(timers.pending.size, 0);
  assert.equal(changes, 2);
});
