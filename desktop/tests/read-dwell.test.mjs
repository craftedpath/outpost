import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { isReadingInteraction, READ_DWELL_MS, startFocusedCountdown } from "../src/readDwell.js";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("a thread counts as read after 1.5 seconds", () => {
  assert.equal(READ_DWELL_MS, 1500);
});

test("the countdown runs only while the window has focus, and pauses on blur", async () => {
  const target = new EventTarget();
  let focused = true;
  let clock = 0;
  let done = 0;
  startFocusedCountdown({ ms: 40, onDone: () => { done += 1; }, hasFocus: () => focused, target, now: () => clock });
  clock = 30;
  focused = false;
  target.dispatchEvent(new Event("blur"));
  await wait(60);
  assert.equal(done, 0, "paused while the window is in the background");
  focused = true;
  target.dispatchEvent(new Event("focus"));
  await wait(30);
  assert.equal(done, 1, "resumes with the 10ms that were left");
});

test("leaving before the countdown ends leaves the thread unread", async () => {
  let done = 0;
  const cancel = startFocusedCountdown({ ms: 20, onDone: () => { done += 1; }, hasFocus: () => true, target: new EventTarget() });
  cancel();
  await wait(40);
  assert.equal(done, 0);
});

test("a window in the background does not start the countdown until focus", async () => {
  const target = new EventTarget();
  let focused = false;
  let done = 0;
  startFocusedCountdown({ ms: 10, onDone: () => { done += 1; }, hasFocus: () => focused, target });
  await wait(30);
  assert.equal(done, 0);
  focused = true;
  target.dispatchEvent(new Event("focus"));
  await wait(30);
  assert.equal(done, 1);
});

test("plain keys and clicks count as reading; Cmd and Ctrl shortcuts do not", () => {
  assert.equal(isReadingInteraction({ type: "pointerdown" }), true);
  assert.equal(isReadingInteraction({ type: "wheel" }), true);
  assert.equal(isReadingInteraction({ type: "keydown", key: "a" }), true);
  assert.equal(isReadingInteraction({ type: "keydown", key: "ArrowRight", metaKey: true }), false);
  assert.equal(isReadingInteraction({ type: "keydown", key: "1", ctrlKey: true }), false);
});

test("the app reads a thread on dwell or interaction, not on open", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /useReadDwell\(readPendingKey, commitThreadRead\);/);
  assert.match(app, /if \(!conversationHasUnread\(conversation, null\)\) \{/, "a thread with nothing unread settles at once");
  assert.match(app, /if \(readSettledKeyRef\.current === readVisitKey\) \{\s+markOpenConversationRead\(selectedId\);/, "replies that arrive after the visit counted are read on arrival");
  assert.match(app, /const readExemptId = viewingAgentWorkspace && !readPendingKey \? selected\?\.id \|\| null : null;/, "the open thread stays unread in lists until its visit counts");
  assert.match(app, /onWheel=\{readOnInteraction\} onPointerDown=\{readOnInteraction\} onKeyDown=\{readOnInteraction\}/);
  assert.match(app, /<div className="composer-dock" onPointerDownCapture=\{readOnInteraction\} onKeyDownCapture=\{readOnInteraction\}>/);
  assert.match(app, /updateBot\(botId, \(current\) => openParkedChat\(current, parkedId, \{ id: outgoingId \}\)\);/, "reopening a parked thread does not read it");
  assert.doesNotMatch(app, /markConversationRead\(openParkedChat\(/);
  assert.match(app, /markOpenConversationRead\(key\.slice\(0, key\.indexOf\(":"\)\), \{ clearHeld: true \}\);/, "a counted visit clears Mark as unread too");
  assert.match(app, /if \(!conversation \|\| \(conversation\.holdUnread && !clearHeld\)\) return current;/, "replies arriving later leave a thread marked unread alone");
});
