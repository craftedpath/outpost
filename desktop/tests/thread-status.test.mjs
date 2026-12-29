import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { codebaseThreads, sortCodebaseThreads, threadOutcome } from "../src/codebases.js";
import { THREAD_STATUS_ORDER, resolveThreadStatus } from "../src/threadStatus.js";
import { conversationSidebarStatus } from "../src/awayWorkingThread.js";
import { chatThreadStatus } from "../src/chatHistory.js";
import { needsYouQueue } from "../src/placeShortcuts.js";
import { remotePlaces, remoteThreadProjection } from "../src/remoteProjection.js";
import { chromeChatStatus } from "../src/chromeStatus.js";
import { PRIMARY_AGENT_ID, PRIMARY_AGENT_ROLE } from "../src/primaryAgent.js";

const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const mark = readFileSync(new URL("../src/ThreadStatusMark.jsx", import.meta.url), "utf8");

test("a thread's latest turn decides whether it failed", () => {
  assert.equal(threadOutcome({ messages: [{ author: "user" }, { author: "error" }] }), "failed");
  assert.equal(threadOutcome({ messages: [{ author: "user" }, { author: "bot", work: { status: "failed" } }] }), "failed");
  assert.equal(threadOutcome({ messages: [{ author: "error" }, { author: "user" }, { author: "bot" }] }), "", "an older error followed by a reply is not a failure");
  assert.equal(threadOutcome({ messages: [{ author: "user" }, { author: "bot", work: { status: "stopped" } }] }), "stopped");
  assert.equal(threadOutcome({ messages: [{ author: "error" }, { author: "user" }] }), "", "a new message clears it");
});

test("threads waiting on the user rise with unread threads, under the pins", () => {
  const sorted = sortCodebaseThreads([
    { id: "old", timestamp: 1 },
    { id: "waiting", awaiting: "input", timestamp: 2 },
    { id: "new", timestamp: 5 },
    { id: "pinned", pinned: true, pinnedAt: "2026-12-01T00:00:00Z", timestamp: 0 },
    { id: "unread", unread: true, timestamp: 3 },
  ]);
  assert.deepEqual(sorted.map((thread) => thread.id), ["pinned", "unread", "waiting", "new", "old"]);
});

test("codebaseThreads marks a thread whose last run failed, but not one still working", () => {
  const codebase = { id: "c", kind: "codebase", messages: [], previousChats: [
    { id: "a", title: "A", status: "idle", messages: [{ author: "user", text: "go" }, { author: "error", text: "boom" }] },
    { id: "b", title: "B", status: "working", messages: [{ author: "user", text: "go" }, { author: "error", text: "boom" }] },
  ] };
  const threads = Object.fromEntries(codebaseThreads(codebase).map((thread) => [thread.id, thread]));
  assert.equal(threads.a?.failed, true);
  assert.equal(threads.b?.failed, false);
});

test("rows have no state fill or outline; a working row's background shimmers and the mark and badge carry the state", () => {
  for (const state of ["working", "waiting", "failed", "finished"]) {
    assert.doesNotMatch(styles, new RegExp(`\\.codebase-thread\\.is-${state}(?!::)[^{]*\\{[^}]*(background|box-shadow)`), `${state} rows have no resting fill or outline`);
  }
  assert.doesNotMatch(styles, /\.codebase-thread\.is-working::before/, "a working row has no outline");
  assert.match(styles, /\.codebase-thread\.is-working::after \{[^}]*linear-gradient[^}]*translate: -100% 0;[^}]*animation: thread-row-shimmer/, "a working row's background shimmers");
  assert.match(styles, /@keyframes thread-row-shimmer \{ 0% \{ translate: -100% 0; \} 70%, 100% \{ translate: 100% 0; \} \}/, "the shimmer moves with transform only");
  assert.match(styles, /\.codebase-thread \{ --thread-row-ring: var\(--sidebar\); --thread-done-tint: var\(--success\); --thread-done-badge: var\(--success\);/, "an unread result's badge is green");
  assert.match(styles, /\.thread-status__badge \{[^}]*box-shadow: 0 0 0 1\.5px var\(--thread-row-ring\)/, "the badge is ringed in the row's own fill");
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{\s+\.codebase-thread\.is-working::after \{ animation: none; display: none; \}/, "reduced motion stops the shimmer and the arrival");
  assert.match(mark, /state === "working" \? <DomeMark small working className="thread-status__mark" \/>/, "a working thread shows the logo at work");
  assert.match(mark, /if \(!state \|\| state === "working" \|\| before === state\) return undefined;/, "only a change into a resting state plays the arrival");
});

