import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { awaitingInputNotification, completedWorkNotification, failedWorkNotification, notificationDelivery } from "../src/completionNotification.js";

const preferences = { notifyCompleted: true };
const conversation = { name: "Outpost", notifications: true };

test("completed work uses the completion notification preference and response", () => {
  assert.deepEqual(completedWorkNotification({
    conversation,
    message: { id: "request-1" },
    preferences,
    response: "  Finished the project update.  ",
  }), {
    title: "Outpost finished work",
    body: "Finished the project update.",
  });
});

test("completion notifications respect preferences and notification categories", () => {
  assert.equal(completedWorkNotification({ conversation, message: {}, preferences: { notifyCompleted: false } }), null);
  assert.deepEqual(completedWorkNotification({ conversation: { ...conversation, notifications: false }, message: {}, preferences }), {
    title: "Outpost finished work",
  }, "the global app preference controls alerts instead of stale per-conversation settings");
  assert.equal(completedWorkNotification({ conversation, message: { routine: {} }, preferences }), null);
  assert.equal(completedWorkNotification({ conversation, message: { handoff: {} }, preferences }), null);
  assert.equal(completedWorkNotification({ conversation, message: { internalRelay: true }, preferences }), null);
  assert.deepEqual(completedWorkNotification({ conversation, message: {}, preferences, response: "" }), {
    title: "Outpost finished work",
  });
});

test("approval and input requests notify under the needs-input preference", () => {
  assert.deepEqual(awaitingInputNotification({
    conversation,
    question: "  Allow \"write\" on /tmp/test.txt?\n It writes outside the working folder.  ",
    approval: true,
    preferences: { notifyNeedsInput: true },
  }), {
    title: "Outpost needs approval",
    body: "Allow \"write\" on /tmp/test.txt? It writes outside the working folder.",
  });
  assert.deepEqual(awaitingInputNotification({ conversation, preferences: { notifyNeedsInput: true } }), { title: "Outpost needs input" });
  assert.equal(awaitingInputNotification({ conversation, approval: true, preferences: { notifyNeedsInput: false } }), null);
});

test("failed runs notify under the needs-input preference and skip internal messages", () => {
  assert.deepEqual(failedWorkNotification({
    conversation,
    message: { id: "request-1" },
    error: "  Provider timed out.\nTry again.  ",
    preferences: { notifyNeedsInput: true },
  }), {
    title: "Outpost failed",
    body: "Provider timed out. Try again.",
  });
  assert.deepEqual(failedWorkNotification({
    conversation,
    message: {},
    error: "",
    preferences: { notifyNeedsInput: true },
  }), { title: "Outpost failed" });
  assert.equal(failedWorkNotification({ conversation, message: {}, error: "Boom", preferences: { notifyNeedsInput: false } }), null);
  assert.equal(failedWorkNotification({ conversation, message: { handoff: {} }, error: "Boom", preferences: { notifyNeedsInput: true } }), null);
  assert.equal(failedWorkNotification({ conversation, message: { internalRelay: true }, error: "Boom", preferences: { notifyNeedsInput: true } }), null);
});

test("notificationDelivery suppresses active-thread alerts, toasts other threads while focused, and alerts OS when unfocused", () => {
  assert.equal(notificationDelivery({ focused: true, viewingTarget: true }), "none");
  assert.equal(notificationDelivery({ focused: true, viewingTarget: false }), "toast");
  assert.equal(notificationDelivery({ focused: false, viewingTarget: true }), "desktop");
  assert.equal(notificationDelivery({ focused: false, viewingTarget: false }), "desktop");
});

