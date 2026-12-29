import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { activityStackAttachesToFooter, activityStackInsertIndex, activityStatusKind, hasRunStreamStarted, hasVisibleRunStreamStarted, mergeRunActivity, settleActivities, visibleConversationMessages, workingActivityHeading } from "../src/activityStack.js";

const view = await readFile(new URL("../src/ActivityStackView.jsx", import.meta.url), "utf8");
const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
const handoff = await readFile(new URL("../src/HandoffMessage.jsx", import.meta.url), "utf8");

test("activity stack sits above that run's last teammate reply", () => {
  const messages = [
    { id: "user-1", runId: "run-1", author: "user", text: "Organize the team" },
    { id: "stream-run-1", author: "bot", text: "Say the word if you want me to clean up those empty sections." },
  ];
  assert.equal(activityStackInsertIndex(messages, "run-1", true), 1);
  assert.equal(activityStackAttachesToFooter(messages, "run-1", true), true);
  assert.equal(activityStackAttachesToFooter(messages, "run-1", true, true), false);
});

test("live permission choices stay out of the conversation transcript", () => {
  assert.deepEqual(visibleConversationMessages([
    { id: "user-1", author: "user", text: "Read the file" },
    { id: "permission-1", author: "choice", livePermission: true, choiceStatus: "answered", text: "Chose: Allow" },
    { id: "permission-2", author: "choice", livePermission: true, choiceStatus: "pending", text: "Allow file access?" },
    { id: "choice-1", author: "choice", choiceStatus: "answered", text: "Chose: Keep the heading" },
  ]).map((message) => message.id), ["user-1", "choice-1"]);
});

test("activity sits above the last bot reply for that run", () => {
  const messages = [
    { id: "user-1", runId: "run-1", author: "user", text: "Organize the team" },
    { id: "stream-run-1", author: "bot", text: "First reply" },
    { id: "later-run-1", runId: "run-1", author: "bot", text: "Follow-up reply" },
  ];
  assert.equal(activityStackInsertIndex(messages, "run-1", true), 2);
});

test("activity sits above a streamed reply even when the starter was not tagged", () => {
  const messages = [
    { id: "user-1", author: "user", text: "Continue" },
    { id: "stream-run-2", author: "bot", text: "Done." },
  ];
  assert.equal(activityStackInsertIndex(messages, "run-2", true), 1);
  assert.equal(activityStackInsertIndex([
    { id: "user-1", author: "user", text: "Group task" },
    { id: "group-stream-run-3", author: "bot", text: "On it." },
  ], "run-3", true), 1);
});

test("working heading uses the current tool step instead of a generic Working label", () => {
  assert.equal(workingActivityHeading([]), "Working...");
  assert.equal(workingActivityHeading([{ label: "Listed teammates", status: "completed" }]), "Listed teammates");
  assert.equal(workingActivityHeading([
    { label: "Listed teammates", status: "completed" },
    { label: "Listed canvases", status: "running" },
  ]), "Listed canvases");
  assert.equal(workingActivityHeading([
    { label: "Listed canvases", status: "completed" },
    { label: "Presented canvas", status: "failed" },
  ]), "Presented canvas");
  assert.equal(workingActivityHeading([{ label: "Listed canvases" }], { away: true }), "Working in another thread");
});

test("activity status treats timed-out and failed tools as terminal", () => {
  assert.equal(activityStatusKind("completed"), "completed");
  assert.equal(activityStatusKind("inProgress"), "running");
  assert.equal(activityStatusKind("in_progress"), "running");
  assert.equal(activityStatusKind("failed"), "failed");
  assert.equal(activityStatusKind("timedOut"), "failed");
  assert.deepEqual(
    settleActivities([
      { id: "a", label: "Listed canvases", status: "completed" },
      { id: "b", label: "Presented canvas", status: "in_progress" },
      { id: "c", label: "Presented canvas", status: "inProgress" },
    ]),
    [
      { id: "a", label: "Listed canvases", status: "completed" },
      { id: "b", label: "Presented canvas", status: "failed" },
      { id: "c", label: "Presented canvas", status: "failed" },
    ],
  );
});

test("skill-load audits persist while ordinary activity keeps a compact recent window", () => {
  let activities = mergeRunActivity([], { id: "skill", kind: "skill", label: "Loaded Reporting Analyst", status: "completed", audit: { version: "1.0.0", source: "Outpost" } });
  for (let index = 0; index < 8; index += 1) {
    activities = mergeRunActivity(activities, { id: `tool-${index}`, kind: "tool", label: `Tool ${index}`, status: "completed" });
  }
  assert.deepEqual(activities.map((activity) => activity.id), ["skill", "tool-2", "tool-3", "tool-4", "tool-5", "tool-6", "tool-7"]);
  assert.deepEqual(activities[0].audit, { version: "1.0.0", source: "Outpost" });
});