test("every run is told to end a turn that waits on the user with ask_user", async () => {
  const { singleAgentToolInstructions } = await import("../electron/workspace/teammate-tools.mjs");
  const { REPLY_BUTTON_INSTRUCTIONS } = await import("../electron/ai/outpost-harness.mjs");
  const prompt = singleAgentToolInstructions();
  assert.match(prompt, /whenever you end a turn waiting on the user: Outpost shows a thread as waiting only for ask_user/);
  assert.match(prompt, /with the finished state first \("Signed in"\) and "Stop here" second/);
  assert.match(prompt, /Before a step that cannot be undone .* the action first and "Not now" second/);
  assert.match(REPLY_BUTTON_INSTRUCTIONS, /call ask_user instead of a reply block/);
});

test("a folder row's count matches the thread status badge", () => {
  assert.match(styles, /\.codebase-row__waiting \{[^}]*min-width: 12px; height: 12px;[^}]*background: var\(--notify\); color: var\(--on-inverse\); font-size: var\(--text-badge\);/, "a solid 12px green dot with dark ink");
});

test("resolveThreadStatus pins one fixed precedence order across every status consumer", () => {
  assert.deepEqual(THREAD_STATUS_ORDER, ["approval", "input", "working", "failed", "stopped", "unread", "idle"]);

  const approvalMsg = { id: "c-app", author: "choice", choiceStatus: "pending", livePermission: true, text: "Allow?" };
  const inputMsg = { id: "c-in", author: "choice", choiceStatus: "pending", livePermission: false, text: "Which?" };
  const errorMsg = { id: "err-1", author: "error", text: "Provider error" };
  const stoppedMsg = { id: "stop-1", author: "bot", work: { status: "stopped" } };
  const replyMsg = { id: "bot-1", author: "bot", text: "All set" };
  const userMsg = { id: "u-1", author: "user", text: "Go" };

  // Strict precedence: approval > input > working > failed > stopped > unread > idle
  assert.equal(resolveThreadStatus({ status: "working", messages: [userMsg, errorMsg, approvalMsg] }).status, "approval");
  assert.equal(resolveThreadStatus({ status: "working", messages: [userMsg, errorMsg, inputMsg] }).status, "input");
  assert.equal(resolveThreadStatus({ status: "needs-input", messages: [userMsg, errorMsg] }).status, "input");
  assert.equal(resolveThreadStatus({ status: "working", messages: [userMsg, errorMsg] }).status, "working");
  assert.equal(resolveThreadStatus({ status: "idle", messages: [userMsg, errorMsg] }).status, "failed");
  assert.equal(resolveThreadStatus({ status: "idle", messages: [userMsg, stoppedMsg] }).status, "stopped");
  assert.equal(resolveThreadStatus({ status: "idle", messages: [userMsg, { id: "r-1", author: "run-interrupted", text: "Restarted" }] }).status, "stopped");
  assert.equal(resolveThreadStatus({ status: "idle", messages: [userMsg, replyMsg] }).status, "unread");
  assert.equal(resolveThreadStatus({ status: "idle", lastReadMessageId: "bot-1", messages: [userMsg, replyMsg] }).status, "idle");

  // Unread failure counts as needsYou with rowState "failed"; read failure clears rowState and needsYou.
  const unreadFailed = resolveThreadStatus({ status: "idle", messages: [userMsg, errorMsg] });
  assert.equal(unreadFailed.needsYou, true);
  assert.equal(unreadFailed.needsYouReason, "failed");
  assert.equal(unreadFailed.rowState, "failed");
  const readFailed = resolveThreadStatus({ status: "idle", lastReadMessageId: "err-1", messages: [userMsg, errorMsg] });
  assert.equal(readFailed.status, "failed");
  assert.equal(readFailed.needsYou, false);
  assert.equal(readFailed.needsYouReason, "");
  assert.equal(readFailed.rowState, "");

  // Every consumer agrees on approval while status === "working" and uses the same "Needs approval" label.
  const approvingAgent = {
    id: PRIMARY_AGENT_ID,
    name: "Outpost",
    workspaceRole: PRIMARY_AGENT_ROLE,
    status: "working",
    runId: "run-app",
    messages: [userMsg, approvalMsg],
    previousChats: [],
  };
  const [sidebarRow] = codebaseThreads(approvingAgent);
  assert.equal(sidebarRow.status, "approval");
  assert.equal(sidebarRow.rowState, "approval");
  assert.equal(sidebarRow.working, false);
  assert.equal(sidebarRow.needsYouReason, "approval");
  assert.equal(chatThreadStatus(approvingAgent), "Needs approval");
  assert.deepEqual(conversationSidebarStatus(approvingAgent, [approvingAgent]), { tone: "needs-input", label: "Needs approval" });
  assert.equal(needsYouQueue([approvingAgent])[0]?.reason, "approval");
  assert.equal(remotePlaces([approvingAgent])[0].threads[0].status, "approval");
  assert.equal(remoteThreadProjection([approvingAgent], `${PRIMARY_AGENT_ID}|live`).status, "approval");
  assert.deepEqual(chromeChatStatus([approvingAgent]), { working: 0, waiting: 1, waitingRuns: ["run-app"] });
});