test("the app sends focus-aware notifications for completions, input, approvals, and failures", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /completedWorkNotification\(\{[\s\S]*preferences: preferencesRef\.current[\s\S]*\}\)/);
  assert.match(app, /if \(notification\) deliverNotification\(notification\.title, notification\.body, completionTarget\)/);
  assert.match(app, /if \(preferencesRef\.current\.notifyNeedsInput && !pendingChoice\.livePermission\) \{\s*notifyChoicePrompt/);
  assert.match(app, /if \(event\.type === "tool\.permission"\) \{\s*const notification = awaitingInputNotification\(\{[\s\S]*?approval: true,[\s\S]*?\}\);\s*if \(notification\) deliverNotification\(notification\.title, notification\.body, \{ conversationId: surface\.conversationId, runId \}\)/, "a live permission notifies when it arrives because its run stays open");
  assert.match(app, /const failureNotification = failedWorkNotification\(\{[\s\S]*?preferences: preferencesRef\.current,[\s\S]*?\}\);\s*if \(failureNotification\) \{\s*deliverNotification\(failureNotification\.title, failureNotification\.body, \{ conversationId: failedConversationId, runId \}, \{ tone: "error" \}\);/, "a failed run notifies through focus-aware delivery");
  assert.match(app, /if \(completedMessage\?\.routine && preferencesRef\.current\.notifyRoutines\) \{\s*const bot = findConversation\(botId\);\s*notifyRoutineReport/);
  assert.match(app, /liveCodebaseSections\(sidebarPlaces, currentPlace\?\.id \|\| null, readExemptId\)/, "Agent's unread chats count toward Needs you like any folder's");
  assert.doesNotMatch(app, /aria-label="Toggle notifications"/, "the unused per-chat Notifications toggle is removed");
});

test("desktop notifications post from the main process and report macOS failures", async () => {
  const { createDesktopNotifier } = await import("../electron/desktop-notification.mjs");
  const created = [];
  class FakeNotification {
    static isSupported() { return true; }
    constructor(options) {
      this.options = options;
      this.handlers = {};
      this.shown = false;
      created.push(this);
    }
    on(name, handler) { this.handlers[name] = handler; }
    show() { this.shown = true; }
  }
  const warnings = [];
  const clicks = [];
  const notify = createDesktopNotifier({ Notification: FakeNotification, onClick: (target) => { clicks.push(target); }, log: { warn: (...args) => warnings.push(args) } });

  assert.equal(notify({ title: "Outpost finished work", body: "  Finished\n the update.  ", target: { conversationId: "bot-1", runId: "run-1", extra: "dropped" } }), true);
  assert.deepEqual(created[0].options, { title: "Outpost finished work", body: "Finished the update." });
  assert.equal(created[0].shown, true);
  assert.equal(notify({ title: "Outpost needs input" }), true);
  assert.deepEqual(created[1].options, { title: "Outpost needs input" }, "an empty body is omitted");
  assert.equal(notify({ title: "  " }), false, "an untitled notification is not posted");

  created[0].handlers.click();
  assert.deepEqual(clicks, [{ conversationId: "bot-1", runId: "run-1" }], "clicking a notification hands back the thread that raised it");
  created[1].handlers.click();
  assert.deepEqual(clicks[1], null, "a notification without a target only brings Outpost forward");
  created[1].handlers.failed({}, "UNErrorDomain error 1");
  assert.equal(warnings.length, 1, "a notification macOS refuses is logged instead of dropped silently");

  const unsupported = createDesktopNotifier({ Notification: class extends FakeNotification { static isSupported() { return false; } } });
  assert.equal(unsupported({ title: "Outpost finished work" }), false);
});

test("the renderer routes desktop notifications through the main-process bridge", async () => {
  const [app, preload, main] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(app, /function notifyDesktop\(title, body, target = null\) \{\s*if \(window\.outpost\?\.showNotification\) \{\s*window\.outpost\.showNotification\(\{ title, body, target \}\)/);
  assert.match(preload, /showNotification: \(request\) => ipcRenderer\.invoke\("outpost:show-notification", request\)/);
  assert.match(preload, /onNotificationClick: \(callback\) => \{[\s\S]*?ipcRenderer\.on\("outpost:open-notification-target", listener\)/);
  assert.match(main, /if \(target\) mainWindow\.webContents\.send\("outpost:open-notification-target", target\)/);
  assert.match(main, /ipcMain\.handle\("outpost:show-notification", \(event, request\) => \{\s*if \(!mainWindow \|\| event\.sender !== mainWindow\.webContents/);
});

test("clicking a notification opens the conversation and the thread that owns the run", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /notifyChoicePrompt\([^;]*pendingChoice\.text, \{ conversationId: hostId, runId \}, deliverNotification\)/);
  assert.match(app, /notifyRoutineReport\(bot, completedMessage\.routine, completedResponse, \{ conversationId: botId, runId \}, deliverNotification\)/);
  assert.match(app, /notificationClickRef\.current = \(target\) => \{[\s\S]*?if \(isCodebase\(conversation\)\) openCodebase\(conversation\.id\);\s*else selectBot\(conversation\.id\);\s*const threadId = runThreadId\(conversation, target\.runId \|\| null\);\s*if \(threadId !== LIVE_THREAD_ID\) openParkedBotChat\(conversation\.id, threadId\);/);
  assert.match(app, /window\.outpost\?\.onNotificationClick\?\.\(open\)/);
});