test("working heading uses the latest steered prompt as the activity anchor", () => {
  const messages = [
    { id: "user-1", runId: "run-1", author: "user", text: "Organize the team" },
    { id: "user-2", runId: "run-1", author: "user", text: "Focus on the empty sections" },
  ];
  assert.equal(activityStackInsertIndex(messages, "run-1", true), 2);
  assert.equal(activityStackInsertIndex(messages.slice(0, 1), "run-1", true), 1);
  assert.equal(activityStackAttachesToFooter(messages, "run-1", true, true), false);
});

test("routine and delegation starters also pin activity above the reply", () => {
  assert.equal(activityStackInsertIndex([
    { id: "routine-1", runId: "run-1", author: "routine", text: "Morning check" },
    { id: "stream-run-1", author: "bot", text: "Report." },
  ], "run-1", true), 1);
  assert.equal(activityStackInsertIndex([
    { id: "delegation-1", runId: "run-1", author: "delegation", text: "Please handle this" },
    { id: "stream-run-1", author: "bot", text: "Handled." },
  ], "run-1", true), 1);
});

test("choice or install cards after a reply do not become the insert anchor", () => {
  const messages = [
    { id: "user-1", author: "user", text: "Ask me" },
    { id: "stream-run-1", author: "bot", text: "Which option?" },
    { id: "choice-1", runId: "run-1", author: "choice", text: "Pick one" },
  ];
  assert.equal(activityStackInsertIndex(messages, "run-1", true), 1);
});

test("hasRunStreamStarted only counts a non-empty stream for that run", () => {
  assert.equal(hasRunStreamStarted([
    { id: "stream-run-1", author: "bot", text: "  " },
  ], "run-1"), false);
  assert.equal(hasRunStreamStarted([
    { id: "stream-run-1", author: "bot", text: "Hello" },
  ], "run-1"), true);
  assert.equal(hasRunStreamStarted([
    { id: "stream-run-2", author: "bot", text: "Hello" },
  ], "run-1"), false);
});

test("activity is hidden when there is nothing to show", () => {
  assert.equal(activityStackInsertIndex([{ id: "user-1", author: "user" }], "run-1", false), -1);
});

test("empty bot stream placeholders are not visible conversation messages", () => {
  assert.deepEqual(visibleConversationMessages([
    { id: "user-1", author: "user", text: "Ask intern" },
    { id: "group-stream-run-1", author: "bot", botId: "director", text: "" },
    { id: "handoff-1", author: "handoff", text: "" },
  ]).map((message) => message.id), ["user-1", "handoff-1"]);
});

test("private handoff replies stay out of the user-facing thread", () => {
  const messages = [
    {
      id: "delegated-1",
      runId: "run-ask",
      author: "delegation",
      text: "Give Director a short status.",
      handoff: { id: "h1", sourceBotId: "pm", targetBotId: "director" },
    },
    {
      id: "stream-run-ask",
      author: "bot",
      text: "Capabilities I'm the hands-on executor on this team.",
    },
  ];
  assert.deepEqual(visibleConversationMessages(messages).map((message) => message.id), ["delegated-1"]);
  assert.equal(hasRunStreamStarted(messages, "run-ask"), true);
  assert.equal(hasVisibleRunStreamStarted(messages, "run-ask"), false);
});

test("flagged private handoff replies are hidden even without a matching inbound", () => {
  assert.deepEqual(visibleConversationMessages([
    { id: "stream-run-1", author: "bot", text: "Private answer", privateHandoff: true },
  ]).map((message) => message.id), []);
});

test("the working Activity heading has no blob avatar", () => {
  assert.doesNotMatch(view, /AgentAnimation|BlobAvatar|activity-stack__mascot|showMascot/);
  assert.doesNotMatch(styles, /activity-stack__mascot/);
  assert.match(view, /working \? null : \(\s*<ListBullets className="activity-stack__icon"/);
  assert.doesNotMatch(app, /<ActivityStack[^>]*\bbot=/);
  assert.doesNotMatch(handoff, /<ActivityStack[^>]*\bbot=/);
  assert.doesNotMatch(handoff, /showMascot/);
});

test("the working Activity heading uses chat reply type size", () => {
  assert.match(styles, /\.activity-stack__summary \{ overflow: hidden; color: var\(--muted\); font-size: var\(--text-meta\); line-height: 1\.2;/);
  assert.match(styles, /\.activity-stack__heading\.is-working \.activity-stack__summary \{ font-size: var\(--text-prose\); line-height: 1\.55; \}/);
  assert.match(styles, /\.activity-stack__line \{[^}]*font-size: var\(--text-prose\);/);
  assert.match(styles, /\.message__bubble \{[^}]*font-size: var\(--text-prose\);/);
});

test("the working Activity heading can render a thought and count journal", () => {
  assert.match(view, /working && progress\.length \? progress : \[\]/);
  assert.match(view, /activity-stack__journal/);
  assert.match(view, /activity-stack__line--\$\{entry\.kind\}/);
  assert.match(app, /progress=\{workingProgress\}/);
});

test("working labels do not expose provider reasoning", () => {
  assert.doesNotMatch(app, /is working\. \$\{selected\?\.thinking/);
  assert.doesNotMatch(handoff, /fallback: activeParticipant\.thinking/);
});
